"""Persistent DPAPI-backed storage for prefs, AI config, licenses, and agent memory."""

from __future__ import annotations

import base64
import ctypes
import ctypes.wintypes
import json
import os
import platform
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import urlencode

import httpx

LEMON_SQUEEZY_VALIDATE_URL = "https://api.lemonsqueezy.com/v1/licenses/validate"
LEMON_STORE_ID = os.getenv("LEMON_STORE_ID", "").strip()
LEMON_PRODUCT_ID = os.getenv("LEMON_PRODUCT_ID", "").strip()
DEV_TEST_KEY = "TEST-COMPANION-2026"
MAX_SESSION_TURNS = 8


def is_dev_mode() -> bool:
    flag = os.getenv("COMPANION_DEV_MODE", "").strip()
    if flag == "0":
        return False
    if flag == "1":
        return True
    return not getattr(sys, "frozen", False)

VALID_CHARACTERS = {"pearl-bot", "aero-orb", "cyber-cat", "mini-dot"}
VALID_THEMES = {"pearl-white", "matte-obsidian", "brushed-titanium", "deep-teal"}
VALID_ACCENTS = {"warm-amber", "electric-cyan", "emerald", "soft-violet", "coral"}
VALID_SIZES = {"mini", "standard", "large"}
VALID_UI_THEMES = {"auto", "light", "dark"}

DEFAULT_PREFS: dict[str, Any] = {
    "characterId": "pearl-bot",
    "shellTheme": "pearl-white",
    "eyeAccent": "warm-amber",
    "sizePreset": "standard",
    "idleOpacity": 0.95,
    "companionVisible": True,
    "ecoMode": False,
    "cursorTracking": True,
    "pauseSidecarInEco": False,
    "voiceEnabled": True,
    "continuousListening": False,
    "uiTheme": "auto",
}

DEFAULT_AI_CONFIG: dict[str, Any] = {
    "provider": "gemini",
    "models": {
        "gemini": "gemini-2.5-flash",
        "openai": "gpt-4o-mini",
        "ollama": "llama3.2-vision",
    },
    "keys": {
        "gemini": "",
        "openai": "",
    },
    "ollamaBaseUrl": "http://localhost:11434",
    "ttsVoice": "auto",
}

_session_history: list[dict[str, str]] = []


def get_user_data_dir() -> Path:
    appdata = os.environ.get("APPDATA") or os.path.expanduser("~")
    p = Path(appdata) / "ai-desktop-companion"
    p.mkdir(parents=True, exist_ok=True)
    return p


# --- Windows DPAPI Helpers ---

class _DataBlob(ctypes.Structure):
    _fields_ = [
        ("cbData", ctypes.wintypes.DWORD),
        ("pbData", ctypes.POINTER(ctypes.c_char)),
    ]


def _dpapi_protect(plaintext: bytes) -> bytes | None:
    if os.name != "nt":
        return None
    try:
        crypt32 = ctypes.windll.crypt32
        kernel32 = ctypes.windll.kernel32
        in_blob = _DataBlob(len(plaintext), ctypes.create_string_buffer(plaintext, len(plaintext)))
        out_blob = _DataBlob()
        if crypt32.CryptProtectData(ctypes.byref(in_blob), "AiDesktopCompanion", None, None, None, 0, ctypes.byref(out_blob)):
            try:
                return ctypes.string_at(out_blob.pbData, out_blob.cbData)
            finally:
                kernel32.LocalFree(out_blob.pbData)
    except Exception:
        pass
    return None


def _dpapi_unprotect(ciphertext: bytes) -> bytes | None:
    if os.name != "nt":
        return None
    try:
        crypt32 = ctypes.windll.crypt32
        kernel32 = ctypes.windll.kernel32
        in_blob = _DataBlob(len(ciphertext), ctypes.create_string_buffer(ciphertext, len(ciphertext)))
        out_blob = _DataBlob()
        if crypt32.CryptUnprotectData(ctypes.byref(in_blob), None, None, None, None, 0, ctypes.byref(out_blob)):
            try:
                return ctypes.string_at(out_blob.pbData, out_blob.cbData)
            finally:
                kernel32.LocalFree(out_blob.pbData)
    except Exception:
        pass
    return None


