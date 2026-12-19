import type {
  AnimState,
  CharacterId,
  CompanionPrefs,
  CursorPos,
  EyeAccentId,
  ShellThemeId,
  SizePresetId,
} from "../../types/companion";

export const DEFAULT_PREFS: CompanionPrefs = {
  characterId: "pearl-bot",
  shellTheme: "pearl-white",
  eyeAccent: "warm-amber",
  sizePreset: "standard",
  idleOpacity: 0.95,
  companionVisible: true,
  ecoMode: false,
  cursorTracking: true,
  pauseSidecarInEco: false,
  voiceEnabled: true,
  continuousListening: false,
  uiTheme: "auto",
};

export interface ShellPalette {
  id: ShellThemeId;
  label: string;
  swatch: string;
  highlight: string;
  base: string;
  mid: string;
  shadow: string;
  stroke: string;
  seamHighlight: string;
  seamShadow: string;
  metalLight: string;
  metalMid: string;
  metalDark: string;
}

export const SHELL_THEMES: Record<ShellThemeId, ShellPalette> = {
  "pearl-white": {
    id: "pearl-white",
    label: "Pearl White",
    swatch: "#F3F4F6",
    highlight: "#FFFFFF",
    base: "#F3F4F6",
    mid: "#E2E6EC",
    shadow: "#BCC5D1",
    stroke: "rgba(100,116,139,0.45)",
    seamHighlight: "rgba(255,255,255,0.68)",
    seamShadow: "rgba(148,163,184,0.24)",
    metalLight: "#E5E7EB",
    metalMid: "#A7ADB5",
    metalDark: "#64748B",
  },
  "matte-obsidian": {
    id: "matte-obsidian",
    label: "Matte Obsidian",
    swatch: "#262B34",
    highlight: "#4B5563",
    base: "#2B313C",
    mid: "#1E222B",
    shadow: "#101319",
    stroke: "rgba(148,163,184,0.34)",
    seamHighlight: "rgba(255,255,255,0.2)",
    seamShadow: "rgba(2,6,23,0.65)",
    metalLight: "#9CA3AF",
    metalMid: "#4B5563",
    metalDark: "#1F2937",
  },
  "brushed-titanium": {
    id: "brushed-titanium",
    label: "Brushed Titanium",
    swatch: "#9BA3AE",
    highlight: "#E5E7EB",
    base: "#B4BCC7",
    mid: "#8E97A4",
    shadow: "#5B6472",
    stroke: "rgba(51,65,85,0.52)",
    seamHighlight: "rgba(255,255,255,0.48)",
    seamShadow: "rgba(30,41,59,0.35)",
    metalLight: "#CBD5E1",
    metalMid: "#64748B",
    metalDark: "#334155",
  },
  "deep-teal": {
    id: "deep-teal",
    label: "Deep Teal",
    swatch: "#134E5E",
    highlight: "#5EEAD4",
    base: "#1B5E6F",
    mid: "#134250",
    shadow: "#0B2934",
    stroke: "rgba(94,234,212,0.35)",
    seamHighlight: "rgba(153,246,228,0.32)",
    seamShadow: "rgba(2,24,32,0.55)",
    metalLight: "#99F6E4",
    metalMid: "#2A7B88",
    metalDark: "#0F3D47",
  },
};

export interface EyeAccentPalette {
  id: EyeAccentId;
  label: string;
  core: string;
  bright: string;
  innerEdge: string;
  deep: string;
  pupilTint: string;
}

export const EYE_ACCENTS: Record<EyeAccentId, EyeAccentPalette> = {
  "warm-amber": {
    id: "warm-amber",
    label: "Warm Amber",
    core: "#FF9B32",
    bright: "#FFB84D",
    innerEdge: "#FFF3D6",
    deep: "#EA6A0A",
    pupilTint: "#1C0E03",
  },
  "electric-cyan": {
    id: "electric-cyan",
    label: "Electric Cyan",
    core: "#38BDF8",
    bright: "#7DD3FC",
    innerEdge: "#E0F2FE",
    deep: "#0284C7",
    pupilTint: "#051926",
  },
  emerald: {
    id: "emerald",
    label: "Emerald",
    core: "#10B981",
    bright: "#34D399",
    innerEdge: "#D1FAE5",
    deep: "#059669",
    pupilTint: "#041C14",
  },
  "soft-violet": {
    id: "soft-violet",
    label: "Soft Violet",
    core: "#A78BFA",
    bright: "#C4B5FD",
    innerEdge: "#F3E8FF",
    deep: "#7C3AED",
    pupilTint: "#160B29",
  },
  coral: {
    id: "coral",
    label: "Coral",
    core: "#FB7185",
    bright: "#FDA4AF",
    innerEdge: "#FFE4E6",
    deep: "#E11D48",
    pupilTint: "#250810",
  },
};

export const CHARACTER_CATALOG: Array<{
  id: CharacterId;
  name: string;
  tagline: string;
}> = [
  { id: "pearl-bot", name: "Pearl Bot", tagline: "3D ceramic desk companion" },
  { id: "aero-orb", name: "Aero Orb", tagline: "Frosted glass orbital core" },
  { id: "cyber-cat", name: "Cyber Cat", tagline: "Articulated ears + visor" },
  { id: "mini-dot", name: "Mini Dot", tagline: "Stealth corner micro-orb" },
];

export const SIZE_DIMENSIONS: Record<SizePresetId, { width: number; height: number; avatarPx: number }> = {
  mini: { width: 120, height: 150, avatarPx: 78 },
  standard: { width: 160, height: 200, avatarPx: 108 },
  large: { width: 200, height: 240, avatarPx: 136 },
};

export interface AvatarRenderProps {
  state: AnimState;
  prefs: CompanionPrefs;
  cursorPos: CursorPos;
  speechLevel: number;
  width: number;
  height: number;
  isIdleThrottled?: boolean;
  isIdleSettled?: boolean;
}

export function resolveAccentForState(state: AnimState, accentId: EyeAccentId): EyeAccentPalette {
  if (state === "error") {
    return {
      id: "coral",
      label: "Alert",
      core: "#FF4D4F",
      bright: "#FF7875",
      innerEdge: "#FFE4E6",
      deep: "#CF1322",
      pupilTint: "#2A0808",
    };
  }
  return EYE_ACCENTS[accentId] || EYE_ACCENTS["warm-amber"];
}
