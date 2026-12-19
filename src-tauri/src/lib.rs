use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Position, RunEvent, Size,
    WebviewUrl, WebviewWindowBuilder,
};
use tauri_plugin_autostart::{MacosLauncher, ManagerExt as AutostartExt};
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const SIDECAR_ADDR: &str = "127.0.0.1:8765";
const MARGIN_X: i32 = 20;
const MARGIN_Y: i32 = 16;

#[cfg(target_os = "windows")]
#[repr(C)]
struct WinPoint {
    x: i32,
    y: i32,
}

#[cfg(target_os = "windows")]
#[link(name = "user32")]
extern "system" {
    fn GetCursorPos(lpPoint: *mut WinPoint) -> i32;
    fn ShowWindow(hwnd: isize, nCmdShow: i32) -> i32;
    fn SetWindowPos(
        hwnd: isize,
        hwnd_insert_after: isize,
        x: i32,
        y: i32,
        cx: i32,
        cy: i32,
        flags: u32,
    ) -> i32;
}

fn get_cursor_screen_pos() -> Option<(i32, i32)> {
    #[cfg(target_os = "windows")]
    {
        let mut pt = WinPoint { x: 0, y: 0 };
        let ok = unsafe { GetCursorPos(&mut pt as *mut WinPoint) };
        if ok != 0 {
            return Some((pt.x, pt.y));
        }
    }
    None
}

fn show_window_no_activate(win: &tauri::WebviewWindow) {
    #[cfg(target_os = "windows")]
    if let Ok(hwnd) = win.hwnd() {
        let h = hwnd.0 as isize;
        unsafe {
            // SW_SHOWNOACTIVATE = 4; HWND_TOPMOST = -1; SWP_NOMOVE|SWP_NOSIZE|SWP_NOACTIVATE = 0x0013
            ShowWindow(h, 4);
            SetWindowPos(h, -1, 0, 0, 0, 0, 0x0013);
        }
        return;
    }
    let _ = win.show();
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorPosPayload {
    pub x: f64,
    pub y: f64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeRuntimeFlags {
    pub eco_mode: bool,
    pub cursor_tracking: bool,
    pub pause_sidecar_in_eco: bool,
    pub overlay_visible: bool,
}

struct AppSharedState {
    sidecar_child: Mutex<Option<Child>>,
    sidecar_dir: Mutex<Option<PathBuf>>,
    custom_home_pos: Mutex<Option<(i32, i32)>>,
    overlay_size: Mutex<(u32, u32)>,
    eco_mode: AtomicBool,
    cursor_tracking: AtomicBool,
    pause_sidecar_in_eco: AtomicBool,
    overlay_visible: AtomicBool,
    ignore_mouse: AtomicBool,
    dragging: AtomicBool,
    esc_active: AtomicBool,
    glide_seq: AtomicU64,
    show_menu_item: Mutex<Option<CheckMenuItem<tauri::Wry>>>,
}

impl Default for AppSharedState {
    fn default() -> Self {
        Self {
            sidecar_child: Mutex::new(None),
            sidecar_dir: Mutex::new(None),
            custom_home_pos: Mutex::new(None),
            overlay_size: Mutex::new((160, 200)),
            eco_mode: AtomicBool::new(false),
            cursor_tracking: AtomicBool::new(true),
            pause_sidecar_in_eco: AtomicBool::new(false),
            overlay_visible: AtomicBool::new(true),
            ignore_mouse: AtomicBool::new(true),
            dragging: AtomicBool::new(false),
            esc_active: AtomicBool::new(false),
            glide_seq: AtomicU64::new(0),
            show_menu_item: Mutex::new(None),
        }
    }
}

fn http_sidecar_request(method: &str, path: &str, body: Option<&str>, timeout_ms: u64) -> Option<String> {
    let addr: SocketAddr = SIDECAR_ADDR.parse().ok()?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(timeout_ms)).ok()?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(timeout_ms)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(timeout_ms)));

    let payload = body.unwrap_or("");
    let req = if method == "POST" {
        format!(
            "POST {} HTTP/1.1\r\nHost: {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            path,
            SIDECAR_ADDR,
            payload.len(),
            payload
        )
    } else {
        format!(
            "GET {} HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n\r\n",
            path, SIDECAR_ADDR
        )
    };
    stream.write_all(req.as_bytes()).ok()?;
    let mut resp = String::new();
    let _ = stream.read_to_string(&mut resp);
    if resp.starts_with("HTTP/1.1 2") || resp.starts_with("HTTP/1.0 2") {
        if let Some(idx) = resp.find("\r\n\r\n") {
            return Some(resp[idx + 4..].to_string());
        }
        return Some(String::new());
    }
    None
}

