# Factorio Swirling Items — Wallpaper Engine Web Wallpaper

A native **HTML5 Canvas** Web Wallpaper for **Wallpaper Engine** featuring hundreds of swirling items from **Factorio** and **Factorio: Space Age**, with customizable presets, smooth 60+ FPS rendering at any resolution (1080p, 1440p, 4K, ultrawide), and real-time Wallpaper Engine controls.

## Features
- **Texture Atlas Rendering:** Packs all `64×64` icons into `2048×2048` texture atlas(es) with `2px` transparent padding for instant startup, low VRAM/CPU usage, and crisp scaling without texture bleeding.
- **`file://` Compatible:** Uses `manifest.js` (`window.FACTORIO_MANIFEST`) so it runs reliably inside Wallpaper Engine's Chromium view and directly in local browsers without CORS errors.
- **Customizable Presets:**
  - `Popular Items (Base)` — iconic base-game circuits, gears, plates, belts, inserters, assemblers, modules, robots, science packs
  - `Popular Items (Space Age)` — highlights from the Space Age expansion and space platforms
  - `All Items (Base + Space Age)` — full catalog
  - Planet & space presets: `Fulgora`, `Vulcanus`, `Gleba`, `Aquilo`, `Space & Platforms`
  - Category & enemy presets: `Science Packs`, `Logistics & Belts`, `Nauvis Biters`, `All Enemies`
  - `Custom Filter` — comma-separated keyword filter directly inside Wallpaper Engine (e.g. `circuit, gear, holmium, science`)
- **Motion Modes:**
  - **Elliptical Orbit** (original swirling screensaver style, continuous without loop cuts)
  - **Free Drift** (smooth continuous wrap-around floating)
  - **Vortex / Spiral** (gentle rotation around the center)
- **Interactive & Efficient:** Optional smooth mouse repulsion, customizable background color, FPS cap (`applyGeneralProperties`), and automatic pause (`setPaused` / `visibilityState`).

## Setup & Asset Preparation

Because copyrighted game sprites are **not** stored in this repository, generate the texture atlas from your local Steam installation of Factorio first:

```powershell
# 1. Create and activate a virtual environment (or use your existing .venv)
python -m venv .venv
.\.venv\Scripts\pip.exe install -r requirements.txt

# 2. Extract 64x64 icons, build texture atlas(es), and generate wallpaper/manifest.js
.\.venv\Scripts\python.exe scripts\prepare_icons.py
```

If Factorio is installed in a custom folder, pass `--base-dir` and/or `--space-age-dir`:

```powershell
.\.venv\Scripts\python.exe scripts\prepare_icons.py `
  --base-dir "D:\Games\Factorio\data\base\graphics\icons" `
  --space-age-dir "D:\Games\Factorio\data\space-age\graphics\icons"
```

## Local Browser Preview
Open `wallpaper/index.html` directly in a browser (or run `python -m http.server 8000 --directory wallpaper`). A collapsible **Preview Controls** panel is automatically shown outside Wallpaper Engine so you can test presets, motion modes, custom filters, and sliders.

## Importing into Wallpaper Engine
1. Open **Wallpaper Engine** → **Wallpaper Editor** → **Open Project** (or **Create Wallpaper**).
2. Select `wallpaper/project.json` (or `wallpaper/index.html` as a **Web** wallpaper).
3. Test the properties panel on the right, then publish via **Steam → Prepare for Publishing**.

## Credits & Attribution
- **Original Inspiration:** `u/GermanCrow` on Reddit ([r/factorio post](https://www.reddit.com/r/factorio/comments/1y6msdz/desktop_screensaver/), [r/Factoriohno crosspost](https://www.reddit.com/r/Factoriohno/comments/1y6msud/desktop_screensaver/)).
- **Game Assets & IP:** **Wube Software** — *Factorio* and *Factorio: Space Age* (fan-made, non-commercial project).

See [CREDITS.md](CREDITS.md) for full details.
