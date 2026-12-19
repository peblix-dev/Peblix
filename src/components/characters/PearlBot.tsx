import React, { useEffect, useId, useState } from "react";
import {
  SHELL_THEMES,
  resolveAccentForState,
  type AvatarRenderProps,
} from "./themePalettes";

const clamp = (val: number, min: number, max: number) => Math.max(min, Math.min(max, val));

export const PearlBot: React.FC<AvatarRenderProps> = ({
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
  const [phaseTick, setPhaseTick] = useState(0);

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

  // Natural blink every 4-5s only when active & not settled/sleeping
  useEffect(() => {
    if (isSleeping || isError || isSuccess || isIdleSettled) {
      setBlinking(false);
      return;
    }
    if (eco && state === "idle") {
      setBlinking(false);
      return;
    }
    let alive = true;
    let blinkTimeout: number | undefined;
    let loopTimeout: number | undefined;

    const schedule = () => {
      const waitMs = 3900 + Math.random() * 1100;
      loopTimeout = window.setTimeout(() => {
        if (!alive) return;
        setBlinking(true);
        blinkTimeout = window.setTimeout(() => {
          if (!alive) return;
          setBlinking(false);
          schedule();
        }, 145);
      }, waitMs);
    };
    schedule();

    return () => {
      alive = false;
      if (loopTimeout) clearTimeout(loopTimeout);
      if (blinkTimeout) clearTimeout(blinkTimeout);
    };
  }, [state, isSleeping, isError, isSuccess, eco]);

  // Smooth phase tick ONLY for active states (NEVER in idle or sleeping)
  useEffect(() => {
    if (isIdleThrottled || isIdleSettled) return;
    if (
      state !== "listening" &&
      state !== "speaking" &&
      state !== "working"
    ) {
      return;
    }
    let frame = 0;
    const intervalMs = eco ? 120 : 65;
    const timer = window.setInterval(() => {
      frame += 1;
      setPhaseTick(frame);
    }, intervalMs);
    return () => clearInterval(timer);
  }, [state, eco, isIdleThrottled]);

  let eyeDx = 0;
  let eyeDy = 0;
  const track = prefs.cursorTracking && !eco;
  if (state === "idle" && track && !isIdleThrottled) {
    eyeDx = clamp(cursorPos.x * 4.8, -5.2, 5.2);
    eyeDy = clamp(cursorPos.y * 3.4, -3.8, 3.8);
  } else if (isThinking) {
    eyeDx = 3.2;
    eyeDy = -4.2;
  } else if (isWorking) {
    eyeDx = Math.sin(phaseTick * 0.28) * 1.9 + (track ? clamp(cursorPos.x * 1.5, -2, 2) : 0);
    eyeDy = 1.1;
  } else if (isListening && track) {
    eyeDx = clamp(cursorPos.x * 2.2, -2.5, 2.5);
    eyeDy = clamp(cursorPos.y * 1.6, -2, 2);
  } else if (isSpeaking && track) {
    eyeDx = clamp(cursorPos.x * 2.4, -2.8, 2.8);
    eyeDy = clamp(cursorPos.y * 1.6, -2, 2);
  }

  const headTilt = isThinking ? -7.5 : isError ? 5 : isListening ? -2 : 0;

  const earLedColor = isError
    ? "#FF4D4F"
    : isSleeping
      ? "#64748B"
      : isSuccess
        ? "#10B981"
        : accent.core;

  const chestLedColor = isError ? "#FF4D4F" : isSleeping ? "#64748B" : accent.core;

  const speakingPulse = isSpeaking
    ? 0.52 + Math.abs(Math.sin(phaseTick * 0.65)) * 0.48 + speechLevel * 0.45
    : 0;
  const listenPulse = isListening ? 0.5 + 0.5 * Math.sin(phaseTick * 0.35) : 0;
  const listenRingScale = isListening ? 1 + Math.sin(phaseTick * 0.35) * 0.13 : 1;

  const amberSpillOpacity = isError
    ? 0.28
    : isSleeping
      ? 0.04
      : isListening
        ? 0.24 + listenPulse * 0.08
        : isSpeaking
          ? 0.22 + speakingPulse * 0.12
          : isWorking
            ? 0.24
            : isSuccess
              ? 0.26
              : isThinking
                ? 0.2
                : 0.13;

  const bounceOpacity = isSleeping
    ? 0.04
    : isError
      ? 0.24
      : isListening || isSpeaking
        ? 0.26 + (isSpeaking ? speakingPulse * 0.1 : listenPulse * 0.08)
        : isWorking
          ? 0.22
          : 0.14;

  // Stop continuous 60fps repaints & SVG filters in Idle, Sleeping, or settled state
  const useFilters = !eco && state !== "idle" && !isSleeping;
  const bodyMotionClass = isSuccess
    ? "animate-joy-hop"
    : isError
      ? "animate-error-shake"
      : isSleeping || isIdleSettled || (eco && state === "idle")
        ? ""
        : "animate-float-slow";

  const shadowClass = isSuccess ? "shadow-hop-sync" : "";

  const bloomFilterAttr = useFilters ? `url(#${id("amberBloom")})` : undefined;
  const silhouetteFilterAttr = useFilters ? `url(#${id("ceramicSilhouette")})` : undefined;

  const irisRadius = isListening ? 11.4 : 10.6;
  const pupilRadius = isListening ? 4.3 : 4.8;

  const renderThreeDEye = (cx: number, cy: number, keyPrefix: string) => (
    <g
      key={keyPrefix}
      style={{
        transformOrigin: `${cx}px ${cy}px`,
        transform: blinking ? "scaleY(0.11)" : "scaleY(1)",
        transition: "transform 85ms cubic-bezier(0.22, 1, 0.36, 1)",
      }}
    >
      <circle
        cx={cx}
        cy={cy}
        r={irisRadius + 3.4}
        fill={`url(#${id("eyeHalo")})`}
        opacity={isListening ? 0.85 + listenPulse * 0.15 : isSpeaking ? 0.72 + speakingPulse * 0.22 : 0.65}
      />
      <circle
        cx={cx}
        cy={cy}
        r={irisRadius}
        fill={`url(#${id("amberIris")})`}
        filter={bloomFilterAttr}
      />
      <circle
        cx={cx}
        cy={cy}
        r={irisRadius - 2.1}
        fill="none"
        stroke={accent.innerEdge}
        strokeWidth="1.05"
        opacity="0.72"
      />
      <circle cx={cx} cy={cy} r={pupilRadius} fill={`url(#${id("pupilCore")})`} />
      <circle cx={cx + 2.3} cy={cy - 2.5} r="2.15" fill="#FFFFFF" opacity="0.96" />
      <circle cx={cx - 1.9} cy={cy + 2.1} r="0.95" fill="#FFFBEB" opacity="0.88" />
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
        <radialGradient id={id("ceramicHead")} cx="32%" cy="20%" r="82%" fx="28%" fy="16%">
          <stop offset="0%" stopColor={shell.highlight} />
          <stop offset="34%" stopColor={shell.base} />
          <stop offset="72%" stopColor={shell.mid} />
          <stop offset="100%" stopColor={shell.shadow} />
        </radialGradient>

        <radialGradient id={id("ceramicBody")} cx="34%" cy="22%" r="80%">
          <stop offset="0%" stopColor={shell.highlight} />
          <stop offset="38%" stopColor={shell.base} />
          <stop offset="76%" stopColor={shell.mid} />
          <stop offset="100%" stopColor={shell.shadow} />
        </radialGradient>

        <linearGradient id={id("ceramicLimb")} x1="0%" y1="10%" x2="100%" y2="90%">
          <stop offset="0%" stopColor={shell.highlight} />
          <stop offset="45%" stopColor={shell.base} />
          <stop offset="80%" stopColor={shell.mid} />
          <stop offset="100%" stopColor={shell.shadow} />
        </linearGradient>

        <radialGradient id={id("chinBounce")} cx="50%" cy="15%" r="80%">
          <stop offset="0%" stopColor={accent.core} stopOpacity="0.85" />
          <stop offset="55%" stopColor={accent.core} stopOpacity="0.28" />
          <stop offset="100%" stopColor={accent.core} stopOpacity="0" />
        </radialGradient>

        <radialGradient id={id("oledVisor")} cx="36%" cy="24%" r="84%">
          <stop offset="0%" stopColor="#222630" />
          <stop offset="52%" stopColor="#14161C" />
          <stop offset="100%" stopColor="#090B0F" />
        </radialGradient>

        <linearGradient id={id("visorBezel")} x1="32" y1="24" x2="128" y2="98" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#94A3B8" stopOpacity="0.55" />
          <stop offset="45%" stopColor="#475569" stopOpacity="0.35" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.72" />
        </linearGradient>

        <linearGradient id={id("glassSheen")} x1="34" y1="25" x2="105" y2="80" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.14" />
          <stop offset="48%" stopColor="#FFFFFF" stopOpacity="0.06" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>

        <radialGradient id={id("visorSpill")} cx="50%" cy="54%" r="54%">
          <stop offset="0%" stopColor={accent.core} stopOpacity="0.95" />
          <stop offset="55%" stopColor={accent.core} stopOpacity="0.35" />
          <stop offset="100%" stopColor={accent.core} stopOpacity="0" />
        </radialGradient>

        <radialGradient id={id("eyeHalo")} cx="50%" cy="50%" r="50%">
          <stop offset="30%" stopColor={accent.core} stopOpacity="0.7" />
          <stop offset="72%" stopColor={accent.core} stopOpacity="0.24" />
          <stop offset="100%" stopColor={accent.core} stopOpacity="0" />
        </radialGradient>

        <radialGradient id={id("amberIris")} cx="44%" cy="38%" r="60%">
          <stop offset="0%" stopColor={accent.innerEdge} />
          <stop offset="42%" stopColor={accent.bright} />
          <stop offset="82%" stopColor={accent.core} />
          <stop offset="100%" stopColor={accent.deep} />
        </radialGradient>

        <radialGradient id={id("pupilCore")} cx="42%" cy="38%" r="62%">
          <stop offset="0%" stopColor={accent.pupilTint} />
          <stop offset="68%" stopColor="#090705" />
          <stop offset="100%" stopColor="#020202" />
        </radialGradient>

        <linearGradient id={id("brushedSilver")} x1="15%" y1="5%" x2="88%" y2="95%">
          <stop offset="0%" stopColor={shell.metalLight} />
          <stop offset="48%" stopColor={shell.metalMid} />
          <stop offset="100%" stopColor={shell.metalDark} />
        </linearGradient>

        <radialGradient id={id("silverCap")} cx="38%" cy="32%" r="72%">
          <stop offset="0%" stopColor={shell.metalLight} />
          <stop offset="56%" stopColor={shell.metalMid} />
          <stop offset="100%" stopColor={shell.metalDark} />
        </radialGradient>

        <radialGradient id={id("ballJoint")} cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#94A3B8" />
          <stop offset="52%" stopColor="#64748B" />
          <stop offset="100%" stopColor="#475569" />
        </radialGradient>

        <radialGradient id={id("groundShadow")} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#020617" stopOpacity="0.62" />
          <stop offset="60%" stopColor="#0F172A" stopOpacity="0.28" />
          <stop offset="100%" stopColor="#020617" stopOpacity="0" />
        </radialGradient>

        <clipPath id={id("visorClip")}>
          <rect x="33" y="26" width="94" height="68" rx="28" />
        </clipPath>

        {useFilters && (
          <>
            <filter id={id("amberBloom")} x="-60%" y="-60%" width="220%" height="220%">
              <feGaussianBlur stdDeviation="2.6" result="glow" />
              <feMerge>
                <feMergeNode in="glow" />
                <feMergeNode in="SourceGraphic" />
              </feMerge>
            </filter>

            <filter id={id("ceramicSilhouette")} x="-20%" y="-20%" width="140%" height="145%">
              <feDropShadow
                dx="0"
                dy="4"
                stdDeviation="3.2"
                floodColor={isError ? "#991B1B" : isWorking ? accent.deep : "#020617"}
                floodOpacity={isError ? "0.42" : "0.34"}
              />
            </filter>
          </>
        )}
      </defs>

      {/* Grounded Hovering Elliptical Shadow */}
      <g className={shadowClass} style={isSleeping ? { opacity: 0.28 } : undefined}>
        <ellipse cx="80" cy="157" rx={isSuccess ? "23" : "30"} ry="5.5" fill={`url(#${id("groundShadow")})`} />
      </g>

      <g className={bodyMotionClass} filter={silhouetteFilterAttr}>
        {/* Legs + Hip Joints */}
        <circle cx="66" cy="138" r="5" fill={`url(#${id("ballJoint")})`} />
        <circle cx="94" cy="138" r="5" fill={`url(#${id("ballJoint")})`} />

        <rect
          x="57"
          y="138.5"
          width="18"
          height="12.5"
          rx="6.25"
          fill={`url(#${id("ceramicLimb")})`}
          stroke={shell.stroke}
          strokeWidth="0.9"
        />
        <ellipse cx="66" cy="148.5" rx="7.6" ry="2.2" fill={`url(#${id("brushedSilver")})`} opacity="0.85" />
        <path d="M61 141.2 H71" stroke={shell.seamHighlight} strokeWidth="1.3" strokeLinecap="round" />

        <rect
          x="85"
          y="138.5"
          width="18"
          height="12.5"
          rx="6.25"
          fill={`url(#${id("ceramicLimb")})`}
          stroke={shell.stroke}
          strokeWidth="0.9"
        />
        <ellipse cx="94" cy="148.5" rx="7.6" ry="2.2" fill={`url(#${id("brushedSilver")})`} opacity="0.85" />
        <path d="M89 141.2 H99" stroke={shell.seamHighlight} strokeWidth="1.3" strokeLinecap="round" />

        {/* Shoulder Joints */}
        <circle cx="49" cy="113" r="5.2" fill={`url(#${id("ballJoint")})`} />
        <circle cx="111" cy="113" r="5.2" fill={`url(#${id("ballJoint")})`} />

        {/* Left Arm */}
        <g
          className={isWorking && !eco ? "arm-work-left" : "transition-transform duration-300"}
          style={{
            transformOrigin: "49px 113px",
            transform: isSuccess
              ? "rotate(46deg)"
              : isSpeaking
                ? `rotate(${(15 + speakingPulse * 9).toFixed(1)}deg)`
                : isListening
                  ? "rotate(14deg)"
                  : "rotate(8deg)",
          }}
        >
          <rect
            x="35.5"
            y="108"
            width="15"
            height="24"
            rx="7.5"
            fill={`url(#${id("ceramicLimb")})`}
            stroke={shell.stroke}
            strokeWidth="0.95"
          />
          <path d="M39.5 112 V123" stroke={shell.seamHighlight} strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="43" cy="128" r="4.6" fill={`url(#${id("ballJoint")})`} />
          <circle cx="43" cy="128" r="2.6" fill={`url(#${id("silverCap")})`} />
        </g>

        {/* Right Arm */}
        <g
          className={isWorking && !eco ? "arm-work-right" : "transition-transform duration-300"}
          style={{
            transformOrigin: "111px 113px",
            transform: isSuccess
              ? "rotate(-46deg)"
              : isSpeaking
                ? `rotate(${-(15 + speakingPulse * 9).toFixed(1)}deg)`
                : isListening
                  ? "rotate(-14deg)"
                  : "rotate(-8deg)",
          }}
        >
          <rect
            x="109.5"
            y="108"
            width="15"
            height="24"
            rx="7.5"
            fill={`url(#${id("ceramicLimb")})`}
            stroke={shell.stroke}
            strokeWidth="0.95"
          />
          <path d="M113.5 112 V123" stroke={shell.seamHighlight} strokeWidth="1.4" strokeLinecap="round" />
          <circle cx="117" cy="128" r="4.6" fill={`url(#${id("ballJoint")})`} />
          <circle cx="117" cy="128" r="2.6" fill={`url(#${id("silverCap")})`} />
        </g>

        {/* Neck Joint */}
        <rect x="70" y="97" width="20" height="8" rx="4" fill={`url(#${id("ballJoint")})`} />

        {/* Torso */}
        <rect
          x="51"
          y="101"
          width="58"
          height="40"
          rx="19.5"
          fill={`url(#${id("ceramicBody")})`}
          stroke={shell.stroke}
          strokeWidth="1"
        />
        <path
          d="M58 106 C65 103, 74 103, 81 103.5"
          stroke={shell.seamHighlight}
          strokeWidth="2"
          strokeLinecap="round"
        />
        <ellipse
          cx="80"
          cy="108"
          rx="19"
          ry="6.5"
          fill={`url(#${id("chinBounce")})`}
          opacity={bounceOpacity}
        />

        {/* Chest Panel Seam & LED */}
        <rect
          x="62"
          y="111"
          width="36"
          height="21"
          rx="10.5"
          fill={`url(#${id("brushedSilver")})`}
          fillOpacity="0.18"
          stroke={shell.seamShadow}
          strokeWidth="0.9"
        />
        <rect
          x="63"
          y="112"
          width="34"
          height="19"
          rx="9.5"
          fill="none"
          stroke={shell.seamHighlight}
          strokeWidth="0.8"
        />
        <rect x="73" y="119" width="14" height="5" rx="2.5" fill="#1E293B" stroke="rgba(148,163,184,0.45)" strokeWidth="0.7" />
        <rect
          x="74.5"
          y="120.1"
          width="11"
          height="2.8"
          rx="1.4"
          fill={chestLedColor}
          opacity={isSleeping ? 0.35 : isSpeaking ? 0.78 + speakingPulse * 0.22 : 0.96}
          filter={bloomFilterAttr}
        />

        {/* Head Assembly */}
        <g
          style={{
            transformOrigin: "80px 96px",
            transform: `rotate(${headTilt}deg)`,
            transition: "transform 300ms cubic-bezier(0.22, 1, 0.36, 1)",
          }}
        >
          {/* Antenna Node */}
          <rect x="76.5" y="10" width="7" height="8.5" rx="3" fill={`url(#${id("brushedSilver")})`} stroke={shell.stroke} strokeWidth="0.8" />
          <circle
            cx="80"
            cy="8.5"
            r="4.2"
            fill={earLedColor}
            opacity={isSleeping ? 0.42 : 0.96}
            filter={bloomFilterAttr}
          />
          <circle cx="78.8" cy="7.3" r="1.15" fill="#FFFBEB" opacity="0.9" />

          {/* Circular Brushed Silver Ear Modules */}
          {[23.5, 136.5].map((ex, idx) => (
            <g key={idx}>
              <circle cx={ex} cy="60" r="13.5" fill={`url(#${id("silverCap")})`} stroke={shell.stroke} strokeWidth="1" />
              <circle cx={ex} cy="60" r="10.2" fill="none" stroke="rgba(255,255,255,0.42)" strokeWidth="0.8" />
              <circle cx={ex} cy="60" r="8.2" fill="#475569" stroke="#334155" strokeWidth="0.7" />
              <circle
                cx={ex}
                cy="60"
                r="6.2"
                fill="none"
                stroke={earLedColor}
                strokeWidth={isListening || isSpeaking ? "1.65" : "1.1"}
                opacity={
                  isSleeping
                    ? 0.25
                    : isListening
                      ? 0.68 + listenPulse * 0.32
                      : isSpeaking
                        ? 0.65 + speakingPulse * 0.35
                        : 0.72
                }
                filter={bloomFilterAttr}
              />
              <circle cx={ex} cy="60" r="3.4" fill={`url(#${id("brushedSilver")})`} />
            </g>
          ))}

          {/* Head Shell */}
          <rect
            x="24"
            y="17"
            width="112"
            height="86"
            rx="38"
            fill={`url(#${id("ceramicHead")})`}
            stroke={isError ? "rgba(248,113,113,0.75)" : shell.stroke}
            strokeWidth="1.25"
          />

          {/* Industrial Seam Lines */}
          <rect x="27.5" y="20.5" width="105" height="79" rx="34.8" fill="none" stroke={shell.seamShadow} strokeWidth="0.85" />
          <rect x="28.3" y="21.3" width="103.4" height="77.4" rx="34" fill="none" stroke={shell.seamHighlight} strokeWidth="0.75" />

          {/* Clearcoat Forehead Highlight */}
          <path d="M44 21.8 C60 18.8, 86 18.8, 108 22.2" stroke={shell.seamHighlight} strokeWidth="2.8" strokeLinecap="round" />

          {/* Chin Bounce Light */}
          <ellipse cx="80" cy="98.5" rx="25" ry="3.6" fill={`url(#${id("chinBounce")})`} opacity={bounceOpacity} />

          {/* Recessed Visor Bezel & OLED Glass */}
          <rect x="31.8" y="24.8" width="96.4" height="70.4" rx="29.2" fill="none" stroke={`url(#${id("visorBezel")})`} strokeWidth="1.6" />
          <rect
            x="33"
            y="26"
            width="94"
            height="68"
            rx="28"
            fill={`url(#${id("oledVisor")})`}
            stroke={isError ? "rgba(255,77,79,0.65)" : "rgba(15,23,42,0.95)"}
            strokeWidth="1.2"
          />

          <g clipPath={`url(#${id("visorClip")})`}>
            <ellipse cx="80" cy="58" rx="41" ry="26" fill={`url(#${id("visorSpill")})`} opacity={amberSpillOpacity} />
            {isError && <rect x="33" y="26" width="94" height="68" rx="28" fill="rgba(255, 77, 79, 0.14)" />}

            <g transform={`translate(${eyeDx.toFixed(2)}, ${eyeDy.toFixed(2)})`}>
              {isListening && (
                <>
                  <circle cx="59" cy="56" r={14.8 * listenRingScale} stroke={accent.core} strokeWidth="1.4" opacity={(0.65 - listenPulse * 0.25).toFixed(2)} />
                  <circle cx="101" cy="56" r={14.8 * listenRingScale} stroke={accent.core} strokeWidth="1.4" opacity={(0.65 - listenPulse * 0.25).toFixed(2)} />
                </>
              )}

              {isSleeping ? (
                <g filter={bloomFilterAttr}>
                  <path d="M50 58 Q59 64.5 68 58" stroke={accent.core} strokeWidth="3.1" strokeLinecap="round" opacity="0.6" />
                  <path d="M92 58 Q101 64.5 110 58" stroke={accent.core} strokeWidth="3.1" strokeLinecap="round" opacity="0.6" />
                </g>
              ) : isSuccess ? (
                <g filter={bloomFilterAttr}>
                  <path d="M49 58.5 Q59 45.5 69 58.5" stroke={accent.bright} strokeWidth="4.1" strokeLinecap="round" />
                  <path d="M91 58.5 Q101 45.5 111 58.5" stroke={accent.bright} strokeWidth="4.1" strokeLinecap="round" />
                </g>
              ) : isError ? (
                <g filter={bloomFilterAttr}>
                  <path d="M49 48.5 L67 53.5" stroke="#FF7875" strokeWidth="2.5" strokeLinecap="round" />
                  <path d="M111 48.5 L93 53.5" stroke="#FF7875" strokeWidth="2.5" strokeLinecap="round" />
                  <circle cx="59" cy="59" r="9.2" fill="#FF4D4F" />
                  <circle cx="101" cy="59" r="9.2" fill="#FF4D4F" />
                  <circle cx="59" cy="59" r="4.3" fill="#2A0808" />
                  <circle cx="101" cy="59" r="4.3" fill="#2A0808" />
                  <circle cx="61" cy="57" r="1.9" fill="#FFFFFF" opacity="0.92" />
                  <circle cx="103" cy="57" r="1.9" fill="#FFFFFF" opacity="0.92" />
                </g>
              ) : (
                <>
                  {renderThreeDEye(59, 56, "left-eye")}
                  {renderThreeDEye(101, 56, "right-eye")}
                </>
              )}
            </g>

            {isSleeping ? (
              <circle cx="80" cy="76.5" r="2.1" fill={accent.core} opacity="0.48" />
            ) : isSuccess ? (
              <path d="M69 73 Q80 83 91 73" stroke={accent.bright} strokeWidth="2.9" strokeLinecap="round" filter={bloomFilterAttr} />
            ) : isError ? (
              <path d="M71 78.5 Q80 72 89 78.5" stroke="#FF4D4F" strokeWidth="2.5" strokeLinecap="round" filter={bloomFilterAttr} />
            ) : isSpeaking ? (
              <rect
                x="71"
                y={75.5 - speakingPulse * 3.4}
                width="18"
                height={Math.max(4.2, 3.6 + speakingPulse * 7.4)}
                rx="4.6"
                fill={accent.bright}
                filter={bloomFilterAttr}
              />
            ) : isThinking ? (
              <circle cx="82.5" cy="76" r="2.5" fill={accent.core} opacity="0.9" filter={bloomFilterAttr} />
            ) : isWorking ? (
              <path d="M74 75.5 H86" stroke={accent.core} strokeWidth="2.5" strokeLinecap="round" opacity="0.92" filter={bloomFilterAttr} />
            ) : (
              <path d="M73 74.5 Q80 79.8 87 74.5" stroke={accent.core} strokeWidth="2.5" strokeLinecap="round" opacity="0.92" filter={bloomFilterAttr} />
            )}

            <path d="M33 26 H112 C94 37, 66 56, 33 78 Z" fill={`url(#${id("glassSheen")})`} pointerEvents="none" />
          </g>

          <path d="M52 93.2 H108" stroke="rgba(255,255,255,0.22)" strokeWidth="1" strokeLinecap="round" />
          <path d="M42 36 C49 30.5, 62 29, 77 29" stroke="rgba(255,255,255,0.16)" strokeWidth="1.6" strokeLinecap="round" />

          {isSleeping && (
            <text x="115" y="20" fill="#94A3B8" fontSize="11" fontWeight="700">
              Zzz
            </text>
          )}
        </g>
      </g>
    </svg>
  );
};