fn is_sidecar_healthy() -> bool {
    http_sidecar_request("GET", "/health", None, 450).is_some()
}

fn resolve_sidecar_paths(app: &AppHandle) -> (Option<PathBuf>, PathBuf) {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(p) = exe.parent() {
            candidates.push(p.join("agent_sidecar"));
            if let Some(p2) = p.parent() {
                candidates.push(p2.join("agent_sidecar"));
                if let Some(p3) = p2.parent() {
                    candidates.push(p3.join("agent_sidecar"));
                }
            }
        }
    }
    if let Ok(res) = app.path().resource_dir() {
        candidates.push(res.join("agent_sidecar"));
        candidates.push(res.join("agent_sidecar").join("dist").join("sidecar"));
        candidates.push(res.join("sidecar"));
    }
    let manifest_dir = PathBuf::from(env!("CARGO_MANIFEST_DIR"));
    if let Some(root) = manifest_dir.parent() {
        candidates.push(root.join("agent_sidecar"));
        candidates.push(root.join("agent_sidecar").join("dist").join("sidecar"));
    }

    for dir in candidates {
        let exe_bundled = dir.join("sidecar.exe");
        if exe_bundled.exists() {
            return (Some(dir), exe_bundled);
        }
        if dir.join("server.py").exists() {
            let venv_py = dir.join(".venv").join("Scripts").join("python.exe");
            if venv_py.exists() {
                return (Some(dir), venv_py);
            }
            return (Some(dir), PathBuf::from("python"));
        }
    }
    (None, PathBuf::from("python"))
}

fn kill_sidecar_tree(shared: &AppSharedState) {
    let mut guard = shared.sidecar_child.lock().unwrap();
    if let Some(mut child) = guard.take() {
        let pid = child.id();
        #[cfg(target_os = "windows")]
        {
            let _ = Command::new("taskkill")
                .args(["/pid", &pid.to_string(), "/T", "/F"])
                .creation_flags(CREATE_NO_WINDOW)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status();
        }
        let _ = child.kill();
    }
}

