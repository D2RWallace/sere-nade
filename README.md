# Untitled

A personal desktop music player built with **Tauri**, **React**, **TypeScript**, and **Three.js**.

## Features

- **Local Library & Metadata:** Import a music folder with ID3/MP4/FLAC tag parsing, deduplicated album artwork caching, sorting, filtering, multi-select, and playlists.
- **Audio Engine:** Dual-deck crossfading (with optional same-album skip), 10-band graphic equalizer, natural-pitch playback speed, reverb, and echo.
- **Listening Modes:** Cover Flow, synced & plain lyrics (LRC Mux + LRCLIB), and a Visualizer Studio with 2D canvas modes plus a Three.js WebGL `Trippy` mode.
- **Artist Discovery:** Artist portraits and biographies via Genius (optional token in Settings) and Wikipedia, plus an embedded SoundCloud browser view.

## Getting Started

```powershell
npm.cmd install
npm.cmd run tauri dev
```

*(On Windows, building the Rust backend requires Visual Studio C++ Build Tools / `link.exe`.)*

### Useful Scripts

- `npm.cmd run dev` — Run the Vite frontend preview on `http://localhost:1420`
- `npm.cmd run build` — Typecheck (`tsc`) and build the production frontend bundle
- `npm.cmd test` — Run frontend unit tests with Node's built-in test runner
