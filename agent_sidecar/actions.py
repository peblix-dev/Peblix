"""Universal Human-Level Atomic Windows Primitives (Zero App Hardcoding)."""

from __future__ import annotations

import ctypes
import re
import threading
import time
from typing import Any

import pyautogui
import pyperclip
import win32con
import win32gui

from vision_som import (
    SoMSnapshot,
    get_companion_overlay_rects,
    get_foreground_window_info,
    point_in_rects,
)

try:
    _set_dpi = ctypes.windll.user32.SetProcessDpiAwarenessContext
    _set_dpi.argtypes = [ctypes.c_void_p]
    _set_dpi.restype = ctypes.c_bool
    _set_dpi(ctypes.c_void_p(-4))
except Exception:
    pass

pyautogui.FAILSAFE = True
pyautogui.PAUSE = 0.03

_ENTER_TOKEN_RE = re.compile(r"(\{enter\}|\{return\}|<enter>|\[enter\])", re.IGNORECASE)

_KEY_ALIASES: dict[str, str] = {
    "control": "ctrl",
    "ctrl": "ctrl",
    "lctrl": "ctrlleft",
    "rctrl": "ctrlright",
    "alt": "alt",
    "option": "alt",
    "shift": "shift",
    "win": "win",
    "windows": "win",
    "super": "win",
    "meta": "win",
    "cmd": "win",
    "esc": "esc",
    "escape": "esc",
    "return": "enter",
    "enter": "enter",
    "tab": "tab",
    "space": "space",
    "spacebar": "space",
    "del": "delete",
    "delete": "delete",
    "bs": "backspace",
    "backspace": "backspace",
    "pgup": "pageup",
    "page_up": "pageup",
    "pageup": "pageup",
    "pgdn": "pagedown",
    "page_down": "pagedown",
    "pagedown": "pagedown",
    "arrowup": "up",
    "arrowdown": "down",
    "arrowleft": "left",
    "arrowright": "right",
}


class ActionAborted(RuntimeError):
    """Raised immediately when stop_flag is triggered."""


def _check_stop(stop_flag: threading.Event) -> None:
    if stop_flag.is_set():
        raise ActionAborted("Aborted by Esc / stop_flag.")


def _sleep_interruptible(seconds: float, stop_flag: threading.Event) -> None:
    end = time.monotonic() + max(0.0, seconds)
    while time.monotonic() < end:
        _check_stop(stop_flag)
        time.sleep(0.04)


def _norm_key(key: str) -> str:
    k = re.sub(r"\s+", "", str(key or "").strip().lower())
    return _KEY_ALIASES.get(k, k)


def _active_bounds_dict() -> dict[str, int]:
    _, b, _ = get_foreground_window_info(exclude_overlay=True)
    return b


def _verify_or_restore_focus(expected_hwnd: int, stop_flag: threading.Event) -> str | None:
    """Verify expected_hwnd owns OS foreground focus; attempt one restore before aborting keystrokes."""
    if not expected_hwnd or expected_hwnd <= 0:
        return None
    _check_stop(stop_flag)
    try:
        cur_hwnd = int(win32gui.GetForegroundWindow() or 0)
        if cur_hwnd == expected_hwnd:
            return None
        if not win32gui.IsWindow(expected_hwnd):
            return "Target window closed before typing; re-observing screen."
        if win32gui.IsIconic(expected_hwnd):
            win32gui.ShowWindow(expected_hwnd, win32con.SW_RESTORE)
        try:
            win32gui.SetForegroundWindow(expected_hwnd)
        except Exception:
            pass
        _sleep_interruptible(0.14, stop_flag)
        cur_hwnd = int(win32gui.GetForegroundWindow() or 0)
        if cur_hwnd == expected_hwnd:
            return None
        exp_title = (win32gui.GetWindowText(expected_hwnd) or "Target Window").strip()
        cur_title = (win32gui.GetWindowText(cur_hwnd) or "Desktop").strip() if cur_hwnd else "Desktop"
        return f"Focus drifted to '{cur_title[:40]}' instead of '{exp_title[:40]}'; re-observing."
    except ActionAborted:
        raise
    except Exception as exc:
        return f"Focus verification failed: {exc}"