fn spawn_sidecar_sync(app: &AppHandle, shared: &Arc<AppSharedState>) -> bool {
    if is_sidecar_healthy() {
        return true;
    }
    {
        let mut guard = shared.sidecar_child.lock().unwrap();
        if let Some(ref mut c) = *guard {
            if let Ok(None) = c.try_wait() {
                // Already starting; wait briefly below
                drop(guard);
                for _ in 0..24 {
                    if is_sidecar_healthy() {
                        return true;
                    }
                    std::thread::sleep(Duration::from_millis(200));
                }
                return is_sidecar_healthy();
            }
        }
        *guard = None;
    }

    let (dir_opt, bin_path) = resolve_sidecar_paths(app);
    let Some(dir) = dir_opt else {
        return false;
    };
    *shared.sidecar_dir.lock().unwrap() = Some(dir.clone());

    let mut cmd = if bin_path.file_name().and_then(|n| n.to_str()) == Some("sidecar.exe") {
        Command::new(&bin_path)
    } else {
        let mut c = Command::new(&bin_path);
        c.args(["-m", "uvicorn", "server:app", "--host", "127.0.0.1", "--port", "8765", "--log-level", "warning"]);
        c
    };

    cmd.current_dir(&dir)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .stdin(Stdio::null());

    #[cfg(target_os = "windows")]
    cmd.creation_flags(CREATE_NO_WINDOW);

    match cmd.spawn() {
        Ok(child) => {
            *shared.sidecar_child.lock().unwrap() = Some(child);
            for _ in 0..30 {
                if is_sidecar_healthy() {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
            is_sidecar_healthy()
        }
        Err(_) => false,
    }
}

fn read_saved_prefs_from_appdata() -> Option<Value> {
    let appdata = std::env::var_os("APPDATA")?;
    let p = Path::new(&appdata)
        .join("ai-desktop-companion")
        .join("companion-prefs.json");
    let raw = std::fs::read_to_string(p).ok()?;
    serde_json::from_str(&raw).ok()
}

fn clamp_to_monitor_workarea(app: &AppHandle, x: i32, y: i32, w: u32, h: u32) -> (i32, i32) {
    let monitors = app.available_monitors().unwrap_or_default();
    let target_mon = monitors
        .into_iter()
        .find(|m| {
            let p = m.position();
            let s = m.size();
            x >= p.x && x < p.x + s.width as i32 && y >= p.y && y < p.y + s.height as i32
        })
        .or_else(|| app.primary_monitor().ok().flatten());

    if let Some(mon) = target_mon {
        let wa = mon.work_area();
        let min_x = wa.position.x;
        let min_y = wa.position.y;
        let max_x = wa.position.x + wa.size.width as i32 - w as i32;
        let max_y = wa.position.y + wa.size.height as i32 - h as i32;
        return (
            x.clamp(min_x, max_x.max(min_x)),
            y.clamp(min_y, max_y.max(min_y)),
        );
    }
    (x, y)
}

fn get_overlay_physical_size(app: &AppHandle, shared: &AppSharedState) -> (u32, u32) {
    let (lw, lh) = *shared.overlay_size.lock().unwrap();
    if let Some(win) = app.get_webview_window("overlay") {
        if let Ok(sz) = win.outer_size() {
            if sz.width > 0 && sz.height > 0 {
                return (sz.width, sz.height);
            }
        }
        let scale = win.scale_factor().unwrap_or(1.0);
        return (
            ((lw as f64) * scale).round().max(1.0) as u32,
            ((lh as f64) * scale).round().max(1.0) as u32,
        );
    }
    if let Ok(Some(mon)) = app.primary_monitor() {
        let scale = mon.scale_factor();
        return (
            ((lw as f64) * scale).round().max(1.0) as u32,
            ((lh as f64) * scale).round().max(1.0) as u32,
        );
    }
    (lw, lh)
}

fn get_corner_position(app: &AppHandle, shared: &AppSharedState) -> (i32, i32) {
    let (w, h) = get_overlay_physical_size(app, shared);
    if let Some((cx, cy)) = *shared.custom_home_pos.lock().unwrap() {
        return clamp_to_monitor_workarea(app, cx, cy, w, h);
    }
    if let Ok(Some(mon)) = app.primary_monitor() {
        let wa = mon.work_area();
        let scale = mon.scale_factor();
        let mx = (MARGIN_X as f64 * scale).round() as i32;
        let my = (MARGIN_Y as f64 * scale).round() as i32;
        let x = wa.position.x + wa.size.width as i32 - w as i32 - mx;
        let y = wa.position.y + wa.size.height as i32 - h as i32 - my;
        return (x.max(wa.position.x), y.max(wa.position.y));
    }
    (1200, 700)
}

fn set_overlay_visibility_internal(app: &AppHandle, shared: &Arc<AppSharedState>, visible: bool) {
    shared.overlay_visible.store(visible, Ordering::Relaxed);
    if let Some(win) = app.get_webview_window("overlay") {
        if visible {
            let (tx, ty) = get_corner_position(app, shared);
            let _ = win.set_position(Position::Physical(PhysicalPosition::new(tx, ty)));
            show_window_no_activate(&win);
            let _ = win.set_always_on_top(true);
        } else {
            let _ = win.hide();
        }
    }
    if let Some(ref item) = *shared.show_menu_item.lock().unwrap() {
        let _ = item.set_checked(visible);
    }
    let _ = app.emit("companion:visibility-changed", visible);
}

fn glide_overlay_async(
    app: AppHandle,
    shared: Arc<AppSharedState>,
    target_x: i32,
    target_y: i32,
    duration_ms: u64,
) {
    let my_seq = shared.glide_seq.fetch_add(1, Ordering::Relaxed) + 1;
    std::thread::spawn(move || {
        let Some(win) = app.get_webview_window("overlay") else {
            return;
        };
        let Ok(pos) = win.outer_position() else {
            return;
        };
        let (w, h) = *shared.overlay_size.lock().unwrap();
        let (clamped_x, clamped_y) = clamp_to_monitor_workarea(&app, target_x, target_y, w, h);
        let sx = pos.x;
        let sy = pos.y;
        let dur = duration_ms.max(60) as f64;
        let start = Instant::now();

        loop {
            if shared.glide_seq.load(Ordering::Relaxed) != my_seq {
                return;
            }
            let t = (start.elapsed().as_millis() as f64 / dur).min(1.0);
            let ease = if t < 0.5 {
                4.0 * t * t * t
            } else {
                1.0 - (-2.0 * t + 2.0).powi(3) / 2.0
            };
            let nx = (sx as f64 + (clamped_x - sx) as f64 * ease).round() as i32;
            let ny = (sy as f64 + (clamped_y - sy) as f64 * ease).round() as i32;
            let _ = win.set_position(Position::Physical(PhysicalPosition::new(nx, ny)));
            if t >= 1.0 {
                break;
            }
            std::thread::sleep(Duration::from_millis(16));
        }
    });
}

fn open_or_focus_settings_window(app: &AppHandle, open_unlock: bool) {
    if let Some(win) = app.get_webview_window("settings") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
        if open_unlock {
            let _ = app.emit_to("settings", "settings:open-unlock", true);
        }
        return;
    }

    static SETTINGS_CREATING: AtomicBool = AtomicBool::new(false);
    if SETTINGS_CREATING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }

    // Spawn creation off the caller/IPC/tray callback thread to avoid Windows WebView2 COM deadlock
    let app_handle = app.clone();
    tauri::async_runtime::spawn(async move {
        struct ResetFlag;
        impl Drop for ResetFlag {
            fn drop(&mut self) {
                SETTINGS_CREATING.store(false, Ordering::SeqCst);
            }
        }
        let _guard = ResetFlag;

        if let Some(existing) = app_handle.get_webview_window("settings") {
            let _ = existing.unminimize();
            let _ = existing.show();
            let _ = existing.set_focus();
            if open_unlock {
                let _ = app_handle.emit_to("settings", "settings:open-unlock", true);
            }
            return;
        }

        if let Ok(builder) = WebviewWindowBuilder::new(
            &app_handle,
            "settings",
            WebviewUrl::App("index.html#/settings".into()),
        )
        .title("Peblix — AI Desktop Companion")
        .inner_size(1040.0, 710.0)
        .min_inner_size(900.0, 620.0)
        .background_color(tauri::window::Color(6, 11, 17, 255))
        .initialization_script("window.__COMPANION_ROUTE__ = 'settings';")
        .additional_browser_args("--disable-gpu --disable-gpu-vsync --enable-features=msWebOOUI --renderer-process-limit=1")
        .decorations(false)
        .transparent(false)
        .resizable(true)
        .center()
        .build()
        {
            let _ = builder.show();
            let _ = builder.set_focus();
            if open_unlock {
                std::thread::sleep(Duration::from_millis(350));
                let _ = app_handle.emit_to("settings", "settings:open-unlock", true);
            }
        }
    });
}

