import { invoke } from "@tauri-apps/api/core";
import { formatTime } from "../types/music";
import type { Track } from "../types/music";
import { isTauriDesktopRuntime } from "./dspWebview";

type ItunesResult = {
  wrapperType?: string;
  kind?: string;
  trackId?: number;
  collectionId?: number;
  trackName?: string;
  collectionName?: string;
  artistName?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
  trackTimeMillis?: number;
  trackNumber?: number;
  discNumber?: number;
  releaseDate?: string;
  trackViewUrl?: string;
  collectionViewUrl?: string;
};

function upscaleItunesArt(url?: string): string | undefined {
  if (!url) return undefined;
  return url.replace(/\/\d+x\d+bb\./i, "/600x600bb.");
}

function mapItunesSong(item: ItunesResult): Track | null {
  if (!item?.trackId || !item?.trackName) return null;
  const durationSec = Number.isFinite(Number(item.trackTimeMillis))
    ? Math.round(Number(item.trackTimeMillis) / 1000)
    : 0;
  return {
    id: `apple:${item.trackId}`,
    source: "apple",
    externalId: String(item.trackId),
    externalUrl: item.trackViewUrl || item.collectionViewUrl || `https://music.apple.com/song/${item.trackId}`,
    title: item.trackName.trim(),
    artist: (item.artistName || "Unknown artist").trim(),
    album: item.collectionName?.trim() || undefined,
    trackNumber: Number.isFinite(Number(item.trackNumber)) ? Number(item.trackNumber) : undefined,
    discNumber: Number.isFinite(Number(item.discNumber)) ? Number(item.discNumber) : undefined,
    durationSec: durationSec || undefined,
    time: formatTime(durationSec),
    fileName: `${item.trackId}.apple`,
    url: "",
    artwork: upscaleItunesArt(item.artworkUrl100 || item.artworkUrl60),
    stats: item.releaseDate ? { publishedAt: item.releaseDate } : undefined,
    tagsRead: true,
  };
}

export async function searchAppleMusicTracks(query: string, limit = 25): Promise<Track[]> {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const params = new URLSearchParams({
    term: trimmed,
    media: "music",
    entity: "song",
    limit: String(Math.max(1, Math.min(50, limit))),
  });
  const response = await fetch(`https://itunes.apple.com/search?${params.toString()}`);
  if (!response.ok) {
    throw new Error(`Apple Music search returned HTTP ${response.status}`);
  }
  const data = (await response.json()) as { results?: ItunesResult[] };
  return Array.isArray(data?.results)
    ? data.results.map(mapItunesSong).filter((t): t is Track => Boolean(t))
    : [];
}

export async function fetchAppleMusicCollectionByUrl(
  rawUrl: string,
): Promise<{ name: string; artwork?: string; tracks: Track[] }> {
  const parsed = new URL(rawUrl.trim());
  const songId = parsed.searchParams.get("i");
  const albumOrSongMatch = parsed.pathname.match(/\/(?:album|song)\/[^/]+\/(\d+)/i);
  const lookupId = songId || albumOrSongMatch?.[1];
  if (lookupId) {
    const resp = await fetch(`https://itunes.apple.com/lookup?id=${encodeURIComponent(lookupId)}&entity=song`);
    if (!resp.ok) {
      throw new Error(`Apple Music lookup returned HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as { results?: ItunesResult[] };
    const results = Array.isArray(data?.results) ? data.results : [];
    const collection = results.find((r) => r.wrapperType === "collection");
    const tracks = results
      .filter((r) => r.wrapperType === "track" || r.kind === "song")
      .map(mapItunesSong)
      .filter((t): t is Track => Boolean(t));
    if (tracks.length === 0) {
      throw new Error("No songs found for that Apple Music link.");
    }
    return {
      name: collection?.collectionName || tracks[0].album || tracks[0].title,
      artwork: upscaleItunesArt(collection?.artworkUrl100) || tracks[0].artwork,
      tracks,
    };
  }

  if (parsed.pathname.toLowerCase().includes("/playlist/")) {
    if (!isTauriDesktopRuntime()) {
      throw new Error("Apple Music playlist import requires the Sere:nade desktop app.");
    }
    const payload = await invoke<{
      name?: string;
      tracks?: Array<{
        id?: string;
        title?: string;
        artist?: string;
        album?: string;
        artwork?: string;
        durationSec?: number;
        url?: string;
      }>;
    }>("fetch_apple_music_playlist", { url: rawUrl.trim() });
    const tracks: Track[] = (payload?.tracks || [])
      .filter((t) => t?.title && t?.artist)
      .map((t, idx) => {
        const extId = t.id || `pl-${idx}-${t.title}`;
        const dur = typeof t.durationSec === "number" && t.durationSec > 0 ? t.durationSec : 0;
        return {
          id: `apple:${extId}`,
          source: "apple" as const,
          externalId: extId,
          externalUrl: t.url || rawUrl.trim(),
          title: String(t.title).trim(),
          artist: String(t.artist).trim(),
          album: t.album?.trim() || undefined,
          durationSec: dur || undefined,
          time: formatTime(dur),
          fileName: `${extId}.apple`,
          url: "",
          artwork: t.artwork || undefined,
          tagsRead: true,
        };
      });
    if (tracks.length === 0) {
      throw new Error("No tracks found in that Apple Music playlist. Make sure it is Public.");
    }
    return {
      name: payload?.name || "Apple Music Playlist",
      artwork: tracks.find((t) => t.artwork)?.artwork,
      tracks,
    };
  }

  throw new Error("Paste an Apple Music playlist, album, or song link (e.g. https://music.apple.com/...).");
}
