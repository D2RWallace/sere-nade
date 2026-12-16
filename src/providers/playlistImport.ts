import { invoke } from "@tauri-apps/api/core";
import { formatTime } from "../types/music";
import type { Track, TrackSource } from "../types/music";
import { isTauriDesktopRuntime } from "./dspWebview";
import { normalizeSoundCloudArtwork } from "./soundcloud";
import { fetchAppleMusicCollectionByUrl } from "./appleMusic";
import {
  fetchSpotifyFullPlaylistViaWebview,
  fetchSpotifyPlaylistTracks,
  fetchSpotifyPublicEntity,
  getValidSpotifyToken,
} from "./spotify";
import { parseIso8601Duration } from "./youtube";

export type ImportedPlaylistResult = {
  name: string;
  source: TrackSource;
  tracks: Track[];
  expectedCount?: number;
  artwork?: string;
};

type RawSoundCloudPlaylistResponse = {
  name?: string;
  artworkUrl?: string;
  expectedCount?: number;
  tracks?: Array<{
    title?: string;
    artist?: string;
    artworkUrl?: string;
    permalinkUrl?: string;
    durationMs?: number;
  }>;
};

type RawYouTubePlaylistResponse = {
  name?: string;
  tracks?: Array<{
    videoId?: string;
    title?: string;
    artist?: string;
    artwork?: string;
    durationSec?: number;
  }>;
};

function soundCloudSlugFromPermalink(permalinkUrl: string): string {
  try {
    const parsed = new URL(permalinkUrl);
    const parts = parsed.pathname.split("/").filter(Boolean);
    if (parts.length >= 2) return `${parts[0]}/${parts[1]}`;
    return parsed.pathname.replace(/^\/+|\/+$/g, "") || permalinkUrl;
  } catch {
    return permalinkUrl;
  }
}

