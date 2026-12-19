"""100% General-Purpose Dynamic Windows Computer-Use Brain (Observe SoM -> Reason -> Act -> Verify)."""

from __future__ import annotations

import asyncio
import json
import re
import threading
import time
from typing import Any

import httpx

import actions
from storage import (
    DEFAULT_AI_CONFIG,
    build_prompt_memory_block,
    load_ai_config,
    record_session_turn,
)
from vision_som import SoMSnapshot, capture_som_snapshot

MAX_STEPS = 15
MAX_CONSECUTIVE_ERRORS = 3
MAX_DUPLICATE_REJECTIONS = 2

DESTRUCTIVE_WORDS_RE = re.compile(
    r"\b(delete|remove|erase|unlink|rm|send(\s*(mail|email|msg|message))?|submit|checkout|pay\b|purchase|format\b|overwrite|discard|uninstall|shutdown|restart)\b",
    re.IGNORECASE,
)
DESTRUCTIVE_SHORTCUT_RE = re.compile(
    r"^(alt\+f4|shift\+del(ete)?|ctrl\+shift\+del(ete)?|del(ete)?)$",
    re.IGNORECASE,
)

GENERAL_SYSTEM_PROMPT = (
    "You are a universal Windows 11 Computer-Use Agent inside Peblix (AI Desktop Companion). "
    "You operate ANY desktop app, File Explorer, system setting, or website purely by looking at the "
    "current annotated Set-of-Mark (SoM) screenshot and issuing general-purpose human-level keyboard/mouse actions.\n\n"
    "CORE PRINCIPLES (ZERO HARDCODING):\n"
    "1. OBSERVE FIRST: Look closely at the numbered [N] bounding boxes in the annotated screenshot and the active window title.\n"
    "2. DYNAMIC PLANNING: Mentally break the user's goal into small atomic steps based ONLY on what is currently on screen.\n"
    "3. OPENING ANY APP: To open any Windows application, press the Start key via press_key(key='win'), then type the app name with type_text(text='...', press_enter=True) (or click a visible taskbar/desktop icon).\n"
    "4. TARGETING ELEMENTS:\n"
    "   - Prefer click_tag(tag_id=N) whenever the target button/input/tab/link/item has a [N] box.\n"
    "   - Use click_xy(x, y) with normalized 0-1000 coordinates (0,0 = top-left of active monitor, 1000,1000 = bottom-right) for untagged UI (thumbnails, canvas, custom web controls, empty editor area).\n"
    "   - Use drag_xy(x1, y1, x2, y2) for sliders, text selection, or dragging items.\n"
    "   - Never target the floating Peblix overlay.\n"
    "5. TYPING: Always focus/click the input field first if cursor focus isn't already there. Never write '{enter}' inside type_text; set press_enter=true instead.\n"
    "6. BROWSER / SHORTCUTS: Use standard keyboard shortcuts via hotkey (e.g. ['ctrl', 'l'] to focus browser URL bar, ['ctrl', 'f'] to find text, ['ctrl', 't'] for new tab, ['alt', 'tab'] to switch windows) and scroll(direction='down'|'up') to reveal off-screen content.\n"
    "7. ANTI-LOOP: Never repeat the exact same action if the screen did not change. If something didn't respond, switch strategy (scroll, use keyboard shortcut, click a different tag or coordinate, or wait).\n"
    "8. HUMAN HANDOFF: Call ask_user(question) if you encounter a login screen, 2FA/OTP, CAPTCHA, payment checkout, or genuine ambiguity.\n"
    "9. SAFETY: ALWAYS set requires_confirmation=true before any delete, remove, send, submit, pay, checkout, purchase, format, overwrite, or destructive shortcut.\n"
    "10. STRICT COMPLETION PROOF: Only call complete_goal(goal_completed=true, summary=...) AFTER the latest screenshot visually proves every part of the user's request is finished. If the user only asked a conversational question (no desktop task needed), reply directly or call complete_goal(goal_completed=true, summary='...'). Match the user's language (English or Hinglish) cleanly in 1-2 short sentences."
)