def _encrypt_json(obj: dict[str, Any]) -> str:
    raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
    enc = _dpapi_protect(raw)
    if enc is not None:
        return json.dumps({"dpapi": True, "data": base64.b64encode(enc).decode("ascii")})
    return json.dumps({"dpapi": False, "data": base64.b64encode(raw).decode("ascii")})


def _decrypt_json(text: str) -> dict[str, Any] | None:
    try:
        wrapper = json.loads(text)
        raw_b = base64.b64decode(wrapper.get("data", ""))
        if wrapper.get("dpapi"):
            plain = _dpapi_unprotect(raw_b)
            if plain is None:
                return None
            return json.loads(plain.decode("utf-8"))
        if wrapper.get("encrypted"):
            # Electron safeStorage blob cannot be decrypted outside Chromium os_crypt
            return None
        return json.loads(raw_b.decode("utf-8"))
    except Exception:
        return None


# --- Preferences ---

def _detect_os_theme() -> str:
    if os.name != "nt":
        return "dark"
    try:
        import winreg

        with winreg.OpenKey(
            winreg.HKEY_CURRENT_USER,
            r"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
        ) as key:
            val, _ = winreg.QueryValueEx(key, "AppsUseLightTheme")
            return "light" if int(val) == 1 else "dark"
    except Exception:
        return "dark"


def sanitize_prefs(raw: dict[str, Any] | None = None) -> dict[str, Any]:
    src = raw if isinstance(raw, dict) else {}
    try:
        op = round(max(0.4, min(1.0, float(src.get("idleOpacity", DEFAULT_PREFS["idleOpacity"])))), 2)
    except Exception:
        op = DEFAULT_PREFS["idleOpacity"]

    ui_theme = src.get("uiTheme") if src.get("uiTheme") in VALID_UI_THEMES else DEFAULT_PREFS["uiTheme"]
    os_theme = _detect_os_theme()
    resolved_theme = os_theme if ui_theme == "auto" else ui_theme

    return {
        "characterId": src.get("characterId") if src.get("characterId") in VALID_CHARACTERS else DEFAULT_PREFS["characterId"],
        "shellTheme": src.get("shellTheme") if src.get("shellTheme") in VALID_THEMES else DEFAULT_PREFS["shellTheme"],
        "eyeAccent": src.get("eyeAccent") if src.get("eyeAccent") in VALID_ACCENTS else DEFAULT_PREFS["eyeAccent"],
        "sizePreset": src.get("sizePreset") if src.get("sizePreset") in VALID_SIZES else DEFAULT_PREFS["sizePreset"],
        "idleOpacity": op,
        "companionVisible": bool(src.get("companionVisible", DEFAULT_PREFS["companionVisible"])),
        "ecoMode": bool(src.get("ecoMode", DEFAULT_PREFS["ecoMode"])),
        "cursorTracking": bool(src.get("cursorTracking", DEFAULT_PREFS["cursorTracking"])),
        "pauseSidecarInEco": bool(src.get("pauseSidecarInEco", DEFAULT_PREFS["pauseSidecarInEco"])),
        "voiceEnabled": bool(src.get("voiceEnabled", DEFAULT_PREFS["voiceEnabled"])),
        "continuousListening": bool(src.get("continuousListening", DEFAULT_PREFS["continuousListening"])),
        "uiTheme": ui_theme,
        "resolvedTheme": resolved_theme,
        "osTheme": os_theme,
    }


def load_prefs() -> dict[str, Any]:
    p = get_user_data_dir() / "companion-prefs.json"
    if p.exists():
        try:
            return sanitize_prefs(json.loads(p.read_text(encoding="utf-8")))
        except Exception:
            pass
    return sanitize_prefs(DEFAULT_PREFS)