fn trigger_abort_all(app: &AppHandle, shared: &Arc<AppSharedState>) {
    shared.glide_seq.fetch_add(1, Ordering::Relaxed);
    let _ = std::thread::spawn(|| {
        let _ = http_sidecar_request("POST", "/stop", Some("{}"), 1200);
    });
    let (cx, cy) = get_corner_position(app, shared);
    glide_overlay_async(app.clone(), Arc::clone(shared), cx, cy, 420);
    let _ = app.emit("companion:esc-abort", true);
}

#[tauri::command]
async fn open_settings(app: AppHandle, open_unlock: Option<bool>) {
    open_or_focus_settings_window(&app, open_unlock.unwrap_or(false));
}

#[tauri::command]
fn window_control(app: AppHandle, action: String) {
    let Some(win) = app.get_webview_window("settings") else {
        return;
    };
    match action.as_str() {
        "minimize" => {
            let _ = win.minimize();
        }
        "toggle_maximize" => {
            if win.is_maximized().unwrap_or(false) {
                let _ = win.unmaximize();
            } else {
                let _ = win.maximize();
            }
        }
        "close" | "hide" => {
            // Destroy lazy settings window completely on close to free WebView2 RAM
            let _ = win.destroy();
        }
        _ => {}
    }
}

#[tauri::command]
fn set_overlay_ignore_mouse(
    app: AppHandle,
    shared: tauri::State<'_, Arc<AppSharedState>>,
    ignore: bool,
) {
    shared.ignore_mouse.store(ignore, Ordering::Relaxed);
    if let Some(win) = app.get_webview_window("overlay") {
        let _ = win.set_ignore_cursor_events(ignore);
    }
}

