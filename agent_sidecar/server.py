"""Local FastAPI + pywinauto + Playwright + xlwings Windows Automation Sidecar."""

from __future__ import annotations

import asyncio
import ctypes
import os
import re
import shutil
import subprocess
import threading
import time
from typing import Any, Literal

import pyautogui
import pyperclip
import win32con
import win32gui
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from agent_brain import AgentBrainOrchestrator
from llm_brain import (
    FriendlyVoiceNotice,
    synthesize_tts,
    test_ai_connection,
    transcribe_mic_audio,
)
from vision_som import capture_som_snapshot
from storage import (
    clear_session_history,
    get_memory_summary,
    get_public_ai_config,
    load_ai_config,
    load_cached_license,
    load_prefs,
    reset_license,
    save_ai_config,
    update_prefs,
    validate_license_key,
)

# Enable Windows Per-Monitor DPI Awareness v2 at startup for accurate 125%/150% coordinates
try:
    _set_dpi = ctypes.windll.user32.SetProcessDpiAwarenessContext
    _set_dpi.argtypes = [ctypes.c_void_p]
    _set_dpi.restype = ctypes.c_bool
    _set_dpi(ctypes.c_void_p(-4))
except Exception:
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        pass

try:
    import pythoncom
except Exception:  # pragma: no cover
    pythoncom = None

try:
    import xlwings as xw

    HAS_XLWINGS = True
except Exception:
    xw = None
    HAS_XLWINGS = False

pyautogui.FAILSAFE = True
pyautogui.PAUSE = 0.04

PER_ACTION_TIMEOUT_SEC = 28.0
INTERACTIVE_TYPES = {
    "Button",
    "Edit",
    "ComboBox",
    "CheckBox",
    "RadioButton",
    "TabItem",
    "MenuItem",
    "Hyperlink",
    "ListItem",
    "TreeItem",
    "Document",
}

stop_flag = threading.Event()
_pw_lock = threading.Lock()
_pw_ctx: Any = None
_pw_browser: Any = None
_pw_owns_browser = False


class _AbortedError(RuntimeError):
    """Raised immediately when stop_flag is triggered."""


class _ActionError(RuntimeError):
    """Raised when an automation precondition (e.g. focus) fails."""


class Bounds(BaseModel):
    x: int = 0
    y: int = 0
    w: int = 0
    h: int = 0


class ExecuteRequest(BaseModel):
    target: Literal["uia", "chrome", "vscode", "excel"]
    app_title_regex: str = ""
    action: str = ""
    selector: str = ""
    text: str = ""
    url: str = ""
    cell: str = ""
    fields: dict[str, str] | None = None


class ExecuteResponse(BaseModel):
    status: Literal["done", "aborted", "error"]
    message: str
    bounds: Bounds


