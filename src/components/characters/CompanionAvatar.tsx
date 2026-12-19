import React from "react";
import type { AnimState, CharacterId, CompanionPrefs, CursorPos } from "../../types/companion";
import { AeroOrb } from "./AeroOrb";
import { CyberCat } from "./CyberCat";
import { MiniDot } from "./MiniDot";
import { PearlBot } from "./PearlBot";
import { DEFAULT_PREFS, SIZE_DIMENSIONS } from "./themePalettes";

interface CompanionAvatarProps {
  state: AnimState;
  characterId?: CharacterId;
  prefs?: CompanionPrefs;
  cursorPos?: CursorPos;
  speechLevel?: number;
  paused?: boolean;
  sizeMode?: "overlay" | "preview" | "thumbnail";
  isIdleThrottled?: boolean;
  isIdleSettled?: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
  onPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void;
}

export const CompanionAvatar: React.FC<CompanionAvatarProps> = ({
  state,
  characterId,
  prefs = DEFAULT_PREFS,
  cursorPos = { x: 0, y: 0 },
  speechLevel = 0,
  paused = false,
  sizeMode = "overlay",
  isIdleThrottled = false,
  isIdleSettled = false,
  onClick,
  onDoubleClick,
  onPointerDown,
}) => {
  const activeDims = SIZE_DIMENSIONS[prefs.sizePreset] || SIZE_DIMENSIONS.standard;
  const svgWidth =
    sizeMode === "thumbnail" ? 58 : sizeMode === "preview" ? 148 : activeDims.avatarPx;
  const svgHeight = Math.round(svgWidth * (166 / 160));

  const renderProps = {
    state,
    prefs,
    cursorPos,
    speechLevel,
    width: svgWidth,
    height: svgHeight,
    isIdleThrottled,
    isIdleSettled,
  };

  const resolvedCharacter = characterId || prefs.characterId;

  let avatarNode: React.ReactNode;
  switch (resolvedCharacter) {
    case "aero-orb":
      avatarNode = <AeroOrb {...renderProps} />;
      break;
    case "cyber-cat":
      avatarNode = <CyberCat {...renderProps} />;
      break;
    case "mini-dot":
      avatarNode = <MiniDot {...renderProps} />;
      break;
    case "pearl-bot":
    default:
      avatarNode = <PearlBot {...renderProps} />;
      break;
  }

  return (
    <div
      data-interactive="true"
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onPointerDown={onPointerDown}
      className="relative cursor-grab active:cursor-grabbing select-none touch-none"
      title={
        paused
          ? "Agent Paused — Drag to move or Resume"
          : "Drag to move · Click to listen · Double-click to type"
      }
    >
      {avatarNode}
    </div>
  );
};
