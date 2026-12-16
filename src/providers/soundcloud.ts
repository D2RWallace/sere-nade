import { invoke } from "@tauri-apps/api/core";
import { formatTime, parseExternalTrackUrl } from "../types/music";
import type { Track } from "../types/music";
import { isTauriDesktopRuntime } from "./dspWebview";

export function normalizeSoundCloudArtwork(raw?: string | null): string | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const httpsUrl = trimmed.replace(/^http:\/\//i, "https://");
  if (httpsUrl.includes("/images/")) return httpsUrl;
  return httpsUrl.replace(/-(?:large|t200x200|t300x300|crop)\./i, "-t500x500.");
}

type SoundCloudOEmbedMeta = {
  title?: string;
  author_name?: string;
  thumbnail_url?: string;
  canonical_url?: string;
};

export async function fetchSoundCloudOEmbedTrack(url: string, slugId: string): Promise<Track> {
  try {
    let data: SoundCloudOEmbedMeta | null = null;

    if (isTauriDesktopRuntime()) {
      try {
        data = await invoke<SoundCloudOEmbedMeta | null>("fetch_soundcloud_metadata", { url });
      } catch {
        data = null;
      }
    }

    if (!data) {
      const response = await fetch(`https://soundcloud.com/oembed?format=json&url=${encodeURIComponent(url)}`);
      if (response.ok) {
        data = (await response.json()) as SoundCloudOEmbedMeta;
      }
    }

    if (data) {
      // SoundCloud oEmbed titles often follow "Track Title by Artist"
      const rawTitle = data.title || slugId;
      const author = data.author_name || slugId.split("/")[0] || "SoundCloud";
      const suffix = ` by ${author}`;
      const cleanTitle = rawTitle.endsWith(suffix) ? rawTitle.slice(0, -suffix.length) : rawTitle;
      const rawThumb = normalizeSoundCloudArtwork(data.thumbnail_url);
      return {
        id: `soundcloud:${slugId}`,
        source: "soundcloud",
        externalId: slugId,
        externalUrl: data.canonical_url || url,
        title: cleanTitle,
        artist: author,
        time: "0:00",
        fileName: `${slugId.replace(/\//g, "_")}.sc`,
        url: "",
        artwork: rawThumb,
        tagsRead: true,
      };
    }
  } catch {
    /* fallback below */
  }

  const [artistPart, titlePart] = slugId.split("/");
  return {
    id: `soundcloud:${slugId}`,
    source: "soundcloud",
    externalId: slugId,
    externalUrl: url,
    title: (titlePart || slugId).replace(/-/g, " "),
    artist: (artistPart || "SoundCloud").replace(/-/g, " "),
    time: "0:00",
    fileName: `${slugId.replace(/\//g, "_")}.sc`,
    url: "",
    tagsRead: true,
  };
}

type SoundCloudSearchItem = {
  title?: string;
  artist?: string;
  artworkUrl?: string;
  permalinkUrl?: string;
  artistUrl?: string;
  artistAvatarUrl?: string;
  durationMs?: number;
  playbackCount?: number;
  likesCount?: number;
  repostsCount?: number;
  createdAt?: string;
};

export type SoundCloudArtistSummary = {
  id: string;
  username: string;
  permalinkUrl: string;
  avatarUrl?: string;
  description?: string;
  city?: string;
  followersCount?: number;
  trackCount?: number;
  likesCount?: number;
};

export type SoundCloudRelease = {
  id: string;
  title: string;
  permalinkUrl: string;
  artworkUrl?: string;
  trackCount?: number;
  releaseType: string;
  publishedAt?: string;
};

export type SoundCloudArtistProfile = {
  artist: SoundCloudArtistSummary;
  tracks: Track[];
  releases: SoundCloudRelease[];
  nextOffset: number | null;
};

