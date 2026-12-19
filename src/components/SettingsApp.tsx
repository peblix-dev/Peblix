import React, { useEffect, useState } from "react";
import {
  Activity,
  AlertTriangle,
  Bot,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Cog,
  Compass,
  Cpu,
  Eye,
  EyeOff,
  FileText,
  FlaskConical,
  Globe,
  Layers,
  Leaf,
  Loader2,
  MessageSquare,
  Mic,
  Minus,
  Monitor,
  Moon,
  Palette,
  Pause,
  RotateCcw,
  Save,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smile,
  Sparkles,
  Square,
  Sun,
  Terminal,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type {
  AgentTraceEntry,
  AiProviderKind,
  AnimState,
  CompanionPrefs,
  CompanionState,
  SizePresetId,
  UiThemeMode,
} from "../types/companion";
import { useResolvedTheme } from "../hooks/useResolvedTheme";
import {
  CHARACTER_CATALOG,
  CompanionAvatar,
  DEFAULT_PREFS,
  EYE_ACCENTS,
  SHELL_THEMES,
  SIZE_DIMENSIONS,
} from "./characters";

type NavView = "command" | "studio" | "lab" | "settings";

interface StateMeta {
  id: AnimState;
  short: string;
  label: string;
  sampleText: string;
  accentDark: string;
  accentLight: string;
  icon: React.FC<{ className?: string }>;
}

const ALL_STATES: StateMeta[] = [
  { id: "idle", short: "Idle", label: "Idle", sampleText: "", accentDark: "text-amber-300", accentLight: "text-amber-600", icon: Smile },
  { id: "listening", short: "Listen", label: "Listening", sampleText: "Listening...", accentDark: "text-[#FF9B32]", accentLight: "text-orange-600", icon: Mic },
  { id: "thinking", short: "Think", label: "Thinking", sampleText: "Thinking...", accentDark: "text-indigo-300", accentLight: "text-indigo-600", icon: Brain },
  { id: "working", short: "Work", label: "Working", sampleText: "Running OS action...", accentDark: "text-sky-300", accentLight: "text-sky-600", icon: Cog },
  { id: "speaking", short: "Speak", label: "Speaking", sampleText: "Hi! Everything is ready.", accentDark: "text-amber-200", accentLight: "text-amber-600", icon: Volume2 },
  { id: "success", short: "Done", label: "Success", sampleText: "Task complete!", accentDark: "text-emerald-300", accentLight: "text-emerald-600", icon: CheckCircle2 },
  { id: "error", short: "Error", label: "Error", sampleText: "Timeout — Retry?", accentDark: "text-rose-300", accentLight: "text-rose-600", icon: AlertTriangle },
  { id: "sleeping", short: "Sleep", label: "Sleeping", sampleText: "Low-power sleep", accentDark: "text-slate-400", accentLight: "text-slate-500", icon: Moon },
];

const SMART_CHIPS = [
  {
    label: "Launch Notepad & Draft Note",
    prompt: "Open Notepad and type 3 bullet points for a product launch",
    icon: FileText,
    colorDark: "text-sky-300",
    colorLight: "text-sky-600",
  },
  {
    label: "Read & Summarize Screen",
    prompt: "Summarize what is currently open on my screen",
    icon: Monitor,
    colorDark: "text-[#FF9B32]",
    colorLight: "text-amber-600",
  },
  {
    label: "Open Chrome Form",
    prompt: "Open https://httpbin.org/forms/post in Chrome",
    icon: Globe,
    colorDark: "text-emerald-300",
    colorLight: "text-emerald-600",
  },
  {
    label: "Check Active Window",
    prompt: "What window am I currently focused on?",
    icon: Compass,
    colorDark: "text-indigo-300",
    colorLight: "text-indigo-600",
  },
];

const INITIAL_STATE: CompanionState = {
  animState: "idle",
  mode: "agent",
  statusText: "",
  agentRunning: false,
  agentPaused: false,
  agentStepIndex: 0,
  pendingConfirmLabel: "",
  agentTraces: [],
  sidecar: { status: "offline", capabilities: [], lastError: "", pid: null, url: "http://127.0.0.1:8765" },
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
  license: { unlocked: true, licenseKey: "", tier: "Free & Open", source: "free-open", validatedAt: null },
};

function SyntaxJson({ data, isDark }: { data: Record<string, unknown>; isDark: boolean }) {
  const entries = Object.entries(data).filter(([, v]) => v !== "" && v !== null && v !== undefined);
  return (
    <div
      className={`font-mono-code text-[10.5px] leading-relaxed border rounded-lg px-2.5 py-1.5 overflow-x-auto ${
        isDark ? "bg-[#05080D]/90 border-white/[0.06]" : "bg-slate-50 border-slate-200"
      }`}
    >
      <span className="text-slate-500">{"{"}</span>
      {entries.map(([k, v], i) => (
        <span key={k} className="inline">
          {" "}
          <span className={isDark ? "text-sky-300" : "text-sky-700"}>"{k}"</span>
          <span className="text-slate-500">: </span>
          <span
            className={
              typeof v === "boolean"
                ? isDark
                  ? "text-amber-300"
                  : "text-amber-700"
                : isDark
                  ? "text-emerald-300"
                  : "text-emerald-700"
            }
          >
            {JSON.stringify(v)}
          </span>
          {i < entries.length - 1 ? <span className="text-slate-500">,</span> : " "}
        </span>
      ))}
      <span className="text-slate-500">{"}"}</span>
    </div>
  );
}

interface SwitchCardProps {
  title: string;
  subtitle: string;
  enabled: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  accent?: "amber" | "emerald" | "sky";
  isDark: boolean;
}

const SwitchCard: React.FC<SwitchCardProps> = ({
  title,
  subtitle,
  enabled,
  onClick,
  icon,
  accent = "amber",
  isDark,
}) => {
  const activeBorder =
    accent === "emerald"
      ? isDark
        ? "bg-emerald-500/14 border-emerald-400/45 shadow-[0_8px_22px_rgba(16,185,129,0.12),inset_0_1px_0_rgba(255,255,255,0.14)]"
        : "bg-emerald-400/12 border-emerald-400/55 shadow-[0_8px_22px_rgba(16,185,129,0.10),inset_0_1px_0_rgba(255,255,255,0.92)]"
      : accent === "sky"
        ? isDark
          ? "bg-sky-500/14 border-sky-400/45 shadow-[0_8px_22px_rgba(56,189,248,0.12),inset_0_1px_0_rgba(255,255,255,0.14)]"
          : "bg-sky-400/12 border-sky-400/55 shadow-[0_8px_22px_rgba(56,189,248,0.10),inset_0_1px_0_rgba(255,255,255,0.92)]"
        : isDark
          ? "bg-[#FF9B32]/14 border-[#FF9B32]/45 shadow-[0_8px_22px_rgba(255,155,50,0.12),inset_0_1px_0_rgba(255,255,255,0.14)]"
          : "bg-[#FF9B32]/12 border-[#FF9B32]/55 shadow-[0_8px_22px_rgba(255,155,50,0.10),inset_0_1px_0_rgba(255,255,255,0.92)]";

  const knobTrack = enabled
    ? accent === "emerald"
      ? "bg-emerald-500 justify-end shadow-[inset_0_1px_2px_rgba(0,0,0,0.2)]"
      : accent === "sky"
        ? "bg-sky-500 justify-end shadow-[inset_0_1px_2px_rgba(0,0,0,0.2)]"
        : "bg-[#FF9B32] justify-end shadow-[inset_0_1px_2px_rgba(0,0,0,0.2)]"
    : isDark
      ? "bg-white/15 justify-start"
      : "bg-slate-400/40 justify-start";

  return (
    <button
      type="button"
      onClick={onClick}
      className={`p-3.5 rounded-2xl border backdrop-blur-xl text-left transition-all duration-200 hover:-translate-y-[1px] active:scale-[0.98] flex items-center justify-between gap-2.5 ${
        enabled
          ? activeBorder
          : isDark
            ? "bg-white/[0.04] border-white/[0.09] hover:bg-white/[0.08]"
            : "bg-white/50 border-white/80 hover:bg-white/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
      }`}
    >
      <div className="min-w-0">
        <div className={`text-xs font-bold flex items-center gap-1.5 ${isDark ? "text-white" : "text-slate-900"}`}>
          {icon}
          <span className="truncate">{title}</span>
        </div>
        <div className={`text-[10.5px] mt-0.5 truncate ${isDark ? "text-slate-400" : "text-slate-500"}`}>
          {subtitle}
        </div>
      </div>
      <span className={`w-9 h-5 rounded-full p-0.5 flex items-center shrink-0 transition ${knobTrack}`}>
        <span className="w-4 h-4 rounded-full bg-white shadow" />
      </span>
    </button>
  );
};

export const SettingsApp: React.FC = () => {
  const [comp, setComp] = useState<CompanionState>(INITIAL_STATE);
  const [prefs, setPrefs] = useState<CompanionPrefs>(DEFAULT_PREFS);
  const [nav, setNav] = useState<NavView>("command");

  const [cmdInput, setCmdInput] = useState("");
  const [feedback, setFeedback] = useState("");
  const [memoryTurnCount, setMemoryTurnCount] = useState(0);
  const [autostart, setAutostartState] = useState(false);
  const [expandedJson, setExpandedJson] = useState<Record<string, boolean>>({});

  // AI Provider & Key state
  const [provider, setProvider] = useState<AiProviderKind>("gemini");
  const [geminiModel, setGeminiModel] = useState("gemini-2.5-flash");
  const [openaiModel, setOpenaiModel] = useState("gpt-4o-mini");
  const [ollamaModel, setOllamaModel] = useState("llama3.2-vision");
  const [ollamaUrl, setOllamaUrl] = useState("http://localhost:11434");
  const [geminiKeyInput, setGeminiKeyInput] = useState("");
  const [openaiKeyInput, setOpenaiKeyInput] = useState("");
  const [showKeyText, setShowKeyText] = useState(false);
  const [ttsVoice, setTtsVoice] = useState("auto");
  const [aiStatusMsg, setAiStatusMsg] = useState("");
  const [aiTesting, setAiTesting] = useState(false);

  const { isDark, resolvedTheme, osTheme } = useResolvedTheme(prefs);

  useEffect(() => {
    const api = window.companionAPI;
    if (!api) return;
    api
      .getState()
      .then((s) => {
        setComp(s);
        if (s.prefs) setPrefs(s.prefs);
        setProvider(s.ai.provider);
        setGeminiModel(s.ai.models.gemini);
        setOpenaiModel(s.ai.models.openai);
        setOllamaModel(s.ai.models.ollama);
        setOllamaUrl(s.ai.ollamaBaseUrl);
        setTtsVoice(s.ai.ttsVoice || "auto");
      })
      .catch(() => {});
    api.getPrefs().then(setPrefs).catch(() => {});
    api.getAgentMemory().then((m) => setMemoryTurnCount(m.turnCount || 0)).catch(() => {});
    api.getAutostart?.().then(setAutostartState).catch(() => {});

    const offState = api.onStateChange((s) => {
      setComp(s);
      if (s.prefs) setPrefs(s.prefs);
      api.getAgentMemory().then((m) => setMemoryTurnCount(m.turnCount || 0)).catch(() => {});
    });
    const offPrefs = api.onPrefsChange(setPrefs);
    return () => {
      offState();
      offPrefs();
    };
  }, []);

  const patchPrefs = async (patch: Partial<CompanionPrefs>) => {
    setPrefs((prev) => ({ ...prev, ...patch }));
    const saved = await window.companionAPI?.updatePrefs(patch);
    if (saved) setPrefs(saved);
  };

  const triggerStatePreview = (s: StateMeta) => {
    if (s.id === "speaking" && prefs.voiceEnabled) {
      window.companionAPI?.testVoice(s.sampleText || "Hi! Everything is ready.");
      return;
    }
    window.companionAPI?.setState(s.id, s.sampleText);
  };

  const selectMode = async (mode: "companion" | "agent") => {
    const api = window.companionAPI;
    if (!api) return;
    await api.setMode(mode);
  };

  const executeNaturalCommand = async (raw: string) => {
    const api = window.companionAPI;
    const txt = raw.trim();
    if (!api || !txt) return;
    setCmdInput("");
    const res = await api.agentRunCommand(txt, "text");
    setFeedback(res.reply || res.error || (res.aborted ? "Paused! You've got control." : "Completed."));
  };

  const handleCommandSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeNaturalCommand(cmdInput);
  };

  const buildAiPatch = () => ({
    provider,
    models: { gemini: geminiModel.trim(), openai: openaiModel.trim(), ollama: ollamaModel.trim() },
    ollamaBaseUrl: ollamaUrl.trim(),
    ttsVoice,
    ...(geminiKeyInput.trim() ? { geminiApiKey: geminiKeyInput.trim() } : {}),
    ...(openaiKeyInput.trim() ? { openaiApiKey: openaiKeyInput.trim() } : {}),
  });

  const handleSaveAi = async (e: React.FormEvent) => {
    e.preventDefault();
    const api = window.companionAPI;
    if (!api) return;
    const saved = await api.saveAiConfig(buildAiPatch());
    setGeminiKeyInput("");
    setOpenaiKeyInput("");
    setComp((prev) => ({ ...prev, ai: saved }));
    setAiStatusMsg(
      `Saved securely${saved.safeStorageEncrypted ? " (Windows DPAPI safeStorage)" : ""}. Active: ${saved.provider}`,
    );
  };

  const handleClearApiKey = async (target: "gemini" | "openai") => {
    const api = window.companionAPI;
    if (!api) return;
    const saved = await api.saveAiConfig(target === "gemini" ? { clearGeminiKey: true } : { clearOpenaiKey: true });
    if (target === "gemini") setGeminiKeyInput("");
    else setOpenaiKeyInput("");
    setComp((prev) => ({ ...prev, ai: saved }));
    setAiStatusMsg(`${target === "gemini" ? "Gemini" : "OpenAI"} API key cleared.`);
  };

  const handleTestAi = async () => {
    const api = window.companionAPI;
    if (!api) return;
    setAiTesting(true);
    setAiStatusMsg("Testing provider connection...");
    try {
      const res = await api.testAiConnection(buildAiPatch());
      setAiStatusMsg(res.ok ? `OK: ${res.message}` : `Failed: ${res.message}`);
    } catch (err) {
      setAiStatusMsg(`Failed: ${err instanceof Error ? err.message : "Error"}`);
    } finally {
      setAiTesting(false);
    }
  };

  const traces: AgentTraceEntry[] = comp.agentTraces || [];
  const activeRun = traces[0]?.status === "running" || comp.agentRunning;

  // Apple Liquid Glass semantic theme styles for Light & Dark modes
  const cardCls = isDark
    ? "apple-glass-dark"
    : "apple-glass-light";

  const subSurfaceCls = isDark
    ? "bg-white/[0.045] backdrop-blur-xl border border-white/[0.09] shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]"
    : "bg-white/50 backdrop-blur-xl border border-white/80 shadow-[0_4px_14px_rgba(15,23,42,0.03),inset_0_1px_0_rgba(255,255,255,0.95)]";

  const inputCls = isDark
    ? "bg-black/35 backdrop-blur-xl border-white/[0.12] text-white placeholder:text-slate-500"
    : "bg-white/70 backdrop-blur-xl border-white/90 text-slate-900 placeholder:text-slate-400 shadow-[inset_0_1px_2px_rgba(15,23,42,0.04)]";

  const headingText = isDark ? "text-white" : "text-slate-900";
  const bodyText = isDark ? "text-slate-300" : "text-slate-600";
  const mutedText = isDark ? "text-slate-400" : "text-slate-500";

  const navItems: { id: NavView; label: string; icon: React.FC<{ className?: string }> }[] = [
    { id: "command", label: "Command Center", icon: Terminal },
    { id: "studio", label: "Companion Studio", icon: Layers },
    { id: "lab", label: "Automation Lab", icon: FlaskConical },
    { id: "settings", label: "Settings", icon: Cog },
  ];

  return (
    <div
      className={`relative h-full w-full flex flex-col border overflow-hidden select-none transition-colors duration-300 ${
        isDark ? "text-slate-100 border-white/[0.1]" : "text-slate-900 border-white/80"
      }`}
      style={{
        background: isDark
          ? "linear-gradient(135deg, #050912 0%, #071524 50%, #0A2033 100%)"
          : "linear-gradient(135deg, #EDF4FC 0%, #F4F7FB 48%, #FBF4EE 100%)",
      }}
    >
      {/* Ambient Apple Glassmorphism Mesh Orbs (refract softly through translucent glass cards) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="absolute -top-24 -left-20 w-[420px] h-[420px] rounded-full blur-[95px]"
          style={{
            background: isDark
              ? "radial-gradient(circle, rgba(14,165,233,0.22) 0%, transparent 70%)"
              : "radial-gradient(circle, rgba(56,189,248,0.28) 0%, transparent 70%)",
          }}
        />
        <div
          className="absolute -top-16 right-8 w-[360px] h-[360px] rounded-full blur-[95px]"
          style={{
            background: isDark
              ? "radial-gradient(circle, rgba(255,155,50,0.16) 0%, transparent 70%)"
              : "radial-gradient(circle, rgba(255,155,50,0.22) 0%, transparent 70%)",
          }}
        />
        <div
          className="absolute -bottom-28 left-1/3 w-[440px] h-[440px] rounded-full blur-[105px]"
          style={{
            background: isDark
              ? "radial-gradient(circle, rgba(99,102,241,0.16) 0%, transparent 70%)"
              : "radial-gradient(circle, rgba(167,139,250,0.20) 0%, transparent 70%)",
          }}
        />
      </div>

      {/* Clean Single-Line Apple Frosted Titlebar */}
      <header
        data-tauri-drag-region
        className={`relative z-10 app-drag h-12 px-4 border-b backdrop-blur-2xl backdrop-saturate-[185%] flex items-center justify-between gap-3 shrink-0 whitespace-nowrap ${
          isDark
            ? "border-white/[0.09] bg-[#070D17]/65 shadow-[inset_0_-1px_0_rgba(255,255,255,0.04)]"
            : "border-white/75 bg-white/55 shadow-[0_4px_20px_rgba(15,23,42,0.035),inset_0_1px_0_rgba(255,255,255,0.9)]"
        }`}
      >
        {/* Left: Emblem + App Title + Provider & Theme Pills */}
        <div className="flex items-center gap-2.5 min-w-0 shrink-0">
          <div className="w-7 h-7 rounded-xl bg-gradient-to-b from-[#FFFFFF] to-[#D6DCE6] p-[1.5px] shadow-[0_0_14px_rgba(255,155,50,0.28)] flex items-center justify-center shrink-0">
            <div className="w-full h-full rounded-[9px] bg-[#17191E] flex items-center justify-center gap-[3px]">
              <span className="w-1.5 h-2 rounded-full bg-[#FF9B32] shadow-[0_0_6px_#FF9B32]" />
              <span className="w-1.5 h-2 rounded-full bg-[#FF9B32] shadow-[0_0_6px_#FF9B32]" />
            </div>
          </div>
          <h1 className={`text-[13px] font-bold tracking-tight ${headingText}`}>
            Peblix
          </h1>
          <span
            className={`text-[10px] font-medium px-1.5 py-0.5 rounded border ${
              isDark
                ? "bg-white/[0.04] border-white/[0.08] text-slate-400"
                : "bg-slate-100 border-slate-200 text-slate-600"
            }`}
          >
            AI Desktop Companion
          </span>
          <span className="font-mono-code px-2 py-0.5 rounded-md bg-[#FF9B32]/14 border border-[#FF9B32]/30 text-[10px] font-semibold uppercase tracking-wider text-[#FF9B32]">
            {comp.ai.provider}
          </span>
          <button
            onClick={() => setNav("settings")}
            className={`app-no-drag inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[10px] font-semibold transition ${
              isDark
                ? "bg-white/[0.04] border-white/[0.08] text-slate-300 hover:bg-white/[0.09]"
                : "bg-slate-100 border-slate-200 text-slate-700 hover:bg-slate-200"
            }`}
            title="Click to configure Auto / Light / Dark Theme"
          >
            {resolvedTheme === "dark" ? (
              <Moon className="w-2.5 h-2.5 text-sky-400" />
            ) : (
              <Sun className="w-2.5 h-2.5 text-amber-500" />
            )}
            <span>
              {prefs.uiTheme === "auto"
                ? `Auto · ${resolvedTheme === "dark" ? "Dark" : "Light"}`
                : resolvedTheme === "dark"
                  ? "Dark"
                  : "Light"}
            </span>
          </button>
        </div>

        {/* Right: Clean Non-Cramped Status Pills + Settings Shortcut + Window Controls */}
        <div className="app-no-drag flex items-center gap-2 shrink-0">
          {prefs.ecoMode && (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-emerald-500 text-[10.5px] font-semibold">
              <Leaf className="w-3 h-3" />
              Eco
            </span>
          )}

          <div
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border backdrop-blur-lg ${
              isDark
                ? "bg-white/[0.06] border-white/[0.11] shadow-[inset_0_1px_0_rgba(255,255,255,0.1)]"
                : "bg-white/70 border-white/90 shadow-[0_2px_10px_rgba(15,23,42,0.04),inset_0_1px_0_#fff]"
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                comp.sidecar?.status === "online"
                  ? "bg-[#10B981] shadow-[0_0_8px_#10B981]"
                  : comp.sidecar?.status === "starting"
                    ? "bg-[#FF9B32] animate-pulse"
                    : "bg-rose-400"
              }`}
            />
            <span className={`text-[11px] font-semibold ${isDark ? "text-slate-200" : "text-slate-700"}`}>
              Sidecar:{" "}
              {comp.sidecar?.status === "online"
                ? "Online"
                : comp.sidecar?.status === "starting"
                  ? "Starting"
                  : "Offline"}
            </span>
            <button
              onClick={() => window.companionAPI?.sidecarRestart()}
              className={`p-0.5 rounded transition active:scale-[0.95] ${
                isDark ? "hover:bg-white/10 text-slate-400 hover:text-white" : "hover:bg-slate-100 text-slate-500 hover:text-slate-900"
              }`}
              title={comp.sidecar?.lastError || "Restart Python Sidecar"}
            >
              <RotateCcw className="w-3 h-3" />
            </button>
          </div>

          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500/12 border border-emerald-400/30 text-emerald-500 text-[11px] font-semibold">
            <CheckCircle2 className="w-3 h-3" />
            Free &amp; Open
          </span>

          <button
            onClick={() => setNav("settings")}
            className={`w-7 h-7 rounded-lg flex items-center justify-center border transition active:scale-[0.95] ${
              nav === "settings"
                ? "bg-[#FF9B32]/20 border-[#FF9B32]/50 text-[#FF9B32]"
                : isDark
                  ? "border-transparent text-slate-300 hover:text-white hover:bg-white/10"
                  : "border-transparent text-slate-600 hover:text-slate-900 hover:bg-slate-200/70"
            }`}
            title="Open Settings (Theme, Voice, Modes, API Keys)"
          >
            <Cog className="w-3.5 h-3.5" />
          </button>

          <div className={`h-4 w-[1px] mx-0.5 ${isDark ? "bg-white/10" : "bg-slate-300"}`} />

          <button
            onClick={() => window.companionAPI?.windowMinimize()}
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition active:scale-[0.95] ${
              isDark ? "text-slate-400 hover:text-white hover:bg-white/10" : "text-slate-500 hover:text-slate-900 hover:bg-slate-200/70"
            }`}
            title="Minimize"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={() => window.companionAPI?.windowToggleMaximize()}
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition active:scale-[0.95] ${
              isDark ? "text-slate-400 hover:text-white hover:bg-white/10" : "text-slate-500 hover:text-slate-900 hover:bg-slate-200/70"
            }`}
            title="Maximize"
          >
            <Square className="w-3 h-3" />
          </button>
          <button
            onClick={() => window.companionAPI?.windowHide()}
            className={`w-7 h-7 rounded-lg flex items-center justify-center transition active:scale-[0.95] ${
              isDark
                ? "text-slate-400 hover:text-white hover:bg-rose-500/80"
                : "text-slate-500 hover:text-white hover:bg-rose-500"
            }`}
            title="Hide to System Tray"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* Body Shell: Left Frosted Vibrancy Sidebar + Active Workspace */}
      <div className="relative z-10 flex-1 flex min-h-0">
        <aside
          className={`w-[192px] shrink-0 border-r backdrop-blur-2xl backdrop-saturate-[180%] p-3 flex flex-col justify-between ${
            isDark
              ? "border-white/[0.08] bg-[#070D17]/50"
              : "border-white/75 bg-white/45 shadow-[inset_-1px_0_0_rgba(255,255,255,0.6)]"
          }`}
        >
          <nav className="space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = nav === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setNav(item.id)}
                  className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-2xl text-xs font-semibold transition-all duration-200 active:scale-[0.98] ${
                    active
                      ? isDark
                        ? "bg-white/[0.12] text-white border border-white/[0.18] shadow-[0_8px_20px_rgba(0,0,0,0.3),inset_0_1px_0_rgba(255,255,255,0.22)]"
                        : "bg-white/85 text-slate-900 border border-white shadow-[0_6px_18px_rgba(15,23,42,0.07),inset_0_1px_0_#ffffff]"
                      : isDark
                        ? "text-slate-400 hover:text-slate-100 hover:bg-white/[0.06] border border-transparent"
                        : "text-slate-600 hover:text-slate-900 hover:bg-white/55 border border-transparent"
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? "text-[#FF9B32]" : isDark ? "text-slate-400" : "text-slate-500"
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Compact Live Mode Summary + Hotkeys */}
          <div className="space-y-2.5">
            <div className={`rounded-xl p-3 space-y-1.5 text-[10.5px] ${subSurfaceCls}`}>
              <div className={`font-semibold uppercase tracking-wider text-[9.5px] ${mutedText}`}>
                Active Toggles
              </div>
              <div className="flex items-center justify-between">
                <span className={bodyText}>Voice</span>
                <span className={`font-mono-code font-bold ${prefs.voiceEnabled ? "text-emerald-500" : mutedText}`}>
                  {prefs.voiceEnabled ? "ON" : "OFF"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className={bodyText}>Hands-Free</span>
                <span className={`font-mono-code font-bold ${prefs.continuousListening ? "text-sky-500" : mutedText}`}>
                  {prefs.continuousListening ? "ON" : "OFF"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className={bodyText}>Companion</span>
                <span className={`font-mono-code font-bold ${prefs.companionVisible ? "text-[#FF9B32]" : mutedText}`}>
                  {prefs.companionVisible ? "ON" : "OFF"}
                </span>
              </div>
            </div>

            <div className={`rounded-xl p-3 space-y-1.5 text-[10.5px] ${subSurfaceCls}`}>
              <div className={`font-semibold uppercase tracking-wider text-[9.5px] ${mutedText}`}>
                Global Hotkeys
              </div>
              <div className={`flex items-center justify-between ${bodyText}`}>
                <span>Voice Listen</span>
                <kbd
                  className={`font-mono-code px-1.5 py-0.5 rounded border text-[10px] text-[#FF9B32] ${
                    isDark ? "bg-white/[0.07] border-white/[0.1]" : "bg-white border-slate-200"
                  }`}
                >
                  Alt+Space
                </kbd>
              </div>
              <div className={`flex items-center justify-between ${bodyText}`}>
                <span>Show / Hide</span>
                <kbd
                  className={`font-mono-code px-1.5 py-0.5 rounded border text-[10px] text-emerald-500 ${
                    isDark ? "bg-white/[0.07] border-white/[0.1]" : "bg-white border-slate-200"
                  }`}
                >
                  Alt+H
                </kbd>
              </div>
              <div className={`flex items-center justify-between ${bodyText}`}>
                <span>Abort Agent</span>
                <kbd
                  className={`font-mono-code px-1.5 py-0.5 rounded border text-[10px] text-sky-500 ${
                    isDark ? "bg-white/[0.07] border-white/[0.1]" : "bg-white border-slate-200"
                  }`}
                >
                  Esc
                </kbd>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Workspace Canvas */}
        <main className="flex-1 min-w-0 overflow-y-auto p-5">
          {/* 1. HERO COMMAND CENTER */}
          {nav === "command" && (
            <div className="h-full grid grid-cols-12 gap-4 items-stretch">
              {/* Left Column (~38%): Live Companion Stage */}
              <section className="col-span-5 flex flex-col gap-3.5">
                <div
                  className={`rounded-2xl p-4 flex flex-col items-center justify-between flex-1 relative overflow-hidden ${cardCls}`}
                  style={{
                    backgroundImage: isDark
                      ? "radial-gradient(circle at 50% 42%, rgba(255, 155, 50, 0.12), transparent 60%), radial-gradient(rgba(255, 255, 255, 0.07) 1px, transparent 1px)"
                      : "radial-gradient(circle at 50% 42%, rgba(255, 155, 50, 0.13), transparent 62%), radial-gradient(rgba(15, 23, 42, 0.08) 1px, transparent 1px)",
                    backgroundSize: "100% 100%, 18px 18px",
                  }}
                >
                  <div className="w-full flex items-center justify-between z-10">
                    <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${bodyText}`}>
                      <Activity className="w-3.5 h-3.5 text-[#FF9B32]" />
                      Live Companion Stage
                    </span>
                    <span
                      className={`font-mono-code px-2 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                        comp.animState === "working"
                          ? "bg-sky-500/15 border-sky-400/35 text-sky-500"
                          : comp.animState === "error"
                            ? "bg-rose-500/15 border-rose-400/35 text-rose-500"
                            : comp.animState === "success"
                              ? "bg-emerald-500/15 border-emerald-400/35 text-emerald-500"
                              : "bg-[#FF9B32]/15 border-[#FF9B32]/35 text-[#FF9B32]"
                      }`}
                    >
                      {comp.animState}
                    </span>
                  </div>

                  {/* Center Live Companion Character */}
                  <div className="my-2 flex flex-col items-center justify-center z-10">
                    <CompanionAvatar
                      characterId={prefs.characterId}
                      state={comp.animState}
                      prefs={prefs}
                      cursorPos={{ x: 0, y: 0 }}
                      paused={comp.agentPaused}
                      sizeMode="preview"
                      onClick={() => window.companionAPI?.toggleListening()}
                    />
                    <div
                      className={`mt-2 px-3 py-1 rounded-full border text-[11px] max-w-full truncate ${
                        isDark
                          ? "bg-[#060B11]/70 border-white/[0.08] text-slate-300"
                          : "bg-white/90 border-slate-200 text-slate-700"
                      }`}
                    >
                      {!prefs.companionVisible
                        ? "Hidden on desktop · Press Alt+H to show"
                        : comp.statusText || "Idle · Ready on bottom-right desktop"}
                    </div>
                  </div>

                  {/* Segmented Mode Switcher + 8 Quick State Pills */}
                  <div className="w-full space-y-2.5 z-10">
                    <div
                      className={`grid grid-cols-2 gap-2 p-1 rounded-2xl border backdrop-blur-lg ${
                        isDark
                          ? "bg-black/35 border-white/[0.09]"
                          : "bg-slate-900/[0.05] border-white/75 shadow-[inset_0_1px_2px_rgba(15,23,42,0.05)]"
                      }`}
                    >
                      <button
                        onClick={() => selectMode("companion")}
                        className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl text-[11px] font-bold transition-all active:scale-[0.98] ${
                          comp.mode === "companion"
                            ? isDark
                              ? "bg-gradient-to-b from-[#FFAC52]/25 to-[#FF9B32]/10 border border-[#FF9B32]/50 text-white shadow-[0_4px_12px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.2)]"
                              : "bg-white/95 border border-white text-slate-900 shadow-[0_4px_12px_rgba(15,23,42,0.08),inset_0_1px_0_#fff]"
                            : isDark
                              ? "text-slate-400 hover:text-white"
                              : "text-slate-500 hover:text-slate-900"
                        }`}
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-[#FF9B32]" />
                        <span>Companion</span>
                      </button>

                      <button
                        onClick={() => selectMode("agent")}
                        className={`flex items-center justify-center gap-1.5 py-2 px-2.5 rounded-xl text-[11px] font-bold transition-all active:scale-[0.98] ${
                          comp.mode === "agent"
                            ? isDark
                              ? "bg-gradient-to-b from-sky-400/25 to-sky-500/10 border border-sky-400/45 text-white shadow-[0_4px_12px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.2)]"
                              : "bg-white/95 border border-white text-slate-900 shadow-[0_4px_12px_rgba(15,23,42,0.08),inset_0_1px_0_#fff]"
                            : isDark
                              ? "text-slate-400 hover:text-white"
                              : "text-slate-500 hover:text-slate-900"
                        }`}
                      >
                        <Bot className="w-3.5 h-3.5 text-[#38BDF8]" />
                        <span>Agent Mode</span>
                        <ShieldCheck className="w-3 h-3 text-emerald-500" />
                      </button>
                    </div>

                    <div className="grid grid-cols-4 gap-1.5">
                      {ALL_STATES.map((s) => {
                        const Icon = s.icon;
                        const active = comp.animState === s.id;
                        return (
                          <button
                            key={s.id}
                            onClick={() => triggerStatePreview(s)}
                            className={`flex items-center justify-center gap-1 py-1.5 px-1 rounded-xl border backdrop-blur-md text-[10px] font-semibold transition-all active:scale-[0.97] ${
                              active
                                ? isDark
                                  ? "bg-[#FF9B32]/20 border-[#FF9B32]/65 text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]"
                                  : "bg-amber-400/14 border-[#FF9B32]/60 text-slate-900 shadow-[inset_0_1px_0_rgba(255,255,255,0.95)]"
                                : isDark
                                  ? "bg-white/[0.04] border-white/[0.08] text-slate-400 hover:text-white hover:bg-white/[0.08]"
                                  : "bg-white/50 border-white/80 text-slate-600 hover:text-slate-900 hover:bg-white/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
                            }`}
                            title={`Trigger ${s.label} state`}
                          >
                            <Icon className={`w-3 h-3 ${isDark ? s.accentDark : s.accentLight}`} />
                            <span>{s.short}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </section>

              {/* Right Column (~62%): AI Agent Command Hub */}
              <section className="col-span-7 flex flex-col gap-3.5 min-h-0">
                <div className={`rounded-2xl p-4 space-y-3 ${cardCls}`}>
                  <form
                    onSubmit={handleCommandSubmit}
                    className={`flex items-center gap-2 rounded-xl border focus-within:border-[#FF9B32] focus-within:shadow-[0_0_0_3px_rgba(255,155,50,0.16)] p-1.5 transition ${inputCls}`}
                  >
                    <button
                      type="button"
                      onClick={() => window.companionAPI?.toggleListening()}
                      className={`w-8 h-8 rounded-lg flex items-center justify-center transition shrink-0 active:scale-[0.95] ${
                        comp.animState === "listening"
                          ? "bg-[#FF9B32] text-[#17191E]"
                          : isDark
                            ? "bg-white/[0.06] hover:bg-white/[0.12] text-[#FF9B32]"
                            : "bg-amber-50 hover:bg-amber-100 text-amber-600"
                      }`}
                      title="Voice Input (Alt+Space)"
                    >
                      <Mic className="w-4 h-4" />
                    </button>

                    <input
                      type="text"
                      value={cmdInput}
                      onChange={(e) => setCmdInput(e.target.value)}
                      placeholder="Ask or command in English or Hinglish... (e.g. Open Camera and take a photo)"
                      className={`flex-1 bg-transparent text-xs focus:outline-none ${
                        isDark ? "text-white placeholder:text-slate-500" : "text-slate-900 placeholder:text-slate-400"
                      }`}
                    />

                    <button
                      type="submit"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-gradient-to-b from-[#FFAC52] to-[#F58516] hover:brightness-105 text-[#17191E] text-xs font-bold shadow-[inset_0_1px_0_rgba(255,255,255,0.4)] transition active:scale-[0.97] shrink-0"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Run
                    </button>
                  </form>

                  <div className="flex flex-wrap gap-1.5">
                    {SMART_CHIPS.map((chip) => {
                      const Icon = chip.icon;
                      return (
                        <button
                          key={chip.label}
                          type="button"
                          onClick={() => executeNaturalCommand(chip.prompt)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full border backdrop-blur-lg text-[11px] font-medium transition-all active:scale-[0.98] ${
                            isDark
                              ? "bg-white/[0.05] hover:bg-white/[0.11] border-white/[0.1] hover:border-white/[0.2] text-slate-200"
                              : "bg-white/55 hover:bg-white/85 border-white/85 text-slate-700 shadow-[0_2px_8px_rgba(15,23,42,0.03),inset_0_1px_0_#fff]"
                          }`}
                        >
                          <Icon className={`w-3 h-3 ${isDark ? chip.colorDark : chip.colorLight}`} />
                          <span>{chip.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live Agent Activity Timeline */}
                <div className={`rounded-2xl p-4 flex-1 min-h-0 flex flex-col ${cardCls}`}>
                  <div className="flex items-center justify-between mb-3 shrink-0">
                    <div className="flex items-center gap-2">
                      {activeRun ? (
                        <Loader2 className="w-4 h-4 text-[#38BDF8] animate-spin" />
                      ) : (
                        <Sparkles className="w-4 h-4 text-[#FF9B32]" />
                      )}
                      <h2 className={`text-xs font-bold uppercase tracking-wider ${bodyText}`}>
                        Live Agent Activity Timeline
                      </h2>
                    </div>

                    <div className="flex items-center gap-2">
                      {activeRun ? (
                        <button
                          onClick={() => window.companionAPI?.sidecarStop()}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/40 text-rose-500 text-[10.5px] font-bold transition active:scale-[0.97]"
                        >
                          <Pause className="w-3 h-3" />
                          Esc to Pause
                        </button>
                      ) : (
                        <>
                          <button
                            onClick={async () => {
                              await window.companionAPI?.clearAgentMemory();
                              setMemoryTurnCount(0);
                              setFeedback("Context memory cleared.");
                            }}
                            className={`px-2 py-0.5 rounded-full border text-[10px] font-semibold transition ${
                              isDark
                                ? "bg-white/[0.05] hover:bg-white/[0.12] border-white/[0.1] text-slate-300 hover:text-white"
                                : "bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700"
                            }`}
                            title="Clear session context history (last 8 turns)"
                          >
                            Clear Context ({memoryTurnCount})
                          </button>
                          <span className={`font-mono-code text-[10px] ${mutedText}`}>
                            {traces.length} run{traces.length === 1 ? "" : "s"}
                          </span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto space-y-3 pr-1">
                    {traces.length === 0 ? (
                      <div
                        className={`h-full flex flex-col items-center justify-center text-center py-8 px-4 border border-dashed rounded-xl ${
                          isDark ? "border-white/[0.08]" : "border-slate-300"
                        }`}
                      >
                        <Terminal className={`w-7 h-7 mb-2 ${mutedText}`} />
                        <p className={`text-xs font-semibold ${bodyText}`}>Ready for voice or text commands</p>
                        <p className={`text-[11px] mt-1 max-w-sm ${mutedText}`}>
                          Click a Smart Action Chip above, press <span className="font-mono-code text-[#FF9B32]">Alt+Space</span>, or type any task to watch the Observe → Act → Verify timeline.
                        </p>
                        {feedback && (
                          <div className={`mt-3 px-3 py-1.5 rounded-lg text-[11px] ${subSurfaceCls} ${bodyText}`}>
                            {feedback}
                          </div>
                        )}
                      </div>
                    ) : (
                      traces.slice(0, 6).map((tr) => (
                        <div key={tr.id} className={`rounded-xl p-3.5 space-y-2.5 ${subSurfaceCls}`}>
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className="w-2 h-2 rounded-full bg-[#FF9B32] shrink-0" />
                              <span className={`text-xs font-semibold truncate ${headingText}`}>{tr.command}</span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              {tr.provider && (
                                <span className={`font-mono-code text-[9.5px] ${mutedText}`}>{tr.provider}</span>
                              )}
                              <span
                                className={`font-mono-code px-2 py-0.5 rounded-full text-[9.5px] font-bold uppercase ${
                                  tr.status === "done"
                                    ? "bg-emerald-500/15 text-emerald-500 border border-emerald-400/25"
                                    : tr.status === "aborted"
                                      ? "bg-amber-500/15 text-amber-500 border border-amber-400/25"
                                      : tr.status === "error"
                                        ? "bg-rose-500/15 text-rose-500 border border-rose-400/25"
                                        : "bg-sky-500/15 text-sky-500 border border-sky-400/25"
                                }`}
                              >
                                {tr.status}
                              </span>
                            </div>
                          </div>

                          {tr.steps.length > 0 && (
                            <div
                              className={`ml-1 pl-3.5 border-l space-y-2 ${
                                isDark ? "border-white/[0.12]" : "border-slate-300"
                              }`}
                            >
                              {tr.steps.map((st, idx) => {
                                const stepKey = `${tr.id}_${idx}`;
                                const openJson = Boolean(expandedJson[stepKey]);
                                const respStatus = String(st.status || st.response?.status || "done");
                                const phaseLabel = String(st.phase || st.call?.target || st.call?.name || "act").toUpperCase();
                                const phaseBadgeStyle =
                                  phaseLabel === "OBSERVE"
                                    ? "bg-indigo-500/15 text-indigo-500 border-indigo-400/30"
                                    : phaseLabel === "VERIFY"
                                      ? respStatus === "retry"
                                        ? "bg-amber-500/18 text-amber-500 border-amber-400/40"
                                        : "bg-emerald-500/15 text-emerald-500 border-emerald-400/30"
                                      : "bg-sky-500/15 text-sky-500 border-sky-400/30";
                                return (
                                  <div key={idx} className="space-y-1">
                                    <div className="flex items-center justify-between gap-2 text-[11px]">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedJson((prev) => ({ ...prev, [stepKey]: !prev[stepKey] }))
                                        }
                                        className={`inline-flex items-center gap-1.5 font-medium min-w-0 ${
                                          isDark ? "text-slate-200 hover:text-white" : "text-slate-700 hover:text-slate-950"
                                        }`}
                                      >
                                        {openJson ? (
                                          <ChevronDown className="w-3 h-3 shrink-0" />
                                        ) : (
                                          <ChevronRight className="w-3 h-3 shrink-0" />
                                        )}
                                        <span className={`font-mono-code px-1.5 py-0.5 rounded border text-[9px] font-bold shrink-0 ${phaseBadgeStyle}`}>
                                          {phaseLabel}
                                        </span>
                                        <span className={`truncate ${isDark ? "text-sky-200" : "text-sky-700"}`}>
                                          {st.detail || String(st.call?.target || st.call?.action || "action")}
                                        </span>
                                      </button>
                                      <div className="flex items-center gap-1.5 shrink-0 font-mono-code text-[10px]">
                                        {typeof st.durationMs === "number" && (
                                          <span className={mutedText}>{st.durationMs}ms</span>
                                        )}
                                        <span
                                          className={
                                            respStatus === "error"
                                              ? "text-rose-500"
                                              : respStatus === "retry" || respStatus === "aborted"
                                                ? "text-amber-500"
                                                : "text-emerald-500"
                                          }
                                        >
                                          {respStatus}
                                        </span>
                                      </div>
                                    </div>
                                    {st.error && (
                                      <div className="ml-5 px-2 py-1 rounded bg-rose-500/10 border border-rose-400/25 text-[10px] text-rose-500 font-mono-code">
                                        {st.error}
                                      </div>
                                    )}
                                    {openJson && <SyntaxJson data={st.call} isDark={isDark} />}
                                  </div>
                                );
                              })}
                            </div>
                          )}

                          {tr.finalReply && (
                            <div
                              className={`ml-1 pl-3.5 border-l border-emerald-400/40 flex items-center gap-2 text-[11px] ${
                                isDark ? "text-amber-200" : "text-amber-700"
                              }`}
                            >
                              <Volume2 className="w-3.5 h-3.5 text-[#FF9B32] shrink-0" />
                              <span>{tr.finalReply}</span>
                            </div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </section>
            </div>
          )}

          {/* 2. COMPANION STUDIO VIEW */}
          {nav === "studio" && (
            <div className="max-w-5xl mx-auto space-y-4">
              <div className={`rounded-[22px] p-5 flex flex-wrap items-center justify-between gap-3 ${cardCls}`}>
                <div>
                  <h2 className={`text-base font-bold ${headingText}`}>Companion Studio</h2>
                  <p className={`text-xs mt-0.5 ${mutedText}`}>
                    Customize your floating character, ceramic shell finish, glowing accent, overlay size, and test all 8 expressions.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => window.companionAPI?.testVoice("Hey! My neural voice is active and working clearly.")}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-emerald-500/15 hover:bg-emerald-500/25 backdrop-blur-lg border border-emerald-400/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.45)] text-xs font-semibold text-emerald-600 dark:text-emerald-400 transition-all hover:-translate-y-[1px] active:scale-[0.98]"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    Test Voice
                  </button>
                  <button
                    onClick={() => window.companionAPI?.resetOverlayCorner()}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full border backdrop-blur-lg text-xs font-semibold transition-all hover:-translate-y-[1px] active:scale-[0.98] ${
                      isDark
                        ? "bg-white/[0.08] hover:bg-white/[0.14] border-white/[0.14] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.16)]"
                        : "bg-white/75 hover:bg-white/95 border-white text-slate-800 shadow-[0_4px_12px_rgba(15,23,42,0.06),inset_0_1px_0_#fff]"
                    }`}
                  >
                    <Compass className="w-3.5 h-3.5 text-sky-500" />
                    Snap to Corner
                  </button>
                  <button
                    onClick={() => window.companionAPI?.toggleListening()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-gradient-to-b from-[#FFB664] to-[#F58516] hover:brightness-105 text-[#17191E] text-xs font-bold shadow-[0_8px_20px_rgba(245,133,22,0.30),inset_0_1px_0_rgba(255,255,255,0.65)] transition-all hover:-translate-y-[1px] active:scale-[0.98]"
                  >
                    <Mic className="w-3.5 h-3.5" />
                    Test Mic (Alt+Space)
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-12 gap-4">
                {/* Character Picker */}
                <div className={`col-span-12 lg:col-span-7 rounded-[22px] p-4 space-y-3 ${cardCls}`}>
                  <div className="flex items-center justify-between">
                    <span className={`text-xs font-bold flex items-center gap-1.5 ${headingText}`}>
                      <Smile className="w-3.5 h-3.5 text-[#FF9B32]" />
                      Select Companion Character
                    </span>
                    <span className={`text-[11px] ${mutedText}`}>Swaps live on desktop</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    {CHARACTER_CATALOG.map((ch) => {
                      const active = prefs.characterId === ch.id;
                      return (
                        <button
                          key={ch.id}
                          onClick={() => patchPrefs({ characterId: ch.id })}
                          className={`p-3 rounded-2xl border backdrop-blur-lg text-center transition-all duration-200 hover:-translate-y-[1px] active:scale-[0.98] flex flex-col items-center ${
                            active
                              ? isDark
                                ? "bg-[#FF9B32]/16 border-[#FF9B32]/75 shadow-[0_10px_26px_rgba(255,155,50,0.18),inset_0_1px_0_rgba(255,255,255,0.18)]"
                                : "bg-amber-400/12 border-[#FF9B32]/65 shadow-[0_10px_24px_rgba(255,155,50,0.14),inset_0_1px_0_rgba(255,255,255,0.95)]"
                              : isDark
                                ? "bg-white/[0.04] border-white/[0.08] hover:bg-white/[0.08] hover:border-white/[0.16]"
                                : "bg-white/48 border-white/80 hover:bg-white/80 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
                          }`}
                        >
                          <div className="h-[68px] flex items-center justify-center">
                            <CompanionAvatar
                              characterId={ch.id}
                              state="idle"
                              prefs={{ ...prefs, characterId: ch.id, cursorTracking: false }}
                              sizeMode="thumbnail"
                            />
                          </div>
                          <div className={`text-xs font-bold mt-1.5 ${headingText}`}>{ch.name}</div>
                          <div className={`text-[10px] leading-tight mt-0.5 ${mutedText}`}>{ch.tagline}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Shell Finish, Eye Accent, Size & Opacity */}
                <div className={`col-span-12 lg:col-span-5 rounded-2xl p-4 space-y-4 ${cardCls}`}>
                  <div>
                    <div className={`text-[11px] font-bold flex items-center gap-1.5 mb-2 ${bodyText}`}>
                      <Palette className="w-3.5 h-3.5 text-[#FF9B32]" />
                      Shell Finish · <span className={headingText}>{SHELL_THEMES[prefs.shellTheme]?.label}</span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      {Object.values(SHELL_THEMES).map((theme) => {
                        const active = prefs.shellTheme === theme.id;
                        return (
                          <button
                            key={theme.id}
                            onClick={() => patchPrefs({ shellTheme: theme.id })}
                            title={theme.label}
                            className={`w-7 h-7 rounded-full border transition active:scale-[0.94] ${
                              active
                                ? `ring-2 ring-[#FF9B32] ring-offset-2 ${
                                    isDark ? "ring-offset-[#071622] border-white" : "ring-offset-white border-slate-800"
                                  }`
                                : isDark
                                  ? "border-white/25 hover:scale-105"
                                  : "border-slate-300 hover:scale-105"
                            }`}
                            style={{ backgroundColor: theme.swatch }}
                          />
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <div className={`text-[11px] font-bold mb-2 ${bodyText}`}>
                      Eye & Core Glow · <span className={headingText}>{EYE_ACCENTS[prefs.eyeAccent]?.label}</span>
                    </div>
                    <div className="flex items-center gap-2.5">
                      {Object.values(EYE_ACCENTS).map((acc) => {
                        const active = prefs.eyeAccent === acc.id;
                        return (
                          <button
                            key={acc.id}
                            onClick={() => patchPrefs({ eyeAccent: acc.id })}
                            title={acc.label}
                            className={`w-7 h-7 rounded-full transition active:scale-[0.94] ${
                              active
                                ? `ring-2 ${
                                    isDark ? "ring-white ring-offset-[#071622]" : "ring-slate-900 ring-offset-white"
                                  } ring-offset-2`
                                : "opacity-80 hover:opacity-100 hover:scale-105"
                            }`}
                            style={{ backgroundColor: acc.core, boxShadow: `0 0 12px ${acc.core}66` }}
                          />
                        );
                      })}
                    </div>
                  </div>

                  <div className={`grid grid-cols-1 gap-3 pt-2 border-t ${isDark ? "border-white/[0.06]" : "border-slate-200"}`}>
                    <div>
                      <div className={`text-[11px] font-bold flex items-center justify-between mb-1.5 ${bodyText}`}>
                        <span className="inline-flex items-center gap-1.5">
                          <SlidersHorizontal className="w-3.5 h-3.5 text-sky-500" />
                          Overlay Size
                        </span>
                        <span className={`font-mono-code text-[10px] ${mutedText}`}>
                          {SIZE_DIMENSIONS[prefs.sizePreset].width}×{SIZE_DIMENSIONS[prefs.sizePreset].height}px
                        </span>
                      </div>
                      <div
                        className={`grid grid-cols-3 gap-1.5 p-1 rounded-2xl border backdrop-blur-lg ${
                          isDark
                            ? "bg-black/35 border-white/[0.09]"
                            : "bg-slate-900/[0.05] border-white/75 shadow-[inset_0_1px_2px_rgba(15,23,42,0.05)]"
                        }`}
                      >
                        {(["mini", "standard", "large"] as SizePresetId[]).map((sz) => (
                          <button
                            key={sz}
                            onClick={() => patchPrefs({ sizePreset: sz })}
                            className={`py-1.5 rounded-xl text-[11px] font-semibold capitalize transition-all ${
                              prefs.sizePreset === sz
                                ? isDark
                                  ? "bg-sky-500/25 border border-sky-400/50 text-white shadow-[0_4px_12px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.2)]"
                                  : "bg-white/95 border border-white text-slate-900 shadow-[0_4px_12px_rgba(15,23,42,0.08),inset_0_1px_0_#fff]"
                                : `${mutedText} border border-transparent hover:text-slate-900 dark:hover:text-white`
                            }`}
                          >
                            {sz}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className={`text-[11px] font-bold flex items-center justify-between mb-1 ${bodyText}`}>
                        <span>Idle Opacity (auto 100% on hover)</span>
                        <span className="font-mono-code text-[#FF9B32]">{Math.round(prefs.idleOpacity * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0.4}
                        max={1.0}
                        step={0.05}
                        value={prefs.idleOpacity}
                        onChange={(e) => patchPrefs({ idleOpacity: Number(e.target.value) })}
                        className="w-full accent-[#FF9B32] cursor-pointer"
                      />
                    </div>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {ALL_STATES.map((s) => {
                  const Icon = s.icon;
                  const active = comp.animState === s.id;
                  return (
                    <button
                      key={s.id}
                      onClick={() => triggerStatePreview(s)}
                      className={`p-4 rounded-[20px] border backdrop-blur-2xl text-left transition-all duration-200 hover:-translate-y-[1px] active:scale-[0.98] ${
                        active
                          ? isDark
                            ? "bg-[#FF9B32]/16 border-[#FF9B32]/75 text-white shadow-[0_10px_28px_rgba(255,155,50,0.18),inset_0_1px_0_rgba(255,255,255,0.2)]"
                            : "bg-amber-400/12 border-[#FF9B32]/65 text-slate-900 shadow-[0_10px_24px_rgba(255,155,50,0.12),inset_0_1px_0_rgba(255,255,255,0.95)]"
                          : isDark
                            ? "bg-white/[0.045] border-white/[0.09] text-slate-300 hover:bg-white/[0.08]"
                            : "bg-white/52 border-white/85 text-slate-700 hover:bg-white/80 shadow-[0_8px_22px_rgba(15,23,42,0.04),inset_0_1px_0_rgba(255,255,255,0.95)]"
                      }`}
                    >
                      <div
                        className={`w-8 h-8 rounded-xl flex items-center justify-center mb-3 backdrop-blur-md ${
                          isDark
                            ? "bg-white/[0.08] border border-white/[0.08]"
                            : "bg-white/80 border border-white shadow-[0_2px_8px_rgba(15,23,42,0.05)]"
                        }`}
                      >
                        <Icon className={`w-4 h-4 ${isDark ? s.accentDark : s.accentLight}`} />
                      </div>
                      <div className={`text-xs font-bold ${headingText}`}>{s.label}</div>
                      <div className={`text-[11px] mt-0.5 truncate ${mutedText}`}>
                        {s.sampleText || "Pure idle float & blink"}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 3. AUTOMATION LAB VIEW */}
          {nav === "lab" && (
            <div className="max-w-5xl mx-auto space-y-4">
              <div className={`rounded-2xl p-5 flex items-center justify-between ${cardCls}`}>
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-500">
                    <FlaskConical className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className={`text-base font-bold ${headingText}`}>Windows Automation Test Lab</h2>
                    <p className={`text-xs ${mutedText}`}>
                      Sidecar <span className="font-mono-code">{comp.sidecar?.url}</span> · PID{" "}
                      <span className="font-mono-code">{comp.sidecar?.pid ?? "-"}</span> · Capabilities:{" "}
                      <span className="font-mono-code text-emerald-500">
                        {(comp.sidecar?.capabilities || []).join(", ") || "offline"}
                      </span>
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => window.companionAPI?.sidecarStop()}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/40 text-rose-500 text-xs font-bold transition active:scale-[0.98]"
                >
                  <ShieldAlert className="w-4 h-4" />
                  Emergency Stop (Esc)
                </button>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <button
                  onClick={async () => {
                    const res = await window.companionAPI?.sidecarExecute({
                      target: "uia",
                      app_title_regex: ".*Notepad.*",
                      action: "open_and_type",
                      text: "Hello from Peblix (pywinauto UIA)!",
                      label: "Testing Notepad (UIA)...",
                    });
                    if (res) setFeedback(`Notepad UIA [${res.status}]: ${res.message}`);
                  }}
                  className={`p-5 rounded-2xl text-left transition active:scale-[0.98] space-y-2 ${cardCls}`}
                >
                  <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-500">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div className={`text-sm font-bold ${headingText}`}>Test Notepad (UIA)</div>
                  <p className={`text-xs ${mutedText}`}>
                    Opens or focuses Notepad via pywinauto UIA, glides companion to its edge, and types a note.
                  </p>
                </button>

                <button
                  onClick={async () => {
                    const res = await window.companionAPI?.sidecarExecute({
                      target: "chrome",
                      url: "https://httpbin.org/forms/post",
                      fields: {
                        'input[name="custname"]': "Alex",
                        'textarea[name="comments"]': "Automated cleanly by Peblix!",
                      },
                      label: "Chrome Playwright Form...",
                      returnIdleDirectly: true,
                    });
                    if (res) setFeedback(`Chrome Playwright [${res.status}]: ${res.message}`);
                  }}
                  className={`p-5 rounded-2xl text-left transition active:scale-[0.98] space-y-2 ${cardCls}`}
                >
                  <div className="w-9 h-9 rounded-xl bg-[#FF9B32]/15 border border-[#FF9B32]/30 flex items-center justify-center text-[#FF9B32]">
                    <Globe className="w-4 h-4" />
                  </div>
                  <div className={`text-sm font-bold ${headingText}`}>Test Chrome Form</div>
                  <p className={`text-xs ${mutedText}`}>
                    Opens Playwright Chromium on httpbin.org/forms/post and fills customer fields automatically.
                  </p>
                </button>

                <button
                  onClick={async () => {
                    const info = await window.companionAPI?.sidecarActiveWindow();
                    if (info) setFeedback(`Active window: ${info.title || "Desktop"} (${info.bounds.w}x${info.bounds.h})`);
                  }}
                  className={`p-5 rounded-2xl text-left transition active:scale-[0.98] space-y-2 ${cardCls}`}
                >
                  <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-500">
                    <Compass className="w-4 h-4" />
                  </div>
                  <div className={`text-sm font-bold ${headingText}`}>Test Active Window Glide</div>
                  <p className={`text-xs ${mutedText}`}>
                    Queries /active-window bounds and glides the floating companion to the foreground app edge.
                  </p>
                </button>
              </div>

              {feedback && (
                <div className={`rounded-xl px-4 py-3 text-xs font-mono-code ${subSurfaceCls} ${bodyText}`}>
                  {feedback}
                </div>
              )}
            </div>
          )}

          {/* 4. UNIFIED SETTINGS VIEW (Theme + Modes + ON/OFF Toggles + API Keys + License) */}
          {nav === "settings" && (
            <div className="max-w-4xl mx-auto space-y-4">
              {/* Section 1: Theme & Auto-Detect Mode */}
              <section className={`rounded-2xl p-5 space-y-3.5 ${cardCls}`}>
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className={`text-sm font-bold ${headingText}`}>Appearance & Theme Detection</h2>
                    <p className={`text-xs mt-0.5 ${mutedText}`}>
                      Switch manually between Light and Dark mode, or follow Windows system theme automatically.
                    </p>
                  </div>
                  <span
                    className={`font-mono-code px-2.5 py-1 rounded-full border text-[10.5px] font-semibold ${subSurfaceCls} ${bodyText}`}
                  >
                    Windows OS: {osTheme === "dark" ? "Dark" : "Light"}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  {(
                    [
                      {
                        id: "auto" as UiThemeMode,
                        label: "Auto (System Detect)",
                        sub: `Matches Windows (${osTheme === "dark" ? "Dark" : "Light"})`,
                        icon: Monitor,
                      },
                      { id: "light" as UiThemeMode, label: "Light Mode", sub: "Bright airy glass", icon: Sun },
                      { id: "dark" as UiThemeMode, label: "Dark Mode", sub: "Obsidian deep teal", icon: Moon },
                    ]
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = prefs.uiTheme === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => patchPrefs({ uiTheme: opt.id })}
                        className={`p-3.5 rounded-2xl border backdrop-blur-xl text-left transition-all hover:-translate-y-[1px] active:scale-[0.98] ${
                          active
                            ? isDark
                              ? "bg-[#FF9B32]/16 border-[#FF9B32]/75 text-white shadow-[0_8px_22px_rgba(255,155,50,0.15),inset_0_1px_0_rgba(255,255,255,0.18)]"
                              : "bg-amber-400/12 border-[#FF9B32]/65 text-slate-900 shadow-[0_8px_22px_rgba(255,155,50,0.10),inset_0_1px_0_rgba(255,255,255,0.95)]"
                            : isDark
                              ? "bg-white/[0.04] border-white/[0.08] text-slate-300 hover:bg-white/[0.08]"
                              : "bg-white/48 border-white/80 text-slate-700 hover:bg-white/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
                        }`}
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <Icon className={`w-4 h-4 ${active ? "text-[#FF9B32]" : mutedText}`} />
                          <span className="text-xs font-bold">{opt.label}</span>
                        </div>
                        <div className={`text-[11px] ${mutedText}`}>{opt.sub}</div>
                      </button>
                    );
                  })}
                </div>
              </section>

              {/* Section 2: Modes & All ON/OFF Toggles */}
              <section className={`rounded-2xl p-5 space-y-4 ${cardCls}`}>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className={`text-sm font-bold ${headingText}`}>Modes & System Controls (ON / OFF)</h2>
                    <p className={`text-xs mt-0.5 ${mutedText}`}>
                      Manage Companion vs Agent mode, voice output, hands-free loop, visibility, and Eco performance.
                    </p>
                  </div>

                  {/* Mode Switcher */}
                  <div className={`inline-flex p-1 rounded-xl border ${isDark ? "bg-[#060B11]/80 border-white/[0.08]" : "bg-slate-100 border-slate-200"}`}>
                    <button
                      type="button"
                      onClick={() => selectMode("agent")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition ${
                        comp.mode === "agent"
                          ? isDark
                            ? "bg-sky-500/25 text-white border border-sky-400/40"
                            : "bg-white text-slate-900 border border-sky-400 shadow-sm"
                          : mutedText
                      }`}
                    >
                      Agent Mode
                    </button>
                    <button
                      type="button"
                      onClick={() => selectMode("companion")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 transition ${
                        comp.mode === "companion"
                          ? isDark
                            ? "bg-[#FF9B32]/25 text-white border border-[#FF9B32]/50"
                            : "bg-white text-slate-900 border border-amber-400 shadow-sm"
                          : mutedText
                      }`}
                    >
                      <span>Companion Mode</span>
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <SwitchCard
                    title={`Companion ${prefs.companionVisible ? "ON" : "OFF"}`}
                    subtitle="Floating widget (Alt+H)"
                    enabled={prefs.companionVisible}
                    onClick={() => window.companionAPI?.toggleCompanionVisibility()}
                    icon={prefs.companionVisible ? <Eye className="w-3.5 h-3.5 text-[#FF9B32]" /> : <EyeOff className={`w-3.5 h-3.5 ${mutedText}`} />}
                    accent="amber"
                    isDark={isDark}
                  />
                  <SwitchCard
                    title={`Voice Output ${prefs.voiceEnabled ? "ON" : "OFF"}`}
                    subtitle="Neural TTS spoken replies"
                    enabled={prefs.voiceEnabled}
                    onClick={() => window.companionAPI?.toggleVoice()}
                    icon={prefs.voiceEnabled ? <Volume2 className="w-3.5 h-3.5 text-emerald-500" /> : <VolumeX className={`w-3.5 h-3.5 ${mutedText}`} />}
                    accent="emerald"
                    isDark={isDark}
                  />
                  <SwitchCard
                    title={`Hands-Free ${prefs.continuousListening ? "ON" : "OFF"}`}
                    subtitle="Auto-listen after Done"
                    enabled={prefs.continuousListening}
                    onClick={() => window.companionAPI?.toggleContinuousListening()}
                    icon={<Mic className={`w-3.5 h-3.5 ${prefs.continuousListening ? "text-sky-500" : mutedText}`} />}
                    accent="sky"
                    isDark={isDark}
                  />
                  <SwitchCard
                    title={`Eco Mode ${prefs.ecoMode ? "ON" : "OFF"}`}
                    subtitle="Zero SVG blur · 60s sleep"
                    enabled={prefs.ecoMode}
                    onClick={() => patchPrefs({ ecoMode: !prefs.ecoMode })}
                    icon={<Leaf className={`w-3.5 h-3.5 ${prefs.ecoMode ? "text-emerald-500" : mutedText}`} />}
                    accent="emerald"
                    isDark={isDark}
                  />
                  <SwitchCard
                    title={`Pause Sidecar ${prefs.pauseSidecarInEco ? "ON" : "OFF"}`}
                    subtitle="Auto-start only on Agent run"
                    enabled={prefs.pauseSidecarInEco}
                    onClick={() => patchPrefs({ pauseSidecarInEco: !prefs.pauseSidecarInEco })}
                    icon={<Cog className={`w-3.5 h-3.5 ${prefs.pauseSidecarInEco ? "text-sky-500" : mutedText}`} />}
                    accent="sky"
                    isDark={isDark}
                  />
                  <SwitchCard
                    title={`Eye Tracking ${prefs.cursorTracking && !prefs.ecoMode ? "ON" : "OFF"}`}
                    subtitle={prefs.ecoMode ? "Disabled in Eco Mode" : "Eyes follow mouse pointer"}
                    enabled={prefs.cursorTracking && !prefs.ecoMode}
                    onClick={() => patchPrefs({ cursorTracking: !prefs.cursorTracking })}
                    icon={<Smile className={`w-3.5 h-3.5 ${prefs.cursorTracking && !prefs.ecoMode ? "text-[#FF9B32]" : mutedText}`} />}
                    accent="amber"
                    isDark={isDark}
                  />
                  <SwitchCard
                    title={`Windows Startup ${autostart ? "ON" : "OFF"}`}
                    subtitle="Launch automatically at login"
                    enabled={autostart}
                    onClick={async () => {
                      const next = await window.companionAPI?.setAutostart?.(!autostart);
                      if (typeof next === "boolean") setAutostartState(next);
                    }}
                    icon={<Monitor className={`w-3.5 h-3.5 ${autostart ? "text-emerald-500" : mutedText}`} />}
                    accent="emerald"
                    isDark={isDark}
                  />
                </div>
              </section>

              {/* Section 3: AI Provider & API Keys */}
              <form onSubmit={handleSaveAi} className={`rounded-2xl p-5 space-y-4 ${cardCls}`}>
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className={`text-sm font-bold ${headingText}`}>AI Provider & API Keys (BYOK + Local Ollama)</h2>
                    <p className={`text-xs ${mutedText}`}>
                      Encrypted via Windows DPAPI <span className="font-mono-code">safeStorage</span> in <span className="font-mono-code">userData</span>.
                    </p>
                  </div>
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/12 text-emerald-500 text-[11px] font-semibold border border-emerald-400/25">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    safeStorage {comp.ai.safeStorageEncrypted ? "Active" : "Fallback"}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  {[
                    { id: "gemini", title: "Google Gemini", sub: "gemini-2.5-flash (Tools + Audio)", icon: Sparkles },
                    { id: "openai", title: "OpenAI API", sub: "gpt-4o-mini + Whisper STT", icon: Bot },
                    { id: "ollama", title: "Local Ollama", sub: "localhost:11434 (Offline)", icon: Cpu },
                  ].map((p) => {
                    const Icon = p.icon;
                    const active = provider === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setProvider(p.id as AiProviderKind)}
                        className={`p-3.5 rounded-2xl border backdrop-blur-xl text-left transition-all hover:-translate-y-[1px] active:scale-[0.98] ${
                          active
                            ? isDark
                              ? "bg-[#FF9B32]/16 border-[#FF9B32]/75 text-white shadow-[0_8px_22px_rgba(255,155,50,0.15),inset_0_1px_0_rgba(255,255,255,0.18)]"
                              : "bg-amber-400/12 border-[#FF9B32]/65 text-slate-900 shadow-[0_8px_22px_rgba(255,155,50,0.10),inset_0_1px_0_rgba(255,255,255,0.95)]"
                            : isDark
                              ? "bg-white/[0.04] border-white/[0.08] text-slate-300 hover:bg-white/[0.08]"
                              : "bg-white/48 border-white/80 text-slate-700 hover:bg-white/75 shadow-[inset_0_1px_0_rgba(255,255,255,0.9)]"
                        }`}
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <Icon className={`w-4 h-4 ${active ? "text-[#FF9B32]" : mutedText}`} />
                          <span className="text-xs font-bold">{p.title}</span>
                        </div>
                        <div className={`text-[11px] ${mutedText}`}>{p.sub}</div>
                      </button>
                    );
                  })}
                </div>

                {provider === "gemini" && (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className={`text-xs font-semibold ${bodyText}`}>
                          Gemini API Key{" "}
                          {comp.ai.hasGeminiKey && (
                            <span className="text-emerald-500 font-mono-code">({comp.ai.geminiKeyPreview})</span>
                          )}
                        </label>
                        {comp.ai.hasGeminiKey && (
                          <button
                            type="button"
                            onClick={() => handleClearApiKey("gemini")}
                            className="inline-flex items-center gap-1 text-[10.5px] text-rose-500 hover:underline"
                          >
                            <Trash2 className="w-3 h-3" />
                            Clear Key
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          type={showKeyText ? "text" : "password"}
                          value={geminiKeyInput}
                          onChange={(e) => setGeminiKeyInput(e.target.value)}
                          placeholder={comp.ai.hasGeminiKey ? "Saved — enter new key to replace" : "AIza..."}
                          className={`font-mono-code w-full pl-3.5 pr-9 py-2.5 rounded-xl border text-xs focus:outline-none focus:border-[#FF9B32] ${inputCls}`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowKeyText((v) => !v)}
                          className={`absolute right-2.5 top-2.5 ${mutedText}`}
                          title={showKeyText ? "Hide key" : "Show key"}
                        >
                          {showKeyText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className={`block text-xs font-semibold mb-1.5 ${bodyText}`}>Gemini Model</label>
                      <input
                        type="text"
                        value={geminiModel}
                        onChange={(e) => setGeminiModel(e.target.value)}
                        className={`font-mono-code w-full px-3.5 py-2.5 rounded-xl border text-xs focus:outline-none focus:border-[#FF9B32] ${inputCls}`}
                      />
                    </div>
                  </div>
                )}

                {provider === "openai" && (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className={`text-xs font-semibold ${bodyText}`}>
                          OpenAI API Key{" "}
                          {comp.ai.hasOpenaiKey && (
                            <span className="text-emerald-500 font-mono-code">({comp.ai.openaiKeyPreview})</span>
                          )}
                        </label>
                        {comp.ai.hasOpenaiKey && (
                          <button
                            type="button"
                            onClick={() => handleClearApiKey("openai")}
                            className="inline-flex items-center gap-1 text-[10.5px] text-rose-500 hover:underline"
                          >
                            <Trash2 className="w-3 h-3" />
                            Clear Key
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          type={showKeyText ? "text" : "password"}
                          value={openaiKeyInput}
                          onChange={(e) => setOpenaiKeyInput(e.target.value)}
                          placeholder={comp.ai.hasOpenaiKey ? "Saved — enter new key to replace" : "sk-..."}
                          className={`font-mono-code w-full pl-3.5 pr-9 py-2.5 rounded-xl border text-xs focus:outline-none focus:border-[#FF9B32] ${inputCls}`}
                        />
                        <button
                          type="button"
                          onClick={() => setShowKeyText((v) => !v)}
                          className={`absolute right-2.5 top-2.5 ${mutedText}`}
                        >
                          {showKeyText ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div>
                      <label className={`block text-xs font-semibold mb-1.5 ${bodyText}`}>OpenAI Model</label>
                      <input
                        type="text"
                        value={openaiModel}
                        onChange={(e) => setOpenaiModel(e.target.value)}
                        className={`font-mono-code w-full px-3.5 py-2.5 rounded-xl border text-xs focus:outline-none focus:border-[#FF9B32] ${inputCls}`}
                      />
                    </div>
                  </div>
                )}

                {provider === "ollama" && (
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className={`block text-xs font-semibold mb-1.5 ${bodyText}`}>Ollama Base URL</label>
                      <input
                        type="text"
                        value={ollamaUrl}
                        onChange={(e) => setOllamaUrl(e.target.value)}
                        className={`font-mono-code w-full px-3.5 py-2.5 rounded-xl border text-xs focus:outline-none focus:border-[#FF9B32] ${inputCls}`}
                      />
                    </div>
                    <div>
                      <label className={`block text-xs font-semibold mb-1.5 ${bodyText}`}>Ollama Model</label>
                      <input
                        type="text"
                        value={ollamaModel}
                        onChange={(e) => setOllamaModel(e.target.value)}
                        className={`font-mono-code w-full px-3.5 py-2.5 rounded-xl border text-xs focus:outline-none focus:border-[#FF9B32] ${inputCls}`}
                      />
                    </div>
                  </div>
                )}

                <div className={`pt-3 border-t flex flex-wrap items-center justify-between gap-3 ${isDark ? "border-white/[0.08]" : "border-slate-200"}`}>
                  <div className={`flex items-center gap-2 text-xs ${bodyText}`}>
                    <Volume2 className="w-4 h-4 text-[#FF9B32]" />
                    <span>Neural TTS Voice (Edge TTS):</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <select
                      value={ttsVoice}
                      onChange={(e) => setTtsVoice(e.target.value)}
                      className={`px-3 py-2 rounded-xl border text-xs focus:outline-none focus:border-[#FF9B32] ${inputCls}`}
                    >
                      <option value="auto">Auto (Ava US / Neerja IN for Hinglish)</option>
                      <option value="en-US-AvaNeural">en-US-AvaNeural (Warm US)</option>
                      <option value="en-IN-NeerjaNeural">en-IN-NeerjaNeural (Warm Indian/Hinglish)</option>
                      <option value="en-US-AndrewNeural">en-US-AndrewNeural (Calm Male)</option>
                    </select>
                    <button
                      type="button"
                      onClick={() => window.companionAPI?.testVoice("Namaste! Voice output aur settings bilkul ready hain.")}
                      className={`px-3.5 py-2 rounded-full border backdrop-blur-lg text-xs font-semibold transition-all ${
                        isDark
                          ? "bg-white/[0.07] hover:bg-white/[0.13] border-white/12 text-white"
                          : "bg-white/70 hover:bg-white/95 border-white text-slate-800 shadow-[0_4px_12px_rgba(15,23,42,0.05),inset_0_1px_0_#fff]"
                      }`}
                    >
                      Test Voice
                    </button>
                  </div>
                </div>

                {aiStatusMsg && (
                  <div className={`text-xs px-3.5 py-2 rounded-xl ${subSurfaceCls} ${bodyText}`}>{aiStatusMsg}</div>
                )}

                <div className="flex items-center justify-end gap-2.5">
                  <button
                    type="button"
                    onClick={handleTestAi}
                    disabled={aiTesting}
                    className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-full border backdrop-blur-lg text-xs font-semibold transition-all active:scale-[0.98] ${
                      isDark
                        ? "bg-white/[0.07] hover:bg-white/[0.12] border-white/12 text-white"
                        : "bg-white/70 hover:bg-white/95 border-white text-slate-800 shadow-[0_4px_12px_rgba(15,23,42,0.05),inset_0_1px_0_#fff]"
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5 text-[#FF9B32]" />
                    {aiTesting ? "Testing..." : "Test Connection"}
                  </button>
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-gradient-to-b from-[#FFB664] to-[#F58516] hover:brightness-105 text-[#17191E] text-xs font-bold shadow-[0_8px_20px_rgba(245,133,22,0.28),inset_0_1px_0_rgba(255,255,255,0.65)] transition-all active:scale-[0.98]"
                  >
                    <Save className="w-3.5 h-3.5" />
                    Save AI Settings
                  </button>
                </div>
              </form>

              {/* Section 4: Session Context & Free Edition */}
              <section className={`rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4 ${cardCls}`}>
                <div>
                  <div className={`text-sm font-bold ${headingText}`}>
                    Peblix — 100% Free &amp; Open AI Desktop Companion
                  </div>
                  <div className={`text-xs mt-0.5 ${mutedText}`}>
                    Voice (<span className="font-mono-code text-[#FF9B32]">Alt+Space</span>), Companion Mode, Offline Whisper STT, and Set-of-Mark Agent are all unlocked for everyone.
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await window.companionAPI?.clearAgentMemory();
                      setMemoryTurnCount(0);
                      setAiStatusMsg("Session context memory cleared.");
                    }}
                    className={`px-3 py-2 rounded-xl border text-xs font-semibold transition ${
                      isDark
                        ? "bg-white/[0.06] hover:bg-white/[0.12] border-white/10 text-slate-200"
                        : "bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700"
                    }`}
                  >
                    Clear Context ({memoryTurnCount})
                  </button>
                </div>
              </section>
            </div>
          )}
        </main>
      </div>
    </div>
  );
};
