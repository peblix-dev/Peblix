import React, { useEffect, useId, useState } from "react";
import {
  SHELL_THEMES,
  resolveAccentForState,
  type AvatarRenderProps,
} from "./themePalettes";

export const MiniDot: React.FC<AvatarRenderProps> = ({
  state,
  prefs,
  speechLevel,
  width,
  height,
  isIdleThrottled = false,
  isIdleSettled = false,
}) => {
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, "");
  const id = (name: string) => `${uid}-${name}`;

  const [tick, setTick] = useState(0);
  const shell = SHELL_THEMES[prefs.shellTheme] || SHELL_THEMES["pearl-white"];
  const accent = resolveAccentForState(state, prefs.eyeAccent);
  const eco = Boolean(prefs.ecoMode);

  const isError = state === "error";
  const isSleeping = state === "sleeping" || isIdleThrottled;
  const isListening = state === "listening";
  const isSpeaking = state === "speaking";
  const isWorking = state === "working";
  const isThinking = state === "thinking";
  const isSuccess = state === "success";
  const isExpanded = isListening || isSpeaking || isWorking || isThinking || isSuccess || isError;

  useEffect(() => {
    if (isIdleThrottled || !isExpanded) return;
    let f = 0;
    const timer = window.setInterval(() => {
      f += 1;
      setTick(f);
    }, eco ? 115 : 60);
    return () => clearInterval(timer);
  }, [eco, isExpanded, isIdleThrottled]);

  const radius = isExpanded ? 31 : 22;
  const pulse = isSpeaking
    ? 0.4 + speechLevel * 0.6
    : isListening
      ? 0.4 + 0.45 * Math.sin(tick * 0.35)
      : isWorking || isThinking
        ? 0.35 + 0.3 * Math.sin(tick * 0.25)
        : 0;

  const useFilters = !eco && state !== "idle" && !isSleeping;
  const bloom = useFilters ? `url(#${id("dotBloom")})` : undefined;
  const shadow = useFilters ? `url(#${id("dotDrop")})` : undefined;

  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 160 166"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="overflow-visible"
    >
      <defs>
        <radialGradient id={id("dotShell")} cx="35%" cy="28%" r="76%">
          <stop offset="0%" stopColor={shell.highlight} />
          <stop offset="45%" stopColor={shell.base} />
          <stop offset="100%" stopColor={shell.shadow} />
        </radialGradient>

        <radialGradient id={id("dotCore")} cx="42%" cy="38%" r="65%">
          <stop offset="0%" stopColor={accent.innerEdge} />
          <stop offset="46%" stopColor={accent.bright} />
          <stop offset="86%" stopColor={accent.core} />
          <stop offset="100%" stopColor={accent.deep} />
        </radialGradient>

        <radialGradient id={id("dotAura")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={accent.bright} stopOpacity="0.48" />
          <stop offset="60%" stopColor={accent.core} stopOpacity="0.16" />
          <stop offset="100%" stopColor={accent.core} stopOpacity="0" />
        </radialGradient>

        {useFilters && (
          <>
            <filter id={id("dotBloom")} x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="3.4" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id={id("dotDrop")} x="-25%" y="-25%" width="150%" height="150%">
              <feDropShadow dx="0" dy="4" stdDeviation="3.4" floodColor="#020617" floodOpacity="0.38" />
            </filter>
          </>
        )}
      </defs>

      <ellipse cx="80" cy="144" rx={isExpanded ? 24 : 17} ry="4.2" fill="rgba(2,6,23,0.34)" />

      <g
        className={
          isSuccess
            ? "animate-joy-hop"
            : isError
              ? "animate-error-shake"
              : isSleeping || isIdleSettled || (eco && state === "idle")
                ? ""
                : "animate-float-slow"
        }
        filter={shadow}
      >
        {isExpanded && (
          <circle
            cx="80"
            cy="104"
            r={(radius + 8 + pulse * 8).toFixed(2)}
            stroke={accent.core}
            strokeWidth="1.8"
            opacity={(0.65 - pulse * 0.25).toFixed(2)}
          />
        )}

        <circle
          cx="80"
          cy="104"
          r={radius}
          fill={`url(#${id("dotShell")})`}
          stroke={isError ? "rgba(255,77,79,0.78)" : shell.stroke}
          strokeWidth="1.4"
          style={{ transition: "r 220ms cubic-bezier(0.22, 1, 0.36, 1)" }}
        />

        <circle cx="80" cy="104" r={radius - 5.5} fill="#14161C" stroke="rgba(255,255,255,0.16)" strokeWidth="0.9" />

        {isSleeping ? (
          <circle cx="80" cy="104" r="6" fill={accent.core} opacity="0.35" />
        ) : isSpeaking || isListening ? (
          <g filter={bloom}>
            {[-10, -3.5, 3.5, 10].map((dx, i) => {
              const barH = 6 + Math.abs(Math.sin(tick * 0.45 + i * 1.1)) * (10 + pulse * 10);
              return (
                <rect
                  key={i}
                  x={80 + dx - 1.6}
                  y={104 - barH / 2}
                  width="3.2"
                  height={barH}
                  rx="1.6"
                  fill={accent.bright}
                />
              );
            })}
          </g>
        ) : isSuccess ? (
          <path d="M71 104 L77 110 L90 97" stroke={accent.bright} strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" filter={bloom} />
        ) : (
          <g filter={bloom}>
            {!useFilters && (
              <circle cx="80" cy="104" r={isExpanded ? 17 : 13} fill={`url(#${id("dotAura")})`} />
            )}
            <circle cx="80" cy="104" r={isExpanded ? 11.5 : 8} fill={`url(#${id("dotCore")})`} />
            <circle cx="77" cy="100.8" r="2.2" fill="#FFFFFF" opacity="0.9" />
          </g>
        )}

        <path
          d={`M${80 - radius * 0.5} ${104 - radius * 0.62} C75 ${104 - radius * 0.85}, 86 ${104 - radius * 0.85}, ${80 + radius * 0.45} ${104 - radius * 0.6}`}
          stroke="rgba(255,255,255,0.68)"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
};
