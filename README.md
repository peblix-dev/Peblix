<p align="center">
  <img src="assets/banner.png" alt="Peblix — Free & Open-Source Windows AI Desktop Companion" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/peblix-dev/Peblix/releases/tag/v1.0.0"><img src="https://img.shields.io/badge/Release-v1.0.0-6366F1?style=for-the-badge" alt="Release v1.0.0" /></a>
  <a href="https://github.com/peblix-dev/Peblix/releases"><img src="https://img.shields.io/badge/Price-100%25%20Free-10B981?style=for-the-badge" alt="100% Free" /></a>
  <a href="https://v2.tauri.app/"><img src="https://img.shields.io/badge/Built%20with-Tauri%20v2-0284C7?style=for-the-badge&logo=tauri&logoColor=white" alt="Tauri v2" /></a>
  <img src="https://img.shields.io/badge/Platform-Windows%2010%2F11-0F172A?style=for-the-badge&logo=windows11&logoColor=white" alt="Windows 10/11" />
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-F59E0B?style=for-the-badge" alt="MIT License" /></a>
</p>

<p align="center">
  <strong>An ultra-lightweight, vision-guided AI desktop companion for Windows (~45 MB RAM, ~0–1% idle CPU).</strong><br />
  Control your PC with natural voice or text — powered by Tauri v2 (Rust) and a Set-of-Mark Vision Python sidecar.
</p>

<p align="center">
  <a href="https://github.com/peblix-dev/Peblix/releases"><strong>⬇️ Windows Installer (.exe)</strong></a> &nbsp;•&nbsp;
  <a href="https://peblix-dev.github.io/Peblix/"><strong>🌐 Interactive Web Demo</strong></a> &nbsp;•&nbsp;
  <a href="#-run-from-source-developers"><strong>🛠️ Source Setup</strong></a>
</p>

---

## ✨ Why Peblix?

Most desktop AI agents ship on Electron and eat **450 MB+ of RAM** just sitting idle. **Peblix v1.0.0** is built from the ground up to stay fast, safe, and unobtrusive:

* **⚡ Native Tauri v2 (Rust) Shell:** Transparent WebView2 overlay, System Tray, global hotkeys (`Alt+Space`, `Alt+H`, `Esc`), and local **Windows DPAPI** encryption — idling at **~45 MB RAM** and **~0–1% CPU**.
* **👁️ Set-of-Mark (SoM) Vision Engine:** Python FastAPI sidecar that tags up to **85 active UIA elements** and runs a deterministic **`Observe → Reason → Act → Verify`** loop with normalized coordinate fallbacks and multi-monitor support.
* **🎭 4 Live Companions × 8 Real-Time States:** Switch anytime between **Pearl Bot**, **Aero Orb**, **Cyber Cat**, and **Mini Dot** — reacting across `Idle`, `Listening`, `Thinking`, `Working`, `Speaking`, `Success`, `Error`, and `Sleeping`.
* **🛡️ Safety-First Execution:**
  * **Foreground Focus Guard** before typing or sending hotkeys.
  * **Confirmation Gate** (`Confirm / Cancel`) before risky or destructive actions.
  * **Global `Esc` Kill-Switch** to pause or abort active tasks instantly.
  * **Interactive `ask_user` Inline Replies** when the agent needs clarification mid-task.
* **🔐 100% Local-First & BYOK:** Bring your own **Gemini**, **OpenAI**, or **offline Ollama** endpoint — **zero Peblix backend servers, zero subscriptions**.

---

## 🎭 4 Selectable Characters

Customize your companion's shell finish (`Pearl White`, `Matte Obsidian`, `Brushed Titanium`, `Deep Teal`), eye & core glow (`Warm Amber`, `Electric Cyan`, `Emerald`, `Soft Violet`, `Coral`), overlay size (`Mini`, `Standard`, `Large`), and idle opacity — all reflected live on your desktop.

| <img src="docs/Peblix-Website-Assets/characters/png/pearl-bot-idle.png" alt="Pearl Bot" width="135" /> | <img src="docs/Peblix-Website-Assets/characters/png/aero-orb-idle.png" alt="Aero Orb" width="135" /> | <img src="docs/Peblix-Website-Assets/characters/png/cyber-cat-idle.png" alt="Cyber Cat" width="135" /> | <img src="docs/Peblix-Website-Assets/characters/png/mini-dot-idle.png" alt="Mini Dot" width="135" /> |
| :---: | :---: | :---: | :---: |
| **Pearl Bot**<br /><sub>3D ceramic desk companion</sub> | **Aero Orb**<br /><sub>Frosted glass orbital core</sub> | **Cyber Cat**<br /><sub>Articulated ears + visor</sub> | **Mini Dot**<br /><sub>Stealth corner micro-orb</sub> |