function mapSoundCloudItemToTrack(item: SoundCloudSearchItem): Track | null {
  const permalink = item.permalinkUrl?.trim() || "";
  const title = item.title?.trim() || "";
  if (!permalink || !title) return null;
  const parsed = parseExternalTrackUrl(permalink);
  const slugId = parsed?.source === "soundcloud" ? parsed.id : permalink;
  const durationSec =
    typeof item.durationMs === "number" && Number.isFinite(item.durationMs) && item.durationMs > 0
      ? Math.round(item.durationMs / 1000)
      : undefined;

  const plays =
    typeof item.playbackCount === "number" && Number.isFinite(item.playbackCount) ? item.playbackCount : undefined;
  const likes =
    typeof item.likesCount === "number" && Number.isFinite(item.likesCount) ? item.likesCount : undefined;
  const reposts =
    typeof item.repostsCount === "number" && Number.isFinite(item.repostsCount) ? item.repostsCount : undefined;
  const publishedAt = item.createdAt?.trim() || undefined;

  return {
    id: `soundcloud:${slugId}`,
    source: "soundcloud",
    externalId: slugId,
    externalUrl: permalink,
    artistUrl: item.artistUrl?.trim() || undefined,
    title,
    artist: item.artist?.trim() || "SoundCloud",
    time: durationSec ? formatTime(durationSec) : "0:00",
    durationSec,
    fileName: `${slugId.replace(/\//g, "_")}.sc`,
    url: "",
    artwork: normalizeSoundCloudArtwork(item.artworkUrl),
    stats:
      plays !== undefined || likes !== undefined || reposts !== undefined || publishedAt
        ? { plays, likes, reposts, publishedAt }
        : undefined,
    tagsRead: true,
  };
}

function mapSoundCloudItemsToTracks(items: unknown): Track[] {
  if (!Array.isArray(items)) return [];
  const tracks: Track[] = [];
  const seen = new Set<string>();
  for (const raw of items) {
    const track = mapSoundCloudItemToTrack((raw || {}) as SoundCloudSearchItem);
    if (!track) continue;
    const dedupeKey = track.externalId || track.id;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    tracks.push(track);
  }
  return tracks;
}

type RawSoundCloudUser = {
  id?: number | string;
  username?: string;
  permalinkUrl?: string;
  avatarUrl?: string;
  description?: string;
  city?: string;
  followersCount?: number;
  trackCount?: number;
  likesCount?: number;
};

function mapSoundCloudUser(raw: RawSoundCloudUser | null | undefined): SoundCloudArtistSummary | null {
  const permalinkUrl = raw?.permalinkUrl?.trim() || "";
  const username = raw?.username?.trim() || "";
  if (!permalinkUrl || !username) return null;
  const idStr = raw?.id !== undefined && raw?.id !== null ? String(raw.id) : permalinkUrl;
  return {
    id: idStr,
    username,
    permalinkUrl,
    avatarUrl: normalizeSoundCloudArtwork(raw?.avatarUrl),
    description: raw?.description?.trim() || undefined,
    city: raw?.city?.trim() || undefined,
    followersCount:
      typeof raw?.followersCount === "number" && Number.isFinite(raw.followersCount)
        ? raw.followersCount
        : undefined,
    trackCount:
      typeof raw?.trackCount === "number" && Number.isFinite(raw.trackCount)
        ? raw.trackCount
        : undefined,
    likesCount:
      typeof raw?.likesCount === "number" && Number.isFinite(raw.likesCount)
        ? raw.likesCount
        : undefined,
  };
}

export async function searchSoundCloudTracks(
  query: string,
  limit = 25,
  offset = 0
): Promise<Track[]> {
  const trimmed = query.trim();
  if (!trimmed || !isTauriDesktopRuntime()) return [];
  const items = await invoke<SoundCloudSearchItem[]>("search_soundcloud_tracks", {
    query: trimmed,
    limit,
    offset: Math.max(0, offset),
  });
  return mapSoundCloudItemsToTracks(items);
}

export async function searchSoundCloudUsers(
  query: string,
  limit = 12
): Promise<SoundCloudArtistSummary[]> {
  const trimmed = query.trim();
  if (!trimmed || !isTauriDesktopRuntime()) return [];
  const items = await invoke<RawSoundCloudUser[]>("search_soundcloud_users", {
    query: trimmed,
    limit,
  });
  if (!Array.isArray(items)) return [];
  const artists: SoundCloudArtistSummary[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const artist = mapSoundCloudUser(item);
    if (!artist || seen.has(artist.permalinkUrl)) continue;
    seen.add(artist.permalinkUrl);
    artists.push(artist);
  }
  return artists;
}