app = FastAPI(title="Peblix Sidecar", version="1.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _check_stop() -> None:
    if stop_flag.is_set():
        raise _AbortedError("Aborted by stop_flag.")


def _sleep_interruptible(seconds: float) -> None:
    end = time.monotonic() + max(0.0, seconds)
    while time.monotonic() < end:
        _check_stop()
        time.sleep(0.04)


def _get_active_window_info() -> tuple[str, Bounds, int]:
    try:
        hwnd = win32gui.GetForegroundWindow()
        if not hwnd:
            return "", Bounds(), 0
        title = (win32gui.GetWindowText(hwnd) or "").strip()
        left, top, right, bottom = win32gui.GetWindowRect(hwnd)
        return (
            title,
            Bounds(x=int(left), y=int(top), w=max(0, int(right - left)), h=max(0, int(bottom - top))),
            int(hwnd),
        )
    except Exception:
        return "", Bounds(), 0


def _find_window_bounds_by_substr(substr: str) -> Bounds | None:
    q = substr.strip().lower()
    if not q:
        return None
    hits: list[Bounds] = []

    def _cb(hwnd, _):
        if not win32gui.IsWindowVisible(hwnd):
            return
        t = (win32gui.GetWindowText(hwnd) or "").strip()
        if q in t.lower():
            left, top, right, bottom = win32gui.GetWindowRect(hwnd)
            if right - left > 120 and bottom - top > 80:
                hits.append(Bounds(x=int(left), y=int(top), w=int(right - left), h=int(bottom - top)))

    win32gui.EnumWindows(_cb, None)
    return hits[0] if hits else None


def _close_playwright_handle() -> None:
    global _pw_ctx, _pw_browser, _pw_owns_browser
    with _pw_lock:
        if _pw_browser is not None and _pw_owns_browser:
            try:
                _pw_browser.close()
            except Exception:
                pass
        if _pw_ctx is not None:
            try:
                _pw_ctx.stop()
            except Exception:
                pass
        _pw_browser = None
        _pw_ctx = None
        _pw_owns_browser = False


def _paste_preserving_clipboard(raw_text: str) -> None:
    """Paste Unicode/multi-line text cleanly via Ctrl+V while preserving the user's clipboard."""
    normalized = raw_text.replace("\\n", "\n")
    original_clip: str | None = None
    try:
        original_clip = pyperclip.paste()
    except Exception:
        original_clip = None

    try:
        pyperclip.copy(normalized)
        _sleep_interruptible(0.05)
        _check_stop()
        pyautogui.hotkey("ctrl", "v")
        _sleep_interruptible(0.09)
    finally:
        if original_clip is not None:
            try:
                pyperclip.copy(original_clip)
            except Exception:
                pass


def _send_shortcut(shortcut_spec: str) -> None:
    raw = (shortcut_spec or "").strip().lower()
    if not raw:
        raise _ActionError("No shortcut keys specified.")
    alias = {
        "ctrl": "ctrl",
        "control": "ctrl",
        "alt": "alt",
        "shift": "shift",
        "win": "win",
        "esc": "esc",
        "escape": "esc",
        "enter": "enter",
        "return": "enter",
        "tab": "tab",
        "space": "space",
        "del": "delete",
        "delete": "delete",
        "backspace": "backspace",
    }
    parts = [alias.get(p.strip(), p.strip()) for p in raw.split("+") if p.strip()]
    if not parts:
        raise _ActionError(f"Invalid shortcut '{shortcut_spec}'.")
    _check_stop()
    if len(parts) == 1:
        pyautogui.press(parts[0])
    else:
        pyautogui.hotkey(*parts)


def _ensure_foreground_focus(win: Any, title_re: str) -> tuple[Bounds, int]:
    """Verify target window is actually in foreground focus; restore/refocus if needed."""
    hwnd = int(win.handle)
    for attempt in range(3):
        _check_stop()
        try:
            if win32gui.IsIconic(hwnd):
                win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)
            win.set_focus()
        except Exception:
            try:
                win32gui.SetForegroundWindow(hwnd)
            except Exception:
                pass

        _sleep_interruptible(0.16)
        fg_title, fg_bounds, fg_hwnd = _get_active_window_info()
        if fg_hwnd == hwnd:
            rect = win.rectangle()
            return (
                Bounds(x=int(rect.left), y=int(rect.top), w=max(1, int(rect.width())), h=max(1, int(rect.height()))),
                hwnd,
            )
        # Child/tabbed windows (Chrome/Notepad) sometimes surface an owned/tab hwnd matching title_re
        if title_re and fg_title:
            try:
                if re.search(title_re, fg_title, re.IGNORECASE):
                    return fg_bounds, fg_hwnd
            except re.error:
                pass
        if attempt < 2:
            _sleep_interruptible(0.12)

    fg_title, _, _ = _get_active_window_info()
    raise _ActionError(
        f"Focus verification failed for '{title_re}'. Active window is '{fg_title or 'Desktop'}'."
    )


def _extract_app_query(title_re: str, text_or_url: str) -> str:
    candidate = re.sub(r"[.*^$+?()\[\]{}|\\]+", " ", title_re or "").strip()
    if not candidate:
        candidate = re.sub(r"[.*^$+?()\[\]{}|\\]+", " ", text_or_url or "").strip()
    return re.sub(r"\s+", " ", candidate).strip()