---

## 🌈 8 Expressive Live States

| <img src="docs/Peblix-Website-Assets/characters/png/pearl-bot-idle.png" alt="Idle" width="76" /> | <img src="docs/Peblix-Website-Assets/characters/png/pearl-bot-listening.png" alt="Listening" width="76" /> | <img src="docs/Peblix-Website-Assets/characters/png/pearl-bot-thinking.png" alt="Thinking" width="76" /> | <img src="docs/Peblix-Website-Assets/characters/png/pearl-bot-working.png" alt="Working" width="76" /> | <img src="docs/Peblix-Website-Assets/characters/png/pearl-bot-speaking.png" alt="Speaking" width="76" /> | <img src="docs/Peblix-Website-Assets/characters/png/pearl-bot-success.png" alt="Success" width="76" /> | <img src="docs/Peblix-Website-Assets/characters/png/pearl-bot-error.png" alt="Error" width="76" /> | <img src="docs/Peblix-Website-Assets/characters/png/pearl-bot-sleeping.png" alt="Sleeping" width="76" /> |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `Idle` | `Listening` | `Thinking` | `Working` | `Speaking` | `Success` | `Error` | `Sleeping` |

---

## 🖥️ Apple Liquid Glass UI (Light Mode)

| Command Center | Companion Studio |
| :---: | :---: |
| <img src="assets/ui-light-mode.png" alt="Peblix Command Center — Light Mode" width="100%" /> | <img src="assets/studio-light-mode.png" alt="Peblix Companion Studio — Light Mode" width="100%" /> |

---

## ⌨️ Global Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Alt + Space` | Toggle Voice / Command Bar (`Listening`) |
| `Alt + H` | Show / Hide Floating Companion Overlay |
| `Esc` | Instantly Pause / Abort Active Agent Task |

---

## 🚀 Quick Start (Windows Installer)

1. Go to [**Releases**](https://github.com/peblix-dev/Peblix/releases) (or build locally using the steps below) and download `Peblix_1.0.0_x64-setup.exe`.
2. Run the installer and launch **Peblix**.
3. Open **Settings** from the System Tray icon, add your **Gemini**, **OpenAI**, or **Ollama** configuration, and press `Alt + Space` to start.

---

## 🛠️ Run from Source (Developers)

### Prerequisites

* **Windows 10 / 11** (x64)
* **Node.js 18+** & **Rust (Cargo)**
* **Python 3.10+**

### 1. Clone the Repository

```powershell
git clone https://github.com/peblix-dev/Peblix.git
cd Peblix
```

### 2. Setup Python Automation Sidecar

```powershell
cd agent_sidecar
python -m venv .venv
.\.venv\Scripts\activate
pip install -r requirements.txt
playwright install chromium
cd ..
```

### 3. Install Frontend Dependencies & Launch Dev Mode

```powershell
npm install
npm run tauri:dev
```

### 4. Build Production Windows Installer

1. Bundle the Python sidecar with PyInstaller (creates `agent_sidecar/dist/sidecar/`):
   ```powershell
   cd agent_sidecar
   .\.venv\Scripts\python.exe -m pip install pyinstaller
   .\.venv\Scripts\pyinstaller.exe --noconfirm --clean sidecar.spec
   cd ..
   ```
2. Build the Tauri release binary & `.msi` / `-setup.exe` installers:
   ```powershell
   npm run tauri:build
   ```

---

## 🏗️ Architecture

```text
Peblix/
├── src/             # React + TypeScript UI (Overlay, Settings, 4 Characters × 8 States)
├── src-tauri/       # Rust + Tauri v2 (Window management, Tray, Hotkeys, Sidecar lifecycle)
├── agent_sidecar/   # Python FastAPI Sidecar (Observe → Reason → Act → Verify Vision Loop)
└── assets/          # Brand assets & README media
```

---

## 📄 License

Distributed under the MIT License. 100% free and open-source — see [LICENSE](LICENSE) for details.
