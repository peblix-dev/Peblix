"""Universal Set-of-Mark (SoM) Screen Annotator with UIA timeout & multi-monitor support."""

from __future__ import annotations

import base64
import ctypes
import hashlib
import io
import threading
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any

import mss
import win32gui
from PIL import Image, ImageDraw, ImageFont

try:
    _set_dpi = ctypes.windll.user32.SetProcessDpiAwarenessContext
    _set_dpi.argtypes = [ctypes.c_void_p]
    _set_dpi.restype = ctypes.c_bool
    _set_dpi(ctypes.c_void_p(-4))
except Exception:
    pass

try:
    import pythoncom
except Exception:  # pragma: no cover
    pythoncom = None

SOM_CONTROL_TYPES = {
    "Button",
    "Edit",
    "Hyperlink",
    "TabItem",
    "MenuItem",
    "ListItem",
    "CheckBox",
    "Document",
    # Extra common interactive aliases cleanly handled
    "ComboBox",
    "RadioButton",
}

UIA_TIMEOUT_SEC = 1.5
UIA_MAX_DEPTH = 10
UIA_MAX_VISITED = 600
UIA_MAX_TAGS = 85
COMPANION_OVERLAY_TITLE = "Peblix Overlay"
COMPANION_OVERLAY_TITLES = {"Peblix Overlay", "Companion Overlay"}
_BROWSER_HINTS = ("chrome", "edge", "firefox", "brave", "opera", "chromium")

# High-contrast pill palette for SoM tags (fill RGB, text RGB)
_TAG_COLORS = [
    ((255, 200, 0), (15, 15, 15)),     # Amber-yellow / black
    ((0, 229, 255), (10, 15, 20)),     # Cyan / dark
    ((16, 185, 129), (10, 15, 12)),    # Emerald / dark
    ((255, 107, 107), (255, 255, 255)),# Coral / white
    ((168, 85, 247), (255, 255, 255)), # Violet / white
]


@dataclass
class TagEntry:
    tag_id: int
    center_x: int
    center_y: int
    name: str
    control_type: str
    left: int
    top: int
    right: int
    bottom: int


@dataclass
class SoMSnapshot:
    annotated_b64: str
    frame_hash: str
    monitor: dict[str, int]
    fg_title: str
    fg_hwnd: int
    fg_bounds: dict[str, int]
    overlay_rects: list[tuple[int, int, int, int]] = field(default_factory=list)
    tags: dict[int, TagEntry] = field(default_factory=dict)
    uia_timed_out: bool = False
    uia_ms: int = 0
    capture_ms: int = 0
    img_width: int = 0
    img_height: int = 0

    def prompt_tag_list(self, limit: int = 55) -> str:
        if not self.tags:
            return "(No UIA tags collected — use click_xy(x, y) normalized 0-1000 coordinates or keyboard shortcuts.)"
        lines: list[str] = []
        for tid in sorted(self.tags)[:limit]:
            t = self.tags[tid]
            label = t.name.replace("\n", " ").strip()[:48] or "(unlabeled)"
            lines.append(f"[{tid}] {t.control_type}: \"{label}\"")
        return "\n".join(lines)


def get_companion_overlay_rects() -> list[tuple[int, int, int, int]]:
    """Return screen rectangles of Companion Overlay windows so they are excluded from tagging and clicks."""
    rects: list[tuple[int, int, int, int]] = []

    def _cb(hwnd: int, _: Any) -> None:
        try:
            if not win32gui.IsWindowVisible(hwnd):
                return
            title = (win32gui.GetWindowText(hwnd) or "").strip()
            if title in COMPANION_OVERLAY_TITLES:
                l, t, r, b = win32gui.GetWindowRect(hwnd)
                if r > l and b > t:
                    rects.append((int(l), int(t), int(r), int(b)))
        except Exception:
            pass

    try:
        win32gui.EnumWindows(_cb, None)
    except Exception:
        pass
    return rects


