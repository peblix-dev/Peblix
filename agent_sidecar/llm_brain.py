"""LLM Router, Edge-TTS, STT, Screen Capture & Closed-Loop Agent Orchestrator."""

from __future__ import annotations

import asyncio
import base64
import io
import json
import os
import re
import threading
import time
from typing import Any, Callable

import edge_tts
import httpx
import mss
from PIL import Image

from storage import (
    DEFAULT_AI_CONFIG,
    build_prompt_memory_block,
    load_ai_config,
    record_session_turn,
)

MAX_STEPS = 8
MAX_STEP_RETRIES = 2

HINGLISH_HINT_RE = re.compile(
    r"\b(hai|hain|karo|karna|kya|bhai|aap|tum|mera|meri|chalao|kholo|likho|accha|theek|namaste)\b",
    re.IGNORECASE,
)
DESTRUCTIVE_WORDS_RE = re.compile(
    r"\b(delete|remove|erase|unlink|rm|send\s*(mail|email|msg|message)?|submit|checkout|pay\b|purchase|format\b|overwrite|discard)\b",
    re.IGNORECASE,
)
DESTRUCTIVE_SHORTCUT_RE = re.compile(r"^(alt\+f4|shift\+del(ete)?|ctrl\+shift\+del(ete)?|del(ete)?)$", re.IGNORECASE)
VISION_INTENT_RE = re.compile(
    r"\b(see|read|look|screen|what('s| is)\s+on|summarize|inspect\s+screen|dekh|khula|padh|batao\s+kya\s+hai)\b",
    re.IGNORECASE,
)

BASE_SYSTEM_PROMPT = (
    "You are a friendly, calm, smart Windows desk buddy running an Observe -> Plan -> Act -> Verify desktop loop. "
    "Match the user's language naturally (English or Romanized Hinglish). "
    "Keep spoken answers to 1-2 short natural sentences with zero robotic clichés.\n\n"
    "How to decide each step:\n"
    "1. CONVERSATIONAL REPLY / VERIFIED DONE: If no desktop action is needed OR the step history shows the user's goal is already completed, reply directly in plain text (1-2 concise sentences) WITHOUT calling any tool.\n"
    "2. NEXT VERIFIED ACTION: Otherwise, emit the SINGLE best next `execute_desktop_action` call using the observed foreground window, UIA element tree, user environment context, and recent session history.\n\n"
    "Action rules:\n"
    "- To launch an app that is NOT open yet (Camera, Notepad, Calculator, Paint, Explorer, cmd, PowerShell, etc.): set target='uia', action='open', app_title_regex='.*Camera.*' (etc.).\n"
    "- To focus an already-open window: target='uia', action='focus', app_title_regex='.*WindowTitle.*'.\n"
    "- To type/paste text into Notepad/desktop app: target='uia', app_title_regex='.*Notepad.*', action='type', text='...'.\n"
    "- To click an inspected UIA control: target='uia', app_title_regex='...', action='click', selector='<exact control name from UIA tree>'.\n"
    "- To send a keyboard shortcut (e.g. ctrl+s, ctrl+n, ctrl+l, alt+f4, enter): target='uia', app_title_regex='...', action='shortcut', text='ctrl+s'.\n"
    "- For websites/browser forms: target='chrome', url='https://...', action='navigate'|'fill_form'|'click'|'shortcut', selector='CSS selector', text='value'.\n"
    "- For VS Code: target='vscode', app_title_regex='.*Visual Studio Code.*', action='quick_open'|'shortcut'|'type'.\n"
    "- For Excel: target='excel', action='write_cell', cell='A1', text='value'.\n"
    "- SELF-CORRECTION: If the previous step failed (e.g. window not open or control not found), fix the precondition (open the app first, pick an exact control name from the UIA tree, or use a shortcut).\n"
    "- SAFETY: ALWAYS set requires_confirmation=true before any delete/remove/send/submit/pay/checkout/format/overwrite action or destructive shortcut like Alt+F4."
)

EXECUTE_ACTION_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "target": {"type": "string", "enum": ["uia", "chrome", "vscode", "excel"]},
        "app_title_regex": {"type": "string"},
        "action": {
            "type": "string",
            "enum": ["open", "focus", "click", "type", "navigate", "fill_form", "write_cell", "shortcut", "quick_open"],
        },
        "url": {"type": "string"},
        "selector": {"type": "string"},
        "text": {"type": "string"},
        "cell": {"type": "string"},
        "status_label": {"type": "string"},
        "requires_confirmation": {"type": "boolean"},
    },
    "required": ["target", "action", "status_label", "requires_confirmation"],
}