#[tauri::command]
fn set_overlay_dragging(shared: tauri::State<'_, Arc<AppSharedState>>, dragging: bool) {
    shared.dragging.store(dragging, Ordering::Relaxed);
}

#[tauri::command]
fn move_overlay_by(app: AppHandle, shared: tauri::State<'_, Arc<AppSharedState>>, dx: i32, dy: i32) {
    let Some(win) = app.get_webview_window("overlay") else {
        return;
    };
    let Ok(cur) = win.outer_position() else {
        return;
    };
    let scale = win.scale_factor().unwrap_or(1.0);
    let pdx = ((dx as f64) * scale).round() as i32;
    let pdy = ((dy as f64) * scale).round() as i32;
    let (w, h) = get_overlay_physical_size(&app, shared.inner());
    let (nx, ny) = clamp_to_monitor_workarea(&app, cur.x + pdx, cur.y + pdy, w, h);
    let _ = win.set_position(Position::Physical(PhysicalPosition::new(nx, ny)));
    *shared.custom_home_pos.lock().unwrap() = Some((nx, ny));
}

#[tauri::command]
fn resize_overlay(
    app: AppHandle,
    shared: tauri::State<'_, Arc<AppSharedState>>,
    width: u32,
    height: u32,
) {
    let Some(win) = app.get_webview_window("overlay") else {
        return;
    };
    let (old_pw, old_ph) = get_overlay_physical_size(&app, shared.inner());
    let cur = win.outer_position().unwrap_or(PhysicalPosition::new(0, 0));
    *shared.overlay_size.lock().unwrap() = (width, height);

    let _ = win.set_size(Size::Logical(LogicalSize::new(width as f64, height as f64)));
    let (new_pw, new_ph) = get_overlay_physical_size(&app, shared.inner());
    let new_x = cur.x + (old_pw as i32 - new_pw as i32);
    let new_y = cur.y + (old_ph as i32 - new_ph as i32);
    let (cx, cy) = clamp_to_monitor_workarea(&app, new_x, new_y, new_pw, new_ph);
    let _ = win.set_position(Position::Physical(PhysicalPosition::new(cx, cy)));

    if shared.custom_home_pos.lock().unwrap().is_some() {
        *shared.custom_home_pos.lock().unwrap() = Some((cx, cy));
    }
}

#[tauri::command]
fn glide_overlay_to(
    app: AppHandle,
    shared: tauri::State<'_, Arc<AppSharedState>>,
    x: i32,
    y: i32,
    duration_ms: Option<u64>,
) {
    glide_overlay_async(
        app,
        Arc::clone(shared.inner()),
        x,
        y,
        duration_ms.unwrap_or(480),
    );
}

#[tauri::command]
fn reset_overlay_corner(app: AppHandle, shared: tauri::State<'_, Arc<AppSharedState>>) {
    *shared.custom_home_pos.lock().unwrap() = None;
    let (cx, cy) = get_corner_position(&app, shared.inner());
    glide_overlay_async(app, Arc::clone(shared.inner()), cx, cy, 420);
}

#[tauri::command]
fn toggle_companion_visibility(
    app: AppHandle,
    shared: tauri::State<'_, Arc<AppSharedState>>,
    visible: Option<bool>,
) -> bool {
    let next = visible.unwrap_or(!shared.overlay_visible.load(Ordering::Relaxed));
    set_overlay_visibility_internal(&app, shared.inner(), next);
    next
}