def point_in_rects(x: int, y: int, rects: list[tuple[int, int, int, int]], pad: int = 2) -> bool:
    for l, t, r, b in rects:
        if (l - pad) <= x <= (r + pad) and (t - pad) <= y <= (b + pad):
            return True
    return False


def get_foreground_window_info(exclude_overlay: bool = True) -> tuple[str, dict[str, int], int]:
    """Return (title, bounds_dict, hwnd) for active foreground window, skipping Companion Overlay if focused."""
    try:
        hwnd = win32gui.GetForegroundWindow()
        if not hwnd:
            return "Desktop", {"x": 0, "y": 0, "w": 0, "h": 0}, 0
        title = (win32gui.GetWindowText(hwnd) or "").strip()
        if exclude_overlay and title in COMPANION_OVERLAY_TITLES:
            return "Desktop", {"x": 0, "y": 0, "w": 0, "h": 0}, 0
        l, t, r, b = win32gui.GetWindowRect(hwnd)
        return (
            title or "Desktop",
            {"x": int(l), "y": int(t), "w": max(0, int(r - l)), "h": max(0, int(b - t))},
            int(hwnd),
        )
    except Exception:
        return "Desktop", {"x": 0, "y": 0, "w": 0, "h": 0}, 0


def _pick_active_monitor(sct: Any, fg_bounds: dict[str, int]) -> dict[str, int]:
    """Pick the monitor containing the foreground window center (or cursor / primary fallback)."""
    mons = sct.monitors[1:] if len(sct.monitors) > 1 else [sct.monitors[0]]
    if not mons:
        return {"left": 0, "top": 0, "width": 1920, "height": 1080}

    cx = cy = None
    if fg_bounds.get("w", 0) > 60 and fg_bounds.get("h", 0) > 60:
        cx = fg_bounds["x"] + fg_bounds["w"] // 2
        cy = fg_bounds["y"] + fg_bounds["h"] // 2
    else:
        try:
            cx, cy = win32gui.GetCursorPos()
        except Exception:
            pass

    if cx is not None and cy is not None:
        for m in mons:
            ml, mt, mw, mh = int(m["left"]), int(m["top"]), int(m["width"]), int(m["height"])
            if ml <= cx < ml + mw and mt <= cy < mt + mh:
                return {"left": ml, "top": mt, "width": mw, "height": mh}

    m0 = mons[0]
    return {
        "left": int(m0["left"]),
        "top": int(m0["top"]),
        "width": int(m0["width"]),
        "height": int(m0["height"]),
    }