def pick_neural_voice(text: str, preferred: str = "auto") -> str:
    if preferred and preferred != "auto":
        return preferred
    if HINGLISH_HINT_RE.search(text or ""):
        return "en-IN-NeerjaNeural"
    return "en-US-AvaNeural"


async def synthesize_tts(text: str, preferred_voice: str = "auto") -> dict[str, Any]:
    clean = re.sub(r"\s+", " ", str(text or "")).strip()
    if not clean:
        return {"ok": False, "fallback": True, "error": "Empty speech text"}
    voice = pick_neural_voice(clean, preferred_voice)
    try:
        comm = edge_tts.Communicate(clean, voice)
        chunks: list[bytes] = []

        async def _collect() -> None:
            async for chunk in comm.stream():
                if chunk.get("type") == "audio" and chunk.get("data"):
                    chunks.append(chunk["data"])

        await asyncio.wait_for(_collect(), timeout=11.0)
        raw = b"".join(chunks)
        if not raw:
            return {"ok": False, "fallback": True, "voice": voice, "text": clean, "error": "Empty stream"}
        return {
            "ok": True,
            "fallback": False,
            "voice": voice,
            "mimeType": "audio/mpeg",
            "audioBase64": base64.b64encode(raw).decode("ascii"),
            "text": clean,
        }
    except Exception as exc:
        return {
            "ok": False,
            "fallback": True,
            "voice": voice,
            "text": clean,
            "error": str(exc),
        }


def capture_desktop_base64(max_width: int = 1280, quality: int = 68) -> str:
    """Fast primary monitor JPEG capture for conditional LLM vision."""
    with mss.mss() as sct:
        mon = sct.monitors[1] if len(sct.monitors) > 1 else sct.monitors[0]
        raw = sct.grab(mon)
        img = Image.frombytes("RGB", raw.size, raw.rgb)
        if img.width > max_width:
            ratio = max_width / float(img.width)
            img = img.resize((max_width, max(1, int(img.height * ratio))), Image.Resampling.BILINEAR)
        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=quality)
        return base64.b64encode(buf.getvalue()).decode("ascii")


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


class FriendlyVoiceNotice(RuntimeError):
    """Non-fatal user guidance when voice STT cannot run on the active offline provider."""


_whisper_model: Any = None
_whisper_lock = threading.Lock()


def _get_whisper_model() -> Any:
    global _whisper_model
    with _whisper_lock:
        if _whisper_model is None:
            from faster_whisper import WhisperModel

            model_size = (os.getenv("COMPANION_WHISPER_MODEL", "base") or "base").strip()
            _whisper_model = WhisperModel(model_size, device="cpu", compute_type="int8")
        return _whisper_model


def _decode_audio_16k_mono(raw_audio: bytes) -> Any:
    import av
    import numpy as np

    resampler = av.AudioResampler(format="flt", layout="mono", rate=16000)
    chunks: list[Any] = []
    with av.open(io.BytesIO(raw_audio), mode="r") as container:
        for frame in container.decode(audio=0):
            for rframe in resampler.resample(frame):
                chunks.append(rframe.to_ndarray().reshape(-1))
        for rframe in resampler.resample(None):
            chunks.append(rframe.to_ndarray().reshape(-1))
    if not chunks:
        return np.zeros((0,), dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32, copy=False)


def _transcribe_with_faster_whisper_sync(raw_audio: bytes) -> str:
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    try:
        model = _get_whisper_model()
        audio_arr = _decode_audio_16k_mono(raw_audio)
        if getattr(audio_arr, "size", 0) == 0:
            return ""
        segments, _info = model.transcribe(
            audio_arr,
            beam_size=1,
            vad_filter=True,
            initial_prompt="Windows desktop command in English or Romanized Hinglish.",
        )
        return " ".join((seg.text or "").strip() for seg in segments if getattr(seg, "text", None)).strip()
    except FriendlyVoiceNotice:
        raise
    except Exception as exc:
        raise FriendlyVoiceNotice(
            f"Offline Whisper STT unavailable ({str(exc)[:60]}) — type your command in the bar!"
        ) from exc