#[tauri::command]
fn sync_runtime_flags(shared: tauri::State<'_, Arc<AppSharedState>>, flags: RuntimeRuntimeFlags) {
    shared.eco_mode.store(flags.eco_mode, Ordering::Relaxed);
    shared
        .cursor_tracking
        .store(flags.cursor_tracking, Ordering::Relaxed);
    shared
        .pause_sidecar_in_eco
        .store(flags.pause_sidecar_in_eco, Ordering::Relaxed);
    shared
        .overlay_visible
        .store(flags.overlay_visible, Ordering::Relaxed);
}

#[tauri::command]
fn set_esc_shortcut_active(
    app: AppHandle,
    shared: tauri::State<'_, Arc<AppSharedState>>,
    active: bool,
) {
    let esc = Shortcut::new(None, Code::Escape);
    let currently = shared.esc_active.load(Ordering::Relaxed);
    if active && !currently {
        if app.global_shortcut().register(esc).is_ok() {
            shared.esc_active.store(true, Ordering::Relaxed);
        }
    } else if !active && currently {
        let _ = app.global_shortcut().unregister(esc);
        shared.esc_active.store(false, Ordering::Relaxed);
    }
}

#[tauri::command]
fn ensure_sidecar_running(app: AppHandle, shared: tauri::State<'_, Arc<AppSharedState>>) -> bool {
    spawn_sidecar_sync(&app, shared.inner())
}

#[tauri::command]
fn restart_sidecar(app: AppHandle, shared: tauri::State<'_, Arc<AppSharedState>>) -> bool {
    kill_sidecar_tree(shared.inner());
    std::thread::sleep(Duration::from_millis(250));
    spawn_sidecar_sync(&app, shared.inner())
}

#[tauri::command]
fn stop_sidecar_process(shared: tauri::State<'_, Arc<AppSharedState>>) {
    kill_sidecar_tree(shared.inner());
}

#[tauri::command]
fn set_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    let mgr = app.autolaunch();
    if enabled {
        mgr.enable().map_err(|e| e.to_string())?;
    } else {
        mgr.disable().map_err(|e| e.to_string())?;
    }
    Ok(mgr.is_enabled().unwrap_or(enabled))
}

#[tauri::command]
fn get_autostart(app: AppHandle) -> bool {
    app.autolaunch().is_enabled().unwrap_or(false)
}

#[tauri::command]
fn broadcast_event(app: AppHandle, event: String, payload: Value) {
    let _ = app.emit(&event, payload);
}