def _collect_uia_elements_with_timeout(
    fg_hwnd: int,
    fg_title: str,
    monitor: dict[str, int],
    overlay_rects: list[tuple[int, int, int, int]],
    timeout_sec: float = UIA_TIMEOUT_SEC,
) -> tuple[list[dict[str, Any]], bool, int]:
    """Run bounded BFS UIA collection in a thread with a strict wall-clock timeout."""
    result_box: dict[str, Any] = {"items": [], "timed_out": False}
    done_ev = threading.Event()
    t0 = time.monotonic()
    is_browser = any(b in (fg_title or "").lower() for b in _BROWSER_HINTS)
    collect_limit = UIA_MAX_TAGS * 2 if is_browser else UIA_MAX_TAGS

    def _worker() -> None:
        if pythoncom is not None:
            pythoncom.CoInitialize()
        try:
            from pywinauto import Desktop

            deadline = t0 + timeout_sec
            desk = Desktop(backend="uia")
            root = desk.window(handle=fg_hwnd).wrapper_object() if fg_hwnd else None
            if root is None:
                return

            mon_l = monitor["left"]
            mon_t = monitor["top"]
            mon_r = mon_l + monitor["width"]
            mon_b = mon_t + monitor["height"]

            items: list[dict[str, Any]] = result_box["items"]
            seen_centers: list[tuple[int, int]] = []
            queue: deque[tuple[Any, int]] = deque([(root, 0)])
            visited = 0

            while queue and visited < UIA_MAX_VISITED and len(items) < collect_limit:
                if time.monotonic() >= deadline:
                    result_box["timed_out"] = True
                    break
                ctrl, depth = queue.popleft()
                visited += 1

                try:
                    info = ctrl.element_info
                    ctype = str(getattr(info, "control_type", "") or "")
                    name = str(getattr(info, "name", "") or "").strip()
                    auto_id = str(getattr(info, "automation_id", "") or "").strip()
                except Exception:
                    continue

                if ctype in SOM_CONTROL_TYPES and (name or auto_id):
                    try:
                        if ctrl.is_visible():
                            r = ctrl.rectangle()
                            l, t, ri, bm = int(r.left), int(r.top), int(r.right), int(r.bottom)
                            w, h = ri - l, bm - t
                            # Clamp/check inside active monitor & skip tiny or giant root boxes
                            if w >= 6 and h >= 6 and not (w > monitor["width"] * 0.96 and h > monitor["height"] * 0.96):
                                cx = max(mon_l, min(mon_r - 1, (l + ri) // 2))
                                cy = max(mon_t, min(mon_b - 1, (t + bm) // 2))
                                if l < mon_r and ri > mon_l and t < mon_b and bm > mon_t:
                                    if not point_in_rects(cx, cy, overlay_rects, pad=6):
                                        # Deduplicate stacked controls with nearly identical centers
                                        if not any(abs(cx - sx) <= 8 and abs(cy - sy) <= 8 for sx, sy in seen_centers):
                                            seen_centers.append((cx, cy))
                                            items.append(
                                                {
                                                    "name": (name or auto_id)[:56],
                                                    "control_type": ctype,
                                                    "left": max(mon_l, l),
                                                    "top": max(mon_t, t),
                                                    "right": min(mon_r, ri),
                                                    "bottom": min(mon_b, bm),
                                                    "cx": cx,
                                                    "cy": cy,
                                                }
                                            )
                    except Exception:
                        pass

                if depth < UIA_MAX_DEPTH and time.monotonic() < deadline:
                    try:
                        children = ctrl.children()
                        for ch in children:
                            if len(queue) + visited >= UIA_MAX_VISITED * 2:
                                break
                            queue.append((ch, depth + 1))
                    except Exception:
                        pass
        except Exception:
            pass
        finally:
            if pythoncom is not None:
                try:
                    pythoncom.CoUninitialize()
                except Exception:
                    pass
            done_ev.set()

    th = threading.Thread(target=_worker, daemon=True, name="som-uia-collect")
    th.start()
    finished = done_ev.wait(timeout=timeout_sec)
    elapsed_ms = int((time.monotonic() - t0) * 1000)
    collected = list(result_box["items"])
    if is_browser and collected:
        mon_t = monitor["top"]
        # Prioritize page content elements (y > 120 relative to monitor top) ahead of top tabs/toolbars
        content_items = [
            it for it in collected if (it["top"] - mon_t) > 120 and it.get("control_type") != "TabItem"
        ]
        chrome_items = [
            it for it in collected if not ((it["top"] - mon_t) > 120 and it.get("control_type") != "TabItem")
        ]
        collected = (content_items + chrome_items)[:UIA_MAX_TAGS]
    else:
        collected = collected[:UIA_MAX_TAGS]
    if not finished:
        return collected, True, elapsed_ms
    return collected, bool(result_box["timed_out"]), elapsed_ms


def _load_tag_font() -> ImageFont.ImageFont | ImageFont.FreeTypeFont:
    for path in (
        "C:\\Windows\\Fonts\\segoeuib.ttf",
        "C:\\Windows\\Fonts\\arialbd.ttf",
        "C:\\Windows\\Fonts\\consolab.ttf",
    ):
        try:
            return ImageFont.truetype(path, 13)
        except Exception:
            continue
    return ImageFont.load_default()


def _compute_frame_hash(img: Image.Image) -> str:
    tiny = img.convert("L").resize((24, 16), Image.Resampling.BILINEAR)
    return hashlib.md5(tiny.tobytes()).hexdigest()


def capture_som_snapshot(max_width: int = 1280, quality: int = 74) -> SoMSnapshot:
    """Capture active monitor, annotate UIA boxes with numbered SoM pills on a copy, and return SoMSnapshot."""
    t_cap0 = time.monotonic()
    fg_title, fg_bounds, fg_hwnd = get_foreground_window_info(exclude_overlay=True)
    overlay_rects = get_companion_overlay_rects()

    with mss.mss() as sct:
        monitor = _pick_active_monitor(sct, fg_bounds)
        raw = sct.grab(monitor)
        base_img = Image.frombytes("RGB", raw.size, raw.rgb)

    frame_hash = _compute_frame_hash(base_img)

    raw_items: list[dict[str, Any]] = []
    uia_timed_out = False
    uia_ms = 0
    if fg_hwnd:
        raw_items, uia_timed_out, uia_ms = _collect_uia_elements_with_timeout(
            fg_hwnd=fg_hwnd,
            fg_title=fg_title,
            monitor=monitor,
            overlay_rects=overlay_rects,
            timeout_sec=UIA_TIMEOUT_SEC,
        )

    # Create temporary annotated copy scaled cleanly for Vision LLM
    annotated = base_img.copy()
    scale = 1.0
    if annotated.width > max_width:
        scale = max_width / float(annotated.width)
        annotated = annotated.resize(
            (max_width, max(1, int(annotated.height * scale))),
            Image.Resampling.BILINEAR,
        )

    draw = ImageDraw.Draw(annotated)
    font = _load_tag_font()
    tag_map: dict[int, TagEntry] = {}

    mon_l = monitor["left"]
    mon_t = monitor["top"]

    for idx, item in enumerate(raw_items, start=1):
        tag_map[idx] = TagEntry(
            tag_id=idx,
            center_x=item["cx"],
            center_y=item["cy"],
            name=item["name"],
            control_type=item["control_type"],
            left=item["left"],
            top=item["top"],
            right=item["right"],
            bottom=item["bottom"],
        )

        # Map screen coords -> annotated copy pixel coords
        x1 = max(0, min(annotated.width - 2, int((item["left"] - mon_l) * scale)))
        y1 = max(0, min(annotated.height - 2, int((item["top"] - mon_t) * scale)))
        x2 = max(x1 + 2, min(annotated.width - 1, int((item["right"] - mon_l) * scale)))
        y2 = max(y1 + 2, min(annotated.height - 1, int((item["bottom"] - mon_t) * scale)))

        fill_rgb, text_rgb = _TAG_COLORS[(idx - 1) % len(_TAG_COLORS)]
        draw.rectangle([x1, y1, x2, y2], outline=fill_rgb, width=2)

        label = f"[{idx}]"
        try:
            tb = draw.textbbox((0, 0), label, font=font)
            tw, th = tb[2] - tb[0], tb[3] - tb[1]
        except Exception:
            tw, th = len(label) * 7, 12

        pw = tw + 8
        ph = th + 4
        px = max(0, min(annotated.width - pw - 1, x1))
        py = y1 - ph - 1 if y1 >= ph + 2 else min(annotated.height - ph - 1, y1 + 1)
        draw.rectangle([px, py, px + pw, py + ph], fill=fill_rgb, outline=(15, 15, 15), width=1)
        draw.text((px + 4, py + 1), label, fill=text_rgb, font=font)

    buf = io.BytesIO()
    annotated.save(buf, format="JPEG", quality=quality)
    annotated_b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    cap_ms = int((time.monotonic() - t_cap0) * 1000)

    return SoMSnapshot(
        annotated_b64=annotated_b64,
        frame_hash=frame_hash,
        monitor=monitor,
        fg_title=fg_title,
        fg_hwnd=fg_hwnd,
        fg_bounds=fg_bounds,
        overlay_rects=overlay_rects,
        tags=tag_map,
        uia_timed_out=uia_timed_out,
        uia_ms=uia_ms,
        capture_ms=cap_ms,
        img_width=annotated.width,
        img_height=annotated.height,
    )