def _launch_windows_app(title_re: str, text_or_url: str) -> tuple[bool, str]:
    """Universally launch built-in URIs, Win32 EXEs, or any Start Menu / UWP app."""
    query = _extract_app_query(title_re, text_or_url)
    blob = f"{title_re} {text_or_url}".lower()

    fast_uris = [
        ("camera", "microsoft.windows.camera:"),
        ("settings", "ms-settings:"),
        ("clock", "ms-clock:"),
        ("alarm", "ms-clock:"),
        ("store", "ms-windows-store:"),
        ("photos", "ms-photos:"),
        ("spotify", "spotify:"),
        ("whatsapp", "whatsapp:"),
        ("weather", "msnweather:"),
        ("mail", "outlookmail:"),
    ]
    for kw, uri in fast_uris:
        if kw in blob:
            try:
                os.startfile(uri)
                return True, uri
            except Exception:
                pass

    fast_exes = [
        ("notepad", ["notepad.exe"]),
        ("calc", ["calc.exe"]),
        ("mspaint", ["mspaint.exe"]),
        ("paint", ["mspaint.exe"]),
        ("explorer", ["explorer.exe"]),
        ("command prompt", ["cmd.exe"]),
        ("cmd", ["cmd.exe"]),
        ("powershell", ["powershell.exe"]),
        ("windows terminal", ["wt.exe"]),
        ("terminal", ["wt.exe"]),
        ("visual studio code", ["cmd", "/c", "start", "", "code"]),
        ("vscode", ["cmd", "/c", "start", "", "code"]),
        ("chrome", ["cmd", "/c", "start", "", "chrome"]),
        ("msedge", ["cmd", "/c", "start", "", "msedge"]),
        ("edge", ["cmd", "/c", "start", "", "msedge"]),
        ("excel", ["cmd", "/c", "start", "", "excel"]),
        ("winword", ["cmd", "/c", "start", "", "winword"]),
        ("word", ["cmd", "/c", "start", "", "winword"]),
        ("powerpoint", ["cmd", "/c", "start", "", "powerpnt"]),
    ]
    for kw, cmd in fast_exes:
        if kw in blob:
            try:
                subprocess.Popen(cmd, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                return True, " ".join(cmd)
            except Exception:
                pass

    if query:
        # Universal Start Menu / Microsoft Store AppID lookup via Get-StartApps
        try:
            safe_q = query.replace("'", "''")
            ps_cmd = (
                f"$app = Get-StartApps | Where-Object {{ $_.Name -like '*{safe_q}*' }} | Select-Object -First 1; "
                f"if ($app) {{ Write-Output $app.AppID }}"
            )
            res = subprocess.run(
                ["powershell", "-NoProfile", "-Command", ps_cmd],
                capture_output=True,
                text=True,
                timeout=5,
                creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
            )
            app_id = (res.stdout or "").strip().splitlines()[0].strip() if res.stdout else ""
            if app_id:
                subprocess.Popen(["explorer.exe", f"shell:AppsFolder\\{app_id}"])
                return True, app_id
        except Exception:
            pass

        exe = shutil.which(query)
        if exe:
            subprocess.Popen([exe])
            return True, exe
        try:
            os.startfile(query)
            return True, query
        except Exception:
            pass

    return False, query or title_re


def _inspect_window_sync(app_title_regex: str = "") -> dict[str, Any]:
    from pywinauto import Desktop

    if pythoncom is not None:
        pythoncom.CoInitialize()
    try:
        desk = Desktop(backend="uia")
        title_re = (app_title_regex or "").strip()
        win = None
        if title_re:
            wins = desk.windows(title_re=title_re, visible_only=True)
            win = wins[0] if wins else None

        fg_title, fg_bounds, fg_hwnd = _get_active_window_info()
        if win is None and fg_hwnd:
            try:
                win = desk.window(handle=fg_hwnd)
            except Exception:
                win = None

        if win is None:
            return {"title": fg_title, "bounds": fg_bounds.model_dump(), "elements": [], "element_count": 0}

        try:
            win_title = (win.window_text() or "").strip() or fg_title
            rect = win.rectangle()
            bounds = Bounds(x=int(rect.left), y=int(rect.top), w=max(0, int(rect.width())), h=max(0, int(rect.height())))
        except Exception:
            win_title = fg_title
            bounds = fg_bounds

        elements: list[dict[str, Any]] = []
        try:
            for ctrl in win.descendants():
                if len(elements) >= 40:
                    break
                try:
                    info = ctrl.element_info
                    ctype = str(getattr(info, "control_type", "") or "")
                    name = str(getattr(info, "name", "") or "").strip()
                    auto_id = str(getattr(info, "automation_id", "") or "").strip()
                    if ctype not in INTERACTIVE_TYPES and not (ctype == "Text" and name):
                        continue
                    if not name and not auto_id:
                        continue
                    if not ctrl.is_visible():
                        continue
                    r = ctrl.rectangle()
                    w = int(r.width())
                    h = int(r.height())
                    if w <= 2 or h <= 2:
                        continue
                    elements.append(
                        {
                            "name": name[:64],
                            "control_type": ctype,
                            "automation_id": auto_id[:48],
                            "rect": {"x": int(r.left), "y": int(r.top), "w": w, "h": h},
                        }
                    )
                except Exception:
                    continue
        except Exception:
            pass

        return {
            "title": win_title,
            "bounds": bounds.model_dump(),
            "elements": elements,
            "element_count": len(elements),
        }
    finally:
        if pythoncom is not None:
            try:
                pythoncom.CoUninitialize()
            except Exception:
                pass


def _run_uia(req: ExecuteRequest) -> ExecuteResponse:
    from pywinauto import Desktop

    if pythoncom is not None:
        pythoncom.CoInitialize()
    try:
        _check_stop()
        title_re = req.app_title_regex.strip() or ".*"
        act = req.action.lower().strip()
        desk = Desktop(backend="uia")

        def _find_win():
            if title_re == ".*":
                _, _, fg_hwnd = _get_active_window_info()
                return desk.window(handle=fg_hwnd) if fg_hwnd else None
            wins = desk.windows(title_re=title_re, visible_only=True)
            if wins:
                try:
                    return desk.window(handle=int(wins[0].handle))
                except Exception:
                    return wins[0]
            app_q = _extract_app_query(title_re, req.text).lower()
            if app_q:
                found_hwnd: list[int] = []

                def _cb(hwnd, _):
                    if found_hwnd or not win32gui.IsWindowVisible(hwnd):
                        return
                    t = (win32gui.GetWindowText(hwnd) or "").strip()
                    if app_q in t.lower():
                        l, tp, r, bm = win32gui.GetWindowRect(hwnd)
                        if r - l > 120 and bm - tp > 80:
                            found_hwnd.append(int(hwnd))

                win32gui.EnumWindows(_cb, None)
                if found_hwnd:
                    try:
                        return desk.window(handle=found_hwnd[0])
                    except Exception:
                        pass
            return None

        win = _find_win()
        launched_target = ""
        if win is None and (act.startswith("open") or act == "launch"):
            ok_launch, target_used = _launch_windows_app(title_re, req.text or req.url)
            if not ok_launch:
                _, cur_b, _ = _get_active_window_info()
                return ExecuteResponse(
                    status="error",
                    message=f"Could not find installed Windows app matching '{_extract_app_query(title_re, req.text) or title_re}'.",
                    bounds=cur_b,
                )
            launched_target = target_used
            deadline = time.monotonic() + 7.5
            while time.monotonic() < deadline:
                _check_stop()
                win = _find_win()
                if win is not None:
                    try:
                        win.wait("ready", timeout=6)
                    except Exception:
                        pass
                    break
                _sleep_interruptible(0.15)

        if win is None:
            _, cur_b, _ = _get_active_window_info()
            if launched_target:
                return ExecuteResponse(
                    status="done",
                    message=f"Launched '{launched_target}'.",
                    bounds=cur_b,
                )
            return ExecuteResponse(
                status="error",
                message=f"No open window matched '{title_re}'. Launch the app first.",
                bounds=cur_b,
            )

        try:
            win.wait("ready", timeout=6)
        except Exception:
            pass

        if launched_target:
            # Give newly launched UWP / Win32 windows a brief UI hydration beat so controls appear in Observe
            _sleep_interruptible(0.45)

        bounds, _ = _ensure_foreground_focus(win, title_re)

        if act == "shortcut":
            _send_shortcut(req.text or req.selector)
            _sleep_interruptible(0.15)
            return ExecuteResponse(
                status="done",
                message=f"Sent shortcut '{req.text or req.selector}'.",
                bounds=bounds,
            )

        if req.selector.strip():
            _check_stop()
            sel = req.selector.strip()
            sel_l = sel.lower()
            exact_hit = None
            partial_hit = None
            try:
                target_root = win.wrapper_object() if hasattr(win, "wrapper_object") else win
                for desc in target_root.descendants():
                    _check_stop()
                    try:
                        info = desc.element_info
                        d_name = str(getattr(info, "name", "") or "").strip()
                        d_id = str(getattr(info, "automation_id", "") or "").strip()
                        if not d_name and not d_id:
                            continue
                        if not desc.is_visible():
                            continue
                        r = desc.rectangle()
                        if r.width() <= 2 or r.height() <= 2:
                            continue
                        if d_name.lower() == sel_l or d_id.lower() == sel_l:
                            exact_hit = desc
                            break
                        if partial_hit is None and (sel_l in d_name.lower() or sel_l in d_id.lower()):
                            partial_hit = desc
                    except Exception:
                        continue
            except Exception:
                pass

            matched_ctrl = exact_hit or partial_hit
            if matched_ctrl is None:
                try:
                    win_spec = desk.window(handle=int(win.handle))
                    ctrl = win_spec.child_window(title_re=f".*{re.escape(sel)}.*")
                    ctrl.wait("visible", timeout=2.5)
                    matched_ctrl = ctrl.wrapper_object()
                except Exception:
                    matched_ctrl = None

            if matched_ctrl is None:
                win_label = ""
                try:
                    win_label = win.window_text()
                except Exception:
                    win_label = title_re
                return ExecuteResponse(
                    status="error",
                    message=f"Control '{sel}' not found in '{win_label}'.",
                    bounds=bounds,
                )

            try:
                matched_ctrl.click_input()
            except Exception:
                try:
                    matched_ctrl.invoke()
                except Exception:
                    r = matched_ctrl.rectangle()
                    pyautogui.click(int(r.left + r.width() // 2), int(r.top + r.height() // 2))
            _sleep_interruptible(0.14)
        elif req.text and act in ("type", "fill_form", "open_and_type"):
            # Click inside editor body safely while verifying foreground focus
            pyautogui.click(bounds.x + max(60, bounds.w // 2), bounds.y + max(110, bounds.h // 2))
            _sleep_interruptible(0.08)

        if req.text and act != "shortcut":
            # Verify focus again immediately before typing/pasting
            bounds, _ = _ensure_foreground_focus(win, title_re)
            _paste_preserving_clipboard(req.text)

        return ExecuteResponse(status="done", message="UIA automation completed.", bounds=bounds)
    finally:
        if pythoncom is not None:
            try:
                pythoncom.CoUninitialize()
            except Exception:
                pass


def _run_chrome(req: ExecuteRequest) -> ExecuteResponse:
    global _pw_ctx, _pw_browser, _pw_owns_browser
    from playwright.sync_api import sync_playwright

    _check_stop()
    with _pw_lock:
        if _pw_ctx is None:
            _pw_ctx = sync_playwright().start()
        if _pw_browser is None or not _pw_browser.is_connected():
            try:
                _pw_browser = _pw_ctx.chromium.connect_over_cdp("http://127.0.0.1:9222", timeout=1800)
                _pw_owns_browser = False
            except Exception:
                _pw_browser = _pw_ctx.chromium.launch(headless=False)
                _pw_owns_browser = True

        contexts = _pw_browser.contexts
        ctx = contexts[0] if contexts else _pw_browser.new_context(viewport={"width": 1120, "height": 760})
        page = ctx.pages[-1] if ctx.pages else ctx.new_page()

    _check_stop()
    if req.url.strip():
        page.goto(req.url.strip(), wait_until="domcontentloaded", timeout=16000)
        try:
            page.wait_for_load_state("load", timeout=6000)
        except Exception:
            pass
        page.bring_to_front()

    _check_stop()
    if req.fields:
        for sel, val in req.fields.items():
            _check_stop()
            loc = page.locator(sel).first
            loc.wait_for(state="visible", timeout=6000)
            loc.fill(str(val))
            _sleep_interruptible(0.08)

    if req.selector.strip():
        _check_stop()
        loc = page.locator(req.selector.strip()).first
        loc.wait_for(state="visible", timeout=6000)
        if req.text and req.action.lower() != "click":
            loc.fill(req.text)
        else:
            loc.click()
        _sleep_interruptible(0.1)

    if req.action.lower().strip() == "shortcut" and req.text.strip():
        page.bring_to_front()
        _send_shortcut(req.text)

    _sleep_interruptible(0.2)
    bounds = _find_window_bounds_by_substr("Chromium") or _find_window_bounds_by_substr("Chrome")
    if bounds is None:
        _, bounds, _ = _get_active_window_info()
    return ExecuteResponse(status="done", message=f"Chrome Playwright completed ({page.url}).", bounds=bounds)


def _run_vscode(req: ExecuteRequest) -> ExecuteResponse:
    from pywinauto import Desktop

    if pythoncom is not None:
        pythoncom.CoInitialize()
    try:
        _check_stop()
        desk = Desktop(backend="uia")
        title_re = req.app_title_regex.strip() or ".*Visual Studio Code.*"
        wins = desk.windows(title_re=title_re, visible_only=True)
        if not wins:
            _, cur_b, _ = _get_active_window_info()
            return ExecuteResponse(status="error", message="Visual Studio Code window not found.", bounds=cur_b)
        win = wins[0]
        try:
            win.wait("ready", timeout=6)
        except Exception:
            pass
        bounds, _ = _ensure_foreground_focus(win, title_re)

        act = req.action.lower().strip()
        if act in ("quick_open", "open_file") and (req.text or req.selector):
            _check_stop()
            pyautogui.hotkey("ctrl", "p")
            _sleep_interruptible(0.2)
            _paste_preserving_clipboard((req.text or req.selector).strip())
            _sleep_interruptible(0.12)
            pyautogui.press("enter")
        elif act == "shortcut":
            _send_shortcut(req.text or req.selector)
        elif req.text:
            _paste_preserving_clipboard(req.text)
        return ExecuteResponse(status="done", message="VS Code automation completed.", bounds=bounds)
    finally:
        if pythoncom is not None:
            try:
                pythoncom.CoUninitialize()
            except Exception:
                pass


def _run_excel(req: ExecuteRequest) -> ExecuteResponse:
    if not HAS_XLWINGS or xw is None:
        _, cur_b, _ = _get_active_window_info()
        return ExecuteResponse(
            status="error",
            message="Microsoft Excel / xlwings is unavailable on this PC.",
            bounds=cur_b,
        )
    try:
        _check_stop()
        if len(xw.apps) == 0:
            _, cur_b, _ = _get_active_window_info()
            return ExecuteResponse(
                status="error",
                message="Microsoft Excel is not open. Open a workbook first to write cells.",
                bounds=cur_b,
            )
        app_xl = xw.apps.active
        wb = app_xl.books.active
        sheet = wb.sheets.active
        target_cell = req.cell.strip() or "A1"
        sheet.range(target_cell).value = req.text
        bounds = _find_window_bounds_by_substr("Excel") or _get_active_window_info()[1]
        return ExecuteResponse(
            status="done",
            message=f"Wrote '{req.text}' to Excel cell {target_cell}.",
            bounds=bounds,
        )
    except Exception as exc:
        _, cur_b, _ = _get_active_window_info()
        return ExecuteResponse(status="error", message=f"Excel error: {exc}", bounds=cur_b)


@app.on_event("shutdown")
def _on_shutdown() -> None:
    stop_flag.set()
    _close_playwright_handle()


@app.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "capabilities": ["som_vision", "offline_stt", "uia", "playwright", "vscode", "excel"]}


@app.get("/som-preview")
async def som_preview() -> dict[str, Any]:
    snap = await asyncio.to_thread(capture_som_snapshot)
    return {
        "fg_title": snap.fg_title,
        "fg_bounds": snap.fg_bounds,
        "monitor": snap.monitor,
        "tag_count": len(snap.tags),
        "uia_ms": snap.uia_ms,
        "uia_timed_out": snap.uia_timed_out,
        "capture_ms": snap.capture_ms,
        "tags": [
            {
                "id": t.tag_id,
                "name": t.name,
                "control_type": t.control_type,
                "center": [t.center_x, t.center_y],
            }
            for t in snap.tags.values()
        ],
        "annotated_b64": snap.annotated_b64,
    }


@app.post("/stop", response_model=ExecuteResponse)
def stop() -> ExecuteResponse:
    stop_flag.set()
    orchestrator.abort_all()
    _, bounds, _ = _get_active_window_info()
    return ExecuteResponse(status="aborted", message="Paused! Stop signal triggered.", bounds=bounds)


@app.get("/active-window")
def active_window() -> dict[str, Any]:
    title, bounds, _ = _get_active_window_info()
    return {"title": title, "bounds": bounds.model_dump()}


@app.get("/inspect-window")
async def inspect_window(app_title_regex: str = "") -> dict[str, Any]:
    try:
        return await asyncio.wait_for(asyncio.to_thread(_inspect_window_sync, app_title_regex), timeout=4.5)
    except asyncio.TimeoutError:
        title, bounds, _ = _get_active_window_info()
        return {"title": title, "bounds": bounds.model_dump(), "elements": [], "element_count": 0}
    except Exception:
        title, bounds, _ = _get_active_window_info()
        return {"title": title, "bounds": bounds.model_dump(), "elements": [], "element_count": 0}


@app.post("/execute", response_model=ExecuteResponse)
async def execute(req: ExecuteRequest) -> ExecuteResponse:
    stop_flag.clear()
    try:
        if req.target == "uia":
            coro = asyncio.to_thread(_run_uia, req)
        elif req.target == "chrome":
            coro = asyncio.to_thread(_run_chrome, req)
        elif req.target == "vscode":
            coro = asyncio.to_thread(_run_vscode, req)
        elif req.target == "excel":
            coro = asyncio.to_thread(_run_excel, req)
        else:
            _, cur_b, _ = _get_active_window_info()
            return ExecuteResponse(status="error", message=f"Unsupported target: {req.target}", bounds=cur_b)

        return await asyncio.wait_for(coro, timeout=PER_ACTION_TIMEOUT_SEC)
    except asyncio.TimeoutError:
        stop_flag.set()
        _, cur_b, _ = _get_active_window_info()
        return ExecuteResponse(
            status="error",
            message=f"Action timed out after {int(PER_ACTION_TIMEOUT_SEC)}s.",
            bounds=cur_b,
        )
    except _AbortedError:
        _, cur_b, _ = _get_active_window_info()
        return ExecuteResponse(status="aborted", message="Aborted immediately by user (Esc).", bounds=cur_b)
    except _ActionError as exc:
        _, cur_b, _ = _get_active_window_info()
        return ExecuteResponse(status="error", message=str(exc)[:180], bounds=cur_b)
    except pyautogui.FailSafeException:
        _, cur_b, _ = _get_active_window_info()
        return ExecuteResponse(status="aborted", message="PyAutoGUI fail-safe corner triggered.", bounds=cur_b)
    except Exception as exc:
        _, cur_b, _ = _get_active_window_info()
        return ExecuteResponse(status="error", message=str(exc)[:180], bounds=cur_b)


orchestrator = AgentBrainOrchestrator(stop_event=stop_flag)


class AgentCommandRequest(BaseModel):
    text: str
    source: str = "text"


class AgentConfirmRequest(BaseModel):
    approved: bool = False


class AgentReplyRequest(BaseModel):
    text: str = ""
    cancelled: bool = False


class AgentVoiceRequest(BaseModel):
    audioBase64: str
    mimeType: str = "audio/webm"


class LicenseValidateRequest(BaseModel):
    key: str = ""


class TtsSpeakRequest(BaseModel):
    text: str
    voice: str = "auto"


@app.post("/agent/command")
async def agent_command(req: AgentCommandRequest) -> dict[str, Any]:
    return await orchestrator.run_command(req.text, req.source)


@app.post("/agent/voice")
async def agent_voice(req: AgentVoiceRequest) -> dict[str, Any]:
    try:
        orchestrator._set_live(animState="thinking", statusText="Transcribing...")
        transcript = await transcribe_mic_audio(req.audioBase64, req.mimeType)
        if not transcript:
            orchestrator._set_live(animState="idle", statusText="")
            return {"ok": False, "error": "Didn't catch any speech.", "transcript": ""}
        orchestrator._set_live(animState="thinking", statusText=f'Heard: "{transcript[:38]}"', lastTranscript=transcript)
        res = await orchestrator.run_command(transcript, "voice")
        return {**res, "transcript": transcript}
    except FriendlyVoiceNotice as notice:
        msg = str(notice)
        orchestrator._set_live(animState="idle", statusText=msg)
        return {"ok": False, "friendly": True, "error": msg}
    except Exception as exc:
        msg = str(exc)[:110]
        orchestrator._set_live(animState="error", statusText=msg)
        return {"ok": False, "error": msg}


@app.post("/agent/confirm")
def agent_confirm(req: AgentConfirmRequest) -> dict[str, Any]:
    return {"ok": orchestrator.confirm_action(req.approved)}


@app.post("/agent/reply")
def agent_reply(req: AgentReplyRequest) -> dict[str, Any]:
    return {"ok": orchestrator.reply_to_question(req.text, req.cancelled)}


@app.post("/agent/resume")
async def agent_resume() -> dict[str, Any]:
    return await orchestrator.resume_paused()


@app.post("/agent/cancel")
def agent_cancel() -> dict[str, Any]:
    return {"ok": True, "live": orchestrator.cancel_paused()}


@app.get("/agent/traces")
def agent_traces() -> list[dict[str, Any]]:
    return list(orchestrator.traces)


@app.get("/agent/state")
def agent_state() -> dict[str, Any]:
    return {
        "live": dict(orchestrator.live_state),
        "traces": list(orchestrator.traces),
        "ai": get_public_ai_config(),
        "license": load_cached_license(),
        "prefs": load_prefs(),
    }


@app.get("/license/status")
def license_status() -> dict[str, Any]:
    return load_cached_license()


@app.post("/license/validate")
async def license_validate(req: LicenseValidateRequest) -> dict[str, Any]:
    return await validate_license_key(req.key)


@app.post("/license/reset")
def license_reset() -> dict[str, Any]:
    return reset_license()


@app.get("/prefs")
def get_prefs() -> dict[str, Any]:
    return load_prefs()


@app.post("/prefs")
def set_prefs(patch: dict[str, Any]) -> dict[str, Any]:
    return update_prefs(patch)


@app.get("/ai/config")
def get_ai_cfg() -> dict[str, Any]:
    return get_public_ai_config()


@app.post("/ai/config")
def set_ai_cfg(patch: dict[str, Any]) -> dict[str, Any]:
    return save_ai_config(patch)


@app.post("/ai/test")
async def test_ai_cfg(patch: dict[str, Any] | None = None) -> dict[str, Any]:
    return await test_ai_connection(patch)


@app.get("/memory")
def memory_get() -> dict[str, Any]:
    return get_memory_summary()


@app.post("/memory/clear")
def memory_clear() -> dict[str, Any]:
    return clear_session_history()


@app.post("/tts/speak")
async def tts_speak(req: TtsSpeakRequest) -> dict[str, Any]:
    cfg = load_ai_config()
    voice = req.voice if req.voice and req.voice != "auto" else cfg.get("ttsVoice", "auto")
    return await synthesize_tts(req.text, voice)


if __name__ == "__main__":
    import multiprocessing
    import uvicorn

    multiprocessing.freeze_support()
    uvicorn.run(app, host="127.0.0.1", port=8765, log_level="warning", log_config=None)