async def transcribe_mic_audio(audio_b64: str, mime_type: str = "audio/webm") -> str:
    cfg = load_ai_config()
    if not audio_b64:
        raise RuntimeError("No audio recorded.")

    gk = cfg["keys"].get("gemini", "")
    ok = cfg["keys"].get("openai", "")
    prov = cfg.get("provider", "gemini")

    # 100% offline path when Local Ollama is selected (or when no cloud STT keys are present)
    if prov == "ollama" or (not gk and not ok):
        raw_audio = base64.b64decode(audio_b64)
        return await asyncio.to_thread(_transcribe_with_faster_whisper_sync, raw_audio)

    if prov == "gemini" or (gk and prov != "openai"):
        if not gk:
            raw_audio = base64.b64decode(audio_b64)
            return await asyncio.to_thread(_transcribe_with_faster_whisper_sync, raw_audio)
        model = cfg["models"].get("gemini", "gemini-2.5-flash")
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        body = {
            "systemInstruction": {
                "parts": [
                    {
                        "text": (
                            "Transcribe ONLY the user's spoken Windows desktop command verbatim in clean English or "
                            "Romanized Hinglish ASCII (e.g. 'Open Camera and take a photo', 'Notepad kholo aur hello likho'). "
                            "Return ONLY the spoken words. If completely silent or noise only, return an empty string."
                        )
                    }
                ]
            },
            "contents": [
                {
                    "role": "user",
                    "parts": [
                        {"text": "Transcribe this voice command accurately:"},
                        {"inlineData": {"mimeType": mime_type or "audio/webm", "data": audio_b64}},
                    ],
                }
            ],
            "generationConfig": {"temperature": 0.0, "maxOutputTokens": 160},
        }
        async with httpx.AsyncClient(timeout=22.0) as client:
            resp = await client.post(url, json=body, headers={"x-goog-api-key": gk})
            data = resp.json() if resp.content else {}
            if not resp.is_success:
                err_msg = (data.get("error") or {}).get("message") or f"HTTP {resp.status_code}"
                raise RuntimeError(f"Gemini STT error: {err_msg}")
            parts = (((data.get("candidates") or [{}])[0]).get("content") or {}).get("parts") or []
            return " ".join(p.get("text", "") for p in parts if not p.get("thought") and p.get("text")).strip()

    if ok:
        raw_audio = base64.b64decode(audio_b64)
        ext = "wav" if "wav" in mime_type else "webm"
        async with httpx.AsyncClient(timeout=22.0) as client:
            resp = await client.post(
                "https://api.openai.com/v1/audio/transcriptions",
                headers={"Authorization": f"Bearer {ok}"},
                data={"model": "whisper-1"},
                files={"file": (f"speech.{ext}", raw_audio, mime_type or "audio/webm")},
            )
            data = resp.json() if resp.content else {}
            if not resp.is_success:
                raise RuntimeError((data.get("error") or {}).get("message") or f"Whisper HTTP {resp.status_code}")
            return str(data.get("text") or "").strip()

    raw_audio = base64.b64decode(audio_b64)
    return await asyncio.to_thread(_transcribe_with_faster_whisper_sync, raw_audio)


