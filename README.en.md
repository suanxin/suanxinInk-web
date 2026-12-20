# Suanxin Ink Web

<p align="center">
  <strong>Zero-dependency, low-latency, framework-agnostic Web Annotation &amp; Algorithm Whiteboard SDK</strong><br>
  Add 1:1 scroll-locked web annotation, a board-locked infinite whiteboard, and algorithm teaching primitives to any web app in 10 lines of code.
</p>

<p align="center">
  <a href="./README.md"><strong>中文文档</strong></a> ·
  <a href="./docs/SDK-INTEGRATION-GUIDE.md"><strong>AI Integration Guide</strong></a> ·
  <a href="https://suanxinink-web.pages.dev/"><strong>Live Playground</strong></a> ·
  <a href="https://suanxinink-web.pages.dev/board.html"><strong>Standalone Whiteboard</strong></a> ·
  <a href="./docs/RELEASE-NOTES-v0.1.0.md"><strong>v0.1.0 Release Notes</strong></a>
</p>

<p align="center">
  <img alt="License" src="https://img.shields.io/badge/license-Apache--2.0-blue.svg">
  <img alt="Dependencies" src="https://img.shields.io/badge/dependencies-0-brightgreen.svg">
  <img alt="Module" src="https://img.shields.io/badge/ESM-Pure%20Native-informational.svg">
  <img alt="Tests" src="https://img.shields.io/badge/tests-54%2F54%20passing-success.svg">
</p>

---

## Why Suanxin Ink Web?

General-purpose whiteboards (such as Excalidraw or tldraw) excel at standalone diagramming, but teaching algorithms, explaining documentation, or live-streaming code walkthroughs requires a tighter loop: **annotating long scrollable web pages with zero drift** alongside an **infinite whiteboard equipped with algorithm primitives**.

**Suanxin Ink Web** powers three form factors from the same **18-module pure ESM core**, battle-tested on **Windows + Chrome + Stylus (Windows Ink) + OBS**:

| Form Factor | Entry | Best For |
| :--- | :--- | :--- |
| **Web SDK** | `import { mountSuanxinInk } from "suanxin-ink-web"` | Embedding split-screen web annotation + whiteboard into course sites, online judges, or docs |
| **Standalone Whiteboard** | `board.html` (supports `?deck=<name>`) | Distraction-free full-screen lecturing and OBS single-window streaming |
| **Chrome Extension (MV3)** | `extension/` | Annotating any third-party site (LeetCode, Codeforces, AtCoder, docs) + Side Panel whiteboard |

---

## Key Features

- **1:1 Banded Web Page Annotation**: Allocates `1024px` vertical Canvas bands on demand directly inside the real scroll container (supporting `document` and custom SPA scrollers), with optional reading-width lock to prevent text-reflow drift and cross-band geometric shapes.
- **Algorithm & STEM Teaching Primitives (G01–G12)**:
  - Drag-to-create **indexed arrays (`S`)** and **inline-editable matrices (`G`)** with keyboard cell navigation and IME guard;
  - Auto-incrementing **graph nodes (`N`)**, step badges, and **edge-snapping arrows (`A`)** that stay attached when dragging or cloning subgraphs;
  - **300ms hold-to-shape** recognition (line/rect/diamond/ellipse), fading laser/temp ink, and interactive **Web Cards (G12)**;
  - 5 paper templates (dot, grid, ruled, blank, chalkboard) + Shadow DOM class countdown timer.
- **Zero-Coupling URL Persistence & Board Lock**: Automatically intercepts SPA history navigation to isolate IndexedDB records by normalized URL. Enable **Board Lock** to keep your right-side derivation fixed while switching pages on the left, or plug in a 7-method `options.storage` adapter for cloud sync.
- **Stylus & OBS-Grade Low Latency**: Dual-layer live/history Canvas pipeline using `pointerrawupdate` / `getCoalescedEvents`, Windows Ink pointer conflict guard, and a lightweight Perf HUD.
- **Non-Destructive Mount & Shadow DOM Isolation**: Moves `contentRoot` intact on mount and restores its exact DOM position on `destroy()`. Toolbars and widgets live inside Shadow DOM with zero CSS collisions.

---

## Quick Start

### 1. Run Locally & Try the 10-Second Playground

```bash
git clone https://github.com/suanxin/suanxinInk-web.git
cd suanxinInk-web
npm start
```

Open:
- **Bilingual Landing Page & Live Split Playground**: `http://127.0.0.1:4173/landing.html`
- **Web SDK SPA Demo**: `http://127.0.0.1:4173/sdk-demo.html`
- **Standalone Whiteboard**: `http://127.0.0.1:4173/board.html`

### 2. Integrate Into Any Web App (10 Lines)

```bash
# Install directly via GitHub dependency (zero manual file copying)
npm install github:suanxin/suanxinInk-web#dev/sdk-v1

# Sync upstream fixes anytime
npm update suanxin-ink-web
```

```js
import { mountSuanxinInk } from "suanxin-ink-web";

const ink = mountSuanxinInk({
  contentRoot: document.getElementById("app-content"),
  initialMode: "split",      // "web" | "split" | "whiteboard"
  initialTool: "pen",
  lockedReadingWidth: 840
});
await ink.readyPromise;
```

> **AI-Native Integration**: Hand [**`docs/SDK-INTEGRATION-GUIDE.md`**](docs/SDK-INTEGRATION-GUIDE.md) directly to Cursor, Claude Code, or Gemini — it contains complete React / Vue / Next.js / Vanilla templates, API contracts, cloud storage adapter specs, and a 6-point verification checklist.

---

## Keyboard Shortcuts (SDK & Extension)

| Shortcut | Action |
| :--- | :--- |
| `P` / `H` / `E` / `K` / `V` | Pen (hold `Ctrl` for temporary ink; pause 300ms for smart shape) / Highlighter / Whole-Stroke Eraser / Laser / Select (`Alt + Click` temporarily selects from any tool) |
| `L` / `A` / `R` / `D` / `O` / `T` | Line / Arrow / Rectangle / Diamond / Ellipse / Inline Text |
| `S` / `G` / `N` / `F` | Drag Array / Drag Matrix / Graph Node / Toggle 45° Hatch Fill |
| `1`–`5` / `[` `]` | Switch color (live-recolors selection) / Decrease or increase stroke width |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo (independent web & whiteboard stacks) |
| `Ctrl+D` / `Ctrl+L` | Clone selection (preserves connector topology) / Lock or unlock |
| `Ctrl+V` / `Delete` | Paste clipboard screenshot / Delete unlocked selection |
| `Space` + Drag / Right-Drag | Pan whiteboard / Drag-scroll webpage |
| `PageUp` / `PageDown` / `Tab` | Previous or next whiteboard page / Collapse or expand toolbar |

---

## Build Chrome Extension & Deploy Static Site

```bash
npm run build:ext      # Sync 18 core ESM modules into extension/shared/
npm run build:release  # Validate MV3 manifest and build dist/suanxin-ink-extension-v0.1.0.zip
npm run build:pages    # Build static official site into _site/ (ready for Cloudflare Pages)
npm test               # Run all 54 automated unit tests
```

For **Cloudflare Pages**, connect this repository with Build command `npm run build:pages` and Output directory `_site`.

## License

[Apache-2.0](./LICENSE)
