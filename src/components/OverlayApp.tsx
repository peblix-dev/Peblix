import React, { useEffect, useRef, useState } from "react";
import { Check, Pause, Play, RotateCcw, Send, ShieldAlert, Sparkles, X } from "lucide-react";
import type { AudioPlayPayload, CompanionPrefs, CompanionState, CursorPos } from "../types/companion";
import { CompanionAvatar, DEFAULT_PREFS } from "./characters";
import { useResolvedTheme } from "../hooks/useResolvedTheme";

const INITIAL_STATE: CompanionState = {
  animState: "idle",
  mode: "agent",
  statusText: "",
  agentRunning: false,
  agentPaused: false,
  agentStepIndex: 0,
  pendingConfirmLabel: "",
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
  license: { unlocked: false, licenseKey: "", tier: "Free Core", source: "none", validatedAt: null },
};

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = String(reader.result || "");
      const idx = res.indexOf(",");
      resolve(idx >= 0 ? res.slice(idx + 1) : res);
    };
    reader.onerror = () => reject(new Error("Audio read failed"));
    reader.readAsDataURL(blob);
  });
}

export const OverlayApp: React.FC = () => {
  const [comp, setComp] = useState<CompanionState>(INITIAL_STATE);
  const [prefs, setPrefs] = useState<CompanionPrefs>(DEFAULT_PREFS);
  const [cursorPos, setCursorPos] = useState<CursorPos>({ x: 0, y: 0 });
  const [speechLevel, setSpeechLevel] = useState<number>(0);
  const [micBars, setMicBars] = useState<number[]>([0.35, 0.55, 0.45, 0.65]);
  const [quickTypeOpen, setQuickTypeOpen] = useState(false);
  const [quickText, setQuickText] = useState("");
  const [askReplyText, setAskReplyText] = useState("");
  const [isHovered, setIsHovered] = useState(false);
  const [isIdleThrottled, setIsIdleThrottled] = useState(false);
  const [isIdleSettled, setIsIdleSettled] = useState(false);
  const interactiveRef = useRef<boolean>(false);

  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const speakAnimTimerRef = useRef<number | null>(null);
  const speechTokenRef = useRef<number>(0);
  const rafRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micMonitorTimerRef = useRef<number | null>(null);
  const manualMicStopRef = useRef<boolean>(false);
  const prefsRef = useRef<CompanionPrefs>(DEFAULT_PREFS);

  // Drag-to-move tracking (moves window smoothly when dragged > 5px; triggers click otherwise)
  const dragStateRef = useRef<{
    active: boolean;
    moved: boolean;
    startScreenX: number;
    startScreenY: number;
    lastScreenX: number;
    lastScreenY: number;
  }>({
    active: false,
    moved: false,
    startScreenX: 0,
    startScreenY: 0,
    lastScreenX: 0,
    lastScreenY: 0,
  });

  useEffect(() => {
    document.body.classList.add("overlay-route");
    return () => document.body.classList.remove("overlay-route");
  }, []);

  const stopAudioPlayback = () => {
    speechTokenRef.current += 1;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (speakAnimTimerRef.current) {
      clearInterval(speakAnimTimerRef.current);
      speakAnimTimerRef.current = null;
    }
    if (audioElRef.current) {
      const old = audioElRef.current;
      audioElRef.current = null;
      try {
        // Detach listeners BEFORE clearing src so Chromium never fires a spurious onerror -> double speech
        old.onended = null;
        old.onerror = null;
        old.pause();
        old.removeAttribute("src");
        old.load();
      } catch {
        // ignore
      }
    }
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    setSpeechLevel(0);
  };

  const stopMicCapture = () => {
    if (micMonitorTimerRef.current) {
      clearInterval(micMonitorTimerRef.current);
      micMonitorTimerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    if (micStreamRef.current) {
      for (const t of micStreamRef.current.getTracks()) t.stop();
      micStreamRef.current = null;
    }
  };

  const startMicCapture = async () => {
    const api = window.companionAPI;
    if (!api) return;
    stopAudioPlayback();
    stopMicCapture();

    manualMicStopRef.current = false;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      micStreamRef.current = stream;

      const mimeType = MediaRecorder.isTypeSupported("audio/webm;codecs=opus")
        ? "audio/webm;codecs=opus"
        : "audio/webm";
      const rec = new MediaRecorder(stream, { mimeType });
      recorderRef.current = rec;
      const chunks: BlobPart[] = [];

      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);

      let heardSpeech = false;
      let silenceMs = 0;
      const startedAt = Date.now();

      micMonitorTimerRef.current = window.setInterval(() => {
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / data.length);
        const norm = Math.min(1, rms * 6.5);
        setMicBars([
          Math.max(0.25, norm * 0.85),
          Math.max(0.3, norm * 1.05),
          Math.max(0.25, norm * 0.9),
          Math.max(0.2, norm * 0.75),
        ]);

        if (rms > 0.022) {
          heardSpeech = true;
          silenceMs = 0;
        } else if (heardSpeech) {
          silenceMs += 80;
          if (silenceMs >= 1050) {
            stopMicCapture();
          }
        }
        if (Date.now() - startedAt > 14000) {
          stopMicCapture();
        }
      }, 80);

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      rec.onstop = async () => {
        try {
          ctx.close().catch(() => {});
        } catch {
          // ignore
        }
        if (micMonitorTimerRef.current) {
          clearInterval(micMonitorTimerRef.current);
          micMonitorTimerRef.current = null;
        }
        if (micStreamRef.current) {
          for (const t of micStreamRef.current.getTracks()) t.stop();
          micStreamRef.current = null;
        }
        const blob = new Blob(chunks, { type: "audio/webm" });
        if (!heardSpeech || blob.size < 450) {
          if (!manualMicStopRef.current && prefsRef.current.continuousListening) {
            setTimeout(() => {
              if (prefsRef.current.continuousListening && !manualMicStopRef.current) {
                startMicCapture();
              }
            }, 250);
            return;
          }
          api.setState("idle", "");
          return;
        }
        const b64 = await blobToBase64(blob);
        await api.submitVoiceAudio(b64, "audio/webm");
      };

      rec.start(150);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Microphone unavailable";
      api.setState("error", msg.slice(0, 48));
    }
  };

  useEffect(() => {
    const api = window.companionAPI;
    if (!api) return;
    api.getState().then((st) => {
      setComp(st);
      if (st.prefs) {
        prefsRef.current = st.prefs;
        setPrefs(st.prefs);
      }
    }).catch(() => {});
    api.getPrefs().then((p) => {
      prefsRef.current = p;
      setPrefs(p);
    }).catch(() => {});
    const offState = api.onStateChange((st) => {
      setComp(st);
      if (st.prefs) {
        prefsRef.current = st.prefs;
        setPrefs(st.prefs);
      }
    });
    const offPrefs = api.onPrefsChange((p) => {
      prefsRef.current = p;
      setPrefs(p);
    });
    const offCursor = api.onCursorPos(setCursorPos);
    const offStopAudio = api.onStopAudio(stopAudioPlayback);

    const offMic = api.onMicCommand((cmd) => {
      if (cmd === "start") {
        manualMicStopRef.current = false;
        startMicCapture();
      } else {
        manualMicStopRef.current = true;
        stopMicCapture();
      }
    });

    const playSpeechSynthesisFallback = (spokenText: string) => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        try {
          window.speechSynthesis.cancel();
          const utter = new SpeechSynthesisUtterance(spokenText);
          utter.rate = 1.02;
          utter.pitch = 1.04;
          const voices = window.speechSynthesis.getVoices();
          const pick =
            voices.find((v) => /en-IN|en-US/i.test(v.lang) && /natural|ava|aria|neerja|zira/i.test(v.name)) ||
            voices.find((v) => /^en/i.test(v.lang));
          if (pick) utter.voice = pick;
          utter.onstart = () => {
            speakAnimTimerRef.current = window.setInterval(
              () => setSpeechLevel(0.28 + Math.random() * 0.68),
              85,
            );
          };
          const done = () => {
            if (speakAnimTimerRef.current) {
              clearInterval(speakAnimTimerRef.current);
              speakAnimTimerRef.current = null;
            }
            setSpeechLevel(0);
            api.notifySpeechFinished();
          };
          utter.onend = done;
          utter.onerror = done;
          window.speechSynthesis.speak(utter);
          return;
        } catch {
          // ignore
        }
      }
      api.notifySpeechFinished();
    };

    const offPlayAudio = api.onPlayAudio((payload: AudioPlayPayload) => {
      stopAudioPlayback();
      const token = speechTokenRef.current;

      if (!payload.fallback && payload.audioBase64) {
        try {
          const audio = new Audio(`data:${payload.mimeType || "audio/mpeg"};base64,${payload.audioBase64}`);
          audio.volume = 1.0;
          audio.muted = false;
          audioElRef.current = audio;

          let phase = 0;
          let settled = false;
          const finish = () => {
            if (settled || speechTokenRef.current !== token) return;
            settled = true;
            stopAudioPlayback();
            api.notifySpeechFinished();
          };
          const handleFailure = () => {
            if (settled || speechTokenRef.current !== token) return;
            settled = true;
            stopAudioPlayback();
            playSpeechSynthesisFallback(payload.text);
          };
          audio.onended = finish;
          audio.onerror = handleFailure;
          audio
            .play()
            .then(() => {
              if (settled || speechTokenRef.current !== token) return;
              speakAnimTimerRef.current = window.setInterval(() => {
                if (!audioElRef.current || audioElRef.current.paused) return;
                phase += 0.6;
                setSpeechLevel(0.32 + Math.abs(Math.sin(phase)) * 0.62);
              }, 70);
            })
            .catch(handleFailure);
          return;
        } catch {
          // fall through to Web Speech API
        }
      }

      playSpeechSynthesisFallback(payload.text);
    });

    return () => {
      offState();
      offPrefs();
      offCursor();
      offStopAudio();
      offMic();
      offPlayAudio();
      stopAudioPlayback();
      stopMicCapture();
    };
  }, []);

  // Pause continuous idle float after 15s inactivity in ALL modes; sleep after 60s in Eco Mode
  useEffect(() => {
    if (!prefs.companionVisible || comp.animState !== "idle" || quickTypeOpen || isHovered) {
      setIsIdleSettled(false);
      setIsIdleThrottled(false);
      return;
    }
    const settleTimer = window.setTimeout(() => {
      setIsIdleSettled(true);
    }, 15000);
    const ecoTimer = prefs.ecoMode
      ? window.setTimeout(() => {
          setIsIdleThrottled(true);
        }, 60000)
      : null;
    return () => {
      clearTimeout(settleTimer);
      if (ecoTimer) clearTimeout(ecoTimer);
    };
  }, [prefs.ecoMode, prefs.companionVisible, comp.animState, quickTypeOpen, isHovered]);

  // Smart click-through + Drag-to-move window handlers
  useEffect(() => {
    const api = window.companionAPI;
    if (!api) return;

    const updateHit = (clientX: number, clientY: number) => {
      if (dragStateRef.current.active) return;
      const stack = document.elementsFromPoint(clientX, clientY);
      const hitInteractive = stack.some((el) => el instanceof HTMLElement && el.dataset.interactive === "true");
      if (hitInteractive !== interactiveRef.current) {
        interactiveRef.current = hitInteractive;
        setIsHovered(hitInteractive);
        api.setIgnoreMouseEvents(!hitInteractive);
      }
    };

    const onMove = (e: PointerEvent) => {
      const ds = dragStateRef.current;
      if (ds.active) {
        const totalDist = Math.hypot(e.screenX - ds.startScreenX, e.screenY - ds.startScreenY);
        if (totalDist > 5) ds.moved = true;
        if (ds.moved) {
          const dx = e.screenX - ds.lastScreenX;
          const dy = e.screenY - ds.lastScreenY;
          if (dx !== 0 || dy !== 0) {
            api.moveOverlayBy(dx, dy);
            ds.lastScreenX = e.screenX;
            ds.lastScreenY = e.screenY;
          }
        }
        return;
      }
      updateHit(e.clientX, e.clientY);
    };

    const onUp = () => {
      if (dragStateRef.current.active) {
        dragStateRef.current.active = false;
      }
    };

    const onLeave = () => {
      if (!dragStateRef.current.active && interactiveRef.current) {
        interactiveRef.current = false;
        setIsHovered(false);
        api.setIgnoreMouseEvents(true);
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        api.pauseAgentTask().catch(() => {});
      }
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    document.documentElement.addEventListener("mouseleave", onLeave);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      document.documentElement.removeEventListener("mouseleave", onLeave);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, []);

  const handleRobotPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    dragStateRef.current = {
      active: true,
      moved: false,
      startScreenX: e.screenX,
      startScreenY: e.screenY,
      lastScreenX: e.screenX,
      lastScreenY: e.screenY,
    };
    window.companionAPI?.setIgnoreMouseEvents(false);
  };

  const handleRobotClick = () => {
    if (dragStateRef.current.moved) {
      dragStateRef.current.moved = false;
      return;
    }
    const api = window.companionAPI;
    if (!api) return;
    if (comp.agentRunning && !comp.agentPaused) {
      api.pauseAgentTask();
      return;
    }
    api.toggleListening();
  };

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const txt = quickText.trim();
    if (!txt) {
      setQuickTypeOpen(false);
      return;
    }
    setQuickTypeOpen(false);
    setQuickText("");
    await window.companionAPI?.agentRunCommand(txt, "text");
  };

  const { isDark } = useResolvedTheme(prefs);

  const showPill =
    quickTypeOpen ||
    comp.animState !== "idle" ||
    comp.agentPaused ||
    Boolean(comp.pendingConfirmLabel) ||
    Boolean(comp.pendingQuestion) ||
    Boolean(comp.statusText);

  if (!prefs.companionVisible) {
    return <div className="w-full h-full bg-transparent pointer-events-none" />;
  }

  const pillWidthClass =
    prefs.sizePreset === "mini"
      ? "w-[114px]"
      : prefs.sizePreset === "large"
        ? "w-[186px]"
        : "w-[152px]";

  const computedOpacity =
    comp.animState === "idle" && !showPill && !isHovered
      ? prefs.idleOpacity
      : 1;

  return (
    <div
      style={{
        width: "100%",
        height: "100%",
        opacity: computedOpacity,
      }}
      className="flex flex-col items-center justify-end pb-1.5 bg-transparent transition-opacity duration-200 overflow-visible"
    >
      <div
        className="flex items-center justify-center mb-0.5"
        onContextMenu={(e) => {
          e.preventDefault();
          setQuickTypeOpen((v) => !v);
        }}
      >
        <CompanionAvatar
          characterId={prefs.characterId}
          state={comp.animState}
          prefs={prefs}
          cursorPos={prefs.cursorTracking && !prefs.ecoMode ? cursorPos : { x: 0, y: 0 }}
          speechLevel={speechLevel}
          paused={comp.agentPaused}
          sizeMode="overlay"
          isIdleThrottled={isIdleThrottled}
          isIdleSettled={isIdleSettled}
          onPointerDown={handleRobotPointerDown}
          onClick={handleRobotClick}
          onDoubleClick={() => {
            window.companionAPI?.openSettings(false);
          }}
        />
      </div>

      {showPill && (
        <div
          data-interactive="true"
          className={`${pillWidthClass} px-2.5 py-1.5 rounded-full border shadow-md flex items-center justify-center gap-1.5 transition-colors duration-200 ${
            comp.animState === "error"
              ? isDark
                ? "bg-[#271417]/95 border-red-400/50 text-red-100"
                : "bg-red-50/95 border-red-300 text-red-800"
              : comp.animState === "success"
                ? isDark
                  ? "bg-[#11241E]/95 border-emerald-400/45 text-emerald-100"
                  : "bg-emerald-50/95 border-emerald-300 text-emerald-800"
                : comp.pendingConfirmLabel || comp.pendingQuestion
                  ? isDark
                    ? "bg-[#281E10]/95 border-amber-400/60 text-amber-100"
                    : "bg-amber-50/95 border-amber-300 text-amber-900"
                  : isDark
                    ? "bg-[#17191E]/82 border-white/20 text-slate-100 shadow-[0_10px_28px_rgba(0,0,0,0.45),inset_0_1px_0_rgba(255,255,255,0.18)]"
                    : "bg-white/80 border-white/85 text-slate-800 shadow-[0_10px_28px_rgba(15,23,42,0.14),inset_0_1px_0_rgba(255,255,255,0.95)]"
          }`}
        >
          {quickTypeOpen ? (
            <form onSubmit={handleQuickSubmit} className="flex items-center gap-1 w-full">
              <input
                type="text"
                autoFocus
                value={quickText}
                onChange={(e) => setQuickText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setQuickTypeOpen(false);
                }}
                placeholder="Type command..."
                className={`w-full bg-transparent text-[10.5px] focus:outline-none ${
                  isDark ? "text-white placeholder:text-slate-400" : "text-slate-900 placeholder:text-slate-500"
                }`}
              />
              <button
                type="submit"
                className="p-1 rounded-full bg-[#FF9B32] text-[#17191E] shrink-0"
                title="Run command"
              >
                <Send className="w-2.5 h-2.5" />
              </button>
            </form>
          ) : comp.pendingConfirmLabel ? (
            <div className="flex items-center justify-between w-full gap-1 text-[9.5px]">
              <ShieldAlert className="w-2.5 h-2.5 text-amber-400 shrink-0" />
              <span className="truncate font-semibold">{comp.pendingConfirmLabel}</span>
              <button
                onClick={() => window.companionAPI?.agentConfirmAction(true)}
                className="px-1.5 py-0.5 rounded-full bg-emerald-500 text-slate-950 font-bold shrink-0"
              >
                Confirm
              </button>
              <button
                onClick={() => window.companionAPI?.agentConfirmAction(false)}
                className="px-1.5 py-0.5 rounded-full bg-white/15 text-white font-semibold shrink-0"
              >
                Cancel
              </button>
            </div>
          ) : comp.pendingQuestion ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const ans = askReplyText.trim();
                if (!ans) return;
                setAskReplyText("");
                await window.companionAPI?.agentReplyToQuestion(ans, false);
              }}
              className="flex flex-col gap-1 w-full"
            >
              <div className="flex items-center justify-between gap-1 text-[9px] font-semibold text-amber-300">
                <span className="truncate">{comp.pendingQuestion}</span>
                <button
                  type="button"
                  onClick={() => {
                    setAskReplyText("");
                    void window.companionAPI?.agentReplyToQuestion("", true);
                  }}
                  className="p-0.5 rounded-full hover:bg-white/15 text-slate-300 shrink-0"
                  title="Cancel"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
              <div className="flex items-center gap-1 w-full">
                <input
                  type="text"
                  autoFocus
                  value={askReplyText}
                  onChange={(e) => setAskReplyText(e.target.value)}
                  placeholder="Type reply..."
                  className={`w-full bg-transparent text-[10px] focus:outline-none ${
                    isDark ? "text-white placeholder:text-slate-400" : "text-slate-900 placeholder:text-slate-500"
                  }`}
                />
                <button
                  type="submit"
                  className="px-1.5 py-0.5 rounded-full bg-[#FF9B32] text-[#17191E] text-[9px] font-bold shrink-0"
                >
                  Send
                </button>
              </div>
            </form>
          ) : comp.agentPaused ? (
            <div className="flex items-center justify-between w-full gap-1 text-[9.5px] font-medium">
              <span className="truncate text-amber-300">Paused (Esc)</span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => window.companionAPI?.resumeAgentTask()}
                  className="p-0.5 rounded-full bg-amber-500/20 hover:bg-amber-500/40 text-amber-300"
                  title="Resume"
                >
                  <Play className="w-2.5 h-2.5" />
                </button>
                <button
                  onClick={() => window.companionAPI?.returnAgentToCorner()}
                  className="p-0.5 rounded-full bg-white/10 hover:bg-white/20 text-slate-200"
                  title="Return to corner"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              </div>
            </div>
          ) : comp.animState === "listening" ? (
            <>
              <div className="flex items-center gap-[2px] h-3 shrink-0">
                {micBars.map((lvl, i) => (
                  <span
                    key={i}
                    className="w-[2px] rounded-full bg-[#FF9B32] transition-all duration-75"
                    style={{ height: `${Math.round(4 + lvl * 8)}px` }}
                  />
                ))}
              </div>
              <span className="text-[10px] font-medium truncate">
                {comp.statusText || "Listening..."}
              </span>
            </>
          ) : comp.animState === "error" ? (
            <div className="flex items-center justify-between w-full gap-1 text-[9.5px]">
              <span className="truncate">{comp.statusText || "Retry?"}</span>
              <button
                onClick={() => window.companionAPI?.setState("idle", "")}
                className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-red-500/30 hover:bg-red-500/50 text-red-100 font-semibold"
              >
                <RotateCcw className="w-2.5 h-2.5" />
                Retry
              </button>
            </div>
          ) : comp.animState === "success" ? (
            <>
              <Check className="w-3 h-3 text-emerald-400 shrink-0" />
              <span className="text-[10px] font-medium truncate">
                {comp.statusText || "Done!"}
              </span>
            </>
          ) : comp.animState === "working" ? (
            <>
              <Sparkles className="w-2.5 h-2.5 text-[#FF9B32] animate-spin shrink-0" />
              <span className="text-[10px] font-medium truncate">
                {comp.statusText || "Working..."}
              </span>
              {comp.agentRunning && (
                <button
                  onClick={() => window.companionAPI?.pauseAgentTask()}
                  className="ml-auto p-0.5 rounded-full bg-white/10 hover:bg-white/20 text-slate-200 shrink-0"
                  title="Pause (Esc)"
                >
                  <Pause className="w-2.5 h-2.5" />
                </button>
              )}
            </>
          ) : (
            <>
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  comp.animState === "sleeping" ? "bg-slate-400" : "bg-[#FF9B32] animate-pulse"
                }`}
              />
              <span className="text-[10px] font-medium truncate">
                {comp.statusText ||
                  (comp.animState === "thinking"
                    ? "Thinking..."
                    : comp.animState === "speaking"
                      ? "Speaking..."
                      : comp.animState === "sleeping"
                        ? "Sleeping"
                        : "Idle")}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
};