async def test_ai_connection(temp_patch: dict[str, Any] | None = None) -> dict[str, Any]:
    cfg = load_ai_config()
    if isinstance(temp_patch, dict):
        if temp_patch.get("provider") in {"gemini", "openai", "ollama"}:
            cfg["provider"] = temp_patch["provider"]
        if isinstance(temp_patch.get("models"), dict):
            cfg["models"].update(temp_patch["models"])
        if temp_patch.get("ollamaBaseUrl"):
            cfg["ollamaBaseUrl"] = str(temp_patch["ollamaBaseUrl"]).strip().rstrip("/")
        if isinstance(temp_patch.get("geminiApiKey"), str) and temp_patch["geminiApiKey"].strip():
            cfg["keys"]["gemini"] = temp_patch["geminiApiKey"].strip()
        if isinstance(temp_patch.get("openaiApiKey"), str) and temp_patch["openaiApiKey"].strip():
            cfg["keys"]["openai"] = temp_patch["openaiApiKey"].strip()

    prov = cfg["provider"]
    if prov == "ollama":
        base = cfg.get("ollamaBaseUrl") or DEFAULT_AI_CONFIG["ollamaBaseUrl"]
        try:
            async with httpx.AsyncClient(timeout=4.0) as client:
                r = await client.get(f"{base}/api/tags")
                if not r.is_success:
                    return {"ok": False, "message": f"Ollama HTTP {r.status_code} at {base}"}
                cnt = len((r.json() or {}).get("models") or [])
                return {"ok": True, "message": f"Connected to Ollama ({base}, {cnt} model(s))."}
        except Exception:
            return {"ok": False, "message": f"Ollama not reachable at {base}."}

    if prov == "gemini":
        gk = cfg["keys"].get("gemini", "")
        if not gk:
            return {"ok": False, "message": "Google Gemini API key is missing."}
        model = cfg["models"].get("gemini", "gemini-2.5-flash")
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        try:
            async with httpx.AsyncClient(timeout=15.0) as client:
                r = await client.post(
                    url,
                    headers={"x-goog-api-key": gk},
                    json={
                        "contents": [{"role": "user", "parts": [{"text": "Ping"}]}],
                        "generationConfig": {"maxOutputTokens": 12, "temperature": 0},
                    },
                )
                d = r.json() if r.content else {}
                if not r.is_success:
                    return {"ok": False, "message": f"Gemini ({r.status_code}): {(d.get('error') or {}).get('message', r.text[:100])}"}
                return {"ok": True, "message": f"Connected to Gemini ({model})."}
        except Exception as exc:
            return {"ok": False, "message": str(exc)}

    ok = cfg["keys"].get("openai", "")
    if not ok:
        return {"ok": False, "message": "OpenAI API key is missing."}
    model = cfg["models"].get("openai", "gpt-4o-mini")
    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            r = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {ok}"},
                json={"model": model, "max_tokens": 12, "messages": [{"role": "user", "content": "Ping"}]},
            )
            d = r.json() if r.content else {}
            if not r.is_success:
                return {"ok": False, "message": f"OpenAI ({r.status_code}): {(d.get('error') or {}).get('message', r.text[:100])}"}
            return {"ok": True, "message": f"Connected to OpenAI ({model})."}
    except Exception as exc:
        return {"ok": False, "message": str(exc)}


def _format_observation_prompt(
    goal: str,
    step_index: int,
    max_steps: int,
    observation: dict[str, Any],
    step_history: list[dict[str, Any]],
) -> str:
    title = observation.get("title") or "Desktop"
    b = observation.get("bounds") or {}
    els = (observation.get("elements") or [])[:40]
    if els:
        el_lines = "\n".join(
            f"- [{e.get('control_type')}] \"{e.get('name')}\""
            + (f" | id={e.get('automation_id')}" if e.get("automation_id") else "")
            + f" @ ({(e.get('rect') or {}).get('x', 0)},{(e.get('rect') or {}).get('y', 0)},{(e.get('rect') or {}).get('w', 0)},{(e.get('rect') or {}).get('h', 0)})"
            for e in els
        )
    else:
        el_lines = "(no UIA interactive elements detected — launch app or use shortcut/Chrome)"

    if step_history:
        hist_lines = "\n".join(
            f"Step {i + 1}: {h['call'].get('target')}.{h['call'].get('action')}(app='{h['call'].get('app_title_regex', '')}', "
            f"sel='{h['call'].get('selector', '')}', text='{str(h['call'].get('text', ''))[:50]}') -> status={h['status']}, detail=\"{h['message']}\""
            for i, h in enumerate(step_history)
        )
    else:
        hist_lines = "None yet (initial observation)."

    return (
        f"User Goal: {goal}\n"
        f"Loop Iteration: {step_index + 1} of {max_steps}\n"
        f"Foreground Window: \"{title}\" bounds=({b.get('x', 0)},{b.get('y', 0)},{b.get('w', 0)}x{b.get('h', 0)})\n"
        f"Visible UIA Controls ({len(els)}):\n{el_lines}\n\n"
        f"Executed Steps So Far:\n{hist_lines}"
    )


