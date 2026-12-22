# ITACHI for macOS

A native **macOS port** of [ITACHI](https://github.com/techgptoffical/ITACHI) built with Electron, pure-WASM SQLite (`sql.js`), zero native C++ addons, and native macOS integrations (Menu Bar tray, global shortcuts, Keychain encryption via `safeStorage`, AppleScript/Spotlight controls, and real `.dmg` packaging for **Apple Silicon** and **Intel** Macs).

> **Note:** This port reuses ITACHI's MIT-licensed original Aperture design, golden 12-line deep-focus state, Anek/Oxanium fonts, synthesized sounds (`assets/sounds/v2/`), Guardian permission model, and SHA-256 hash-chained audit ledger. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).

## What works on macOS

- **Original Aperture cockpit & HUD** — thin top hairline, real-time 9-leaf mechanical iris, golden 12-line deep-focus state, original WAV sound cues, Dark obsidian glass window (`vibrancy: under-window`).
- **Bring your own AI** — Google Gemini, OpenAI (ChatGPT), Anthropic (Claude), OpenRouter, Groq, or any OpenAI-compatible server (Ollama, LM Studio). API keys are stored encrypted in **macOS Keychain**.
- **Instant local commands (no AI key required)**:
  - `what's my plan today`, `add a task: ...`, `complete task: ...`, `tasks`
  - `remind me to ... in 20 minutes` (native macOS notifications)
  - `remember that ...` / `yaad rakhna ...`, `memory`
  - `open Safari`, `open github.com`, `find invoice` (uses Spotlight `mdfind`)
  - `volume 40`, `pause`, `next track`, `mute`, `toggle dark mode`, `screenshot`, `lock mac`
  - `explain black holes visually` / `research ...` (Wikipedia CC BY-SA + optional AI synthesis)
  - `quit Safari`, `sleep mac` (guarded by **Guardian** one-time approvals)
  - `stop` / `emergency stop`, `resume`, `settings`
- **Guardian & SHA-256 Audit Ledger** — Observer / Balanced / Autonomous modes, emergency stop, one-time bound approvals, and tamper-detecting action history.
- **Global shortcuts** — `⌘⌥H` Cockpit · `⌘⌥Space` Type · `⌘⌥V` Talk · `⌘⌥X` Dismiss.

## How to get the `.dmg` file

### Option 1 — Automatic build via GitHub Actions (no Mac required to build)

1. Create a new GitHub repository and upload/push this entire `ITACHI-mac` folder to the `main` branch.
2. Open the **Actions** tab in GitHub. The **Build macOS DMG** workflow runs automatically on `macos-latest` and builds both:
   - `ITACHI-0.9.0-mac-arm64.dmg` (Apple Silicon: M1 / M2 / M3 / M4)
   - `ITACHI-0.9.0-mac-x64.dmg` (Intel Macs)
3. Click the finished workflow run → download the artifact for your Mac from **Artifacts**.
4. *(Optional)* Push a tag like `v0.9.0` to have both `.dmg` files and their SHA-256 checksums attached to a GitHub Release automatically.

### Option 2 — Build directly on your Mac

```bash
npm install
npm test
npm run dist:mac:arm64   # Apple Silicon (M1-M4)
# or:
npm run dist:mac:x64     # Intel Mac
```

The generated `.dmg` will appear inside `dist/`.

## Installing on your Mac (ad-hoc signed app)

Because this build isn't signed with a paid Apple Developer certificate ($99/year), macOS Gatekeeper may show a warning on first launch:

1. Open the `.dmg` and drag **ITACHI** to **Applications**.
2. **Right-click** `ITACHI.app` in Applications → **Open** → **Open**.
3. If macOS still says the app is damaged or cannot be opened, run this once in Terminal:

```bash
xattr -cr /Applications/ITACHI.app
```

## Development / Testing

```bash
npm test    # runs unit tests (SQLite WASM, audit hash chain, Guardian, Router)
npm start   # launches the Electron cockpit
```