def _clamp_norm_to_monitor(nx: float, ny: float, monitor: dict[str, int]) -> tuple[int, int]:
    fx = max(0.0, min(1000.0, float(nx))) / 1000.0
    fy = max(0.0, min(1000.0, float(ny))) / 1000.0
    ml = int(monitor.get("left", 0))
    mt = int(monitor.get("top", 0))
    mw = max(1, int(monitor.get("width", 1920)))
    mh = max(1, int(monitor.get("height", 1080)))
    px = max(ml + 1, min(ml + mw - 2, int(round(ml + fx * mw))))
    py = max(mt + 1, min(mt + mh - 2, int(round(mt + fy * mh))))
    return px, py


def _guard_not_overlay(px: int, py: int, snapshot: SoMSnapshot | None) -> str | None:
    rects = list(snapshot.overlay_rects) if snapshot else []
    live_rects = get_companion_overlay_rects()
    all_rects = rects + [r for r in live_rects if r not in rects]
    if point_in_rects(px, py, all_rects, pad=6):
        return f"Blocked click at ({px}, {py}) because it overlaps the Companion Overlay."
    return None


def click_tag(
    snapshot: SoMSnapshot,
    tag_id: int,
    stop_flag: threading.Event,
    button: str = "left",
    clicks: int = 1,
) -> dict[str, Any]:
    _check_stop(stop_flag)
    try:
        tid = int(tag_id)
    except Exception:
        return {"status": "error", "message": f"Invalid tag_id '{tag_id}'.", "bounds": _active_bounds_dict()}

    entry = snapshot.tags.get(tid)
    if entry is None:
        return {
            "status": "error",
            "message": f"Tag [{tid}] not found on current screenshot (available: {len(snapshot.tags)} tags).",
            "bounds": _active_bounds_dict(),
        }

    px, py = int(entry.center_x), int(entry.center_y)
    blocked = _guard_not_overlay(px, py, snapshot)
    if blocked:
        return {"status": "error", "message": blocked, "bounds": _active_bounds_dict()}

    btn = button if button in ("left", "right", "middle") else "left"
    clk = max(1, min(3, int(clicks or 1)))
    try:
        _check_stop(stop_flag)
        pyautogui.moveTo(px, py, duration=0.08)
        _check_stop(stop_flag)
        pyautogui.click(x=px, y=py, button=btn, clicks=clk, interval=0.07)
        _sleep_interruptible(0.18, stop_flag)
        return {
            "status": "done",
            "message": f"Clicked [{tid}] {entry.control_type} '{entry.name[:36]}' ({btn} x{clk}).",
            "bounds": _active_bounds_dict(),
        }
    except ActionAborted:
        return {"status": "aborted", "message": "Aborted by user (Esc).", "bounds": _active_bounds_dict()}
    except pyautogui.FailSafeException:
        return {"status": "aborted", "message": "PyAutoGUI fail-safe triggered.", "bounds": _active_bounds_dict()}
    except Exception as exc:
        return {"status": "error", "message": f"click_tag failed: {exc}", "bounds": _active_bounds_dict()}


def click_xy(
    snapshot: SoMSnapshot,
    x: float,
    y: float,
    stop_flag: threading.Event,
    button: str = "left",
    clicks: int = 1,
) -> dict[str, Any]:
    _check_stop(stop_flag)
    px, py = _clamp_norm_to_monitor(x, y, snapshot.monitor)
    blocked = _guard_not_overlay(px, py, snapshot)
    if blocked:
        return {"status": "error", "message": blocked, "bounds": _active_bounds_dict()}

    btn = button if button in ("left", "right", "middle") else "left"
    clk = max(1, min(3, int(clicks or 1)))
    try:
        _check_stop(stop_flag)
        pyautogui.moveTo(px, py, duration=0.08)
        _check_stop(stop_flag)
        pyautogui.click(x=px, y=py, button=btn, clicks=clk, interval=0.07)
        _sleep_interruptible(0.18, stop_flag)
        return {
            "status": "done",
            "message": f"Clicked normalized ({int(round(x))}, {int(round(y))}) -> ({px}, {py}) ({btn} x{clk}).",
            "bounds": _active_bounds_dict(),
        }
    except ActionAborted:
        return {"status": "aborted", "message": "Aborted by user (Esc).", "bounds": _active_bounds_dict()}
    except pyautogui.FailSafeException:
        return {"status": "aborted", "message": "PyAutoGUI fail-safe triggered.", "bounds": _active_bounds_dict()}
    except Exception as exc:
        return {"status": "error", "message": f"click_xy failed: {exc}", "bounds": _active_bounds_dict()}


