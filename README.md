<p align="center">
  <img src="public/serenade-logo.jpg" alt="Sere:nade logo" width="150" />
</p>

<h1 align="center">Sere:nade</h1>

<p align="center">
  <strong>By D2RWallace</strong> — <em>Your music. Your world. Your escape.</em>
</p>

A desktop music player and visual listening space built with **Tauri**, **React**, **TypeScript**, and **Three.js**.

## Features

- **Unified Library & Platform Hub:** Import local music folders (ID3/MP4/FLAC metadata & cover art) alongside Spotify, SoundCloud, YouTube Music, and Apple Music search, link imports, and playlists.
- **Audio FX & Playback Engine:** 10-band graphic equalizer, Slowed + Reverb, Lo-Fi, 8D Spatial, dual-deck crossfading (with optional same-album skip), and natural-pitch playback speed.
- **Listening Modes:** Cover Flow, synced & plain lyrics (LRC Mux + LRCLIB), and a Visualizer Studio featuring 2D canvas modes and a Three.js WebGL `Trippy` space tunnel.
- **Integrations:** Built-in Discord Rich Presence, customizable OBS Now Playing overlay, and in-app auto-updates via GitHub Releases.

## Download (Windows)

1. Go to the [Latest Release](https://github.com/D2RWallace/sere-nade/releases/latest).
2. Download the Windows installer (`.exe`) under **Assets**.
3. Run the installer to launch **Sere:nade** — future updates will notify you automatically inside the app.

## For Developers (Build from Source)

```powershell
npm.cmd install
npm.cmd run tauri dev
```

*(On Windows, building the Rust backend requires Visual Studio C++ Build Tools / `link.exe`.)*

### Useful Scripts

- `npm.cmd run dev` — Run the Vite frontend preview on `http://localhost:1420`
- `npm.cmd run build` — Typecheck (`tsc`) and build the production frontend bundle
- `npm.cmd test` — Run frontend unit tests with Node's built-in test runner