export async function fetchSoundCloudArtistProfile(
  profileUrl: string,
  limit = 30,
  offset = 0,
  sort: "latest" | "popular" = "latest",
  knownArtist?: SoundCloudArtistSummary,
): Promise<SoundCloudArtistProfile | null> {
  const trimmed = profileUrl.trim();
  if (!trimmed || !isTauriDesktopRuntime()) return null;
  const numericId = knownArtist?.id && /^\d+$/.test(knownArtist.id) ? Number(knownArtist.id) : undefined;
  const payload = await invoke<{
    user?: RawSoundCloudUser | null;
    tracks?: SoundCloudSearchItem[];
    releases?: Array<{
      id?: string;
      title?: string;
      permalinkUrl?: string;
      artworkUrl?: string;
      trackCount?: number;
      releaseType?: string;
      publishedAt?: string;
    }>;
    nextOffset?: number | null;
  }>("fetch_soundcloud_artist_profile", {
    profileUrl: trimmed,
    limit,
    offset: Math.max(0, offset),
    sort,
    userId: numericId ?? null,
  });
  const artist = mapSoundCloudUser(payload?.user) ?? knownArtist ?? null;
  if (!artist) return null;
  const releases: SoundCloudRelease[] = Array.isArray(payload?.releases)
    ? payload.releases
        .filter((r) => r?.permalinkUrl && r?.title)
        .map((r) => ({
          id: String(r.id || r.permalinkUrl),
          title: String(r.title).trim(),
          permalinkUrl: String(r.permalinkUrl).trim(),
          artworkUrl: normalizeSoundCloudArtwork(r.artworkUrl),
          trackCount: typeof r.trackCount === "number" ? r.trackCount : undefined,
          releaseType: String(r.releaseType || "playlist").toLowerCase(),
          publishedAt: r.publishedAt?.trim() || undefined,
        }))
    : [];
  return {
    artist,
    tracks: mapSoundCloudItemsToTracks(payload?.tracks),
    releases,
    nextOffset: typeof payload?.nextOffset === "number" ? payload.nextOffset : null,
  };
}

export async function importSoundCloudUserLibrary(username?: string): Promise<{
  displayName: string;
  likedTracks: Track[];
  playlists: Array<{ id: string; name: string; permalinkUrl: string; tracks: Track[] }>;
}> {
  const payload = await invoke<{
    displayName?: string;
    likedTracks?: SoundCloudSearchItem[];
    playlists?: Array<{
      id?: number | string;
      name?: string;
      permalinkUrl?: string;
      tracks?: SoundCloudSearchItem[];
    }>;
  }>("import_soundcloud_user_library", {
    username: username?.trim() ? username.trim() : null,
  });

  return {
    displayName: payload?.displayName || "SoundCloud",
    likedTracks: mapSoundCloudItemsToTracks(payload?.likedTracks),
    playlists: Array.isArray(payload?.playlists)
      ? payload.playlists
          .filter((pl) => pl?.name)
          .map((pl) => ({
            id: String(pl.id || pl.name),
            name: String(pl.name).trim(),
            permalinkUrl: String(pl.permalinkUrl || "").trim(),
            tracks: mapSoundCloudItemsToTracks(pl.tracks),
          }))
          .filter((pl) => pl.tracks.length > 0)
      : [],
  };
}

type SoundCloudCallbacks = {
  onDuration: (durationSec: number) => void;
  onMetadata?: (meta: { title?: string; artist?: string; artwork?: string; durationSec?: number }) => void;
  onPlayState: (isPlaying: boolean) => void;
  onEnded: () => void;
  onError: (message: string) => void;
};

let scApiPromise: Promise<void> | null = null;

function loadSoundCloudWidgetApi(): Promise<void> {
  if ((window as any).SC?.Widget) return Promise.resolve();
  if (scApiPromise) return scApiPromise;
  scApiPromise = new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://w.soundcloud.com/player/api.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Could not load SoundCloud Widget API."));
    document.head.appendChild(script);
  });
  return scApiPromise;
}

export class SoundCloudWidgetController {
  private iframe: HTMLIFrameElement | null = null;
  private widget: any = null;
  private currentTimeSec = 0;
  private durationSec = 0;
  private callbacks: SoundCloudCallbacks;

