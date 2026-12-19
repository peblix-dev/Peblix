import React, { useEffect, useId, useState } from "react";
import {
  SHELL_THEMES,
  resolveAccentForState,
  type AvatarRenderProps,
} from "./themePalettes";

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

export const CyberCat: React.FC<AvatarRenderProps> = ({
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

  const [blinking, setBlinking] = useState(false);
  const [tick, setTick] = useState(0);

  const shell = SHELL_THEMES[prefs.shellTheme] || SHELL_THEMES["pearl-white"];
  const accent = resolveAccentForState(state, prefs.eyeAccent);
  const eco = Boolean(prefs.ecoMode);

  const isError = state === "error";
  const isSleeping = state === "sleeping" || isIdleThrottled;
  const isListening = state === "listening";
  const isSpeaking = state === "speaking";
  const isSuccess = state === "success";
  const isWorking = state === "working";
  const isThinking = state === "thinking";

  useEffect(() => {
    if (isSleeping || isError || isSuccess || isIdleSettled || (eco && state === "idle")) {
      setBlinking(false);
      return;
    }
    let alive = true;
    let t1: number | undefined;
    let t2: number | undefined;
    const schedule = () => {
      t1 = window.setTimeout(() => {
        if (!alive) return;
        setBlinking(true);
        t2 = window.setTimeout(() => {
          if (!alive) return;
          setBlinking(false);
          schedule();
        }, 140);
      }, 3700 + Math.random() * 1200);
    };
    schedule();
    return () => {
      alive = false;
      if (t1) clearTimeout(t1);
      if (t2) clearTimeout(t2);
    };
  }, [state, isSleeping, isError, isSuccess, eco]);

  useEffect(() => {
    if (isIdleThrottled) return;
    if (!isListening && !isSpeaking && !isWorking && !isSuccess) return;
    let f = 0;
    const timer = window.setInterval(() => {
      f += 1;
      setTick(f);
    }, eco ? 115 : 65);
    return () => clearInterval(timer);
  }, [eco, isIdleThrottled, isListening, isSpeaking, isWorking, isSuccess]);

  const track = prefs.cursorTracking && !eco;
  const eyeDx =
    state === "idle" && track && !isIdleThrottled
      ? clamp(cursorPos.x * 4.5, -4.8, 4.8)
      : isThinking
        ? 3.2
        : isWorking
          ? Math.sin(tick * 0.25) * 1.8
          : 0;
  const eyeDy =
    state === "idle" && track && !isIdleThrottled
      ? clamp(cursorPos.y * 3.2, -3.5, 3.5)
      : isThinking
        ? -4
        : 0;

  const earTwitchL = isListening ? -4 + Math.sin(tick * 0.45) * 5.5 : isSuccess ? Math.sin(tick * 0.7) * 7 : 0;
  const earTwitchR = isListening ? 4 - Math.sin(tick * 0.45) * 5.5 : isSuccess ? -Math.sin(tick * 0.7) * 7 : 0;
  const headTilt = isThinking ? -7 : isError ? 5 : 0;
  const speakAmp = isSpeaking ? 0.45 + Math.abs(Math.sin(tick * 0.6)) * 0.5 + speechLevel * 0.45 : 0;

  const useFilters = !eco && state !== "idle" && !isSleeping;

  const motionClass = isSuccess
    ? "animate-joy-hop"
    : isError
      ? "animate-error-shake"
      : isSleeping || isIdleSettled || (eco && state === "idle")
        ? ""
        : "animate-float-slow";

  const shadowClass = isSuccess ? "shadow-hop-sync" : "";

  const bloom = useFilters ? `url(#${id("catBloom")})` : undefined;
  const silhouette = useFilters ? `url(#${id("catDrop")})` : undefined;

  const renderCatEye = (cx: number, cy: number) => (
    <g
      style={{
        transformOrigin: `${cx}px ${cy}px`,
        transform: blinking ? "scaleY(0.1)" : "scaleY(1)",
        transition: "transform 85ms ease-out",
      }}
    >
      {!useFilters && !isSleeping && (
        <circle cx={cx} cy={cy} r="14.5" fill={`url(#${id("catEyeAura")})`} />
      )}
      <circle cx={cx} cy={cy} r={isListening ? 11.2 : 10.2} fill={`url(#${id("catIris")})`} filter={bloom} />
      <circle cx={cx} cy={cy} r="7.8" fill="none" stroke={accent.innerEdge} strokeWidth="0.9" opacity="0.65" />
      <ellipse cx={cx} cy={cy} rx="3.4" ry="5.6" fill={accent.pupilTint} />
      <circle cx={cx + 2.2} cy={cy - 2.4} r="2" fill="#FFFFFF" opacity="0.95" />
      <circle cx={cx - 1.8} cy={cy + 2} r="0.9" fill="#FFFBEB" opacity="0.85" />
    </g>
  );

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
        <radialGradient id={id("catHead")} cx="34%" cy="22%" r="82%">
          <stop offset="0%" stopColor={shell.highlight} />
          <stop offset="38%" stopColor={shell.base} />
          <stop offset="76%" stopColor={shell.mid} />
          <stop offset="100%" stopColor={shell.shadow} />
        </radialGradient>

        <linearGradient id={id("catMetal")} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor={shell.metalLight} />
          <stop offset="50%" stopColor={shell.metalMid} />
          <stop offset="100%" stopColor={shell.metalDark} />
        </linearGradient>

        <radialGradient id={id("catVisor")} cx="36%" cy="24%" r="84%">
          <stop offset="0%" stopColor="#222630" />
          <stop offset="52%" stopColor="#14161C" />
          <stop offset="100%" stopColor="#080A0E" />
        </radialGradient>

        <radialGradient id={id("catIris")} cx="44%" cy="38%" r="60%">
          <stop offset="0%" stopColor={accent.innerEdge} />
          <stop offset="44%" stopColor={accent.bright} />
          <stop offset="84%" stopColor={accent.core} />
          <stop offset="100%" stopColor={accent.deep} />
        </radialGradient>

        <linearGradient id={id("catSheen")} x1="34" y1="30" x2="104" y2="82" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.14" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>

        <radialGradient id={id("catShadow")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#020617" stopOpacity="0.62" />
          <stop offset="65%" stopColor="#0F172A" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#020617" stopOpacity="0" />
        </radialGradient>

        <clipPath id={id("catVisorClip")}>
          <rect x="33" y="34" width="94" height="62" rx="26" />
        </clipPath>

        <radialGradient id={id("catEyeAura")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor={accent.bright} stopOpacity="0.45" />
          <stop offset="65%" stopColor={accent.core} stopOpacity="0.14" />
          <stop offset="100%" stopColor={accent.core} stopOpacity="0" />
        </radialGradient>

        {useFilters && (
          <>
            <filter id={id("catBloom")} x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="2.5" result="blur" />
              <feMerge>
                <feMergeNode in="blur" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>
            <filter id={id("catDrop")} x="-20%" y="-20%" width="140%" height="145%">
              <feDropShadow dx="0" dy="4" stdDeviation="3.2" floodColor="#020617" floodOpacity="0.34" />
            </filter>
          </>
        )}
      </defs>

      <g className={shadowClass} style={isSleeping ? { opacity: 0.25 } : undefined}>
        <ellipse cx="80" cy="157" rx="29" ry="5.5" fill={`url(#${id("catShadow")})`} />
      </g>

      <g className={motionClass} filter={silhouette}>
        <path
          d="M104 126 C126 125, 134 111, 126 98"
          stroke={`url(#${id("catMetal")})`}
          strokeWidth="6.5"
          strokeLinecap="round"
        />
        <circle cx="126" cy="98" r="4" fill={accent.core} opacity={isSleeping ? 0.35 : 0.9} filter={bloom} />

        <rect x="59" y="139" width="16" height="11.5" rx="5.7" fill={`url(#${id("catHead")})`} stroke={shell.stroke} strokeWidth="0.9" />
        <rect x="85" y="139" width="16" height="11.5" rx="5.7" fill={`url(#${id("catHead")})`} stroke={shell.stroke} strokeWidth="0.9" />

        <rect x="54" y="103" width="52" height="38" rx="19" fill={`url(#${id("catHead")})`} stroke={shell.stroke} strokeWidth="1" />
        <rect x="66" y="114" width="28" height="16" rx="8" fill={`url(#${id("catMetal")})`} fillOpacity="0.22" stroke={shell.seamShadow} strokeWidth="0.8" />
        <circle cx="80" cy="122" r="4" fill={isSleeping ? "#64748B" : accent.core} filter={bloom} />

        <rect
          x="39"
          y="109"
          width="14"
          height="22"
          rx="7"
          fill={`url(#${id("catHead")})`}
          stroke={shell.stroke}
          strokeWidth="0.95"
          transform={isSuccess ? "rotate(36 46 112)" : "rotate(8 46 112)"}
        />
        <rect
          x="107"
          y="109"
          width="14"
          height="22"
          rx="7"
          fill={`url(#${id("catHead")})`}
          stroke={shell.stroke}
          strokeWidth="0.95"
          transform={isSuccess ? "rotate(-36 114 112)" : "rotate(-8 114 112)"}
        />

        <g
          style={{
            transformOrigin: "80px 96px",
            transform: `rotate(${headTilt}deg)`,
            transition: "transform 280ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          <g
            style={{
              transformOrigin: "44px 36px",
              transform: `rotate(${earTwitchL.toFixed(1)}deg)`,
              transition: "transform 160ms ease-out",
            }}
          >
            <path d="M32 45 L39 11 L65 31 Z" fill={`url(#${id("catHead")})`} stroke={shell.stroke} strokeWidth="1.2" strokeLinejoin="round" />
            <path d="M38 39 L42 18 L58 31 Z" fill="#334155" />
            <path d="M41 35 L43.5 22 L53 30 Z" fill={accent.core} opacity={isSleeping ? 0.35 : 0.9} filter={bloom} />
          </g>

          <g
            style={{
              transformOrigin: "116px 36px",
              transform: `rotate(${earTwitchR.toFixed(1)}deg)`,
              transition: "transform 160ms ease-out",
            }}
          >
            <path d="M128 45 L121 11 L95 31 Z" fill={`url(#${id("catHead")})`} stroke={shell.stroke} strokeWidth="1.2" strokeLinejoin="round" />
            <path d="M122 39 L118 18 L102 31 Z" fill="#334155" />
            <path d="M119 35 L116.5 22 L107 30 Z" fill={accent.core} opacity={isSleeping ? 0.35 : 0.9} filter={bloom} />
          </g>

          <rect
            x="24"
            y="25"
            width="112"
            height="80"
            rx="36"
            fill={`url(#${id("catHead")})`}
            stroke={isError ? "rgba(255,77,79,0.75)" : shell.stroke}
            strokeWidth="1.25"
          />
          <path d="M46 29.5 C64 27, 96 27, 112 29.8" stroke={shell.seamHighlight} strokeWidth="2.4" strokeLinecap="round" />

          <rect
            x="33"
            y="34"
            width="94"
            height="62"
            rx="26"
            fill={`url(#${id("catVisor")})`}
            stroke="rgba(148,163,184,0.28)"
            strokeWidth="1.2"
          />

          <g clipPath={`url(#${id("catVisorClip")})`}>
            <g transform={`translate(${eyeDx.toFixed(2)}, ${eyeDy.toFixed(2)})`}>
              {isSleeping ? (
                <g filter={bloom}>
                  <path d="M49 61 Q59 67 69 61" stroke={accent.core} strokeWidth="3" strokeLinecap="round" opacity="0.6" />
                  <path d="M91 61 Q101 67 111 61" stroke={accent.core} strokeWidth="3" strokeLinecap="round" opacity="0.6" />
                </g>
              ) : isSuccess ? (
                <g filter={bloom}>
                  <path d="M49 62 Q59 49 69 62" stroke={accent.bright} strokeWidth="4" strokeLinecap="round" />
                  <path d="M91 62 Q101 49 111 62" stroke={accent.bright} strokeWidth="4" strokeLinecap="round" />
                </g>
              ) : isError ? (
                <g filter={bloom}>
                  <path d="M49 52 L67 57" stroke="#FF7875" strokeWidth="2.5" strokeLinecap="round" />
                  <path d="M111 52 L93 57" stroke="#FF7875" strokeWidth="2.5" strokeLinecap="round" />
                  <circle cx="59" cy="61" r="8.8" fill="#FF4D4F" />
                  <circle cx="101" cy="61" r="8.8" fill="#FF4D4F" />
                  <circle cx="59" cy="61" r="3.8" fill="#2A0808" />
                  <circle cx="101" cy="61" r="3.8" fill="#2A0808" />
                </g>
              ) : (
                <>
                  {renderCatEye(59, 60)}
                  {renderCatEye(101, 60)}
                </>
              )}
            </g>

            <polygon points="77.5,71 82.5,71 80,74" fill={accent.bright} opacity={isSleeping ? 0.45 : 0.9} />
            {isSpeaking ? (
              <ellipse cx="80" cy="79" rx="6.5" ry={Math.max(2.5, 2.2 + speakAmp * 4.5)} fill={accent.bright} filter={bloom} />
            ) : isError ? (
              <path d="M73 81 Q80 76 87 81" stroke="#FF4D4F" strokeWidth="2.2" strokeLinecap="round" />
            ) : (
              <path
                d="M72 77.5 Q76 82 80 77.5 Q84 82 88 77.5"
                stroke={accent.core}
                strokeWidth="2.2"
                strokeLinecap="round"
                opacity={isSleeping ? 0.5 : 0.92}
              />
            )}

            <path d="M38 68 H46 M39 74 H46" stroke={accent.core} strokeWidth="1.5" strokeLinecap="round" opacity="0.52" />
            <path d="M114 68 H122 M114 74 H121" stroke={accent.core} strokeWidth="1.5" strokeLinecap="round" opacity="0.52" />

            <path d="M33 34 H108 C90 44, 65 60, 33 80 Z" fill={`url(#${id("catSheen")})`} />
          </g>

          {isSleeping && (
            <text x="117" y="24" fill="#94A3B8" fontSize="11" fontWeight="700">
              Zzz
            </text>
          )}
        </g>
      </g>
    </svg>
  );
};