def drag_xy(
    snapshot: SoMSnapshot,
    x1: float,
    y1: float,
    x2: float,
    y2: float,
    stop_flag: threading.Event,
    button: str = "left",
) -> dict[str, Any]:
    _check_stop(stop_flag)
    sx, sy = _clamp_norm_to_monitor(x1, y1, snapshot.monitor)
    ex, ey = _clamp_norm_to_monitor(x2, y2, snapshot.monitor)
    for pt_x, pt_y in ((sx, sy), (ex, ey)):
        blocked = _guard_not_overlay(pt_x, pt_y, snapshot)
        if blocked:
            return {"status": "error", "message": blocked, "bounds": _active_bounds_dict()}

    btn = button if button in ("left", "right", "middle") else "left"
    mouse_down = False
    try:
        pyautogui.moveTo(sx, sy, duration=0.08)
        _check_stop(stop_flag)
        pyautogui.mouseDown(x=sx, y=sy, button=btn)
        mouse_down = True
        steps = 10
        for step in range(1, steps + 1):
            _check_stop(stop_flag)
            t = step / float(steps)
            ix = int(round(sx + (ex - sx) * t))
            iy = int(round(sy + (ey - sy) * t))
            pyautogui.moveTo(ix, iy, duration=0.02)
            time.sleep(0.015)
        pyautogui.mouseUp(x=ex, y=ey, button=btn)
        mouse_down = False
        _sleep_interruptible(0.14, stop_flag)
        return {
            "status": "done",
            "message": f"Dragged ({int(round(x1))},{int(round(y1))}) -> ({int(round(x2))},{int(round(y2))}).",
            "bounds": _active_bounds_dict(),
        }
    except ActionAborted:
        return {"status": "aborted", "message": "Aborted by user (Esc).", "bounds": _active_bounds_dict()}
    except pyautogui.FailSafeException:
        return {"status": "aborted", "message": "PyAutoGUI fail-safe triggered.", "bounds": _active_bounds_dict()}
    except Exception as exc:
        return {"status": "error", "message": f"drag_xy failed: {exc}", "bounds": _active_bounds_dict()}
    finally:
        if mouse_down:
            try:
                pyautogui.mouseUp(button=btn)
            except Exception:
                pass


def type_text(
    text: str,
    stop_flag: threading.Event,
    press_enter: bool = False,
    expected_hwnd: int = 0,
) -> dict[str, Any]:
    _check_stop(stop_flag)
    focus_err = _verify_or_restore_focus(expected_hwnd, stop_flag)
    if focus_err:
        return {"status": "error", "message": focus_err, "bounds": _active_bounds_dict()}
    cleaned = _ENTER_TOKEN_RE.sub("", str(text or "")).replace("\r", "")
    cleaned = cleaned.replace("\\n", "\n")

    original_clip: str | None = None
    try:
        original_clip = pyperclip.paste()
    except Exception:
        original_clip = None

    try:
        if cleaned:
            pyperclip.copy(cleaned)
            _sleep_interruptible(0.05, stop_flag)
            _check_stop(stop_flag)
            pyautogui.hotkey("ctrl", "v")
            _sleep_interruptible(0.1, stop_flag)

        if press_enter:
            _check_stop(stop_flag)
            pyautogui.press("enter")
            _sleep_interruptible(0.16, stop_flag)

        return {
            "status": "done",
            "message": f"Typed '{cleaned[:40]}'" + (" + Enter" if press_enter else ""),
            "bounds": _active_bounds_dict(),
        }
    except ActionAborted:
        return {"status": "aborted", "message": "Aborted by user (Esc).", "bounds": _active_bounds_dict()}
    except pyautogui.FailSafeException:
        return {"status": "aborted", "message": "PyAutoGUI fail-safe triggered.", "bounds": _active_bounds_dict()}
    except Exception as exc:
        return {"status": "error", "message": f"type_text failed: {exc}", "bounds": _active_bounds_dict()}
    finally:
        if original_clip is not None:
            try:
                pyperclip.copy(original_clip)
            except Exception:
                pass