export async function importExternalPlaylistByUrl(
  rawUrl: string,
  options: { youtubeApiKey?: string } = {},
): Promise<ImportedPlaylistResult> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error("Paste a playlist link from SoundCloud, YouTube Music, or Spotify.");
  }

  // Support spotify:playlist:<id> or spotify:album:<id> URI directly
  const spotifyEntityUri = trimmed.match(/^spotify:(playlist|album):([a-zA-Z0-9]+)$/);
  let parsed: URL | null = null;
  if (!spotifyEntityUri) {
    try {
      parsed = new URL(trimmed);
    } catch {
      throw new Error("That does not look like a valid URL.");
    }
  }

  const host = parsed?.hostname.toLowerCase() ?? "";

  // 1. Spotify playlist or album URL / URI (works via public embed even without API token!)
  if (spotifyEntityUri || host === "open.spotify.com") {
    const kindMatch = spotifyEntityUri?.[1] ?? (parsed?.pathname.includes("/album/") ? "album" : "playlist");
    const entityId =
      spotifyEntityUri?.[2] ??
      parsed?.pathname.match(/\/(?:playlist|album)\/([a-zA-Z0-9]+)/)?.[1] ??
      "";
    if (!entityId) {
      throw new Error("Please paste a Spotify playlist or album link (https://open.spotify.com/playlist/...).");
    }

    const token = await getValidSpotifyToken();
    if (token && kindMatch === "playlist") {
      try {
        let playlistName = "Spotify Playlist";
        let playlistArtwork: string | undefined;
        const metaRes = await fetch(
          `https://api.spotify.com/v1/playlists/${encodeURIComponent(entityId)}?fields=name,images`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (metaRes.ok) {
          const meta = (await metaRes.json()) as { name?: string; images?: Array<{ url?: string }> };
          if (meta.name?.trim()) playlistName = meta.name.trim();
          if (Array.isArray(meta.images) && meta.images[0]?.url) {
            playlistArtwork = meta.images[0].url;
          }
        }
        const tracks = await fetchSpotifyPlaylistTracks(token, entityId, 100, 2500);
        if (tracks.length > 0) {
          return {
            name: playlistName,
            source: "spotify",
            tracks,
            artwork: playlistArtwork || tracks.find((t) => t.artwork)?.artwork,
          };
        }
      } catch {
        /* fall back cleanly to public embed */
      }
    }

    const canonicalSpotifyUrl = spotifyEntityUri
      ? `https://open.spotify.com/${kindMatch}/${entityId}`
      : trimmed;

    const publicEntity = await fetchSpotifyPublicEntity(canonicalSpotifyUrl);
    if (publicEntity && publicEntity.tracks.length > 0) {
      const needsFullScrape =
        publicEntity.kind === "playlist" &&
        ((publicEntity.expectedCount && publicEntity.expectedCount > publicEntity.tracks.length) ||
          publicEntity.tracks.length >= 85);

      if (needsFullScrape) {
        const full = await fetchSpotifyFullPlaylistViaWebview(
          canonicalSpotifyUrl,
          publicEntity.expectedCount,
        ).catch(() => null);
        if (full && full.tracks.length > publicEntity.tracks.length) {
          return {
            name: full.name || publicEntity.name || "Spotify Playlist",
            source: "spotify",
            tracks: full.tracks,
            expectedCount: full.expectedCount ?? publicEntity.expectedCount,
            artwork: publicEntity.artwork || full.artwork || full.tracks.find((t) => t.artwork)?.artwork,
          };
        }
      }

      return {
        name: publicEntity.name || "Spotify Playlist",
        source: "spotify",
        tracks: publicEntity.tracks,
        expectedCount: publicEntity.expectedCount,
        artwork: publicEntity.artwork || publicEntity.tracks.find((t) => t.artwork)?.artwork,
      };
    }

    throw new Error(
      token
        ? "That Spotify playlist had no playable tracks."
        : "Could not load tracks from that Spotify link. Make sure it is a public Spotify playlist or album.",
    );
  }

  // 2. SoundCloud playlist (/sets/...), secret link, likes (/likes), or on.soundcloud.com shortlink
  if (host === "soundcloud.com" || host.endsWith(".soundcloud.com")) {
    if (!isTauriDesktopRuntime()) {
      throw new Error("Importing SoundCloud playlists requires running in the Untitled desktop window.");
    }
    const raw = await invoke<RawSoundCloudPlaylistResponse>("fetch_soundcloud_playlist", { url: trimmed });
    const items = raw?.tracks || [];
    const tracks: Track[] = items
      .filter((item) => item.permalinkUrl && item.title)
      .map((item) => {
        const permalink = String(item.permalinkUrl);
        const slug = soundCloudSlugFromPermalink(permalink);
        const durationSec = Number(item.durationMs || 0) > 0 ? Math.round(Number(item.durationMs) / 1000) : 0;
        return {
          id: `soundcloud:${slug}`,
          source: "soundcloud",
          externalId: slug,
          externalUrl: permalink,
          title: String(item.title),
          artist: String(item.artist || "SoundCloud"),
          durationSec: durationSec || undefined,
          time: durationSec > 0 ? formatTime(durationSec) : "0:00",
          fileName: `${slug.replace(/\//g, "_")}.sc`,
          url: "",
          artwork: normalizeSoundCloudArtwork(item.artworkUrl),
          tagsRead: true,
        };
      });
    if (tracks.length === 0) {
      throw new Error("No tracks could be imported from that SoundCloud link.");
    }
    return {
      name: (raw?.name || "SoundCloud Playlist").trim(),
      source: "soundcloud",
      tracks,
      expectedCount: raw?.expectedCount || undefined,
      artwork: normalizeSoundCloudArtwork(raw?.artworkUrl) || tracks.find((t) => t.artwork)?.artwork,
    };
  }

  // 3. YouTube / YouTube Music playlist (?list=...)
  if (host.endsWith("youtube.com") || host === "youtu.be") {
    const listId = parsed?.searchParams.get("list")?.trim() || "";
    if (!listId) {
      throw new Error("Please paste a YouTube or YouTube Music playlist link containing ?list=...");
    }

    if (isTauriDesktopRuntime()) {
      const raw = await invoke<RawYouTubePlaylistResponse>("fetch_youtube_playlist", {
        url: trimmed,
        apiKey: options.youtubeApiKey?.trim() || null,
      });
      const tracks: Track[] = (raw?.tracks || [])
        .filter((item) => item.videoId && item.title)
        .map((item) => {
          const videoId = String(item.videoId);
          const durationSec = Number(item.durationSec || 0);
          return {
            id: `youtube:${videoId}`,
            source: "youtube",
            externalId: videoId,
            externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
            title: String(item.title),
            artist: String(item.artist || "YouTube Music").replace(/\s*-\s*Topic$/i, ""),
            durationSec: durationSec || undefined,
            time: durationSec > 0 ? formatTime(durationSec) : "0:00",
            fileName: `${videoId}.yt`,
            url: "",
            artwork: item.artwork || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            tagsRead: true,
          };
        });
      if (tracks.length === 0) {
        throw new Error("No playable tracks found in that YouTube playlist.");
      }
      return {
        name: (raw?.name || "YouTube Playlist").trim(),
        source: "youtube",
        tracks,
        artwork: tracks.find((t) => t.artwork)?.artwork,
      };
    }

    // Browser fallback when a YouTube API key is configured
    const key = options.youtubeApiKey?.trim();
    if (!key) {
      throw new Error("Add a YouTube Data API key in Settings or run in the desktop app to import YouTube playlists.");
    }
    const itemsRes = await fetch(
      `https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&maxResults=50&playlistId=${encodeURIComponent(listId)}&key=${encodeURIComponent(key)}`,
    );
    if (!itemsRes.ok) {
      throw new Error(`YouTube playlist import failed (${itemsRes.status}).`);
    }
    const itemsJson = (await itemsRes.json()) as { items?: any[] };
    const videoIds = (itemsJson.items || [])
      .map((item) => item?.snippet?.resourceId?.videoId)
      .filter(Boolean) as string[];
    const durationMap = new Map<string, number>();
    if (videoIds.length > 0) {
      const detailsRes = await fetch(
        `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${encodeURIComponent(videoIds.slice(0, 50).join(","))}&key=${encodeURIComponent(key)}`,
      );
      if (detailsRes.ok) {
        const detailsJson = (await detailsRes.json()) as { items?: any[] };
        for (const item of detailsJson.items || []) {
          const sec = parseIso8601Duration(String(item?.contentDetails?.duration || ""));
          if (item?.id && sec > 0) durationMap.set(String(item.id), sec);
        }
      }
    }
    const tracks: Track[] = (itemsJson.items || [])
      .map((item): Track | null => {
        const snippet = item?.snippet;
        const videoId = snippet?.resourceId?.videoId;
        if (!videoId || !snippet?.title || snippet.title === "Private video" || snippet.title === "Deleted video") {
          return null;
        }
        const sec = durationMap.get(String(videoId)) || 0;
        const thumb = snippet.thumbnails?.high?.url || snippet.thumbnails?.medium?.url;
        return {
          id: `youtube:${videoId}`,
          source: "youtube",
          externalId: String(videoId),
          externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
          title: String(snippet.title),
          artist: String(snippet.videoOwnerChannelTitle || "YouTube Music").replace(/\s*-\s*Topic$/i, ""),
          durationSec: sec || undefined,
          time: sec > 0 ? formatTime(sec) : "0:00",
          fileName: `${videoId}.yt`,
          url: "",
          artwork: thumb || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
          tagsRead: true,
        };
      })
      .filter((t): t is Track => Boolean(t));
    if (tracks.length === 0) {
      throw new Error("No tracks found in that YouTube playlist.");
    }
    return {
      name: "YouTube Playlist",
      source: "youtube",
      tracks,
      artwork: tracks.find((t) => t.artwork)?.artwork,
    };
  }

  if (host === "music.apple.com" || host === "itunes.apple.com") {
    const res = await fetchAppleMusicCollectionByUrl(trimmed);
    return {
      name: res.name,
      source: "apple",
      tracks: res.tracks,
      artwork: res.artwork,
    };
  }

  throw new Error("Unsupported playlist link. Paste a SoundCloud, YouTube / YT Music, Spotify, or Apple Music URL.");
}
