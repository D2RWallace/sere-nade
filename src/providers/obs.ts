import { invoke } from "@tauri-apps/api/core";
import { sourceLabel, type Track } from "../types/music";
import { isTauriDesktopRuntime } from "./dspWebview";

export type ObsOverlayTheme = "glass" | "minimal" | "neon";

export type ObsOverlaySettings = {
  enabled: boolean;
  port: number;
  theme: ObsOverlayTheme;
  showArtwork: boolean;
  showSource: boolean;
  hideWhenPaused: boolean;
};

export type ObsOverlayStatus = {
  running: boolean;
  port: number;
  url: string;
  error?: string | null;
};

const OBS_SETTINGS_KEY = "untitled-obs-settings";

export const DEFAULT_OBS_SETTINGS: ObsOverlaySettings = {
  enabled: false,
  port: 48273,
  theme: "glass",
  showArtwork: true,
  showSource: true,
  hideWhenPaused: false,
};

export function loadObsSettings(): ObsOverlaySettings {
  try {
    const raw = JSON.parse(localStorage.getItem(OBS_SETTINGS_KEY) || "null");
    if (!raw || typeof raw !== "object") return DEFAULT_OBS_SETTINGS;
    return {
      enabled: Boolean(raw.enabled),
      port: Number.isFinite(Number(raw.port)) && Number(raw.port) >= 1024 ? Number(raw.port) : 48273,
      theme: raw.theme === "minimal" || raw.theme === "neon" ? raw.theme : "glass",
      showArtwork: raw.showArtwork !== false,
      showSource: raw.showSource !== false,
      hideWhenPaused: Boolean(raw.hideWhenPaused),
    };
  } catch {
    return DEFAULT_OBS_SETTINGS;
  }
}

export function saveObsSettings(settings: ObsOverlaySettings): void {
  try {
    localStorage.setItem(OBS_SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* ignore storage quota */
  }
}

export async function syncObsOverlayServer(settings: ObsOverlaySettings): Promise<ObsOverlayStatus> {
  const fallbackUrl = `http://127.0.0.1:${settings.port}/overlay`;
  if (!isTauriDesktopRuntime()) {
    return {
      running: false,
      port: settings.port,
      url: fallbackUrl,
      error: settings.enabled ? "OBS Overlay server runs in the desktop app." : null,
    };
  }
  try {
    if (settings.enabled) {
      return await invoke<ObsOverlayStatus>("start_obs_overlay_server", { port: settings.port });
    }
    return await invoke<ObsOverlayStatus>("stop_obs_overlay_server");
  } catch (error) {
    return {
      running: false,
      port: settings.port,
      url: fallbackUrl,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function pushObsNowPlaying(
  track: Track | null,
  isPlaying: boolean,
  settings: ObsOverlaySettings,
): Promise<void> {
  if (!settings.enabled || !isTauriDesktopRuntime()) return;
  try {
    await invoke("update_obs_now_playing", {
      payload: {
        title: track?.title || "",
        artist: track?.artist || "",
        album: track?.album || "",
        source: track ? sourceLabel(track.source) : "",
        artwork: track?.artwork && !track.artwork.startsWith("blob:") ? track.artwork : "",
        isPlaying,
        theme: settings.theme,
        showArtwork: settings.showArtwork,
        showSource: settings.showSource,
        hideWhenPaused: settings.hideWhenPaused,
      },
    });
  } catch {
    /* ignore transient overlay error */
  }
}