def _tool_declarations() -> list[dict[str, Any]]:
    return [
        {
            "name": "click_tag",
            "description": "Click a numbered Set-of-Mark [tag_id] element visible on the annotated screenshot.",
            "parameters": {
                "type": "object",
                "properties": {
                    "tag_id": {"type": "integer", "description": "Number [N] from the SoM screenshot."},
                    "button": {"type": "string", "enum": ["left", "right", "middle"]},
                    "clicks": {"type": "integer", "description": "1 for single click, 2 for double click."},
                    "status_label": {"type": "string", "description": "Short 3-5 word UI status."},
                    "requires_confirmation": {"type": "boolean"},
                },
                "required": ["tag_id", "status_label"],
            },
        },
        {
            "name": "click_xy",
            "description": "Fallback click at normalized 0-1000 screen coordinates (0,0 top-left to 1000,1000 bottom-right) when no [tag_id] covers the target.",
            "parameters": {
                "type": "object",
                "properties": {
                    "x": {"type": "number", "description": "Normalized X (0-1000)."},
                    "y": {"type": "number", "description": "Normalized Y (0-1000)."},
                    "button": {"type": "string", "enum": ["left", "right", "middle"]},
                    "clicks": {"type": "integer"},
                    "status_label": {"type": "string"},
                    "requires_confirmation": {"type": "boolean"},
                },
                "required": ["x", "y", "status_label"],
            },
        },
        {
            "name": "drag_xy",
            "description": "Mouse drag from normalized (x1, y1) to (x2, y2) on 0-1000 scale.",
            "parameters": {
                "type": "object",
                "properties": {
                    "x1": {"type": "number"},
                    "y1": {"type": "number"},
                    "x2": {"type": "number"},
                    "y2": {"type": "number"},
                    "button": {"type": "string", "enum": ["left", "right"]},
                    "status_label": {"type": "string"},
                    "requires_confirmation": {"type": "boolean"},
                },
                "required": ["x1", "y1", "x2", "y2", "status_label"],
            },
        },
        {
            "name": "type_text",
            "description": "Paste clean text into the focused input and optionally press Enter.",
            "parameters": {
                "type": "object",
                "properties": {
                    "text": {"type": "string"},
                    "press_enter": {"type": "boolean"},
                    "status_label": {"type": "string"},
                    "requires_confirmation": {"type": "boolean"},
                },
                "required": ["text", "status_label"],
            },
        },
        {
            "name": "press_key",
            "description": "Press a single keyboard key (e.g. win, enter, tab, escape, space, f5, backspace).",
            "parameters": {
                "type": "object",
                "properties": {
                    "key": {"type": "string"},
                    "status_label": {"type": "string"},
                    "requires_confirmation": {"type": "boolean"},
                },
                "required": ["key", "status_label"],
            },
        },
        {
            "name": "hotkey",
            "description": "Press a keyboard shortcut combination, e.g. ['ctrl', 'l'] or ['ctrl', 'f'].",
            "parameters": {
                "type": "object",
                "properties": {
                    "keys": {"type": "array", "items": {"type": "string"}},
                    "status_label": {"type": "string"},
                    "requires_confirmation": {"type": "boolean"},
                },
                "required": ["keys", "status_label"],
            },
        },
        {
            "name": "scroll",
            "description": "Scroll vertically on the active window.",
            "parameters": {
                "type": "object",
                "properties": {
                    "direction": {"type": "string", "enum": ["down", "up"]},
                    "amount": {"type": "integer", "description": "Wheel delta, default 500."},
                    "status_label": {"type": "string"},
                },
                "required": ["direction", "status_label"],
            },
        },
        {
            "name": "wait",
            "description": "Wait 1-3 seconds for an app or webpage to finish loading.",
            "parameters": {
                "type": "object",
                "properties": {
                    "seconds": {"type": "number"},
                    "status_label": {"type": "string"},
                },
                "required": ["seconds", "status_label"],
            },
        },
        {
            "name": "ask_user",
            "description": "Pause and ask the user via the companion pill (login, 2FA, CAPTCHA, or ambiguity).",
            "parameters": {
                "type": "object",
                "properties": {
                    "question": {"type": "string"},
                },
                "required": ["question"],
            },
        },
        {
            "name": "complete_goal",
            "description": "Call ONLY when the latest screenshot visually confirms the entire goal is finished (or for a pure chat question).",
            "parameters": {
                "type": "object",
                "properties": {
                    "goal_completed": {"type": "boolean"},
                    "summary": {"type": "string", "description": "Short 1-2 sentence spoken response in user's language."},
                },
                "required": ["goal_completed", "summary"],
            },
        },
    ]


def _parse_json_loose(raw: str) -> dict[str, Any] | None:
    clean = re.sub(r"^```(?:json)?\s*", "", (raw or "").strip(), flags=re.IGNORECASE)
    clean = re.sub(r"\s*```$", "", clean).strip()
    try:
        val = json.loads(clean)
        return val if isinstance(val, dict) else None
    except Exception:
        s = clean.find("{")
        e = clean.rfind("}")
        if s != -1 and e > s:
            try:
                val = json.loads(clean[s : e + 1])
                return val if isinstance(val, dict) else None
            except Exception:
                return None
    return None


def _action_signature(tool_name: str, args: dict[str, Any]) -> str:
    if tool_name == "click_tag":
        return f"click_tag:{args.get('tag_id')}:{args.get('button', 'left')}:{args.get('clicks', 1)}"
    if tool_name == "click_xy":
        rx = round(float(args.get("x", 0)) / 12.0) * 12
        ry = round(float(args.get("y", 0)) / 12.0) * 12
        return f"click_xy:{rx}:{ry}:{args.get('button', 'left')}:{args.get('clicks', 1)}"
    if tool_name == "drag_xy":
        return f"drag_xy:{round(float(args.get('x1',0))/15)}:{round(float(args.get('y1',0))/15)}:{round(float(args.get('x2',0))/15)}:{round(float(args.get('y2',0))/15)}"
    if tool_name == "type_text":
        return f"type_text:{str(args.get('text','')).strip()}:{bool(args.get('press_enter', False))}"
    if tool_name == "press_key":
        return f"press_key:{str(args.get('key','')).strip().lower()}"
    if tool_name == "hotkey":
        ks = "+".join(str(k).strip().lower() for k in (args.get("keys") or []))
        return f"hotkey:{ks}"
    if tool_name == "scroll":
        return f"scroll:{str(args.get('direction','down')).lower()}:{args.get('amount', 500)}"
    if tool_name == "wait":
        return "wait"
    return tool_name