def update_prefs(patch: dict[str, Any] | None = None) -> dict[str, Any]:
    cur = load_prefs()
    if isinstance(patch, dict):
        cur.update(patch)
    clean = sanitize_prefs(cur)
    p = get_user_data_dir() / "companion-prefs.json"
    try:
        # Persist without ephemeral computed fields
        disk = {k: v for k, v in clean.items() if k not in ("resolvedTheme", "osTheme")}
        p.write_text(json.dumps(disk, indent=2), encoding="utf-8")
    except Exception:
        pass
    return clean


# --- AI Config (DPAPI encrypted) ---

def _ai_config_path() -> Path:
    return get_user_data_dir() / "ai-config-tauri.dat"


def _mask_key(k: str) -> str:
    s = (k or "").strip()
    if not s:
        return ""
    if len(s) <= 6:
        return "••••••"
    return f"••••{s[-4:]}"


def load_ai_config() -> dict[str, Any]:
    p = _ai_config_path()
    if p.exists():
        parsed = _decrypt_json(p.read_text(encoding="utf-8"))
        if isinstance(parsed, dict):
            models = {**DEFAULT_AI_CONFIG["models"], **(parsed.get("models") or {})}
            keys = {**DEFAULT_AI_CONFIG["keys"], **(parsed.get("keys") or {})}
            prov = parsed.get("provider") if parsed.get("provider") in {"gemini", "openai", "ollama"} else "gemini"
            return {
                "provider": prov,
                "models": models,
                "keys": keys,
                "ollamaBaseUrl": str(parsed.get("ollamaBaseUrl") or DEFAULT_AI_CONFIG["ollamaBaseUrl"]).rstrip("/"),
                "ttsVoice": str(parsed.get("ttsVoice") or "auto"),
            }
    return json.loads(json.dumps(DEFAULT_AI_CONFIG))


def get_public_ai_config(cfg: dict[str, Any] | None = None) -> dict[str, Any]:
    c = cfg or load_ai_config()
    gk = c["keys"].get("gemini", "")
    ok = c["keys"].get("openai", "")
    return {
        "provider": c["provider"],
        "models": dict(c["models"]),
        "hasGeminiKey": bool(gk),
        "geminiKeyPreview": _mask_key(gk),
        "hasOpenaiKey": bool(ok),
        "openaiKeyPreview": _mask_key(ok),
        "ollamaBaseUrl": c["ollamaBaseUrl"],
        "ttsVoice": c["ttsVoice"],
        "safeStorageEncrypted": os.name == "nt",
    }


def save_ai_config(patch: dict[str, Any] | None = None) -> dict[str, Any]:
    patch = patch if isinstance(patch, dict) else {}
    cur = load_ai_config()
    models = {**cur["models"], **(patch.get("models") or {})}

    gemini_key = cur["keys"].get("gemini", "")
    if patch.get("clearGeminiKey"):
        gemini_key = ""
    elif isinstance(patch.get("geminiApiKey"), str) and patch["geminiApiKey"].strip():
        gemini_key = patch["geminiApiKey"].strip()

    openai_key = cur["keys"].get("openai", "")
    if patch.get("clearOpenaiKey"):
        openai_key = ""
    elif isinstance(patch.get("openaiApiKey"), str) and patch["openaiApiKey"].strip():
        openai_key = patch["openaiApiKey"].strip()

    nxt = {
        "provider": patch.get("provider") if patch.get("provider") in {"gemini", "openai", "ollama"} else cur["provider"],
        "models": models,
        "keys": {"gemini": gemini_key, "openai": openai_key},
        "ollamaBaseUrl": str(patch.get("ollamaBaseUrl") or cur["ollamaBaseUrl"] or DEFAULT_AI_CONFIG["ollamaBaseUrl"]).strip().rstrip("/"),
        "ttsVoice": str(patch.get("ttsVoice") or cur["ttsVoice"] or "auto"),
    }
    _ai_config_path().write_text(_encrypt_json(nxt), encoding="utf-8")
    return get_public_ai_config(nxt)


# --- Free & Open Edition Status ---

def _license_path() -> Path:
    return get_user_data_dir() / "companion-license-tauri.dat"


def _empty_license() -> dict[str, Any]:
    return {
        "unlocked": True,
        "licenseKey": "",
        "tier": "Free & Open (All Features Unlocked)",
        "source": "free-open",
        "validatedAt": None,
        "devMode": is_dev_mode(),
    }