def press_key(
    key: str,
    stop_flag: threading.Event,
    expected_hwnd: int = 0,
) -> dict[str, Any]:
    _check_stop(stop_flag)
    norm = _norm_key(key)
    if not norm:
        return {"status": "error", "message": "Empty key name.", "bounds": _active_bounds_dict()}
    if norm != "win":
        focus_err = _verify_or_restore_focus(expected_hwnd, stop_flag)
        if focus_err:
            return {"status": "error", "message": focus_err, "bounds": _active_bounds_dict()}
    try:
        _check_stop(stop_flag)
        pyautogui.press(norm)
        _sleep_interruptible(0.18, stop_flag)
        return {
            "status": "done",
            "message": f"Pressed '{norm}'.",
            "bounds": _active_bounds_dict(),
        }
    except ActionAborted:
        return {"status": "aborted", "message": "Aborted by user (Esc).", "bounds": _active_bounds_dict()}
    except Exception as exc:
        return {"status": "error", "message": f"press_key '{norm}' failed: {exc}", "bounds": _active_bounds_dict()}


def hotkey(
    keys: list[str] | str,
    stop_flag: threading.Event,
    expected_hwnd: int = 0,
) -> dict[str, Any]:
    _check_stop(stop_flag)
    if isinstance(keys, str):
        raw_list = [p.strip() for p in keys.split("+") if p.strip()]
    elif isinstance(keys, (list, tuple)):
        raw_list = [str(p).strip() for p in keys if str(p).strip()]
    else:
        raw_list = []

    normed = [_norm_key(k) for k in raw_list if _norm_key(k)]
    if not normed:
        return {"status": "error", "message": "No hotkey keys provided.", "bounds": _active_bounds_dict()}

    is_global_os_hotkey = "win" in normed or normed == ["alt", "tab"]
    if not is_global_os_hotkey:
        focus_err = _verify_or_restore_focus(expected_hwnd, stop_flag)
        if focus_err:
            return {"status": "error", "message": focus_err, "bounds": _active_bounds_dict()}

    try:
        _check_stop(stop_flag)
        if len(normed) == 1:
            pyautogui.press(normed[0])
        else:
            pyautogui.hotkey(*normed)
        _sleep_interruptible(0.2, stop_flag)
        return {
            "status": "done",
            "message": f"Pressed hotkey {'+'.join(normed)}.",
            "bounds": _active_bounds_dict(),
        }
    except ActionAborted:
        return {"status": "aborted", "message": "Aborted by user (Esc).", "bounds": _active_bounds_dict()}
    except Exception as exc:
        return {"status": "error", "message": f"hotkey failed: {exc}", "bounds": _active_bounds_dict()}


def scroll(
    snapshot: SoMSnapshot,
    stop_flag: threading.Event,
    direction: str = "down",
    amount: int = 500,
) -> dict[str, Any]:
    _check_stop(stop_flag)
    dir_clean = str(direction or "down").strip().lower()
    mag = max(100, min(2400, abs(int(amount or 500))))
    delta = mag if dir_clean == "up" else -mag

    # Move pointer safely inside the active foreground window / monitor center (not over Companion Overlay)
    b = snapshot.fg_bounds or {}
    if b.get("w", 0) > 160 and b.get("h", 0) > 160:
        tx = b["x"] + b["w"] // 2
        ty = b["y"] + b["h"] // 2
    else:
        mon = snapshot.monitor
        tx = mon["left"] + mon["width"] // 2
        ty = mon["top"] + mon["height"] // 2

    if _guard_not_overlay(tx, ty, snapshot):
        mon = snapshot.monitor
        tx = mon["left"] + mon["width"] // 2
        ty = mon["top"] + mon["height"] // 2

    try:
        _check_stop(stop_flag)
        pyautogui.moveTo(tx, ty, duration=0.05)
        pyautogui.scroll(delta)
        _sleep_interruptible(0.22, stop_flag)
        return {
            "status": "done",
            "message": f"Scrolled {dir_clean} ({mag}).",
            "bounds": _active_bounds_dict(),
        }
    except ActionAborted:
        return {"status": "aborted", "message": "Aborted by user (Esc).", "bounds": _active_bounds_dict()}
    except Exception as exc:
        return {"status": "error", "message": f"scroll failed: {exc}", "bounds": _active_bounds_dict()}


def wait(seconds: float, stop_flag: threading.Event) -> dict[str, Any]:
    _check_stop(stop_flag)
    dur = max(0.2, min(5.0, float(seconds or 1.5)))
    try:
        _sleep_interruptible(dur, stop_flag)
        return {
            "status": "done",
            "message": f"Waited {dur:.1f}s.",
            "bounds": _active_bounds_dict(),
        }
    except ActionAborted:
        return {"status": "aborted", "message": "Aborted by user (Esc).", "bounds": _active_bounds_dict()}
