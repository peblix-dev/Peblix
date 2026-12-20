export type AnimState =
  | "idle"
  | "listening"
  | "thinking"
  | "working"
  | "speaking"
  | "success"
  | "error"
  | "sleeping";

export type AppMode = "companion" | "agent";
export type AiProviderKind = "gemini" | "openai" | "ollama";

export type CharacterId = "pearl-bot" | "aero-orb" | "cyber-cat" | "mini-dot";
export type ShellThemeId = "pearl-white" | "matte-obsidian" | "brushed-titanium" | "deep-teal";
export type EyeAccentId = "warm-amber" | "electric-cyan" | "emerald" | "soft-violet" | "coral";
export type SizePresetId = "mini" | "standard" | "large";
export type UiThemeMode = "auto" | "light" | "dark";

export interface CompanionPrefs {
  characterId: CharacterId;
  shellTheme: ShellThemeId;
  eyeAccent: EyeAccentId;
  sizePreset: SizePresetId;
  idleOpacity: number;
  companionVisible: boolean;
  ecoMode: boolean;
  cursorTracking: boolean;
  pauseSidecarInEco: boolean;
  voiceEnabled: boolean;
  continuousListening: boolean;
  uiTheme: UiThemeMode;
  resolvedTheme?: "light" | "dark";
  osTheme?: "light" | "dark";
}

export interface PublicAiConfig {
  provider: AiProviderKind;
  models: {
    gemini: string;
    openai: string;
    ollama: string;
  };
  hasGeminiKey: boolean;
  geminiKeyPreview: string;
  hasOpenaiKey: boolean;
  openaiKeyPreview: string;
  ollamaBaseUrl: string;
  ttsVoice: string;
  safeStorageEncrypted: boolean;
}

export interface SaveAiConfigPatch {
  provider?: AiProviderKind;
  models?: Partial<PublicAiConfig["models"]>;
  geminiApiKey?: string;
  openaiApiKey?: string;
  clearGeminiKey?: boolean;
  clearOpenaiKey?: boolean;
  ollamaBaseUrl?: string;
  ttsVoice?: string;
}

export interface SidecarBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface SidecarStatus {
  status: "offline" | "starting" | "online";
  capabilities: string[];
  lastError: string;
  pid: number | null;
  url: string;
}

export interface SidecarExecutePayload {
  target: "uia" | "chrome" | "vscode" | "excel";
  app_title_regex?: string;
  action?: string;
  selector?: string;
  text?: string;
  url?: string;
  cell?: string;
  fields?: Record<string, string>;
  label?: string;
  returnIdleDirectly?: boolean;
}

export interface SidecarExecuteResult {
  status: "done" | "aborted" | "error";
  message: string;
  bounds: SidecarBounds;
}

export interface AgentTraceStep {
  phase?: "observe" | "plan" | "act" | "verify" | "retry";
  status?: "ok" | "retry" | "error" | "aborted";
  durationMs?: number;
  detail?: string;
  error?: string;
  call: Record<string, unknown>;
  response: Record<string, unknown>;
}

export interface AgentMemorySummary {
  facts: {
    username: string;
    desktopDir: string;
    downloadsDir: string;
    documentsDir: string;
    preferredBrowser: string;
    lastTargetApp?: string;
    lastWindowTitle?: string;
  };
  turnCount: number;
}

export interface AgentTraceEntry {
  id: string;
  timestamp: string;
  source: "voice" | "text";
  command: string;
  provider: string;
  toolCalls: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  steps: AgentTraceStep[];
  finalReply: string;
  status: "running" | "done" | "aborted" | "error";
}

export interface LicenseStatus {
  unlocked: boolean;
  licenseKey: string;
  tier: string;
  source: string;
  validatedAt: string | null;
  devMode?: boolean;
}

export interface CompanionState {
  animState: AnimState;
  mode: AppMode;
  statusText: string;
  lastReply?: string;
  lastTranscript?: string;
  agentGoal?: string;
  agentRunning: boolean;
  agentPaused: boolean;
  agentStepIndex: number;
  pendingConfirmLabel?: string;
  pendingQuestion?: string;
  agentTraces?: AgentTraceEntry[];
  sidecar?: SidecarStatus;
  ai: PublicAiConfig;
  license: LicenseStatus;
  prefs?: CompanionPrefs;
}

export interface CursorPos {
  x: number;
  y: number;
}