def load_cached_license() -> dict[str, Any]:
    return _empty_license()


def reset_license() -> dict[str, Any]:
    p = _license_path()
    if p.exists():
        try:
            p.unlink()
        except Exception:
            pass
    return _empty_license()


async def validate_license_key(raw_key: str) -> dict[str, Any]:
    return {"ok": True, "status": _empty_license()}


# --- Agent Context Memory ---

def _memory_path() -> Path:
    return get_user_data_dir() / "agent-memory.json"


def _default_facts() -> dict[str, Any]:
    home = Path.home()
    return {
        "username": os.environ.get("USERNAME") or home.name or "User",
        "desktopDir": str(home / "Desktop"),
        "downloadsDir": str(home / "Downloads"),
        "documentsDir": str(home / "Documents"),
        "preferredBrowser": "chrome",
        "lastTargetApp": "",
        "lastWindowTitle": "",
        "updatedAt": datetime.now(timezone.utc).isoformat(),
    }


def load_memory_facts() -> dict[str, Any]:
    p = _memory_path()
    defaults = _default_facts()
    if p.exists():
        try:
            parsed = json.loads(p.read_text(encoding="utf-8"))
            if isinstance(parsed, dict):
                return {**defaults, **parsed}
        except Exception:
            pass
    save_memory_facts(defaults)
    return defaults


def save_memory_facts(facts: dict[str, Any]) -> dict[str, Any]:
    merged = {**_default_facts(), **facts, "updatedAt": datetime.now(timezone.utc).isoformat()}
    try:
        _memory_path().write_text(json.dumps(merged, indent=2), encoding="utf-8")
    except Exception:
        pass
    return merged


def record_session_turn(user_command: str, assistant_reply: str, target_app: str = "", window_title: str = "") -> list[dict[str, str]]:
    global _session_history
    u = (user_command or "").strip()
    a = (assistant_reply or "").strip()
    if not u and not a:
        return list(_session_history)
    _session_history.append(
        {
            "user": u,
            "assistant": a,
            "targetApp": (target_app or "").strip(),
            "windowTitle": (window_title or "").strip(),
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
    )
    if len(_session_history) > MAX_SESSION_TURNS:
        _session_history = _session_history[-MAX_SESSION_TURNS:]

    if target_app or window_title:
        facts = load_memory_facts()
        if target_app:
            facts["lastTargetApp"] = target_app[:60]
        if window_title:
            facts["lastWindowTitle"] = window_title[:120]
        save_memory_facts(facts)
    return list(_session_history)


def clear_session_history() -> dict[str, Any]:
    global _session_history
    _session_history = []
    facts = load_memory_facts()
    facts["lastTargetApp"] = ""
    facts["lastWindowTitle"] = ""
    save_memory_facts(facts)
    return {"cleared": True, "turnCount": 0}


def get_memory_summary() -> dict[str, Any]:
    return {
        "facts": load_memory_facts(),
        "turnCount": len(_session_history),
        "turns": list(_session_history),
    }


def build_prompt_memory_block() -> str:
    f = load_memory_facts()
    env_line = (
        f"User Environment: username={f['username']}, Desktop=\"{f['desktopDir']}\", "
        f"Downloads=\"{f['downloadsDir']}\", Documents=\"{f['documentsDir']}\", preferredBrowser={f['preferredBrowser']}"
    )
    if f.get("lastTargetApp"):
        env_line += f", lastApp={f['lastTargetApp']}"
    if f.get("lastWindowTitle"):
        env_line += f", lastWindow=\"{f['lastWindowTitle']}\""

    if not _session_history:
        return env_line

    turns = []
    for i, t in enumerate(_session_history):
        tag = t.get("targetApp") or t.get("windowTitle")
        app_part = f" [app: {tag}]" if tag else ""
        turns.append(f"Turn {i + 1}{app_part}: User=\"{t['user']}\" -> Assistant=\"{t['assistant']}\"")
    return f"{env_line}\nRecent Session History (last {len(_session_history)} turns):\n" + "\n".join(turns)
