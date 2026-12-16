import { formatTime } from "../types/music.ts";
import type { Track } from "../types/music.ts";

const YOUTUBE_API_KEY_STORAGE = "untitled-youtube-api-key";

export function loadYouTubeApiKey(): string {
  try {
    return localStorage.getItem(YOUTUBE_API_KEY_STORAGE) || "";
  } catch {
    return "";
  }
}

export function saveYouTubeApiKey(apiKey: string): void {
  try {
    const clean = apiKey.trim();
    if (clean) localStorage.setItem(YOUTUBE_API_KEY_STORAGE, clean);
    else localStorage.removeItem(YOUTUBE_API_KEY_STORAGE);
  } catch {
    /* ignore */
  }
}

export function parseIso8601Duration(iso: string): number {
  const match = iso.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 0;
  const hours = Number(match[1] || 0);
  const minutes = Number(match[2] || 0);
  const seconds = Number(match[3] || 0);
  return hours * 3600 + minutes * 60 + seconds;
}

export async function searchYouTubeTracks(query: string, apiKey: string, limit = 25): Promise<Track[]> {
  const searchParams = new URLSearchParams({
    part: "snippet",
    type: "video",
    videoCategoryId: "10",
    maxResults: String(limit),
    q: query,
    key: apiKey.trim(),
  });
  const searchRes = await fetch(`https://www.googleapis.com/youtube/v3/search?${searchParams.toString()}`);
  if (!searchRes.ok) {
    throw new Error(`YouTube search failed (${searchRes.status}). Check your API key in Settings.`);
  }
  const searchData = (await searchRes.json()) as { items?: any[] };
  const items = searchData.items || [];
  const videoIds = items.map((item) => item?.id?.videoId).filter(Boolean) as string[];
  if (videoIds.length === 0) return [];

  const durationMap = new Map<string, number>();
  const statsMap = new Map<string, { plays?: number; likes?: number }>();
  try {
    const detailsParams = new URLSearchParams({
      part: "contentDetails,statistics",
      id: videoIds.join(","),
      key: apiKey.trim(),
    });
    const detailsRes = await fetch(`https://www.googleapis.com/youtube/v3/videos?${detailsParams.toString()}`);
    if (detailsRes.ok) {
      const detailsData = (await detailsRes.json()) as { items?: any[] };
      for (const item of detailsData.items || []) {
        const sec = parseIso8601Duration(String(item?.contentDetails?.duration || ""));
        if (item?.id && sec > 0) durationMap.set(String(item.id), sec);
        const views = Number(item?.statistics?.viewCount);
        const likes = Number(item?.statistics?.likeCount);
        if (item?.id && (Number.isFinite(views) || Number.isFinite(likes))) {
          statsMap.set(String(item.id), {
            plays: Number.isFinite(views) ? views : undefined,
            likes: Number.isFinite(likes) ? likes : undefined,
          });
        }
      }
    }
  } catch {
    /* keep 0:00 if video details lookup fails */
  }

  return items
    .map((item): Track | null => {
      const videoId = item?.id?.videoId;
      const snippet = item?.snippet;
      if (!videoId || !snippet?.title) return null;
      const durationSec = durationMap.get(String(videoId)) || 0;
      const thumb =
        snippet.thumbnails?.high?.url || snippet.thumbnails?.medium?.url || snippet.thumbnails?.default?.url;
      const ytStats = statsMap.get(String(videoId));
      const publishedAt = snippet.publishedAt ? String(snippet.publishedAt) : undefined;
      return {
        id: `youtube:${videoId}`,
        source: "youtube",
        externalId: String(videoId),
        externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
        title: String(snippet.title),
        artist: String(snippet.channelTitle || "YouTube Music").replace(/\s*-\s*Topic$/i, ""),
        durationSec,
        time: formatTime(durationSec),
        fileName: `${videoId}.yt`,
        url: "",
        artwork: thumb,
        stats:
          ytStats || publishedAt
            ? { ...ytStats, publishedAt }
            : undefined,
        tagsRead: true,
      };
    })
    .filter((t): t is Track => Boolean(t));
}

