<div align="center">

<img src="assets/readme/peblix-hero-banner.jpg" alt="Peblix — Free & Open-Source Windows AI Desktop Companion" width="100%" />

<br /><br />

<img src="assets/readme/brand-emblem.png" alt="Peblix Logo" width="76" height="76" />

# Peblix

**Free & Open-Source Windows AI Desktop Companion**

[![100% Free](https://img.shields.io/badge/Price-100%25%20Free-10B981?style=for-the-badge)](https://github.com/peblix-dev/Peblix)
[![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=for-the-badge&logo=tauri&logoColor=white)](https://tauri.app/)
[![Windows 11](https://img.shields.io/badge/Windows-10%20%2F%2011-0078D6?style=for-the-badge&logo=windows11&logoColor=white)](https://github.com/peblix-dev/Peblix)
[![MIT License](https://img.shields.io/badge/License-MIT-FF9B32?style=for-the-badge)](LICENSE)
[![Open Source](https://img.shields.io/badge/Open-Source-17191E?style=for-the-badge&logo=github)](https://github.com/peblix-dev/Peblix)

Your vision-guided, autonomous desktop AI companion that lives cleanly on your screen — built with **Tauri v2 (Rust)**, **React + TypeScript**, and a **Python Set-of-Mark Computer-Use Sidecar**.

[Features](#features) · [Characters](#4-selectable-characters) · [Quick Start](#quick-start) · [Hotkeys](#global-hotkeys) · [Architecture](#architecture)

</div>

---

## 4 Selectable Characters

Customize your companion's shell finish (`Pearl White`, `Matte Obsidian`, `Brushed Titanium`, `Deep Teal`), eye & core glow (`Warm Amber`, `Electric Cyan`, `Emerald`, `Soft Violet`, `Coral`), overlay size (`Mini`, `Standard`, `Large`), and idle opacity — all reflected live on your desktop.

| <img src="assets/readme/pearl-bot.png" alt="Pearl Bot" width="130" /> | <img src="assets/readme/aero-orb.png" alt="Aero Orb" width="130" /> | <img src="assets/readme/cyber-cat.png" alt="Cyber Cat" width="130" /> | <img src="assets/readme/mini-dot.png" alt="Mini Dot" width="130" /> |
| :---: | :---: | :---: | :---: |
| **Pearl Bot**<br><sub>3D ceramic desk companion</sub> | **Aero Orb**<br><sub>Frosted glass orbital core</sub> | **Cyber Cat**<br><sub>Articulated ears + visor</sub> | **Mini Dot**<br><sub>Stealth corner micro-orb</sub> |

---

## Features

- **Apple Liquid Glass UI (Light, Dark & Auto OS Sync):** Translucent frosted glass Command Center, Companion Studio, Automation Lab, and Settings with automatic Windows Light/Dark theme detection.
- **Smart Click-Through Desktop Overlay:** Stays always-on-top above the taskbar with `set_ignore_cursor_events` on transparent areas — hover to drag/click, or click through directly to windows underneath.
- **8 Expressive Animation States:** `Idle`, `Listening`, `Thinking`, `Working`, `Speaking`, `Success`, `Error`, and `Sleeping` with cursor eye-tracking and live speech lip/glow sync.
- **Universal Set-of-Mark (SoM) Windows Agent (`agent_sidecar`):**
  - Captures the active monitor (`mss` + `Pillow`), overlays numbered UIA bounding boxes (`[1]`, `[2]`, ... via `pywinauto`), and executes general-purpose keyboard/mouse primitives (`click_tag`, `click_xy`, `type_text`, `hotkey`, `scroll`, `drag_xy`, `ask_user`, `complete_goal`).
  - **Observe → Reason → Act → Verify** loop with anti-loop protection, Per-Monitor DPI Awareness v2, foreground window focus guard before typing, clipboard-safe Unicode/Hinglish pasting, and pause/resume/reply controls.
  - **Hard Safety Gate:** Forces interactive **Confirm / Cancel** approval before destructive actions (`delete`, `remove`, `send`, `submit`, `pay`, `checkout`, `Alt+F4`, etc.).
- **Voice Input & Neural TTS:**
  - Press `Alt + Space` for voice commands (Gemini audio, OpenAI Whisper, or **100% offline `faster-whisper`** STT for Local Ollama).
  - Warm neural speech via `msedge-tts` (`en-US-AvaNeural` / `en-IN-NeerjaNeural` for English & Hinglish).
- **BYOK + Local AI Providers:** Supports **Google Gemini** (`gemini-2.5-flash`), **OpenAI** (`gpt-4o-mini`), and **Local Ollama** (`http://localhost:11434`), stored securely with Windows DPAPI encryption.
- **Ultra-Lightweight Footprint & Eco Mode:** Lazy-loaded Settings window destroyed on close, throttled idle polling, and an **Eco Mode** toggle for near-zero idle GPU/CPU usage.

---

## Global Hotkeys

| Shortcut | Action |
| :--- | :--- |
| `Alt + Space` | Toggle Voice Listening ON / OFF |
| `Alt + H` | Show / Hide floating Companion overlay |
| `Esc` | Immediately Pause / Stop active Agent task |

---

## Quick Start

### Prerequisites
- **Windows 10 / 11** (64-bit) with Edge WebView2 Runtime
- **Node.js 18+**, **Rust (`cargo`)**, and **Python 3.10+** (for building/running from source)

### 1. Clone & Install Frontend Dependencies
```powershell
git clone https://github.com/peblix-dev/Peblix.git
cd Peblix
npm install
```

### 2. Set Up the Python Sidecar (`agent_sidecar`)
```powershell
cd agent_sidecar
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
.\.venv\Scripts\playwright.exe install chromium
cd ..
```

### 3. Run in Development Mode
```powershell
npm run tauri:dev
```

### 4. Build Standalone Windows `.exe` & Installers
1. Bundle the Python sidecar with PyInstaller:
   ```powershell
   cd agent_sidecar
   .\.venv\Scripts\pyinstaller.exe --noconfirm --clean sidecar.spec
   cd ..
   ```
2. Build the Tauri release binary & `.msi` / `-setup.exe` installers:
   ```powershell
   npm run tauri:build
   ```
   Outputs are generated in `src-tauri/target/release/` (`peblix.exe` plus `bundle/nsis/` and `bundle/msi/`), or launch directly with `run-peblix.bat`.

---

## Architecture

```text
+-------------------------------------------------------------------+
|                     Tauri v2 Shell (Rust)                         |
|  - Transparent click-through Overlay (160x200) & System Tray      |
|  - Lazy-loaded Settings / Command Center (destroyed on close)     |
|  - Global hotkeys (Alt+Space, Alt+H, Esc) & sidecar lifecycle     |
+---------------------------------+---------------------------------+
                                  | IPC / HTTP (127.0.0.1:8765)
+---------------------------------v---------------------------------+
|            React + TypeScript + Apple Liquid Glass UI             |
|  - 4 Characters (PearlBot, AeroOrb, CyberCat, MiniDot)            |
|  - Live Observe -> Act -> Verify trace timeline & micro-pill      |
+---------------------------------+---------------------------------+
                                  |
+---------------------------------v---------------------------------+
|              Python FastAPI Sidecar (agent_sidecar)               |
|  - vision_som.py : mss screenshot + pywinauto UIA Set-of-Mark     |
|  - actions.py    : DPI-aware clicks, focus-guarded typing, scroll |
|  - agent_brain.py: Gemini / OpenAI / Ollama vision reasoning loop |
|  - server.py     : FastAPI endpoints + offline faster-whisper STT |
+-------------------------------------------------------------------+
```

---

## License

Released under the [MIT License](LICENSE). **Peblix** is 100% free and open-source.