def evaluate_safety_gate(
    tool_name: str,
    args: dict[str, Any],
    snapshot: SoMSnapshot | None,
) -> tuple[bool, str]:
    if not isinstance(args, dict):
        return False, ""
    if tool_name in ("wait", "scroll", "complete_goal", "ask_user"):
        return False, ""
    if args.get("requires_confirmation") is True:
        return True, str(args.get("status_label") or "Confirm sensitive action")[:52]

    if tool_name == "hotkey":
        ks = "+".join(str(k).strip().lower() for k in (args.get("keys") or []))
        if DESTRUCTIVE_SHORTCUT_RE.match(ks):
            return True, f"Confirm destructive shortcut ({ks.upper()})"
    if tool_name == "press_key":
        k = str(args.get("key") or "").strip().lower()
        if DESTRUCTIVE_SHORTCUT_RE.match(k):
            return True, f"Confirm key ({k.upper()})"

    target_label = ""
    if tool_name == "click_tag" and snapshot is not None:
        try:
            tid = int(args.get("tag_id", -1))
            entry = snapshot.tags.get(tid)
            if entry:
                target_label = entry.name
        except Exception:
            pass

    blob = f"{args.get('status_label', '')} {target_label}"
    if tool_name in ("click_tag", "click_xy") and DESTRUCTIVE_WORDS_RE.search(blob):
        lbl = f"Confirm: {target_label}" if target_label and DESTRUCTIVE_WORDS_RE.search(target_label) else (args.get("status_label") or "Confirm action")
        return True, str(lbl)[:52]

    if tool_name == "type_text" and DESTRUCTIVE_WORDS_RE.search(str(args.get("status_label") or "")):
        return True, str(args.get("status_label") or "Confirm typing sensitive action")[:52]

    return False, ""


def _build_turn_prompt(
    goal: str,
    step_idx: int,
    max_steps: int,
    snapshot: SoMSnapshot,
    step_history: list[dict[str, Any]],
    screen_changed: bool | None,
    anti_loop_warning: str = "",
) -> str:
    hist_lines = (
        "\n".join(
            f"Step {i + 1}: {h['tool']}({h['summary_args']}) -> {h['status']} "
            f"[screen_changed={h.get('screen_changed', 'unknown')}]: {h['message']}"
            for i, h in enumerate(step_history)
        )
        if step_history
        else "None yet."
    )
    change_note = ""
    if step_history and screen_changed is not None:
        change_note = (
            "\nScreen State Since Previous Action: CHANGED (new visual state)."
            if screen_changed
            else "\nScreen State Since Previous Action: UNCHANGED (pixels identical — do NOT repeat the same action!)."
        )
    uia_note = " (UIA timed out -> fallback click_xy ready)" if snapshot.uia_timed_out else ""
    warn_block = f"\n\nANTI-LOOP ALERT: {anti_loop_warning}" if anti_loop_warning else ""

    return (
        f"User Goal: {goal}\n"
        f"Step: {step_idx + 1} / {max_steps}\n"
        f"Active Window: \"{snapshot.fg_title}\" | Monitor: {snapshot.monitor['width']}x{snapshot.monitor['height']}\n"
        f"SoM Tagged Elements ({len(snapshot.tags)}{uia_note}):\n{snapshot.prompt_tag_list()}\n\n"
        f"Executed Steps Summary:\n{hist_lines}"
        f"{change_note}"
        f"{warn_block}\n\n"
        "Look at the attached annotated screenshot and choose the single best next tool call."
    )