export interface AudioPlayPayload {
  text: string;
  audioBase64: string;
  mimeType: string;
  fallback: boolean;
  voice: string;
}

export interface CompanionAPI {
  getState: () => Promise<CompanionState>;
  setState: (state: AnimState, statusText?: string) => Promise<CompanionState>;
  setMode: (mode: AppMode) => Promise<{ ok: boolean; locked?: boolean; state: CompanionState }>;
  triggerCompanionInteract: (
    promptText?: string,
  ) => Promise<{ ok: boolean; locked?: boolean; reply?: string; error?: string }>;
  submitVoiceAudio: (
    audioBase64: string,
    mimeType: string,
  ) => Promise<{ ok: boolean; locked?: boolean; transcript?: string; reply?: string; error?: string }>;
  notifySpeechFinished: () => void;

  startAgentTask: (taskLabel?: string) => Promise<CompanionState>;
  pauseAgentTask: () => Promise<CompanionState>;
  resumeAgentTask: () => Promise<CompanionState>;
  confirmAgentAction: (approved: boolean) => Promise<boolean>;
  returnAgentToCorner: () => Promise<CompanionState>;
  toggleListening: () => Promise<{ ok: boolean; locked?: boolean }>;

  setIgnoreMouseEvents: (ignore: boolean) => void;
  moveOverlayBy: (dx: number, dy: number) => void;
  resetOverlayCorner: () => Promise<boolean>;
  openSettings: (openUnlockModal?: boolean) => Promise<boolean>;
  windowMinimize: () => void;
  windowToggleMaximize: () => void;
  windowHide: () => void;

  getAiConfig: () => Promise<PublicAiConfig>;
  saveAiConfig: (patch: SaveAiConfigPatch) => Promise<PublicAiConfig>;
  testAiConnection: (patch?: SaveAiConfigPatch | null) => Promise<{ ok: boolean; message: string }>;

  sidecarStatus: () => Promise<SidecarStatus>;
  sidecarRestart: () => Promise<SidecarStatus>;
  sidecarExecute: (payload: SidecarExecutePayload) => Promise<SidecarExecuteResult>;
  sidecarStop: () => Promise<{ status: string; message: string }>;
  sidecarActiveWindow: () => Promise<{ title: string; bounds: SidecarBounds }>;

  agentRunCommand: (
    text: string,
    source?: "voice" | "text",
  ) => Promise<{ ok: boolean; mode?: string; reply?: string; error?: string; aborted?: boolean; locked?: boolean }>;
  agentConfirmAction: (approved: boolean) => Promise<boolean>;
  agentReplyToQuestion: (text: string, cancelled?: boolean) => Promise<boolean>;
  agentTraces: () => Promise<AgentTraceEntry[]>;
  getAgentMemory: () => Promise<AgentMemorySummary>;
  clearAgentMemory: () => Promise<{ cleared: boolean; turnCount: number }>;

  validateLicense: (key: string) => Promise<{ ok: boolean; error?: string; status: LicenseStatus }>;
  resetLicense: () => Promise<LicenseStatus>;
  openBuyLicense: () => Promise<boolean>;

  getAutostart?: () => Promise<boolean>;
  setAutostart?: (enabled: boolean) => Promise<boolean>;

  getPrefs: () => Promise<CompanionPrefs>;
  updatePrefs: (patch: Partial<CompanionPrefs>) => Promise<CompanionPrefs>;
  toggleCompanionVisibility: (visible?: boolean) => Promise<CompanionPrefs>;
  toggleVoice: (enabled?: boolean) => Promise<CompanionPrefs>;
  toggleContinuousListening: (enabled?: boolean) => Promise<CompanionPrefs>;
  testVoice: (sampleText?: string) => Promise<{ ok: boolean; error?: string }>;

  onStateChange: (cb: (state: CompanionState) => void) => () => void;
  onPrefsChange: (cb: (prefs: CompanionPrefs) => void) => () => void;
  onCursorPos: (cb: (pos: CursorPos) => void) => () => void;
  onOpenUnlockModal: (cb: () => void) => () => void;
  onPlayAudio: (cb: (payload: AudioPlayPayload) => void) => () => void;
  onMicCommand: (cb: (cmd: "start" | "stop") => void) => () => void;
  onStopAudio: (cb: () => void) => () => void;
}

declare global {
  interface Window {
    companionAPI?: CompanionAPI;
  }
}
