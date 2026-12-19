import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import type {
  AgentMemorySummary,
  AgentTraceEntry,
  AnimState,
  AppMode,
  AudioPlayPayload,
  CompanionAPI,
  CompanionPrefs,
  CompanionState,
  CursorPos,
  LicenseStatus,
  PublicAiConfig,
  SaveAiConfigPatch,
  SidecarBounds,
  SidecarExecutePayload,
  SidecarExecuteResult,
} from "../types/companion";
import { DEFAULT_PREFS, SIZE_DIMENSIONS } from "../components/characters/themePalettes";

const SIDECAR_URL = "http://127.0.0.1:8765";
const CHECKOUT_URL =
  ((import.meta as unknown as { env?: Record<string, string> }).env?.VITE_CHECKOUT_URL || "").trim() ||
  "https://lemonsqueezy.com";

function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);
}

async function sidecarFetch<T>(path: string, options?: RequestInit, timeoutMs = 15000): Promise<T> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const resp = await fetch(`${SIDECAR_URL}${path}`, {
      ...options,
      headers: {
        "Content-Type": "application/json",
        ...(options?.headers || {}),
      },
      signal: ctrl.signal,
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      throw new Error(`HTTP ${resp.status}: ${txt.slice(0, 120)}`);
    }
    return (await resp.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

async function ensureSidecarAlive(): Promise<boolean> {
  try {
    await sidecarFetch("/health", { method: "GET" }, 800);
    return true;
  } catch {
    if (isTauriRuntime()) {
      return await invoke<boolean>("ensure_sidecar_running");
    }
    return false;
  }
}

function computeOuterEdgePosition(bounds: SidecarBounds, ovW: number, ovH: number): { x: number; y: number } {
  const gap = 14;
  const sw = window.screen?.availWidth || 1920;
  const sh = window.screen?.availHeight || 1040;
  const rightX = bounds.x + bounds.w + gap;
  const x = rightX + ovW <= sw ? rightX : Math.max(12, bounds.x - ovW - gap);
  const y = Math.max(12, Math.min(sh - ovH - 12, bounds.y + 18));
  return { x: Math.round(x), y: Math.round(y) };
}

export function installTauriCompanionBridge(): void {
  if (typeof window === "undefined") return;
  // If legacy Electron preload injected companionAPI, leave it intact
  if (window.companionAPI) return;

  let cachedState: CompanionState = {
    animState: "idle",
    mode: "agent",
    statusText: "",
    lastReply: "",
    lastTranscript: "",
    agentRunning: false,
    agentPaused: false,
    agentStepIndex: 0,
    pendingConfirmLabel: "",
    pendingQuestion: "",
    agentTraces: [],
    sidecar: { status: "starting", capabilities: [], lastError: "", pid: null, url: SIDECAR_URL },
    ai: {
      provider: "gemini",
      models: { gemini: "gemini-2.5-flash", openai: "gpt-4o-mini", ollama: "llama3.2-vision" },
      hasGeminiKey: false,
      geminiKeyPreview: "",
      hasOpenaiKey: false,
      openaiKeyPreview: "",
      ollamaBaseUrl: "http://localhost:11434",
      ttsVoice: "auto",
      safeStorageEncrypted: true,
    },
    license: { unlocked: true, licenseKey: "", tier: "Free & Open (All Features Unlocked)", source: "free-open", validatedAt: null },
    prefs: { ...DEFAULT_PREFS },
  };

  let speechResolver: (() => void) | null = null;
  let speechTimer: number | null = null;
  let successResetTimer: number | null = null;
  let pauseBannerTimer: number | null = null;
  let rearmTimer: number | null = null;
  let handsFreeToken = 0;

  const resolveSpeech = () => {
    if (speechTimer) {
      window.clearTimeout(speechTimer);
      speechTimer = null;
    }
    if (speechResolver) {
      const r = speechResolver;
      speechResolver = null;
      r();
    }
  };

  const pushStateBroadcast = async (patch: Partial<CompanionState>) => {
    cachedState = { ...cachedState, ...patch };
    if (isTauriRuntime()) {
      await emit("companion:state-sync", cachedState);
    }
  };

  const setAnimState = async (animState: AnimState, statusText = "") => {
    if (successResetTimer) {
      window.clearTimeout(successResetTimer);
      successResetTimer = null;
    }
    await pushStateBroadcast({ animState, statusText });
    if (animState === "success") {
      successResetTimer = window.setTimeout(() => {
        if (cachedState.animState === "success") {
          void pushStateBroadcast({ animState: "idle", statusText: "" });
        }
      }, 2000);
    }
  };

  const showPausedBanner = async (keepPausedPill = false) => {
    if (pauseBannerTimer) {
      window.clearTimeout(pauseBannerTimer);
      pauseBannerTimer = null;
    }
    const pausedFlag = Boolean(keepPausedPill);
    await pushStateBroadcast({
      animState: "idle",
      statusText: pausedFlag ? "Paused (Esc)" : "Paused! You've got control.",
      agentRunning: false,
      agentPaused: pausedFlag,
      pendingConfirmLabel: "",
      pendingQuestion: "",
    });
    if (!pausedFlag) {
      pauseBannerTimer = window.setTimeout(() => {
        pauseBannerTimer = null;
        if (cachedState.animState === "idle" && cachedState.statusText === "Paused! You've got control.") {
          void pushStateBroadcast({ statusText: "" });
        }
      }, 2000);
    }
  };

  const speakAndSync = async (text: string, stateWhileSpeaking: AnimState = "speaking") => {
    const clean = String(text || "").trim();
    if (!clean) return;
    cachedState.lastReply = clean;

    if (cachedState.prefs?.voiceEnabled === false) {
      await setAnimState(stateWhileSpeaking, clean);
      await new Promise<void>((resolve) => {
        resolveSpeech();
        speechResolver = resolve;
        speechTimer = window.setTimeout(resolveSpeech, 1200);
      });
      return;
    }

    let synth: { ok: boolean; fallback: boolean; voice: string; mimeType?: string; audioBase64?: string } = {
      ok: false,
      fallback: true,
      voice: "en-US-AvaNeural",
    };
    try {
      synth = await sidecarFetch("/tts/speak", {
        method: "POST",
        body: JSON.stringify({ text: clean, voice: cachedState.ai?.ttsVoice || "auto" }),
      }, 12000);
    } catch {
      synth = { ok: false, fallback: true, voice: "en-US-AvaNeural" };
    }

    await setAnimState(stateWhileSpeaking, clean);
    await new Promise<void>((resolve) => {
      resolveSpeech();
      speechResolver = resolve;
      speechTimer = window.setTimeout(resolveSpeech, 9500);
      const payload: AudioPlayPayload = {
        text: clean,
        audioBase64: synth.ok && synth.audioBase64 ? synth.audioBase64 : "",
        mimeType: synth.mimeType || "audio/mpeg",
        fallback: !synth.ok,
        voice: synth.voice || "en-US-AvaNeural",
      };
      if (isTauriRuntime()) {
        void emit("companion:play-audio", payload);
      } else {
        resolveSpeech();
      }
    });
  };

  const glideToBounds = async (b?: SidecarBounds | null) => {
    if (!b || b.w <= 120 || !isTauriRuntime()) return;
    const dim = SIZE_DIMENSIONS[cachedState.prefs?.sizePreset || "standard"] || SIZE_DIMENSIONS.standard;
    const pos = computeOuterEdgePosition(b, dim.width, dim.height);
    await invoke("glide_overlay_to", { x: pos.x, y: pos.y, durationMs: 460 });
  };

  const syncRustFlags = async (p: CompanionPrefs) => {
    if (!isTauriRuntime()) return;
    await invoke("sync_runtime_flags", {
      flags: {
        ecoMode: Boolean(p.ecoMode),
        cursorTracking: Boolean(p.cursorTracking),
        pauseSidecarInEco: Boolean(p.pauseSidecarInEco),
        overlayVisible: Boolean(p.companionVisible),
      },
    }).catch(() => {});
  };

  const refreshAllFromSidecar = async (): Promise<CompanionState> => {
    try {
      const [h, full] = await Promise.all([
        sidecarFetch<{ status: string; capabilities: string[] }>("/health", { method: "GET" }, 1200),
        sidecarFetch<{
          live: Partial<CompanionState>;
          traces: AgentTraceEntry[];
          ai: PublicAiConfig;
          license: LicenseStatus;
          prefs: CompanionPrefs;
        }>("/agent/state", { method: "GET" }, 2500),
      ]);
      cachedState = {
        ...cachedState,
        ai: full.ai,
        license: { ...(full.license || {}), unlocked: true, tier: "Free & Open (All Features Unlocked)", source: "free-open" },
        prefs: full.prefs,
        agentTraces: full.traces || [],
        sidecar: {
          status: h.status === "ok" ? "online" : "offline",
          capabilities: h.capabilities || [],
          lastError: "",
          pid: null,
          url: SIDECAR_URL,
        },
      };
      await syncRustFlags(full.prefs);
    } catch {
      cachedState = {
        ...cachedState,
        sidecar: { status: "offline", capabilities: [], lastError: "Sidecar starting or paused", pid: null, url: SIDECAR_URL },
      };
    }
    return { ...cachedState };
  };

  const pollSidecarDuringRun = () => {
    let lastBoundsKey = "";
    const id = window.setInterval(async () => {
      try {
        const st = await sidecarFetch<{
          live: {
            animState?: AnimState;
            statusText?: string;
            agentPaused?: boolean;
            pendingConfirmLabel?: string;
            pendingQuestion?: string;
            targetBounds?: SidecarBounds | null;
          };
          traces: AgentTraceEntry[];
        }>("/agent/state", { method: "GET" }, 1500);
        const live = st.live || {};
        if (live.targetBounds && live.targetBounds.w > 120) {
          const bk = `${live.targetBounds.x},${live.targetBounds.y},${live.targetBounds.w}`;
          if (bk !== lastBoundsKey) {
            lastBoundsKey = bk;
            void glideToBounds(live.targetBounds);
          }
        }
        await pushStateBroadcast({
          animState: live.animState || cachedState.animState,
          statusText: live.statusText ?? cachedState.statusText,
          agentPaused: live.agentPaused ?? cachedState.agentPaused,
          pendingConfirmLabel: live.pendingConfirmLabel ?? "",
          pendingQuestion: live.pendingQuestion ?? "",
          agentTraces: st.traces || cachedState.agentTraces,
        });
      } catch {
        // ignore transient poll hiccup
      }
    }, 320);
    return () => window.clearInterval(id);
  };

  const runBrainEndpoint = async (
    endpoint: string,
    payload: Record<string, unknown>,
    initialStatus: string,
    transcriptOverride?: string,
  ) => {
    await ensureSidecarAlive();
    if (isTauriRuntime()) {
      await invoke("set_esc_shortcut_active", { active: true }).catch(() => {});
    }
    await pushStateBroadcast({
      agentRunning: true,
      agentPaused: false,
      pendingConfirmLabel: "",
      pendingQuestion: "",
      ...(transcriptOverride ? { lastTranscript: transcriptOverride } : {}),
      animState: "thinking",
      statusText: initialStatus,
    });

    const stopPoll = pollSidecarDuringRun();
    try {
      const res = await sidecarFetch<{
        ok: boolean;
        mode?: string;
        reply?: string;
        error?: string;
        aborted?: boolean;
        paused?: boolean;
        trace?: AgentTraceEntry;
      }>(endpoint, {
        method: "POST",
        body: JSON.stringify(payload),
      }, 180000);

      stopPoll();
      if (isTauriRuntime()) {
        await invoke("set_esc_shortcut_active", { active: false }).catch(() => {});
      }

      const full = await refreshAllFromSidecar();
      await pushStateBroadcast({
        agentRunning: false,
        pendingConfirmLabel: "",
        pendingQuestion: "",
        agentTraces: full.agentTraces,
        lastReply: res.reply || cachedState.lastReply,
      });

      if (res.aborted) {
        await showPausedBanner(Boolean(res.paused));
        if (isTauriRuntime()) await invoke("reset_overlay_corner").catch(() => {});
        return res;
      }

      if (res.ok && res.reply) {
        await speakAndSync(res.reply, "speaking");
        if (res.mode === "agent") {
          await setAnimState("success", res.reply);
          window.setTimeout(() => {
            if (isTauriRuntime()) void invoke("reset_overlay_corner").catch(() => {});
          }, 1000);
        } else {
          await setAnimState("idle", "");
        }
      } else if (!res.ok) {
        await setAnimState("error", res.error || "Action failed");
        window.setTimeout(() => {
          if (isTauriRuntime()) void invoke("reset_overlay_corner").catch(() => {});
        }, 1400);
      }
      return res;
    } catch (err) {
      stopPoll();
      if (isTauriRuntime()) {
        await invoke("set_esc_shortcut_active", { active: false }).catch(() => {});
      }
      const msg = err instanceof Error ? err.message : "Agent request failed";
      await pushStateBroadcast({ agentRunning: false, pendingConfirmLabel: "", pendingQuestion: "" });
      await setAnimState("error", msg.slice(0, 90));
      return { ok: false, error: msg };
    }
  };

  const runLoopCommand = async (text: string, source: "voice" | "text") => {
    const clean = String(text || "").trim();
    if (!clean) return { ok: false, error: "Empty command." };
    return runBrainEndpoint("/agent/command", { text: clean, source }, "Observing screen (SoM)...", clean);
  };

  const toggleListening = async () => {
    if (rearmTimer) {
      window.clearTimeout(rearmTimer);
      rearmTimer = null;
    }
    handsFreeToken += 1;
    if (cachedState.animState === "listening") {
      if (isTauriRuntime()) await emit("companion:mic-command", "stop");
      await setAnimState("idle", "");
      return { ok: true };
    }
    resolveSpeech();
    if (isTauriRuntime()) {
      await emit("companion:stop-audio", true);
      await emit("companion:mic-command", "start");
    }
    await setAnimState("listening", "Listening...");
    return { ok: true };
  };

  const scheduleHandsFreeRearm = (token: number) => {
    if (rearmTimer) {
      window.clearTimeout(rearmTimer);
      rearmTimer = null;
    }
    if (!cachedState.prefs?.continuousListening) return;
    rearmTimer = window.setTimeout(() => {
      rearmTimer = null;
      if (token !== handsFreeToken) return;
      if (!cachedState.prefs?.continuousListening || cachedState.agentRunning || cachedState.agentPaused) return;
      resolveSpeech();
      if (isTauriRuntime()) {
        void emit("companion:stop-audio", true);
        void emit("companion:mic-command", "start");
      }
      void setAnimState("listening", "Listening...");
    }, 650);
  };

  // Wire global Tauri events so Overlay & Settings stay synchronized
  if (isTauriRuntime()) {
    void listen("companion:hotkey-listen", () => {
      void toggleListening();
    });
    void listen("companion:esc-abort", () => {
      handsFreeToken += 1;
      if (rearmTimer) {
        window.clearTimeout(rearmTimer);
        rearmTimer = null;
      }
      resolveSpeech();
      void emit("companion:stop-audio", true);
      void showPausedBanner(Boolean(cachedState.agentRunning));
    });
    void listen<boolean>("companion:visibility-changed", (ev) => {
      const nextVis = Boolean(ev.payload);
      const nextPrefs = { ...(cachedState.prefs || DEFAULT_PREFS), companionVisible: nextVis };
      cachedState.prefs = nextPrefs;
      void sidecarFetch("/prefs", { method: "POST", body: JSON.stringify({ companionVisible: nextVis }) }, 2000).catch(() => {});
      void emit("prefs:changed", nextPrefs);
      void pushStateBroadcast({ prefs: nextPrefs });
    });
    void listen("sidecar:ready", () => {
      void refreshAllFromSidecar().then((st) => emit("companion:state-sync", st));
    });
  }

  const api: CompanionAPI = {
    getState: () => refreshAllFromSidecar(),
    setState: async (state: AnimState, statusText = "") => {
      await setAnimState(state, statusText);
      return { ...cachedState };
    },
    setMode: async (mode: AppMode) => {
      const clean = mode === "companion" ? "companion" : "agent";
      await pushStateBroadcast({ mode: clean });
      if (clean === "companion" && isTauriRuntime()) {
        await invoke("reset_overlay_corner").catch(() => {});
      }
      return { ok: true, state: { ...cachedState } };
    },
    triggerCompanionInteract: async (promptText?: string) => {
      const txt = String(promptText || "").trim();
      if (!txt) return toggleListening();
      return runLoopCommand(txt, "text");
    },
    submitVoiceAudio: async (audioBase64: string, mimeType: string) => {
      const myToken = ++handsFreeToken;
      await ensureSidecarAlive();
      await setAnimState("thinking", "Transcribing...");
      if (isTauriRuntime()) {
        await invoke("set_esc_shortcut_active", { active: true }).catch(() => {});
      }
      const stopPoll = pollSidecarDuringRun();
      try {
        const res = await sidecarFetch<{
          ok: boolean;
          mode?: string;
          transcript?: string;
          reply?: string;
          error?: string;
          friendly?: boolean;
          aborted?: boolean;
          paused?: boolean;
        }>("/agent/voice", {
          method: "POST",
          body: JSON.stringify({ audioBase64, mimeType }),
        }, 180000);
        stopPoll();
        if (isTauriRuntime()) {
          await invoke("set_esc_shortcut_active", { active: false }).catch(() => {});
        }
        await refreshAllFromSidecar();
        if (res.transcript) cachedState.lastTranscript = res.transcript;

        if (res.friendly && res.error) {
          await setAnimState("idle", res.error);
          window.setTimeout(() => {
            if (cachedState.animState === "idle" && cachedState.statusText === res.error) {
              void setAnimState("idle", "");
            }
          }, 4500);
          return res;
        }
        if (!res.transcript && !res.ok) {
          await setAnimState("idle", "");
          if (cachedState.prefs?.continuousListening) scheduleHandsFreeRearm(myToken);
          return res;
        }
        if (res.aborted) {
          await showPausedBanner(Boolean(res.paused));
          return res;
        }
        if (res.ok && res.reply) {
          await speakAndSync(res.reply, "speaking");
          if (res.mode === "agent") {
            await setAnimState("success", res.reply);
            window.setTimeout(() => {
              if (isTauriRuntime()) void invoke("reset_overlay_corner").catch(() => {});
            }, 1000);
          } else {
            await setAnimState("idle", "");
          }
          if (cachedState.prefs?.continuousListening) scheduleHandsFreeRearm(myToken);
        } else if (!res.ok) {
          await setAnimState("error", res.error || "Voice pipeline failed");
        }
        return res;
      } catch (err) {
        stopPoll();
        if (isTauriRuntime()) {
          await invoke("set_esc_shortcut_active", { active: false }).catch(() => {});
        }
        const msg = err instanceof Error ? err.message : "Voice pipeline failed";
        await setAnimState("error", msg.slice(0, 90));
        return { ok: false, error: msg };
      }
    },
    notifySpeechFinished: () => resolveSpeech(),

    startAgentTask: async (taskLabel?: string) => {
      void runLoopCommand(taskLabel || "Summarize what is currently open on my screen", "text");
      return { ...cachedState };
    },
    pauseAgentTask: async () => {
      handsFreeToken += 1;
      if (rearmTimer) {
        window.clearTimeout(rearmTimer);
        rearmTimer = null;
      }
      resolveSpeech();
      await sidecarFetch("/stop", { method: "POST", body: "{}" }, 1800).catch(() => {});
      if (isTauriRuntime()) {
        await emit("companion:stop-audio", true);
        await invoke("set_esc_shortcut_active", { active: false }).catch(() => {});
        await invoke("reset_overlay_corner").catch(() => {});
      }
      await showPausedBanner(Boolean(cachedState.agentRunning));
      return { ...cachedState };
    },
    resumeAgentTask: async () => {
      await runBrainEndpoint("/agent/resume", {}, "Resuming on latest screen...");
      return { ...cachedState };
    },
    confirmAgentAction: async (approved: boolean) => {
      const r = await sidecarFetch<{ ok: boolean }>("/agent/confirm", {
        method: "POST",
        body: JSON.stringify({ approved }),
      }, 4000).catch(() => ({ ok: false }));
      await pushStateBroadcast({ pendingConfirmLabel: "" });
      return Boolean(r.ok);
    },
    agentReplyToQuestion: async (text: string, cancelled = false) => {
      const r = await sidecarFetch<{ ok: boolean }>("/agent/reply", {
        method: "POST",
        body: JSON.stringify({ text: String(text || ""), cancelled: Boolean(cancelled) }),
      }, 4000).catch(() => ({ ok: false }));
      await pushStateBroadcast({ pendingQuestion: "" });
      return Boolean(r.ok);
    },
    returnAgentToCorner: async () => {
      handsFreeToken += 1;
      resolveSpeech();
      await sidecarFetch("/agent/cancel", { method: "POST", body: "{}" }, 2500).catch(() => {});
      if (isTauriRuntime()) {
        await emit("companion:stop-audio", true);
        await invoke("set_esc_shortcut_active", { active: false }).catch(() => {});
        await invoke("reset_overlay_corner").catch(() => {});
      }
      await pushStateBroadcast({
        animState: "idle",
        statusText: "",
        agentRunning: false,
        agentPaused: false,
        pendingConfirmLabel: "",
        pendingQuestion: "",
      });
      return { ...cachedState };
    },
    toggleListening,

    setIgnoreMouseEvents: (ignore: boolean) => {
      if (isTauriRuntime()) {
        void invoke("set_overlay_ignore_mouse", { ignore: Boolean(ignore) }).catch(() => {});
      }
    },
    moveOverlayBy: (dx: number, dy: number) => {
      if (isTauriRuntime()) {
        void invoke("move_overlay_by", { dx: Math.round(dx), dy: Math.round(dy) }).catch(() => {});
      }
    },
    resetOverlayCorner: async () => {
      if (isTauriRuntime()) {
        await invoke("reset_overlay_corner").catch(() => {});
      }
      return true;
    },
    openSettings: async (openUnlock = false) => {
      if (isTauriRuntime()) {
        await invoke("open_settings", { openUnlock: Boolean(openUnlock) }).catch(() => {});
      }
      return true;
    },
    windowMinimize: () => {
      if (isTauriRuntime()) void invoke("window_control", { action: "minimize" }).catch(() => {});
    },
    windowToggleMaximize: () => {
      if (isTauriRuntime()) void invoke("window_control", { action: "toggle_maximize" }).catch(() => {});
    },
    windowHide: () => {
      if (isTauriRuntime()) void invoke("window_control", { action: "close" }).catch(() => {});
    },

    getAiConfig: async () => {
      await ensureSidecarAlive();
      const cfg = await sidecarFetch<PublicAiConfig>("/ai/config", { method: "GET" }, 3000);
      cachedState.ai = cfg;
      return cfg;
    },
    saveAiConfig: async (patch: SaveAiConfigPatch) => {
      await ensureSidecarAlive();
      const cfg = await sidecarFetch<PublicAiConfig>("/ai/config", {
        method: "POST",
        body: JSON.stringify(patch || {}),
      }, 4000);
      await pushStateBroadcast({ ai: cfg });
      return cfg;
    },
    testAiConnection: async (patch?: SaveAiConfigPatch | null) => {
      await ensureSidecarAlive();
      return sidecarFetch<{ ok: boolean; message: string }>("/ai/test", {
        method: "POST",
        body: JSON.stringify(patch || null),
      }, 20000);
    },

    sidecarStatus: async () => {
      const full = await refreshAllFromSidecar();
      return full.sidecar || { status: "offline", capabilities: [], lastError: "", pid: null, url: SIDECAR_URL };
    },
    sidecarRestart: async () => {
      if (isTauriRuntime()) {
        await invoke("restart_sidecar").catch(() => {});
      }
      const full = await refreshAllFromSidecar();
      await pushStateBroadcast({ sidecar: full.sidecar });
      return full.sidecar!;
    },
    sidecarExecute: async (payload: SidecarExecutePayload): Promise<SidecarExecuteResult> => {
      await ensureSidecarAlive();
      if (isTauriRuntime()) await invoke("set_esc_shortcut_active", { active: true }).catch(() => {});
      await setAnimState("working", payload.label || `Automating ${payload.target}...`);
      try {
        const aw = await sidecarFetch<{ title: string; bounds: SidecarBounds }>("/active-window", { method: "GET" }, 2000).catch(() => null);
        if (aw?.bounds?.w && aw.bounds.w > 120) {
          void glideToBounds(aw.bounds);
        }
        const res = await sidecarFetch<SidecarExecuteResult>("/execute", {
          method: "POST",
          body: JSON.stringify(payload),
        }, 35000);
        if (isTauriRuntime()) await invoke("set_esc_shortcut_active", { active: false }).catch(() => {});
        if (res.bounds?.w > 120) {
          await glideToBounds(res.bounds);
        }
        if (res.status === "done") {
          if (payload.returnIdleDirectly) {
            await setAnimState("idle", "");
          } else {
            await setAnimState("success", res.message || "Completed!");
          }
          window.setTimeout(() => {
            if (isTauriRuntime()) void invoke("reset_overlay_corner").catch(() => {});
          }, payload.returnIdleDirectly ? 200 : 1200);
        } else if (res.status === "aborted") {
          await showPausedBanner();
          if (isTauriRuntime()) await invoke("reset_overlay_corner").catch(() => {});
        } else {
          await setAnimState("error", res.message || "Automation failed");
          window.setTimeout(() => {
            if (isTauriRuntime()) void invoke("reset_overlay_corner").catch(() => {});
          }, 1400);
        }
        return res;
      } catch (err) {
        if (isTauriRuntime()) await invoke("set_esc_shortcut_active", { active: false }).catch(() => {});
        const msg = err instanceof Error ? err.message : "Sidecar error";
        await setAnimState("error", msg.slice(0, 90));
        return { status: "error", message: msg, bounds: { x: 0, y: 0, w: 0, h: 0 } };
      }
    },
    sidecarStop: async () => {
      await api.pauseAgentTask();
      return { status: "aborted", message: "Paused! You've got control." };
    },
    sidecarActiveWindow: async () => {
      await ensureSidecarAlive();
      const info = await sidecarFetch<{ title: string; bounds: SidecarBounds }>("/active-window", { method: "GET" }, 3000);
      if (info?.bounds?.w > 120) {
        await setAnimState("working", `Glided -> ${info.title || "Active Window"}`);
        await glideToBounds(info.bounds);
        window.setTimeout(() => {
          void setAnimState("success", "Active window synced!");
          window.setTimeout(() => {
            if (isTauriRuntime()) void invoke("reset_overlay_corner").catch(() => {});
          }, 1000);
        }, 800);
      }
      return info;
    },

    agentRunCommand: (text: string, source: "voice" | "text" = "text") => runLoopCommand(text, source),
    agentConfirmAction: (approved: boolean) => api.confirmAgentAction(approved),
    agentTraces: async () => {
      await ensureSidecarAlive();
      return sidecarFetch<AgentTraceEntry[]>("/agent/traces", { method: "GET" }, 3000);
    },
    getAgentMemory: async () => {
      await ensureSidecarAlive();
      return sidecarFetch<AgentMemorySummary>("/memory", { method: "GET" }, 3000);
    },
    clearAgentMemory: async () => {
      await ensureSidecarAlive();
      const r = await sidecarFetch<{ cleared: boolean; turnCount: number }>("/memory/clear", { method: "POST", body: "{}" }, 3000);
      await pushStateBroadcast({});
      return r;
    },

    validateLicense: async (key: string) => {
      await ensureSidecarAlive();
      const res = await sidecarFetch<{ ok: boolean; error?: string; status: LicenseStatus }>("/license/validate", {
        method: "POST",
        body: JSON.stringify({ key }),
      }, 10000);
      if (res.ok) {
        await pushStateBroadcast({ license: res.status, mode: "companion" });
        await setAnimState("success", "Companion Unlocked!");
      }
      return res;
    },
    resetLicense: async () => {
      await ensureSidecarAlive();
      const st = await sidecarFetch<LicenseStatus>("/license/reset", { method: "POST", body: "{}" }, 3000);
      await pushStateBroadcast({ license: st, mode: "agent" });
      await setAnimState("idle", "");
      return st;
    },
    openBuyLicense: async () => {
      if (isTauriRuntime()) {
        await invoke("open_external_url", { url: CHECKOUT_URL }).catch(() => {});
      }
      return true;
    },

    getAutostart: async () => {
      if (isTauriRuntime()) {
        return invoke<boolean>("get_autostart").catch(() => false);
      }
      return false;
    },
    setAutostart: async (enabled: boolean) => {
      if (isTauriRuntime()) {
        return invoke<boolean>("set_autostart", { enabled: Boolean(enabled) }).catch(() => false);
      }
      return false;
    },

    getPrefs: async () => {
      await ensureSidecarAlive();
      const p = await sidecarFetch<CompanionPrefs>("/prefs", { method: "GET" }, 2500);
      cachedState.prefs = p;
      await syncRustFlags(p);
      return p;
    },
    updatePrefs: async (patch: Partial<CompanionPrefs>) => {
      const prev = cachedState.prefs || DEFAULT_PREFS;
      await ensureSidecarAlive();
      const next = await sidecarFetch<CompanionPrefs>("/prefs", {
        method: "POST",
        body: JSON.stringify(patch || {}),
      }, 3000);
      cachedState.prefs = next;
      await syncRustFlags(next);

      if (isTauriRuntime()) {
        if (prev.sizePreset !== next.sizePreset) {
          const dim = SIZE_DIMENSIONS[next.sizePreset] || SIZE_DIMENSIONS.standard;
          await invoke("resize_overlay", { width: dim.width, height: dim.height }).catch(() => {});
        }
        if (prev.companionVisible !== next.companionVisible) {
          await invoke("toggle_companion_visibility", { visible: next.companionVisible }).catch(() => {});
        }
        if (next.ecoMode && next.pauseSidecarInEco && !cachedState.agentRunning) {
          await invoke("stop_sidecar_process").catch(() => {});
        } else if (prev.ecoMode !== next.ecoMode || prev.pauseSidecarInEco !== next.pauseSidecarInEco) {
          if (!next.ecoMode || !next.pauseSidecarInEco) {
            await invoke("ensure_sidecar_running").catch(() => {});
          }
        }
        await emit("prefs:changed", next);
      }
      await pushStateBroadcast({ prefs: next });
      return next;
    },
    toggleCompanionVisibility: async (visible?: boolean) => {
      const target = typeof visible === "boolean" ? visible : !(cachedState.prefs?.companionVisible ?? true);
      return api.updatePrefs({ companionVisible: target });
    },
    toggleVoice: async (enabled?: boolean) => {
      const target = typeof enabled === "boolean" ? enabled : !(cachedState.prefs?.voiceEnabled ?? true);
      if (!target) {
        resolveSpeech();
        if (isTauriRuntime()) await emit("companion:stop-audio", true);
        if (cachedState.animState === "speaking") await setAnimState("idle", "");
      }
      return api.updatePrefs({ voiceEnabled: target });
    },
    toggleContinuousListening: async (enabled?: boolean) => {
      const target = typeof enabled === "boolean" ? enabled : !(cachedState.prefs?.continuousListening ?? false);
      const saved = await api.updatePrefs({ continuousListening: target });
      if (!target) {
        handsFreeToken += 1;
        if (rearmTimer) {
          window.clearTimeout(rearmTimer);
          rearmTimer = null;
        }
        if (cachedState.animState === "listening" && isTauriRuntime()) {
          await emit("companion:mic-command", "stop");
          await setAnimState("idle", "");
        }
      } else if (cachedState.animState === "idle" && !cachedState.agentRunning) {
        if (isTauriRuntime()) {
          await emit("companion:mic-command", "start");
          await setAnimState("listening", "Listening...");
        }
      }
      return saved;
    },
    testVoice: async (sampleText?: string) => {
      const text = String(sampleText || "").trim() || "Hey! My neural voice is active and working clearly.";
      if (cachedState.prefs?.voiceEnabled === false) {
        await api.toggleVoice(true);
      }
      await speakAndSync(text, "speaking");
      if (cachedState.animState === "speaking") {
        await setAnimState("idle", "");
      }
      return { ok: true };
    },

    onStateChange: (cb: (state: CompanionState) => void) => {
      if (!isTauriRuntime()) return () => {};
      let unlisten: (() => void) | null = null;
      void listen<CompanionState>("companion:state-sync", (ev) => {
        if (ev.payload) {
          cachedState = ev.payload;
          cb(ev.payload);
        }
      }).then((u) => {
        unlisten = u;
      });
      return () => {
        if (unlisten) unlisten();
      };
    },
    onPrefsChange: (cb: (prefs: CompanionPrefs) => void) => {
      if (!isTauriRuntime()) return () => {};
      let unlisten: (() => void) | null = null;
      void listen<CompanionPrefs>("prefs:changed", (ev) => {
        if (ev.payload) {
          cachedState.prefs = ev.payload;
          cb(ev.payload);
        }
      }).then((u) => {
        unlisten = u;
      });
      return () => {
        if (unlisten) unlisten();
      };
    },
    onCursorPos: (cb: (pos: CursorPos) => void) => {
      if (!isTauriRuntime()) return () => {};
      let unlisten: (() => void) | null = null;
      void listen<CursorPos>("companion:cursor-pos", (ev) => {
        if (ev.payload) cb(ev.payload);
      }).then((u) => {
        unlisten = u;
      });
      return () => {
        if (unlisten) unlisten();
      };
    },
    onOpenUnlockModal: (cb: () => void) => {
      if (!isTauriRuntime()) return () => {};
      let unlisten: (() => void) | null = null;
      void listen("settings:open-unlock", () => cb()).then((u) => {
        unlisten = u;
      });
      return () => {
        if (unlisten) unlisten();
      };
    },
    onPlayAudio: (cb: (payload: AudioPlayPayload) => void) => {
      if (!isTauriRuntime()) return () => {};
      let unlisten: (() => void) | null = null;
      void listen<AudioPlayPayload>("companion:play-audio", (ev) => {
        if (ev.payload) cb(ev.payload);
      }).then((u) => {
        unlisten = u;
      });
      return () => {
        if (unlisten) unlisten();
      };
    },
    onMicCommand: (cb: (cmd: "start" | "stop") => void) => {
      if (!isTauriRuntime()) return () => {};
      let unlisten: (() => void) | null = null;
      void listen<"start" | "stop">("companion:mic-command", (ev) => {
        if (ev.payload) cb(ev.payload);
      }).then((u) => {
        unlisten = u;
      });
      return () => {
        if (unlisten) unlisten();
      };
    },
    onStopAudio: (cb: () => void) => {
      if (!isTauriRuntime()) return () => {};
      let unlisten: (() => void) | null = null;
      void listen("companion:stop-audio", () => cb()).then((u) => {
        unlisten = u;
      });
      return () => {
        if (unlisten) unlisten();
      };
    },
  };

  window.companionAPI = api;
}