export async function fetchYouTubeOEmbedTrack(url: string, videoId: string): Promise<Track> {
  try {
    const response = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`,
    );
    if (response.ok) {
      const data = (await response.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      return {
        id: `youtube:${videoId}`,
        source: "youtube",
        externalId: videoId,
        externalUrl: url,
        title: data.title || `YouTube Track (${videoId})`,
        artist: (data.author_name || "YouTube Music").replace(/\s*-\s*Topic$/i, ""),
        time: "0:00",
        fileName: `${videoId}.yt`,
        url: "",
        artwork: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        tagsRead: true,
      };
    }
  } catch {
    /* fallback below */
  }

  return {
    id: `youtube:${videoId}`,
    source: "youtube",
    externalId: videoId,
    externalUrl: url,
    title: `YouTube Track (${videoId})`,
    artist: "YouTube Music",
    time: "0:00",
    fileName: `${videoId}.yt`,
    url: "",
    artwork: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    tagsRead: true,
  };
}

type RawYouTubeLibraryItem = {
  videoId?: string;
  title?: string;
  artist?: string;
  artwork?: string;
  durationSec?: number;
};

function mapRawYouTubeLibraryItems(items: RawYouTubeLibraryItem[] | undefined): Track[] {
  if (!Array.isArray(items)) return [];
  return items
    .filter((item) => item?.videoId && item?.title)
    .map((item) => {
      const videoId = String(item.videoId).trim();
      const durationSec = typeof item.durationSec === "number" && item.durationSec > 0 ? item.durationSec : 0;
      return {
        id: `youtube:${videoId}`,
        source: "youtube" as const,
        externalId: videoId,
        externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
        title: String(item.title).trim(),
        artist: String(item.artist || "YouTube Music").replace(/\s*-\s*Topic$/i, "").trim(),
        durationSec: durationSec || undefined,
        time: formatTime(durationSec),
        fileName: `${videoId}.yt`,
        url: "",
        artwork: item.artwork || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        tagsRead: true,
      };
    });
}

export async function importYouTubeUserLibrary(): Promise<{
  likedTracks: Track[];
  playlists: Array<{ id: string; name: string; tracks: Track[] }>;
}> {
  const { invoke } = await import("@tauri-apps/api/core");
  const payload = await invoke<{
    likedTracks?: RawYouTubeLibraryItem[];
    playlists?: Array<{ id?: string; name?: string; tracks?: RawYouTubeLibraryItem[] }>;
  }>("import_youtube_user_library");

  return {
    likedTracks: mapRawYouTubeLibraryItems(payload?.likedTracks),
    playlists: Array.isArray(payload?.playlists)
      ? payload.playlists
          .filter((pl) => pl?.name)
          .map((pl) => ({
            id: String(pl.id || pl.name),
            name: String(pl.name).trim(),
            tracks: mapRawYouTubeLibraryItems(pl.tracks),
          }))
          .filter((pl) => pl.tracks.length > 0)
      : [],
  };
}

type YouTubeCallbacks = {
  onDuration: (durationSec: number) => void;
  onPlayState: (isPlaying: boolean) => void;
  onEnded: () => void;
  onError: (message: string) => void;
};

let ytApiPromise: Promise<void> | null = null;

function loadYouTubeIframeApi(): Promise<void> {
  if ((window as any).YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise<void>((resolve, reject) => {
    const prev = (window as any).onYouTubeIframeAPIReady;
    (window as any).onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => reject(new Error("Could not load YouTube IFrame Player API."));
    document.head.appendChild(script);
  });
  return ytApiPromise;
}

export class YouTubeEmbedController {
  private player: any = null;
  private hostEl: HTMLDivElement | null = null;
  private attachedSlot: HTMLElement | null = null;
  private slotObserver: ResizeObserver | null = null;
  private slotScrollCleanup: (() => void) | null = null;
  private desiredVolume = 0.8;
  private desiredMuted = false;
  private readyPromise: Promise<any> | null = null;
  private callbacks: YouTubeCallbacks;

  constructor(callbacks: YouTubeCallbacks) {
    this.callbacks = callbacks;
  }

  private ensurePlayer(): Promise<any> {
    if (this.player) return Promise.resolve(this.player);
    if (this.readyPromise) return this.readyPromise;

    this.readyPromise = loadYouTubeIframeApi().then(() => {
      return new Promise<any>((resolve) => {
        if (!this.hostEl) {
          const container = document.createElement("div");
          container.style.cssText =
            "position:fixed;left:-9999px;top:-9999px;width:240px;height:135px;opacity:0;pointer-events:none;";
          const inner = document.createElement("div");
          container.appendChild(inner);
          document.body.appendChild(container);
          this.hostEl = container;

          const YT = (window as any).YT;
          const player = new YT.Player(inner, {
            width: "240",
            height: "135",
            playerVars: {
              autoplay: 1,
              controls: 1,
              fs: 1,
              playsinline: 1,
              origin: window.location.origin,
            },
            events: {
              onReady: () => {
                this.player = player;
                this.syncAttachedSlot();
                resolve(player);
              },
              onStateChange: (event: { data: number }) => {
                const state = event.data;
                const YTState = (window as any).YT?.PlayerState;
                if (state === YTState?.PLAYING) {
                  if (this.desiredMuted) player.mute?.();
                  else player.unMute?.();
                  player.setVolume?.(Math.round(Math.max(0, Math.min(1, this.desiredVolume)) * 100));
                  const dur = Number(player.getDuration?.() || 0);
                  if (Number.isFinite(dur) && dur > 0) this.callbacks.onDuration(dur);
                  this.callbacks.onPlayState(true);
                } else if (state === YTState?.PAUSED) {
                  this.callbacks.onPlayState(false);
                } else if (state === YTState?.ENDED) {
                  this.callbacks.onEnded();
                }
              },
              onError: () => {
                this.callbacks.onError("This YouTube track could not be played in embed mode.");
              },
            },
          });
        }
      });
    });

    return this.readyPromise;
  }

  async playVideo(videoId: string, volume: number, muted: boolean): Promise<void> {
    this.desiredVolume = Math.max(0, Math.min(1, volume));
    this.desiredMuted = muted;
    const player = await this.ensurePlayer();
    this.syncAttachedSlot();
    if (muted) player.mute?.();
    else player.unMute?.();
    player.setVolume?.(Math.round(this.desiredVolume * 100));
    player.loadVideoById?.(videoId);
  }

  private syncAttachedSlot = (): void => {
    if (!this.hostEl) return;
    const iframe = this.player?.getIframe?.() as HTMLIFrameElement | undefined;
    if (iframe) {
      iframe.style.width = "100%";
      iframe.style.height = "100%";
      iframe.style.display = "block";
      iframe.setAttribute("allowfullscreen", "true");
      iframe.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture; fullscreen");
    }
    if (!this.attachedSlot) {
      this.hostEl.style.cssText =
        "position:fixed;left:-9999px;top:-9999px;width:240px;height:135px;opacity:0;pointer-events:none;";
      return;
    }
    const rect = this.attachedSlot.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      this.hostEl.style.cssText =
        "position:fixed;left:-9999px;top:-9999px;width:240px;height:135px;opacity:0;pointer-events:none;";
      return;
    }
    this.hostEl.style.cssText = `position:fixed;left:${Math.round(rect.left)}px;top:${Math.round(rect.top)}px;width:${Math.round(rect.width)}px;height:${Math.round(rect.height)}px;opacity:1;pointer-events:auto;z-index:12;border-radius:14px;overflow:hidden;`;
  };

  attachToSlot(slotEl: HTMLElement | null): void {
    this.slotObserver?.disconnect();
    this.slotObserver = null;
    this.slotScrollCleanup?.();
    this.slotScrollCleanup = null;
    this.attachedSlot = slotEl;

    if (slotEl) {
      if (typeof ResizeObserver !== "undefined") {
        this.slotObserver = new ResizeObserver(() => this.syncAttachedSlot());
        this.slotObserver.observe(slotEl);
      }
      const onMove = () => this.syncAttachedSlot();
      window.addEventListener("resize", onMove);
      window.addEventListener("scroll", onMove, true);
      this.slotScrollCleanup = () => {
        window.removeEventListener("resize", onMove);
        window.removeEventListener("scroll", onMove, true);
      };
    }
    this.syncAttachedSlot();
  }

  pause(): void {
    this.player?.pauseVideo?.();
  }

  resume(): void {
    this.player?.playVideo?.();
  }

  seekTo(seconds: number): void {
    this.player?.seekTo?.(Math.max(0, seconds), true);
  }

  setVolume(volume: number, muted: boolean): void {
    this.desiredVolume = Math.max(0, Math.min(1, volume));
    this.desiredMuted = muted;
    if (!this.player) return;
    if (muted) this.player.mute?.();
    else this.player.unMute?.();
    this.player.setVolume?.(Math.round(this.desiredVolume * 100));
  }

  setPlaybackRate(rate: number): void {
    if (!this.player?.setPlaybackRate) return;
    const available: number[] = this.player.getAvailablePlaybackRates?.() || [0.5, 0.75, 1, 1.25, 1.5];
    let best = 1;
    let bestDiff = Infinity;
    for (const candidate of available) {
      const diff = Math.abs(candidate - rate);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = candidate;
      }
    }
    this.player.setPlaybackRate(best);
  }

  getCurrentTime(): number {
    const t = Number(this.player?.getCurrentTime?.() || 0);
    return Number.isFinite(t) ? t : 0;
  }

  getDuration(): number {
    const d = Number(this.player?.getDuration?.() || 0);
    return Number.isFinite(d) ? d : 0;
  }

  destroy(): void {
    this.attachToSlot(null);
    try {
      this.player?.destroy?.();
    } catch {
      /* ignore */
    }
    this.hostEl?.remove();
    this.hostEl = null;
    this.player = null;
    this.readyPromise = null;
  }
}