  constructor(callbacks: SoundCloudCallbacks) {
    this.callbacks = callbacks;
  }

  private syncMetadata(): void {
    this.widget?.getCurrentSound?.((sound: any) => {
      if (!sound) return;
      const rawArt = sound.artwork_url || sound.user?.avatar_url;
      const artwork =
        typeof rawArt === "string"
          ? rawArt.replace(/^http:\/\//i, "https://").replace("-large.", "-t500x500.")
          : undefined;
      const durationSec = Number.isFinite(Number(sound.duration)) ? Number(sound.duration) / 1000 : undefined;
      this.callbacks.onMetadata?.({
        title: sound.title ? String(sound.title) : undefined,
        artist: sound.user?.username ? String(sound.user.username) : undefined,
        artwork,
        durationSec,
      });
    });
  }

  private async ensureWidget(trackUrl: string): Promise<any> {
    await loadSoundCloudWidgetApi();
    const SC = (window as any).SC;
    if (!SC?.Widget) throw new Error("SoundCloud Widget API unavailable.");

    const widgetUrl = `https://w.soundcloud.com/player/?url=${encodeURIComponent(trackUrl)}&auto_play=true&visual=false`;
    if (!this.iframe) {
      const iframe = document.createElement("iframe");
      iframe.allow = "autoplay";
      iframe.style.cssText =
        "position:fixed;left:-9999px;top:-9999px;width:240px;height:120px;opacity:0;pointer-events:none;border:0;";
      iframe.src = widgetUrl;
      document.body.appendChild(iframe);
      this.iframe = iframe;

      const widget = SC.Widget(iframe);
      this.widget = widget;

      widget.bind(SC.Widget.Events.READY, () => {
        widget.getDuration((ms: number) => {
          const sec = (ms || 0) / 1000;
          if (sec > 0) {
            this.durationSec = sec;
            this.callbacks.onDuration(sec);
          }
        });
        this.syncMetadata();
        widget.play();
      });
      widget.bind(SC.Widget.Events.PLAY, () => {
        this.callbacks.onPlayState(true);
        widget.getDuration((ms: number) => {
          const sec = (ms || 0) / 1000;
          if (sec > 0) {
            this.durationSec = sec;
            this.callbacks.onDuration(sec);
          }
        });
        this.syncMetadata();
      });
      widget.bind(SC.Widget.Events.PAUSE, () => {
        this.callbacks.onPlayState(false);
      });
      widget.bind(SC.Widget.Events.FINISH, () => {
        this.callbacks.onEnded();
      });
      widget.bind(SC.Widget.Events.PLAY_PROGRESS, (event: { currentPosition?: number }) => {
        this.currentTimeSec = (event?.currentPosition || 0) / 1000;
      });
      widget.bind(SC.Widget.Events.ERROR, () => {
        this.callbacks.onError("Could not play this SoundCloud track.");
      });
      return widget;
    }

    this.currentTimeSec = 0;
    this.durationSec = 0;
    this.widget.load(trackUrl, {
      auto_play: true,
      callback: () => {
        this.widget?.getDuration?.((ms: number) => {
          const sec = (ms || 0) / 1000;
          if (sec > 0) {
            this.durationSec = sec;
            this.callbacks.onDuration(sec);
          }
        });
        this.syncMetadata();
      },
    });
    return this.widget;
  }

  async playUrl(permalinkUrl: string, volume: number, muted: boolean): Promise<void> {
    const widget = await this.ensureWidget(permalinkUrl);
    widget.setVolume?.(muted ? 0 : Math.round(Math.max(0, Math.min(1, volume)) * 100));
  }

  pause(): void {
    this.widget?.pause?.();
  }

  resume(): void {
    this.widget?.play?.();
  }

  seekTo(seconds: number): void {
    this.widget?.seekTo?.(Math.max(0, seconds * 1000));
  }

  setVolume(volume: number, muted: boolean): void {
    this.widget?.setVolume?.(muted ? 0 : Math.round(Math.max(0, Math.min(1, volume)) * 100));
  }

  getCurrentTime(): number {
    return this.currentTimeSec;
  }

  getDuration(): number {
    return this.durationSec;
  }

  destroy(): void {
    this.iframe?.remove();
    this.iframe = null;
    this.widget = null;
  }
}