async def _reason_next_step(
    sys_prompt: str,
    user_prompt: str,
    visual_history: list[tuple[str, str]],
) -> dict[str, Any]:
    """Send pruned visual history (max latest 2 screenshots) + current prompt to Gemini, OpenAI, or Ollama."""
    cfg = load_ai_config()
    prov = cfg["provider"]
    decls = _tool_declarations()
    pruned_visuals = visual_history[-2:]

    if prov == "gemini":
        gk = cfg["keys"].get("gemini", "")
        if not gk:
            raise RuntimeError("Google Gemini API key missing. Add it in Settings.")
        model = cfg["models"].get("gemini", "gemini-2.5-flash")
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"

        parts: list[dict[str, Any]] = []
        # Include at most 1 prior screenshot for visual diff context, then current SoM prompt + image
        for idx, (lbl, b64) in enumerate(pruned_visuals):
            is_latest = idx == len(pruned_visuals) - 1
            if not is_latest:
                parts.append({"text": f"[Previous Screenshot Context]: {lbl}"})
                parts.append({"inlineData": {"mimeType": "image/jpeg", "data": b64}})
            else:
                parts.append({"text": user_prompt})
                parts.append({"inlineData": {"mimeType": "image/jpeg", "data": b64}})

        payload = {
            "systemInstruction": {"parts": [{"text": sys_prompt}]},
            "contents": [{"role": "user", "parts": parts}],
            "tools": [{"functionDeclarations": decls}],
            "generationConfig": {"temperature": 0.12, "maxOutputTokens": 450},
        }
        async with httpx.AsyncClient(timeout=26.0) as client:
            resp = await client.post(url, json=payload, headers={"x-goog-api-key": gk})
            data = resp.json() if resp.content else {}
            if not resp.is_success:
                err_msg = (data.get("error") or {}).get("message") or f"HTTP {resp.status_code}"
                raise RuntimeError(f"Gemini error ({resp.status_code}): {err_msg}")
            out_parts = (((data.get("candidates") or [{}])[0]).get("content") or {}).get("parts") or []
            calls = []
            texts = []
            for p in out_parts:
                if p.get("thought"):
                    continue
                if p.get("functionCall"):
                    fc = p["functionCall"]
                    calls.append({"name": fc.get("name", ""), "args": fc.get("args") or {}})
                elif p.get("text"):
                    texts.append(p["text"])
            return {
                "provider": "gemini",
                "model": model,
                "call": calls[0] if calls else None,
                "replyText": " ".join(texts).strip(),
            }

    if prov == "openai":
        ok = cfg["keys"].get("openai", "")
        if not ok:
            raise RuntimeError("OpenAI API key missing. Add it in Settings.")
        model = cfg["models"].get("openai", "gpt-4o-mini")
        content: list[dict[str, Any]] = []
        for idx, (lbl, b64) in enumerate(pruned_visuals):
            is_latest = idx == len(pruned_visuals) - 1
            if not is_latest:
                content.append({"type": "text", "text": f"[Previous Screenshot Context]: {lbl}"})
                content.append({"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}", "detail": "low"}})
            else:
                content.append({"type": "text", "text": user_prompt})
                content.append({"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{b64}", "detail": "high"}})

        tools = [{"type": "function", "function": d} for d in decls]
        body = {
            "model": model,
            "temperature": 0.12,
            "max_tokens": 450,
            "tools": tools,
            "tool_choice": "auto",
            "messages": [
                {"role": "system", "content": sys_prompt},
                {"role": "user", "content": content},
            ],
        }
        async with httpx.AsyncClient(timeout=26.0) as client:
            resp = await client.post(
                "https://api.openai.com/v1/chat/completions",
                json=body,
                headers={"Authorization": f"Bearer {ok}"},
            )
            data = resp.json() if resp.content else {}
            if not resp.is_success:
                err_msg = (data.get("error") or {}).get("message") or f"HTTP {resp.status_code}"
                raise RuntimeError(f"OpenAI error ({resp.status_code}): {err_msg}")
            msg = ((data.get("choices") or [{}])[0]).get("message") or {}
            tcs = msg.get("tool_calls") or []
            parsed_call = None
            if tcs:
                tc = tcs[0]
                try:
                    parsed_args = json.loads((tc.get("function") or {}).get("arguments") or "{}")
                except Exception:
                    parsed_args = {}
                parsed_call = {"name": (tc.get("function") or {}).get("name") or "", "args": parsed_args}
            return {
                "provider": "openai",
                "model": model,
                "call": parsed_call,
                "replyText": str(msg.get("content") or "").strip(),
            }

    # Local Ollama (passes only latest 1-2 images + strict JSON action contract)
    base = cfg.get("ollamaBaseUrl") or DEFAULT_AI_CONFIG["ollamaBaseUrl"]
    model = cfg["models"].get("ollama", "llama3.2-vision")
    ollama_sys = (
        f"{sys_prompt}\n\nSTRICT JSON ONLY (no markdown):\n"
        '{"tool":"click_tag|click_xy|drag_xy|type_text|press_key|hotkey|scroll|wait|ask_user|complete_goal","args":{...}}\n'
        "Examples:\n"
        '{"tool":"click_tag","args":{"tag_id":4,"button":"left","clicks":1,"status_label":"Click button","requires_confirmation":false}}\n'
        '{"tool":"click_xy","args":{"x":520,"y":310,"button":"left","clicks":1,"status_label":"Click thumbnail","requires_confirmation":false}}\n'
        '{"tool":"type_text","args":{"text":"hello","press_enter":true,"status_label":"Type search","requires_confirmation":false}}\n'
        '{"tool":"press_key","args":{"key":"win","status_label":"Open Start Menu","requires_confirmation":false}}\n'
        '{"tool":"hotkey","args":{"keys":["ctrl","l"],"status_label":"Focus address bar","requires_confirmation":false}}\n'
        '{"tool":"complete_goal","args":{"goal_completed":true,"summary":"Done!"}}'
    )
    user_msg: dict[str, Any] = {
        "role": "user",
        "content": user_prompt,
        "images": [b64 for _, b64 in pruned_visuals],
    }
    try:
        async with httpx.AsyncClient(timeout=34.0) as client:
            resp = await client.post(
                f"{base}/api/chat",
                json={
                    "model": model,
                    "stream": False,
                    "format": "json",
                    "options": {"temperature": 0.12, "num_predict": 450},
                    "messages": [{"role": "system", "content": ollama_sys}, user_msg],
                },
            )
            data = resp.json() if resp.content else {}
            if not resp.is_success:
                raise RuntimeError(data.get("error") or f"Ollama HTTP {resp.status_code}")
            raw_txt = str((data.get("message") or {}).get("content") or "").strip()
            parsed = _parse_json_loose(raw_txt)
            if not parsed:
                return {"provider": "ollama", "model": model, "call": None, "replyText": raw_txt}
            if parsed.get("tool") and isinstance(parsed.get("args"), dict):
                return {"provider": "ollama", "model": model, "call": {"name": parsed["tool"], "args": parsed["args"]}, "replyText": ""}
            if parsed.get("name") and isinstance(parsed.get("args"), dict):
                return {"provider": "ollama", "model": model, "call": {"name": parsed["name"], "args": parsed["args"]}, "replyText": ""}
            return {"provider": "ollama", "model": model, "call": None, "replyText": str(parsed.get("summary") or parsed.get("text") or raw_txt).strip()}
    except Exception as exc:
        if "ConnectError" in type(exc).__name__ or "refused" in str(exc).lower():
            raise RuntimeError(f"Local Ollama not reachable at {base}.")
        raise


