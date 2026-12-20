import React, { useEffect, useId, useState } from "react";
import {
  SHELL_THEMES,
  resolveAccentForState,
  type AvatarRenderProps,
} from "./themePalettes";

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

export const AeroOrb: React.FC<AvatarRenderProps> = ({
  state,
  prefs,
  cursorPos,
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

  useEffect(() => {
    if (isIdleThrottled) return;
    if (eco && state === "idle") return;
    if (!isListening && !isSpeaking && !isWorking && !isThinking && !isSuccess) return;
    let f = 0;
    const timer = window.setInterval(() => {
      f += 1;
      setTick(f);
    }, eco ? 110 : 55);
    return () => clearInterval(timer);
  }, [state, eco, isIdleThrottled, isListening, isSpeaking, isWorking, isThinking, isSuccess]);

  const pulseWave = isSpeaking
    ? 0.35 + speechLevel * 0.65 + Math.abs(Math.sin(tick * 0.55)) * 0.3
    : isListening
      ? 0.35 + 0.45 * Math.sin(tick * 0.32)
      : isWorking || isThinking
        ? 0.3 + 0.25 * Math.sin(tick * 0.25)
        : 0.12;

  const coreDx =
    prefs.cursorTracking && !eco && !isSleeping
      ? clamp(cursorPos.x * 5.2, -5.5, 5.5)
      : isThinking
        ? 3.8
        : 0;
  const coreDy =
    prefs.cursorTracking && !eco && !isSleeping
      ? clamp(cursorPos.y * 4.2, -4.5, 4.5)
      : isThinking
        ? -4
        : 0;

  const ringAngle1 = isThinking || isWorking ? (tick * (isWorking ? 9 : 5)) % 360 : 18;
  const ringAngle2 = isThinking || isWorking ? (-tick * (isWorking ? 7 : 4)) % 360 : -24;

  const useFilters = !eco && state !== "idle" && !isSleeping;

  const motionClass = isSuccess
    ? "animate-joy-hop"
    : isError
      ? "animate-error-shake"
      : isSleeping || isIdleSettled || (eco && state === "idle")
        ? ""
        : "animate-float-slow";

  const shadowClass = isSuccess ? "shadow-hop-sync" : "";

  const bloom = useFilters ? `url(#${id("orbBloom")})` : undefined;
  const outerShadow = useFilters ? `url(#${id("orbDrop")})` : undefined;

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
        <radialGradient id={id("glassSphere")} cx="34%" cy="24%" r="78%">
          <stop offset="0%" stopColor={shell.highlight} stopOpacity="0.95" />
          <stop offset="45%" stopColor={shell.base} stopOpacity="0.82" />
          <stop offset="82%" stopColor={shell.mid} stopOpacity="0.9" />
          <stop offset="100%" stopColor={shell.shadow} stopOpacity="0.96" />
        </radialGradient>

        <radialGradient id={id("innerChamber")} cx="44%" cy="38%" r="68%">
          <stop offset="0%" stopColor="#262C38" />
          <stop offset="65%" stopColor="#12161E" />
          <stop offset="100%" stopColor="#07090D" />
        </radialGradient>

        <radialGradient id={id("coreGlow")} cx="42%" cy="36%" r="65%">
          <stop offset="0%" stopColor={accent.innerEdge} />
          <stop offset="45%" stopColor={accent.bright} />
          <stop offset="85%" stopColor={accent.core} />
          <stop offset="100%" stopColor={accent.deep} />
        </radialGradient>

        <radialGradient id={id("orbGround")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#020617" stopOpacity="0.58" />
          <stop offset="65%" stopColor="#0F172A" stopOpacity="0.22" />
          <stop offset="100%" stopColor="#020617" stopOpacity="0" />
        </radialGradient>

        <radialGradient id={id("coreAura")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={accent.bright} stopOpacity="0.5" />
          <stop offset="55%" stopColor={accent.core} stopOpacity="0.18" />
          <stop offset="100%" stopColor={accent.core} stopOpacity="0" />
        </radialGradient>

        {useFilters && (
          <>
            <filter id={id("orbBloom")} x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="3.2" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id={id("orbDrop")} x="-20%" y="-20%" width="140%" height="145%">
              <feDropShadow dx="0" dy="5" stdDeviation="3.8" floodColor="#020617" floodOpacity="0.34" />
            </filter>
          </>
        )}
      </defs>

      <g className={shadowClass} style={isSleeping ? { opacity: 0.25 } : undefined}>
        <ellipse cx="80" cy="154" rx="28" ry="5.5" fill={`url(#${id("orbGround")})`} />
      </g>

      <g className={motionClass} filter={outerShadow}>
        <g
          style={{
            transformOrigin: "80px 80px",
            transform: `rotate(${ringAngle1}deg)`,
          }}
        >
          <ellipse
            cx="80"
            cy="80"
            rx={62 + (isListening ? pulseWave * 5 : 0)}
            ry="22"
            stroke={shell.metalLight}
            strokeWidth="1.6"
            strokeDasharray="18 8 42 10"
            opacity={isSleeping ? 0.25 : 0.72}
          />
          <circle cx={80 + 60} cy="80" r="3.2" fill={accent.bright} filter={bloom} opacity={isSleeping ? 0.3 : 0.95} />
        </g>

        <g
          style={{
            transformOrigin: "80px 80px",
            transform: `rotate(${ringAngle2}deg)`,
          }}
        >
          <ellipse
            cx="80"
            cy="80"
            rx="54"
            ry={19 + (isSpeaking ? pulseWave * 4 : 0)}
            stroke={accent.core}
            strokeWidth={isListening || isSpeaking ? "2" : "1.2"}
            strokeDasharray="28 12"
            opacity={isSleeping ? 0.2 : 0.65}
            filter={bloom}
          />
        </g>

        <circle
          cx="80"
          cy="80"
          r="46"
          fill={`url(#${id("glassSphere")})`}
          stroke={isError ? "rgba(255,77,79,0.8)" : shell.stroke}
          strokeWidth="1.5"
        />
        <circle cx="80" cy="80" r="42" fill="none" stroke={shell.seamHighlight} strokeWidth="0.9" />

        <circle cx="80" cy="80" r="31" fill={`url(#${id("innerChamber")})`} stroke="rgba(255,255,255,0.22)" strokeWidth="1" />

        <g transform={`translate(${coreDx.toFixed(2)}, ${coreDy.toFixed(2)})`}>
          {(isListening || isSpeaking || isWorking) && (
            <>
              <circle
                cx="80"
                cy="80"
                r={(19 + pulseWave * 8).toFixed(2)}
                stroke={accent.core}
                strokeWidth="1.4"
                opacity={(0.6 - pulseWave * 0.2).toFixed(2)}
              />
              <circle
                cx="80"
                cy="80"
                r={(24 + pulseWave * 5).toFixed(2)}
                stroke={accent.bright}
                strokeWidth="1"
                opacity="0.35"
              />
            </>
          )}

          {isSleeping ? (
            <circle cx="80" cy="80" r="11" fill={accent.core} opacity="0.28" />
          ) : isSuccess ? (
            <g filter={bloom}>
              <circle cx="80" cy="80" r="17" fill={`url(#${id("coreGlow")})`} opacity="0.92" />
              <path d="M72 80 L78 86 L89 74" stroke="#FFFFFF" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round" />
            </g>
          ) : (
            <g filter={bloom}>
              {!useFilters && (
                <circle cx="80" cy="80" r="24" fill={`url(#${id("coreAura")})`} />
              )}
              <circle
                cx="80"
                cy="80"
                r={isSpeaking ? (14 + pulseWave * 5.5).toFixed(2) : isListening ? "16.5" : "14.5"}
                fill={`url(#${id("coreGlow")})`}
              />
              <circle cx="75.5" cy="75" r="3.4" fill="#FFFFFF" opacity="0.92" />
              <circle cx="84.5" cy="84" r="1.4" fill="#FFFBEB" opacity="0.82" />
            </g>
          )}
        </g>

        <path
          d="M52 54 C61 42, 82 39, 102 45"
          stroke="rgba(255,255,255,0.68)"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M56 108 C69 118, 92 118, 105 107"
          stroke="rgba(255,255,255,0.28)"
          strokeWidth="1.5"
          strokeLinecap="round"
        />

        {isSleeping && (
          <text x="116" y="34" fill="#94A3B8" fontSize="11" fontWeight="700">
            Zzz
          </text>
        )}
      </g>
    </svg>
  );
};
