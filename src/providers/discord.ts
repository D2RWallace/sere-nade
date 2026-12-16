import { invoke } from "@tauri-apps/api/core";
import type { AudioPreset, Track, TrackSource } from "../types/music";

export type DiscordSettings = {
  enabled: boolean;
  clientId: string;
  showArtwork: boolean;
  showTimestamps: boolean;
  showSource: boolean;
  hideWhenPaused: boolean;
};

export type DiscordPresenceStatus = {
  connected: boolean;
  status: string;
};

export const DEFAULT_DISCORD_CLIENT_ID = "1582646889415835692";

export const DEFAULT_DISCORD_SETTINGS: DiscordSettings = {
  enabled: true,
  clientId: DEFAULT_DISCORD_CLIENT_ID,
  showArtwork: true,
  showTimestamps: true,
  showSource: true,
  hideWhenPaused: false,
};

function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

function sourceDisplayName(source: TrackSource): string {
  switch (source) {
    case "soundcloud":
      return "SoundCloud";
    case "youtube":
      return "YouTube";
    case "spotify":
      return "Spotify";
    case "apple":
      return "Apple Music";
    case "local":
    default:
      return "Local Library";
  }
}

export function buildDiscordPresencePayload(params: {
  track: Track;
  settings: DiscordSettings;
  isPlaying: boolean;
  currentTimeSec: number;
  durationSec: number;
  playbackRate: number;
  audioPreset: AudioPreset;
  nowEpochSec?: number;
  artworkOverride?: string | null;
}) {
  const {
    track,
    settings,
    isPlaying,
    currentTimeSec,
    durationSec,
    playbackRate,
    audioPreset,
    nowEpochSec = Math.floor(Date.now() / 1000),
    artworkOverride,
  } = params;

  const artistName = track.artist?.trim() || "Unknown artist";
  const fxNote = audioPreset !== "Original" ? ` · ${audioPreset}` : "";
  const sourceNote = settings.showSource ? ` · ${sourceDisplayName(track.source)}${fxNote}` : "";
  const state = isPlaying ? `${artistName}${sourceNote}` : `Paused · ${artistName}`;

  const safeRate = Number.isFinite(playbackRate) && playbackRate > 0 ? playbackRate : 1;
  const elapsedScaled = Math.max(0, currentTimeSec / safeRate);
  const totalScaled = Math.max(0, durationSec / safeRate);

  const includeTimestamps =
    isPlaying &&
    settings.showTimestamps &&
    Number.isFinite(totalScaled) &&
    totalScaled > 1;

  const startTimestamp = includeTimestamps
    ? Math.max(0, Math.round(nowEpochSec - elapsedScaled))
    : null;
  const endTimestamp =
    includeTimestamps && startTimestamp !== null
      ? Math.round(startTimestamp + totalScaled)
      : null;

  const rawArt = artworkOverride || track.artwork;
  const artwork =
    settings.showArtwork && rawArt && /^https?:\/\//i.test(rawArt)
      ? rawArt
      : null;

  return {
    clientId: settings.clientId.trim(),
    details: track.title?.trim() || "Untitled Track",
    state,
    largeImage: artwork,
    largeText:
      track.album && track.album !== "Local Library"
        ? track.album
        : "Sere:nade",
    smallText: settings.showSource
      ? `${sourceDisplayName(track.source)}${fxNote}`
      : "Sere:nade",
    startTimestamp,
    endTimestamp,
    activityType: 2,
  };
}

export async function updateDiscordPresence(
  payload: ReturnType<typeof buildDiscordPresencePayload>,
): Promise<DiscordPresenceStatus> {
  if (!isTauriRuntime()) {
    return {
      connected: false,
      status: "Discord Rich Presence runs in the desktop app.",
    };
  }
  try {
    return await invoke<DiscordPresenceStatus>("set_discord_presence", {
      payload,
    });
  } catch (error) {
    return {
      connected: false,
      status: error instanceof Error ? error.message : "Could not update Discord status.",
    };
  }
}

export async function clearDiscordPresence(clientId?: string): Promise<DiscordPresenceStatus> {
  if (!isTauriRuntime()) {
    return { connected: false, status: "Disconnected" };
  }
  try {
    return await invoke<DiscordPresenceStatus>("clear_discord_presence", {
      clientId: clientId?.trim() || null,
    });
  } catch (error) {
    return {
      connected: false,
      status: error instanceof Error ? error.message : "Discord disconnected",
    };
  }
}