def _execute_atomic_primitive(
    tool_name: str,
    args: dict[str, Any],
    snapshot: SoMSnapshot,
    stop_event: threading.Event,
) -> dict[str, Any]:
    if tool_name == "click_tag":
        return actions.click_tag(
            snapshot=snapshot,
            tag_id=int(args.get("tag_id", 0)),
            stop_flag=stop_event,
            button=str(args.get("button") or "left"),
            clicks=int(args.get("clicks") or 1),
        )
    if tool_name == "click_xy":
        return actions.click_xy(
            snapshot=snapshot,
            x=float(args.get("x", 500)),
            y=float(args.get("y", 500)),
            stop_flag=stop_event,
            button=str(args.get("button") or "left"),
            clicks=int(args.get("clicks") or 1),
        )
    if tool_name == "drag_xy":
        return actions.drag_xy(
            snapshot=snapshot,
            x1=float(args.get("x1", 500)),
            y1=float(args.get("y1", 500)),
            x2=float(args.get("x2", 500)),
            y2=float(args.get("y2", 500)),
            stop_flag=stop_event,
            button=str(args.get("button") or "left"),
        )
    if tool_name == "type_text":
        return actions.type_text(
            text=str(args.get("text") or ""),
            stop_flag=stop_event,
            press_enter=bool(args.get("press_enter", False)),
            expected_hwnd=snapshot.fg_hwnd,
        )
    if tool_name == "press_key":
        return actions.press_key(
            key=str(args.get("key") or ""),
            stop_flag=stop_event,
            expected_hwnd=snapshot.fg_hwnd,
        )
    if tool_name == "hotkey":
        return actions.hotkey(
            keys=args.get("keys") or [],
            stop_flag=stop_event,
            expected_hwnd=snapshot.fg_hwnd,
        )
    if tool_name == "scroll":
        return actions.scroll(
            snapshot=snapshot,
            stop_flag=stop_event,
            direction=str(args.get("direction") or "down"),
            amount=int(args.get("amount") or 500),
        )
    if tool_name == "wait":
        return actions.wait(
            seconds=float(args.get("seconds") or 1.5),
            stop_flag=stop_event,
        )
    return {
        "status": "error",
        "message": f"Unknown atomic action '{tool_name}'.",
        "bounds": snapshot.fg_bounds,
    }


def _summarize_args(tool_name: str, args: dict[str, Any]) -> str:
    if tool_name == "click_tag":
        return f"tag={args.get('tag_id')}"
    if tool_name == "click_xy":
        return f"x={args.get('x')}, y={args.get('y')}"
    if tool_name == "drag_xy":
        return f"({args.get('x1')},{args.get('y1')})->({args.get('x2')},{args.get('y2')})"
    if tool_name == "type_text":
        return f"text='{str(args.get('text', ''))[:32]}', enter={bool(args.get('press_enter', False))}"
    if tool_name == "press_key":
        return f"key='{args.get('key')}'"
    if tool_name == "hotkey":
        return f"keys={args.get('keys')}"
    if tool_name == "scroll":
        return f"{args.get('direction')} {args.get('amount', 500)}"
    if tool_name == "wait":
        return f"{args.get('seconds', 1.5)}s"
    return str(args)[:60]


