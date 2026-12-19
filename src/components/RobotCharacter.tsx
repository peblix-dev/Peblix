import React from "react";
import type { AnimState, CompanionPrefs, CursorPos } from "../types/companion";
import { CompanionAvatar } from "./characters/CompanionAvatar";

interface RobotCharacterProps {
  state: AnimState;
  cursorPos: CursorPos;
  prefs?: CompanionPrefs;
  speechLevel?: number;
  paused?: boolean;
  size?: "compact" | "preview";
  isIdleThrottled?: boolean;
  onClick?: () => void;
  onDoubleClick?: () => void;
  onPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void;
}

export const RobotCharacter: React.FC<RobotCharacterProps> = ({
  state,
  cursorPos,
  prefs,
  speechLevel = 0,
  paused = false,
  size = "compact",
  isIdleThrottled = false,
  onClick,
  onDoubleClick,
  onPointerDown,
}) => {
  return (
    <CompanionAvatar
      state={state}
      prefs={prefs}
      cursorPos={cursorPos}
      speechLevel={speechLevel}
      paused={paused}
      sizeMode={size === "preview" ? "preview" : "overlay"}
      isIdleThrottled={isIdleThrottled}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onPointerDown={onPointerDown}
    />
  );
};