async def plan_closed_loop_step(
    goal: str,
    step_index: int,
    max_steps: int,
    observation: dict[str, Any],
    step_history: list[dict[str, Any]],
    memory_block: str,
) -> dict[str, Any]:
    cfg = load_ai_config()
    sys_prompt = f"{BASE_SYSTEM_PROMPT}\n\n{memory_block}" if memory_block else BASE_SYSTEM_PROMPT
    user_prompt = _format_observation_prompt(goal, step_index, max_steps, observation, step_history)
    shot_b64 = observation.get("screenshotBase64") or ""

    prov = cfg["provider"]
    if prov == "gemini":
        gk = cfg["keys"].get("gemini", "")
        if not gk:
            raise RuntimeError("Google Gemini API key missing. Add it in Settings.")
        model = cfg["models"].get("gemini", "gemini-2.5-flash")
        url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
        parts: list[dict[str, Any]] = [{"text": user_prompt}]
        if shot_b64:
            parts.append({"inlineData": {"mimeType": "image/jpeg", "data": shot_b64}})
        payload = {
            "systemInstruction": {"parts": [{"text": sys_prompt}]},
            "contents": [{"role": "user", "parts": parts}],
            "tools": [
                {
                    "functionDeclarations": [
                        {
                            "name": "execute_desktop_action",
                            "description": "Execute one verified Windows automation step on UIA app, Chrome Playwright, VS Code, or Excel.",
                            "parameters": EXECUTE_ACTION_SCHEMA,
                        }
                    ]
                }
            ],
            "generationConfig": {"temperature": 0.15, "maxOutputTokens": 500},
        }
        async with httpx.AsyncClient(timeout=24.0) as client:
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
                    calls.append({"id": f"gem_{int(time.time()*1000)}", "name": fc.get("name", "execute_desktop_action"), "args": fc.get("args") or {}})
                elif p.get("text"):
                    texts.append(p["text"])
            return {"provider": "gemini", "model": model, "call": calls[0] if calls else None, "replyText": " ".join(texts).strip()}

    if prov == "openai":
        ok = cfg["keys"].get("openai", "")
        if not ok:
            raise RuntimeError("OpenAI API key missing. Add it in Settings.")
        model = cfg["models"].get("openai", "gpt-4o-mini")
        content: Any = (
            [{"type": "text", "text": user_prompt}, {"type": "image_url", "image_url": {"url": f"data:image/jpeg;base64,{shot_b64}", "detail": "low"}}]
            if shot_b64
            else user_prompt
        )
        body = {
            "model": model,
            "temperature": 0.15,
            "max_tokens": 500,
            "tools": [
                {
                    "type": "function",
                    "function": {
                        "name": "execute_desktop_action",
                        "description": "Execute one verified Windows automation step.",
                        "parameters": EXECUTE_ACTION_SCHEMA,
                    },
                }
            ],
            "tool_choice": "auto",
            "messages": [{"role": "system", "content": sys_prompt}, {"role": "user", "content": content}],
        }
        async with httpx.AsyncClient(timeout=24.0) as client:
            resp = await client.post("https://api.openai.com/v1/chat/completions", json=body, headers={"Authorization": f"Bearer {ok}"})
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
                parsed_call = {"id": tc.get("id") or f"oai_{int(time.time()*1000)}", "name": (tc.get("function") or {}).get("name") or "execute_desktop_action", "args": parsed_args}
            return {"provider": "openai", "model": model, "call": parsed_call, "replyText": str(msg.get("content") or "").strip()}

    # Local Ollama
    base = cfg.get("ollamaBaseUrl") or DEFAULT_AI_CONFIG["ollamaBaseUrl"]
    model = cfg["models"].get("ollama", "llama3.2-vision")
    ollama_sys = (
        f"{sys_prompt}\n\nSTRICT JSON OUTPUT ONLY:\n"
        'If replying / goal complete: {"mode":"reply","text":"1-2 short natural sentences"}\n'
        'If taking next action: {"mode":"action","args":{"target":"uia|chrome|vscode|excel","app_title_regex":".*Notepad.*","action":"open|focus|click|type|navigate|fill_form|write_cell|shortcut|quick_open","url":"","selector":"","text":"","cell":"","status_label":"Short status...","requires_confirmation":false}}'
    )
    user_msg: dict[str, Any] = {"role": "user", "content": user_prompt}
    if shot_b64:
        user_msg["images"] = [shot_b64]
    try:
        async with httpx.AsyncClient(timeout=30.0) as client:
            resp = await client.post(
                f"{base}/api/chat",
                json={
                    "model": model,
                    "stream": False,
                    "format": "json",
                    "options": {"temperature": 0.15, "num_predict": 500},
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
            if parsed.get("mode") == "action" and isinstance(parsed.get("args"), dict):
                return {"provider": "ollama", "model": model, "call": {"id": f"oll_{int(time.time()*1000)}", "name": "execute_desktop_action", "args": parsed["args"]}, "replyText": ""}
            return {"provider": "ollama", "model": model, "call": None, "replyText": str(parsed.get("text") or raw_txt).strip()}
    except Exception as exc:
        if "ConnectError" in type(exc).__name__ or "refused" in str(exc).lower():
            raise RuntimeError(f"Local Ollama not reachable at {base}.")
        raise


def evaluate_safety_gate(args: dict[str, Any]) -> tuple[bool, str]:
    if not isinstance(args, dict):
        return False, ""
    if args.get("requires_confirmation") is True:
        return True, str(args.get("status_label") or "Confirm sensitive action")
    act = str(args.get("action") or "").strip().lower()
    shortcut_text = str(args.get("text") or args.get("selector") or "").strip().lower()
    if act == "shortcut" and DESTRUCTIVE_SHORTCUT_RE.match(shortcut_text):
        return True, f"Confirm destructive shortcut ({shortcut_text.upper()})"
    blob = f"{act} {args.get('selector', '')} {args.get('text', '')} {args.get('status_label', '')}"
    if act not in ("open", "focus") and DESTRUCTIVE_WORDS_RE.search(blob):
        return True, str(args.get("status_label") or "Confirm potentially destructive action")
    return False, ""


class ClosedLoopOrchestrator:
    """Thread-safe closed-loop agent state & trace manager inside the Python sidecar."""

    def __init__(
        self,
        inspect_fn: Callable[[str], dict[str, Any]],
        execute_fn: Callable[[dict[str, Any]], Any],
        active_window_fn: Callable[[], tuple[str, dict[str, int]]],
        stop_event: threading.Event,
    ) -> None:
        self._inspect_fn = inspect_fn
        self._execute_fn = execute_fn
        self._active_window_fn = active_window_fn
        self._stop_event = stop_event
        self._lock = threading.Lock()
        self._run_token = 0
        self._confirm_event: threading.Event | None = None
        self._confirm_decision = False
        self.traces: list[dict[str, Any]] = []
        self.live_state: dict[str, Any] = {
            "animState": "idle",
            "statusText": "",
            "lastReply": "",
            "lastTranscript": "",
            "agentRunning": False,
            "agentPaused": False,
            "pendingConfirmLabel": "",
            "targetBounds": None,
        }

    def abort_all(self) -> None:
        self._stop_event.set()
        with self._lock:
            self._run_token += 1
            if self._confirm_event is not None:
                self._confirm_decision = False
                self._confirm_event.set()
            self.live_state["agentRunning"] = False
            self.live_state["pendingConfirmLabel"] = ""
            self.live_state["animState"] = "idle"
            self.live_state["statusText"] = "Paused! You've got control."

    def confirm_action(self, approved: bool) -> bool:
        with self._lock:
            self.live_state["pendingConfirmLabel"] = ""
            if self._confirm_event is not None:
                self._confirm_decision = bool(approved)
                self._confirm_event.set()
                return True
        return False

    def _is_aborted(self, my_token: int) -> bool:
        return self._stop_event.is_set() or self._run_token != my_token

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

    def _set_live(self, **kwargs: Any) -> None:
        with self._lock:
            self.live_state.update(kwargs)

    async def run_command(self, raw_text: str, source: str = "text") -> dict[str, Any]:
        text = (raw_text or "").strip()
        if not text:
            return {"ok": False, "error": "Empty command."}

        self._stop_event.clear()
        with self._lock:
            self._run_token += 1
            my_token = self._run_token
            self.live_state.update(
                {
                    "animState": "thinking",
                    "statusText": "Observing screen...",
                    "lastTranscript": text,
                    "agentRunning": True,
                    "agentPaused": False,
                    "pendingConfirmLabel": "",
                    "targetBounds": None,
                }
            )

        trace: dict[str, Any] = {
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
        self._upsert_trace(trace)

        step_history: list[dict[str, Any]] = []
        consecutive_errors = 0
        last_target_app = ""
        last_window_title = ""

        try:
            for step_idx in range(MAX_STEPS):
                if self._is_aborted(my_token):
                    trace["status"] = "aborted"
                    self._upsert_trace(trace)
                    return {"ok": False, "aborted": True, "trace": trace}

                # 1. OBSERVE
                t_obs0 = time.monotonic()
                obs = await asyncio.to_thread(self._inspect_fn, "")
                if self._is_aborted(my_token):
                    trace["status"] = "aborted"
                    self._upsert_trace(trace)
                    return {"ok": False, "aborted": True, "trace": trace}

                needs_vision = bool(VISION_INTENT_RE.search(text)) or (obs.get("element_count") or 0) < 3
                shot_b64 = ""
                if needs_vision:
                    try:
                        shot_b64 = await asyncio.to_thread(capture_desktop_base64)
                    except Exception:
                        shot_b64 = ""

                obs_ms = int((time.monotonic() - t_obs0) * 1000)
                last_window_title = obs.get("title") or last_window_title
                trace["steps"].append(
                    {
                        "phase": "observe",
                        "status": "ok",
                        "durationMs": obs_ms,
                        "detail": f"Observed \"{obs.get('title') or 'Desktop'}\" · {obs.get('element_count', 0)} UIA controls"
                        + (" + screenshot" if shot_b64 else ""),
                        "call": {"phase": "observe", "window": obs.get("title") or "Desktop", "elements": obs.get("element_count", 0), "vision": bool(shot_b64)},
                        "response": {"status": "ok", "message": f"{obs.get('element_count', 0)} elements"},
                    }
                )
                self._upsert_trace(trace)

                # 2. PLAN
                self._set_live(animState="thinking", statusText="Planning..." if step_idx == 0 else f"Planning step {step_idx + 1}...")
                memory_block = build_prompt_memory_block()
                decision = await plan_closed_loop_step(
                    goal=text,
                    step_index=step_idx,
                    max_steps=MAX_STEPS,
                    observation={**obs, "screenshotBase64": shot_b64},
                    step_history=step_history,
                    memory_block=memory_block,
                )
                trace["provider"] = f"{decision['provider']}:{decision['model']}"

                if self._is_aborted(my_token):
                    trace["status"] = "aborted"
                    self._upsert_trace(trace)
                    return {"ok": False, "aborted": True, "trace": trace}

                if not decision.get("call"):
                    reply = decision.get("replyText") or ("All done!" if step_history else "I'm right here whenever you need a hand!")
                    trace["finalReply"] = reply
                    trace["status"] = "done"
                    self._upsert_trace(trace)
                    self._set_live(agentRunning=False, lastReply=reply, animState="speaking", statusText=reply)
                    record_session_turn(text, reply, last_target_app, last_window_title)
                    return {"ok": True, "mode": "agent" if step_history else "reply", "reply": reply, "trace": trace}

                call = decision["call"]
                args = call.get("args") or {}
                trace["toolCalls"].append(call)
                status_label = str(args.get("status_label") or f"Step {step_idx + 1}: {args.get('action', 'act')}...")[:48]
                last_target_app = args.get("app_title_regex") or args.get("target") or last_target_app

                # 3. SAFETY GATE
                risky, reason = evaluate_safety_gate(args)
                if risky:
                    ev = threading.Event()
                    with self._lock:
                        self._confirm_event = ev
                        self._confirm_decision = False
                        self.live_state.update({"animState": "listening", "statusText": reason, "pendingConfirmLabel": reason})
                    while not ev.is_set():
                        if self._is_aborted(my_token):
                            trace["status"] = "aborted"
                            self._upsert_trace(trace)
                            return {"ok": False, "aborted": True, "trace": trace}
                        await asyncio.sleep(0.08)
                    with self._lock:
                        approved = self._confirm_decision
                        self._confirm_event = None
                        self.live_state["pendingConfirmLabel"] = ""
                    if not approved or self._is_aborted(my_token):
                        trace["status"] = "aborted"
                        trace["finalReply"] = "Cancelled by user."
                        self._upsert_trace(trace)
                        self._set_live(agentRunning=False, animState="idle", statusText="Paused! You've got control.")
                        return {"ok": False, "aborted": True, "message": "Cancelled by user.", "trace": trace}

                # 4. ACT
                t_act0 = time.monotonic()
                self._set_live(animState="working", statusText=status_label)
                exec_payload = {
                    "target": args.get("target") or "uia",
                    "app_title_regex": args.get("app_title_regex") or "",
                    "action": args.get("action") or "",
                    "selector": args.get("selector") or "",
                    "text": args.get("text") or "",
                    "url": args.get("url") or "",
                    "cell": args.get("cell") or "",
                }
                exec_res = await self._execute_fn(exec_payload)
                act_ms = int((time.monotonic() - t_act0) * 1000)
                res_dict = exec_res.model_dump() if hasattr(exec_res, "model_dump") else dict(exec_res)

                if self._is_aborted(my_token) or res_dict.get("status") == "aborted":
                    trace["status"] = "aborted"
                    trace["steps"].append({"phase": "act", "status": "aborted", "durationMs": act_ms, "detail": "Aborted (Esc)", "call": exec_payload, "response": res_dict})
                    self._upsert_trace(trace)
                    self._set_live(agentRunning=False, animState="idle", statusText="Paused! You've got control.")
                    return {"ok": False, "aborted": True, "trace": trace}

                b = res_dict.get("bounds") or {}
                if b.get("w", 0) > 120:
                    self._set_live(targetBounds=b)

                trace["steps"].append(
                    {
                        "phase": "act",
                        "status": "ok" if res_dict.get("status") == "done" else "error",
                        "durationMs": act_ms,
                        "detail": status_label,
                        "error": res_dict.get("message") if res_dict.get("status") == "error" else None,
                        "call": exec_payload,
                        "response": res_dict,
                    }
                )

                # 5. VERIFY
                t_ver0 = time.monotonic()
                if res_dict.get("status") == "error":
                    consecutive_errors += 1
                    retry_allowed = consecutive_errors <= MAX_STEP_RETRIES
                    step_history.append({"call": exec_payload, "status": "ERROR", "message": res_dict.get("message") or "Step error"})
                    trace["steps"].append(
                        {
                            "phase": "verify",
                            "status": "retry" if retry_allowed else "error",
                            "durationMs": int((time.monotonic() - t_ver0) * 1000),
                            "detail": f"Self-correcting (retry {consecutive_errors}/{MAX_STEP_RETRIES})" if retry_allowed else f"Stopped after {MAX_STEP_RETRIES} retries",
                            "error": res_dict.get("message"),
                            "call": {"phase": "verify", "retry": consecutive_errors},
                            "response": {"status": "retry" if retry_allowed else "error", "message": res_dict.get("message")},
                        }
                    )
                    self._upsert_trace(trace)
                    if not retry_allowed:
                        trace["status"] = "error"
                        trace["finalReply"] = res_dict.get("message") or "Action failed."
                        self._upsert_trace(trace)
                        self._set_live(agentRunning=False, animState="error", statusText=trace["finalReply"])
                        return {"ok": False, "error": trace["finalReply"], "trace": trace}
                    continue

                consecutive_errors = 0
                aw_title, _ = self._active_window_fn()
                if aw_title:
                    last_window_title = aw_title
                step_history.append({"call": exec_payload, "status": "done", "message": f"{res_dict.get('message')} (Active: \"{aw_title or 'Desktop'}\")"})
                trace["steps"].append(
                    {
                        "phase": "verify",
                        "status": "ok",
                        "durationMs": int((time.monotonic() - t_ver0) * 1000),
                        "detail": f"Verified \"{aw_title or obs.get('title') or 'Desktop'}\"",
                        "call": {"phase": "verify", "activeWindow": aw_title or ""},
                        "response": {"status": "ok", "message": res_dict.get("message")},
                    }
                )
                self._upsert_trace(trace)

            reply = f"Finished {len(step_history)} steps."
            trace["finalReply"] = reply
            trace["status"] = "done"
            self._upsert_trace(trace)
            self._set_live(agentRunning=False, lastReply=reply, animState="success", statusText=reply)
            record_session_turn(text, reply, last_target_app, last_window_title)
            return {"ok": True, "mode": "agent", "reply": reply, "trace": trace}
        except Exception as exc:
            if self._is_aborted(my_token):
                trace["status"] = "aborted"
                self._upsert_trace(trace)
                return {"ok": False, "aborted": True, "trace": trace}
            msg = str(exc)[:140]
            trace["status"] = "error"
            trace["finalReply"] = msg
            self._upsert_trace(trace)
            self._set_live(agentRunning=False, animState="error", statusText=msg)
            return {"ok": False, "error": msg, "trace": trace}