class AgentBrainOrchestrator:
    """Thread-safe SoM Vision Computer-Use Orchestrator inside the Python sidecar."""

    def __init__(self, stop_event: threading.Event) -> None:
        self._stop_event = stop_event
        self._lock = threading.Lock()
        self._run_token = 0
        self._confirm_event: threading.Event | None = None
        self._confirm_decision = False
        self._reply_event: threading.Event | None = None
        self._reply_text = ""
        self._reply_cancelled = False
        self._active_context: dict[str, Any] | None = None
        self._paused_context: dict[str, Any] | None = None
        self.latest_snapshot: SoMSnapshot | None = None
        self.traces: list[dict[str, Any]] = []
        self.live_state: dict[str, Any] = {
            "animState": "idle",
            "statusText": "",
            "lastReply": "",
            "lastTranscript": "",
            "agentRunning": False,
            "agentPaused": False,
            "pendingConfirmLabel": "",
            "pendingQuestion": "",
            "targetBounds": None,
        }

    def abort_all(self) -> None:
        self._stop_event.set()
        with self._lock:
            was_running = bool(self.live_state.get("agentRunning"))
            self._run_token += 1
            if self._confirm_event is not None:
                self._confirm_decision = False
                self._confirm_event.set()
            if self._reply_event is not None:
                self._reply_cancelled = True
                self._reply_event.set()
            if was_running and self._active_context is not None:
                ctx = self._active_context
                self._paused_context = {
                    "goal": ctx["goal"],
                    "source": ctx["source"],
                    "step_history": list(ctx["step_history"]),
                    "last_window_title": ctx.get("last_window_title", ""),
                    "trace": ctx["trace"],
                }
                self.live_state["agentPaused"] = True
                self.live_state["statusText"] = "Paused (Esc)"
            else:
                self.live_state["agentPaused"] = False
                self.live_state["statusText"] = "Paused! You've got control."
            self.live_state["agentRunning"] = False
            self.live_state["pendingConfirmLabel"] = ""
            self.live_state["pendingQuestion"] = ""
            self.live_state["animState"] = "idle"

    def confirm_action(self, approved: bool) -> bool:
        with self._lock:
            self.live_state["pendingConfirmLabel"] = ""
            if self._confirm_event is not None:
                self._confirm_decision = bool(approved)
                self._confirm_event.set()
                return True
        return False

    def reply_to_question(self, text: str = "", cancelled: bool = False) -> bool:
        with self._lock:
            self.live_state["pendingQuestion"] = ""
            if self._reply_event is not None:
                self._reply_cancelled = bool(cancelled)
                self._reply_text = (text or "").strip()
                self._reply_event.set()
                return True
        return False

    def cancel_paused(self) -> dict[str, Any]:
        self._stop_event.clear()
        with self._lock:
            self._paused_context = None
            self._active_context = None
            self.live_state.update(
                {
                    "agentPaused": False,
                    "agentRunning": False,
                    "pendingConfirmLabel": "",
                    "pendingQuestion": "",
                    "animState": "idle",
                    "statusText": "",
                    "targetBounds": None,
                }
            )
            return dict(self.live_state)

    def _is_aborted(self, my_token: int) -> bool:
        return self._stop_event.is_set() or self._run_token != my_token

    def _set_live(self, **kwargs: Any) -> None:
        with self._lock:
            self.live_state.update(kwargs)

    def _upsert_trace(self, trace: dict[str, Any]) -> None:
        with self._lock:
            idx = next((i for i, t in enumerate(self.traces) if t["id"] == trace["id"]), -1)
            snap = {**trace, "steps": list(trace["steps"])}
            if idx >= 0:
                self.traces[idx] = snap
            else:
                self.traces.insert(0, snap)
            if len(self.traces) > 20:
                self.traces = self.traces[:20]

    async def _wait_for_user_pill(self, label: str, my_token: int) -> bool:
        ev = threading.Event()
        with self._lock:
            self._confirm_event = ev
            self._confirm_decision = False
            self.live_state.update(
                {
                    "animState": "listening",
                    "statusText": label,
                    "pendingConfirmLabel": label[:52],
                    "pendingQuestion": "",
                }
            )
        while not ev.is_set():
            if self._is_aborted(my_token):
                return False
            await asyncio.sleep(0.08)
        with self._lock:
            approved = self._confirm_decision
            self._confirm_event = None
            self.live_state["pendingConfirmLabel"] = ""
        return bool(approved) and not self._is_aborted(my_token)

    async def _wait_for_user_reply(self, question: str, my_token: int) -> tuple[str, bool]:
        ev = threading.Event()
        with self._lock:
            self._reply_event = ev
            self._reply_text = ""
            self._reply_cancelled = False
            self.live_state.update(
                {
                    "animState": "listening",
                    "statusText": question,
                    "pendingConfirmLabel": "",
                    "pendingQuestion": question[:96],
                }
            )
        while not ev.is_set():
            if self._is_aborted(my_token):
                return "", False
            await asyncio.sleep(0.08)
        with self._lock:
            txt = self._reply_text
            cancelled = self._reply_cancelled
            self._reply_event = None
            self.live_state["pendingQuestion"] = ""
        if cancelled or self._is_aborted(my_token):
            return "", False
        return txt, True

    async def run_command(self, raw_text: str, source: str = "text") -> dict[str, Any]:
        return await self._run_loop(raw_text=raw_text, source=source)

    async def resume_paused(self) -> dict[str, Any]:
        with self._lock:
            ctx = self._paused_context
            self._paused_context = None
        if not ctx:
            self._set_live(agentPaused=False, animState="idle", statusText="")
            return {"ok": False, "error": "No paused task to resume."}
        return await self._run_loop(
            raw_text=ctx["goal"],
            source=ctx.get("source", "text"),
            initial_step_history=list(ctx.get("step_history") or []),
            existing_trace=ctx.get("trace"),
            last_window_title_init=ctx.get("last_window_title", ""),
        )

    async def _run_loop(
        self,
        raw_text: str,
        source: str = "text",
        initial_step_history: list[dict[str, Any]] | None = None,
        existing_trace: dict[str, Any] | None = None,
        last_window_title_init: str = "",
    ) -> dict[str, Any]:
        text = (raw_text or "").strip()
        if not text:
            return {"ok": False, "error": "Empty command."}

        self._stop_event.clear()
        step_history: list[dict[str, Any]] = list(initial_step_history or [])
        trace: dict[str, Any] = existing_trace or {
            "id": f"tr_{int(time.time() * 1000)}",
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "source": source,
            "command": text,
            "provider": "",
            "toolCalls": [],
            "steps": [],
            "finalReply": "",
            "status": "running",
        }
        trace["status"] = "running"

        with self._lock:
            self._run_token += 1
            my_token = self._run_token
            self._paused_context = None
            self._active_context = {
                "goal": text,
                "source": source,
                "step_history": step_history,
                "last_window_title": last_window_title_init,
                "trace": trace,
            }
            self.live_state.update(
                {
                    "animState": "thinking",
                    "statusText": "Resuming on latest screen..." if initial_step_history else "Observing screen (SoM)...",
                    "lastTranscript": text,
                    "agentRunning": True,
                    "agentPaused": False,
                    "pendingConfirmLabel": "",
                    "pendingQuestion": "",
                    "targetBounds": None,
                }
            )
        self._upsert_trace(trace)

        visual_history: list[tuple[str, str]] = []
        prev_hash: str | None = None
        last_sig: str | None = None
        last_screen_changed: bool | None = None
        consecutive_errors = 0
        dup_rejections = 0
        last_window_title = last_window_title_init
        start_step = len(step_history)
        total_budget = max(MAX_STEPS, start_step + 6)

        try:
            for step_idx in range(start_step, total_budget):
                if self._is_aborted(my_token):
                    trace["status"] = "aborted"
                    self._upsert_trace(trace)
                    return {"ok": False, "aborted": True, "paused": True, "trace": trace}

                # 1. OBSERVE (Capture + SoM UIA Bounding Boxes)
                t_obs0 = time.monotonic()
                snapshot = await asyncio.to_thread(capture_som_snapshot)
                self.latest_snapshot = snapshot
                if self._is_aborted(my_token):
                    trace["status"] = "aborted"
                    self._upsert_trace(trace)
                    return {"ok": False, "aborted": True, "trace": trace}

                screen_changed = None if prev_hash is None else (snapshot.frame_hash != prev_hash)
                last_screen_changed = screen_changed
                if step_history and screen_changed is not None:
                    step_history[-1]["screen_changed"] = screen_changed
                prev_hash = snapshot.frame_hash
                last_window_title = snapshot.fg_title or last_window_title
                if self._active_context is not None:
                    self._active_context["last_window_title"] = last_window_title

                if snapshot.fg_bounds.get("w", 0) > 120:
                    self._set_live(targetBounds=snapshot.fg_bounds)

                obs_ms = int((time.monotonic() - t_obs0) * 1000)
                visual_history.append((f"Step {step_idx + 1}: {snapshot.fg_title}", snapshot.annotated_b64))
                if len(visual_history) > 2:
                    visual_history = visual_history[-2:]

                trace["steps"].append(
                    {
                        "phase": "observe",
                        "status": "ok",
                        "durationMs": obs_ms,
                        "detail": f"SoM \"{snapshot.fg_title}\" · {len(snapshot.tags)} tags ({snapshot.uia_ms}ms UIA"
                        + (", timeout->vision" if snapshot.uia_timed_out else "")
                        + ")",
                        "call": {
                            "phase": "observe",
                            "window": snapshot.fg_title,
                            "tags": len(snapshot.tags),
                            "uiaMs": snapshot.uia_ms,
                            "uiaTimedOut": snapshot.uia_timed_out,
                            "screenChanged": screen_changed,
                        },
                        "response": {"status": "ok", "message": f"{len(snapshot.tags)} SoM tags"},
                    }
                )
                self._upsert_trace(trace)

                # 2. REASON (with anti-loop re-prompt if LLM repeats unchanged action)
                memory_block = build_prompt_memory_block()
                sys_prompt = f"{GENERAL_SYSTEM_PROMPT}\n\n{memory_block}" if memory_block else GENERAL_SYSTEM_PROMPT

                decision: dict[str, Any] | None = None
                anti_loop_note = ""
                for _reprompt in range(2):
                    if self._is_aborted(my_token):
                        trace["status"] = "aborted"
                        self._upsert_trace(trace)
                        return {"ok": False, "aborted": True, "trace": trace}

                    self._set_live(
                        animState="thinking",
                        statusText="Reasoning..." if step_idx == 0 else f"Thinking step {step_idx + 1}...",
                    )
                    user_prompt = _build_turn_prompt(
                        goal=text,
                        step_idx=step_idx,
                        max_steps=total_budget,
                        snapshot=snapshot,
                        step_history=step_history,
                        screen_changed=screen_changed,
                        anti_loop_warning=anti_loop_note,
                    )
                    decision = await _reason_next_step(sys_prompt, user_prompt, visual_history)
                    trace["provider"] = f"{decision['provider']}:{decision['model']}"

                    call = decision.get("call")
                    if not call:
                        break
                    tname = str(call.get("name") or "")
                    targs = call.get("args") or {}
                    if tname in ("complete_goal", "ask_user", "wait"):
                        break

                    cand_sig = _action_signature(tname, targs)
                    if last_sig is not None and cand_sig == last_sig and last_screen_changed is False:
                        dup_rejections += 1
                        anti_loop_note = (
                            f"Your last action '{cand_sig}' did NOT change the screen. "
                            "Choose a DIFFERENT strategy now (scroll, hotkey, wait, ask_user, or different tag/xy)."
                        )
                        if dup_rejections > MAX_DUPLICATE_REJECTIONS:
                            decision = {
                                **decision,
                                "call": {
                                    "name": "ask_user",
                                    "args": {
                                        "question": "Screen didn't change after retrying. Should I continue or adjust?"
                                    },
                                },
                            }
                            break
                        continue
                    dup_rejections = 0
                    break

                if self._is_aborted(my_token):
                    trace["status"] = "aborted"
                    self._upsert_trace(trace)
                    return {"ok": False, "aborted": True, "trace": trace}

                assert decision is not None
                call = decision.get("call")

                # Handle conversational reply or explicit complete_goal
                if not call:
                    reply = decision.get("replyText") or ("All done!" if step_history else "I'm right here whenever you need a hand!")
                    trace["finalReply"] = reply
                    trace["status"] = "done"
                    self._upsert_trace(trace)
                    self._set_live(agentRunning=False, agentPaused=False, lastReply=reply, animState="speaking", statusText=reply)
                    record_session_turn(text, reply, last_window_title, last_window_title)
                    return {"ok": True, "mode": "agent" if step_history else "reply", "reply": reply, "trace": trace}

                tool_name = str(call.get("name") or "")
                args = call.get("args") or {}
                if tool_name == "complete_goal":
                    summary = str(args.get("summary") or "Goal completed.")
                    done_flag = bool(args.get("goal_completed", True))
                    trace["toolCalls"].append({"name": tool_name, "args": args})
                    trace["finalReply"] = summary
                    trace["status"] = "done" if done_flag else "error"
                    self._upsert_trace(trace)
                    self._set_live(
                        agentRunning=False,
                        agentPaused=False,
                        lastReply=summary,
                        animState="speaking" if done_flag else "error",
                        statusText=summary,
                    )
                    if done_flag:
                        record_session_turn(text, summary, last_window_title, last_window_title)
                    return {
                        "ok": done_flag,
                        "mode": "agent" if step_history else "reply",
                        "reply": summary if done_flag else "",
                        "error": "" if done_flag else summary,
                        "trace": trace,
                    }

                trace["toolCalls"].append({"name": tool_name, "args": args})

                # Handle ask_user human handoff with interactive reply input
                if tool_name == "ask_user":
                    question = str(args.get("question") or "Please type a short reply or guidance to continue.")
                    trace["steps"].append(
                        {
                            "phase": "act",
                            "status": "retry",
                            "durationMs": 0,
                            "detail": f"Asking user: {question[:56]}",
                            "call": {"tool": "ask_user", "question": question},
                            "response": {"status": "waiting_user", "message": question},
                        }
                    )
                    self._upsert_trace(trace)
                    user_reply, ok_reply = await self._wait_for_user_reply(question, my_token)
                    if not ok_reply:
                        trace["status"] = "aborted"
                        trace["finalReply"] = "Cancelled by user."
                        self._upsert_trace(trace)
                        self._set_live(agentRunning=False, animState="idle", statusText="Paused! You've got control.")
                        return {"ok": False, "aborted": True, "message": "Cancelled by user.", "trace": trace}
                    step_history.append(
                        {
                            "tool": "ask_user",
                            "summary_args": question[:40],
                            "status": "done",
                            "message": f"User answered '{question[:40]}': \"{user_reply or 'Continue'}\"",
                            "screen_changed": True,
                        }
                    )
                    last_sig = None
                    continue

                # 3. HARD BACKEND SAFETY GATE
                risky, reason = evaluate_safety_gate(tool_name, args, snapshot)
                if risky:
                    approved = await self._wait_for_user_pill(reason, my_token)
                    if not approved:
                        trace["status"] = "aborted"
                        trace["finalReply"] = "Cancelled by user."
                        self._upsert_trace(trace)
                        self._set_live(agentRunning=False, animState="idle", statusText="Paused! You've got control.")
                        return {"ok": False, "aborted": True, "message": "Cancelled by user.", "trace": trace}

                # 4. ACT (Execute Universal Atomic Primitive)
                status_label = str(args.get("status_label") or f"{tool_name}...")[:48]
                self._set_live(animState="working", statusText=status_label)
                t_act0 = time.monotonic()
                exec_res = await asyncio.to_thread(
                    _execute_atomic_primitive,
                    tool_name,
                    args,
                    snapshot,
                    self._stop_event,
                )
                act_ms = int((time.monotonic() - t_act0) * 1000)

                if self._is_aborted(my_token) or exec_res.get("status") == "aborted":
                    trace["status"] = "aborted"
                    trace["steps"].append(
                        {
                            "phase": "act",
                            "status": "aborted",
                            "durationMs": act_ms,
                            "detail": "Aborted (Esc)",
                            "call": {"tool": tool_name, **args},
                            "response": exec_res,
                        }
                    )
                    self._upsert_trace(trace)
                    self._set_live(agentRunning=False, animState="idle", statusText="Paused! You've got control.")
                    return {"ok": False, "aborted": True, "trace": trace}

                b = exec_res.get("bounds") or {}
                if b.get("w", 0) > 120:
                    self._set_live(targetBounds=b)

                step_status = "ok" if exec_res.get("status") == "done" else "error"
                trace["steps"].append(
                    {
                        "phase": "act",
                        "status": step_status,
                        "durationMs": act_ms,
                        "detail": status_label,
                        "error": exec_res.get("message") if step_status == "error" else None,
                        "call": {"tool": tool_name, **args},
                        "response": exec_res,
                    }
                )

                # 5. VERIFY STEP RECORDING
                last_sig = _action_signature(tool_name, args)
                if exec_res.get("status") == "error":
                    consecutive_errors += 1
                    retry_allowed = consecutive_errors < MAX_CONSECUTIVE_ERRORS
                    step_history.append(
                        {
                            "tool": tool_name,
                            "summary_args": _summarize_args(tool_name, args),
                            "status": "ERROR",
                            "message": exec_res.get("message") or "Step failed",
                            "screen_changed": False,
                        }
                    )
                    trace["steps"].append(
                        {
                            "phase": "verify",
                            "status": "retry" if retry_allowed else "error",
                            "durationMs": 0,
                            "detail": f"Recovering ({consecutive_errors}/{MAX_CONSECUTIVE_ERRORS})"
                            if retry_allowed
                            else f"Stopped after {MAX_CONSECUTIVE_ERRORS} consecutive errors",
                            "error": exec_res.get("message"),
                            "call": {"phase": "verify", "errors": consecutive_errors},
                            "response": {"status": "error", "message": exec_res.get("message")},
                        }
                    )
                    self._upsert_trace(trace)
                    if not retry_allowed:
                        trace["status"] = "error"
                        trace["finalReply"] = exec_res.get("message") or "Action failed."
                        self._upsert_trace(trace)
                        self._set_live(agentRunning=False, animState="error", statusText=trace["finalReply"])
                        return {"ok": False, "error": trace["finalReply"], "trace": trace}
                else:
                    consecutive_errors = 0
                    step_history.append(
                        {
                            "tool": tool_name,
                            "summary_args": _summarize_args(tool_name, args),
                            "status": "done",
                            "message": exec_res.get("message") or "OK",
                            "screen_changed": screen_changed,
                        }
                    )
                    trace["steps"].append(
                        {
                            "phase": "verify",
                            "status": "ok",
                            "durationMs": 0,
                            "detail": exec_res.get("message") or "Action executed",
                            "call": {"phase": "verify", "sig": last_sig},
                            "response": {"status": "ok", "message": exec_res.get("message")},
                        }
                    )
                    self._upsert_trace(trace)

            reply = f"Stopped after reaching {total_budget} steps."
            trace["finalReply"] = reply
            trace["status"] = "done"
            self._upsert_trace(trace)
            self._set_live(agentRunning=False, agentPaused=False, lastReply=reply, animState="success", statusText=reply)
            record_session_turn(text, reply, last_window_title, last_window_title)
            return {"ok": True, "mode": "agent", "reply": reply, "trace": trace}
        except Exception as exc:
            if self._is_aborted(my_token):
                trace["status"] = "aborted"
                self._upsert_trace(trace)
                return {"ok": False, "aborted": True, "paused": True, "trace": trace}
            msg = str(exc)[:140]
            trace["status"] = "error"
            trace["finalReply"] = msg
            self._upsert_trace(trace)
            self._set_live(agentRunning=False, animState="error", statusText=msg)
            return {"ok": False, "error": msg, "trace": trace}
        finally:
            with self._lock:
                if self._run_token == my_token:
                    self._active_context = None