#[tauri::command]
fn open_external_url(url: String) {
    let clean = url.trim();
    if clean.starts_with("https://") || clean.starts_with("http://") {
        #[cfg(target_os = "windows")]
        {
            let _ = Command::new("cmd")
                .args(["/c", "start", "", clean])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn();
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let shared = Arc::new(AppSharedState::default());

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler({
                    let shared_sc = Arc::clone(&shared);
                    move |app, shortcut, event| {
                        if event.state() != ShortcutState::Pressed {
                            return;
                        }
                        if shortcut.matches(Modifiers::ALT, Code::Space) {
                            let _ = app.emit("companion:hotkey-listen", true);
                        } else if shortcut.matches(Modifiers::ALT, Code::KeyH) {
                            let next = !shared_sc.overlay_visible.load(Ordering::Relaxed);
                            set_overlay_visibility_internal(app, &shared_sc, next);
                        } else if shortcut.matches(Modifiers::empty(), Code::Escape) {
                            trigger_abort_all(app, &shared_sc);
                        }
                    }
                })
                .build(),
        )
        .manage(Arc::clone(&shared))
        .invoke_handler(tauri::generate_handler![
            open_settings,
            window_control,
            set_overlay_ignore_mouse,
            set_overlay_dragging,
            move_overlay_by,
            resize_overlay,
            glide_overlay_to,
            reset_overlay_corner,
            toggle_companion_visibility,
            sync_runtime_flags,
            set_esc_shortcut_active,
            ensure_sidecar_running,
            restart_sidecar,
            stop_sidecar_process,
            set_autostart,
            get_autostart,
            broadcast_event,
            open_external_url,
        ])
        .setup({
            let shared_setup = Arc::clone(&shared);
            move |app| {
                // Hydrate initial flags & size from %APPDATA%/ai-desktop-companion/companion-prefs.json
                let mut start_visible = true;
                let mut eco_paused = false;
                if let Some(prefs) = read_saved_prefs_from_appdata() {
                    let eco = prefs.get("ecoMode").and_then(|v| v.as_bool()).unwrap_or(false);
                    let track = prefs.get("cursorTracking").and_then(|v| v.as_bool()).unwrap_or(true);
                    let p_eco = prefs.get("pauseSidecarInEco").and_then(|v| v.as_bool()).unwrap_or(false);
                    start_visible = prefs.get("companionVisible").and_then(|v| v.as_bool()).unwrap_or(true);
                    eco_paused = eco && p_eco;
                    shared_setup.eco_mode.store(eco, Ordering::Relaxed);
                    shared_setup.cursor_tracking.store(track, Ordering::Relaxed);
                    shared_setup.pause_sidecar_in_eco.store(p_eco, Ordering::Relaxed);
                    shared_setup.overlay_visible.store(start_visible, Ordering::Relaxed);

                    let sz = match prefs.get("sizePreset").and_then(|v| v.as_str()).unwrap_or("standard") {
                        "mini" => (120u32, 150u32),
                        "large" => (200u32, 240u32),
                        _ => (160u32, 200u32),
                    };
                    *shared_setup.overlay_size.lock().unwrap() = sz;
                }

                // Configure overlay initial logical size, corner position above taskbar, and click-through
                if let Some(overlay) = app.get_webview_window("overlay") {
                    let (ow, oh) = *shared_setup.overlay_size.lock().unwrap();
                    let _ = overlay.set_size(Size::Logical(LogicalSize::new(ow as f64, oh as f64)));
                    let (cx, cy) = get_corner_position(app.handle(), &shared_setup);
                    let _ = overlay.set_position(Position::Physical(PhysicalPosition::new(cx, cy)));
                    let _ = overlay.set_ignore_cursor_events(true);
                    let _ = overlay.set_always_on_top(true);
                    if !start_visible {
                        let _ = overlay.hide();
                    }
                }

                // Build native Windows System Tray menu
                let open_item = MenuItem::with_id(app, "open_settings", "Open Command Center", true, None::<&str>)?;
                let show_item = CheckMenuItem::with_id(
                    app,
                    "show_companion",
                    "Show Companion (Alt+H)",
                    true,
                    start_visible,
                    None::<&str>,
                )?;
                *shared_setup.show_menu_item.lock().unwrap() = Some(show_item.clone());
                let listen_item = MenuItem::with_id(app, "toggle_listen", "Toggle Listening (Alt+Space)", true, None::<&str>)?;
                let pause_item = MenuItem::with_id(app, "pause_agent", "Pause Agent (Esc)", true, None::<&str>)?;
                let sep = PredefinedMenuItem::separator(app)?;
                let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;

                let menu = Menu::with_items(app, &[&open_item, &show_item, &listen_item, &pause_item, &sep, &quit_item])?;

                let mut tray_builder = TrayIconBuilder::new()
                    .menu(&menu)
                    .tooltip("Peblix — AI Desktop Companion");
                if let Some(icon) = app.default_window_icon().cloned() {
                    tray_builder = tray_builder.icon(icon);
                }
                let shared_tray = Arc::clone(&shared_setup);
                tray_builder
                    .on_menu_event(move |app, event| match event.id().as_ref() {
                        "open_settings" => open_or_focus_settings_window(app, false),
                        "show_companion" => {
                            let next = !shared_tray.overlay_visible.load(Ordering::Relaxed);
                            set_overlay_visibility_internal(app, &shared_tray, next);
                        }
                        "toggle_listen" => {
                            let _ = app.emit("companion:hotkey-listen", true);
                        }
                        "pause_agent" => trigger_abort_all(app, &shared_tray),
                        "quit" => {
                            kill_sidecar_tree(&shared_tray);
                            app.exit(0);
                        }
                        _ => {}
                    })
                    .on_tray_icon_event(|tray, event| {
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            open_or_focus_settings_window(tray.app_handle(), false);
                        }
                    })
                    .build(app)?;

                // Register core global shortcuts (Alt+Space, Alt+H)
                let _ = app
                    .global_shortcut()
                    .register(Shortcut::new(Some(Modifiers::ALT), Code::Space));
                let _ = app
                    .global_shortcut()
                    .register(Shortcut::new(Some(Modifiers::ALT), Code::KeyH));

                // Spawn Python FastAPI automation sidecar unless paused by Eco Mode
                if !eco_paused {
                    let app_h = app.handle().clone();
                    let sh = Arc::clone(&shared_setup);
                    std::thread::spawn(move || {
                        let _ = spawn_sidecar_sync(&app_h, &sh);
                        let _ = app_h.emit("sidecar:ready", true);
                    });
                }

                // Throttled 180ms cursor-bounds click-through loop (zero IPC spam outside overlay)
                let app_loop = app.handle().clone();
                let sh_loop = Arc::clone(&shared_setup);
                std::thread::spawn(move || {
                    let mut was_inside_box = false;
                    loop {
                        let eco = sh_loop.eco_mode.load(Ordering::Relaxed);
                        let vis = sh_loop.overlay_visible.load(Ordering::Relaxed);
                        if !vis {
                            std::thread::sleep(Duration::from_millis(250));
                            continue;
                        }
                        std::thread::sleep(Duration::from_millis(if eco { 220 } else { 180 }));

                        let Some((mx, my)) = get_cursor_screen_pos() else {
                            continue;
                        };
                        let Some(win) = app_loop.get_webview_window("overlay") else {
                            continue;
                        };
                        let Ok(pos) = win.outer_position() else {
                            continue;
                        };
                        let (ow, oh) = get_overlay_physical_size(&app_loop, &sh_loop);
                        let dragging = sh_loop.dragging.load(Ordering::Relaxed);

                        // Interactive core region inside overlay bounds
                        let pad_x = (ow as i32) / 10;
                        let pad_top = (oh as i32) / 8;
                        let inside_box = mx >= pos.x + pad_x
                            && mx <= pos.x + ow as i32 - pad_x
                            && my >= pos.y + pad_top
                            && my <= pos.y + oh as i32;

                        if !dragging {
                            if !inside_box && was_inside_box {
                                was_inside_box = false;
                                sh_loop.ignore_mouse.store(true, Ordering::Relaxed);
                                let _ = win.set_ignore_cursor_events(true);
                                if !eco && sh_loop.cursor_tracking.load(Ordering::Relaxed) {
                                    let _ = app_loop.emit_to(
                                        "overlay",
                                        "companion:cursor-pos",
                                        CursorPosPayload { x: 0.0, y: 0.0 },
                                    );
                                }
                            } else if inside_box && !was_inside_box {
                                was_inside_box = true;
                                sh_loop.ignore_mouse.store(false, Ordering::Relaxed);
                                let _ = win.set_ignore_cursor_events(false);
                                if !eco && sh_loop.cursor_tracking.load(Ordering::Relaxed) {
                                    let cx = pos.x as f64 + (ow as f64) * 0.5;
                                    let cy = pos.y as f64 + (oh as f64) * 0.42;
                                    let nx = ((mx as f64 - cx) / 120.0).clamp(-1.0, 1.0);
                                    let ny = ((my as f64 - cy) / 100.0).clamp(-1.0, 1.0);
                                    let _ = app_loop.emit_to(
                                        "overlay",
                                        "companion:cursor-pos",
                                        CursorPosPayload { x: nx, y: ny },
                                    );
                                }
                            }
                        }
                    }
                });

                Ok(())
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application");

    app.run(move |_app_handle, event| {
        if let RunEvent::ExitRequested { api, code, .. } = &event {
            // Keep app running in System Tray when the lazy settings window closes (code == None).
            // Allow exit when app.exit(0) is called from Quit menu item (code == Some(_)).
            if code.is_none() {
                api.prevent_exit();
            }
        } else if let RunEvent::Exit = event {
            kill_sidecar_tree(&shared);
        }
    });
}
