# Changelog

All notable changes to **Sere:nade** are documented in this file.

## [0.1.3] - 2026-12-16

### Fixed
- **Full Audio FX & Equalizer on Spotify, Apple Music & YouTube (No Beeping):** Found and fixed the root cause of the beeping inside `webview_dsp.js` — on `youtube.com/watch`, `window.Audio` and `primaryMedia()` were hooking YouTube's short UI notification/voice-search `<audio>` element and re-triggering `.play()` on it every `250ms`. Isolating `video.html5-main-video` eliminates the beep completely while restoring full 10-band Equalizer, Slowed + Reverb, Lo-Fi, Bass Boost, and 8D Spatial across Spotify, Apple Music, and YouTube.
- **Cross-Platform Crossfade (All Sources):** Fixed `getDspController` emitting `onPlayState(false)` while loading incoming SoundCloud / DSP streams (which cancelled crossfades into SoundCloud), added dual YouTube players (`ytDecksRef`), pre-resolved upcoming Spotify/Apple streams in the background, started streaming crossfades earlier (`seconds + 4.5s`), and waited for incoming audio before fading out outgoing tracks.
- **YouTube Volume on Load:** Re-applied the target volume when a YouTube track starts so incoming crossfade tracks don't jump to full volume.
- **Spotify Discography:** Falls back to public discography and album track lookups when Spotify's Developer Mode API returns errors or empty results.

## [0.1.2] - 2026-12-16

### Fixed
- **Beep-Free Streaming Playback:** Routed YouTube, Spotify, and Apple Music tracks exclusively through the clean native players (never opening `open_dsp_webview`), eliminating WebView2 MSE audio beeping while keeping full Equalizer and Audio FX active for Local music and SoundCloud.
- **Spotify Track Switching:** Fixed a race where pausing the outgoing YouTube embed caused newly clicked Spotify/Apple Music songs to pause instead of playing.
- **Lyrics UI:** Redesigned Lyrics mode with a full-bleed blurred artwork backdrop and removed duplicate left-column transport controls.
- **Music History Alignment:** Replaced the wide `"Remove"` button in Music History with the compact `×` icon to align rows cleanly with the search bar.
- **Splash Screen & Version Labels:** Fixed the zoomed-in splash screen logo (`116×116px`) and synced Settings version labels directly from `package.json`.

## [0.1.1] - 2026-12-16

### Fixed
- **Apple Music & Spotify Playback:** Fixed synced lyrics, progress bar, seeking, and auto-next for Apple Music tracks, and routed SoundCloud-matched tracks cleanly to the SoundCloud player when EQ/FX are flat.
- **Equalizer & Audio FX:** Added seamless mid-song DSP handoff when toggling Equalizer bands, presets, or EQ power on streaming tracks, plus clean `AudioContext` shutdown (`__untitledShutdownDsp`) when switching or closing DSP WebViews.
- **Play/Pause & Crossfades:** Fixed delayed Play/Pause on Spotify/Apple Music fallback tracks and fixed crossfade volume ramping between SoundCloud and Spotify/Apple Music.
- **Lyrics View:** Synced the Lyrics left-card seek bar with the bottom player bar, sped up lyric clock polling (`80ms`), and added per-song **Lyric Sync Offset** (`-0.5s` / `+0.5s` / `Reset`).
- **Spotify OAuth & Playlist Import:** Switched desktop Spotify OAuth to `http://127.0.0.1:43821/callback` (accepted by Spotify's Developer Dashboard), added `/items` + public playlist fallback for `403` playlists, and kept the optional Developer API Client ID dropdown available in `.exe` builds.
- **Library & Favourites:** Separated **Platform Hub → Likes** (`platformLikedTrackKeys`) from Sere:nade's native **Favourites** and deduplicated both lists across platforms.
- **Splash Screen:** Centered the splash screen logo and ring (`box-sizing: border-box` + flexbox centering).

### Improved
- **Performance & Storage:** Added debounced streaming track persistence backed by IndexedDB (`streamingTracks`), batched background cover-art hydration, and consolidated appearance settings into `serenade-appearance-v1`.
- **Settings & Docs:** Added direct API links and import guides for Spotify, YouTube Music, and SoundCloud in Settings, and updated `README.md` with the Sere:nade logo and Windows `.exe` download section.

## [0.1.0] - 2026-12-16

### Added
- Initial **Sere:nade** desktop release (Tauri, React, TypeScript, Three.js).
- Local music library import with metadata/cover art, playlists, Cover Flow, synced lyrics, Visualizer Studio (`Trippy` 3D mode), 10-band EQ & Audio FX, Discord Rich Presence, OBS overlay, and GitHub auto-updater.
