import type { InputHTMLAttributes } from "react";

export type TrackSource = "local" | "spotify" | "youtube" | "soundcloud" | "apple";
export type PlayerMode = "library" | "coverflow" | "lyrics" | "visualizer" | "settings" | "reactions";
export type LibraryView = "discover" | "search" | "library" | "recent" | "favourites" | "playlists" | "platforms";
export type ListeningHistoryEntry = {
  key: string;
  playedAt: number;
  playCount: number;
};
export type LyricLine = { time: number; text: string };
export type SavedPlaylist = {
  name: string;
  trackKeys: string[];
  source?: TrackSource;
  sourceUrl?: string;
  artwork?: string;
};
export type TrackMenuState = { x: number; y: number; index: number } | null;

export type TrackStats = {
  plays?: number;
  likes?: number;
  reposts?: number;
  popularity?: number;
  publishedAt?: string;
};

export type Track = {
  id: string;
  source: TrackSource;
  title: string;
  artist: string;
  album?: string;
  trackNumber?: number;
  discNumber?: number;
  time: string;
  durationSec?: number;
  fileName: string;
  file?: File;
  url: string;
  externalId?: string;
  uri?: string;
  externalUrl?: string;
  artistUrl?: string;
  stats?: TrackStats;
  artwork?: string;
  artworkKey?: string;
  ephemeral?: boolean;
  tagsRead?: boolean;
  lyrics?: LyricLine[];
  lyricsSynced?: boolean;
  lyricsSource?: string;
  lyricsNote?: string;
  lyricsLookup?: "searching" | "done" | "error";
};

export type PlaybackClock = {
  getTime: () => number;
  subscribe: (listener: (time: number) => void) => () => void;
};

export type ShuffleQueue = { order: number[]; pos: number };
export const EMPTY_QUEUE: ShuffleQueue = { order: [], pos: 0 };

export type Crossfade = {
  from: HTMLAudioElement;
  to: HTMLAudioElement;
  toDeck: 0 | 1;
  toIndex: number;
  phase: "loading" | "fading";
  seconds: number;
  startedAt: number;
  timer: number;
};

export type NextStep = { index: number; commit: () => void };

export type AudioPreset =
  | "Original"
  | "Slowed"
  | "Slowed + Reverb"
  | "Nightcore"
  | "Dreamy"
  | "Echo"
  | "Lo-Fi"
  | "8D Club";

export type VisualizerStyle =
  | "Spectrum Bars"
  | "Waveform"
  | "Music Universe"
  | "Chrome Orbit"
  | "Trippy"
  | "Circular Pulse"
  | "Album Visualizer"
  | "Particle Flow"
  | "Frequency Tunnel"
  | "Liquid Motion";

export type GeniusArtistBio = {
  description?: string | null;
  alternate_names?: string[] | null;
  source?: string | null;
};

export type ExternalTrackLink = {
  source: Exclude<TrackSource, "local">;
  id: string;
  url: string;
};

export const folderPickerProps = {
  webkitdirectory: "",
  directory: "",
} as InputHTMLAttributes<HTMLInputElement>;

export function trackKey(
  track: Pick<Track, "artist" | "album" | "title" | "fileName"> & Partial<Pick<Track, "source" | "externalId" | "uri">>,
): string {
  if (track.source && track.source !== "local") {
    return `${track.source}::${track.externalId || track.uri || track.title}::${track.artist}`.toLocaleLowerCase();
  }
  return `${track.artist}::${track.album || ""}::${track.title}::${track.fileName}`.toLocaleLowerCase();
}

export function sameAlbum(a?: Pick<Track, "album" | "artist">, b?: Pick<Track, "album" | "artist">): boolean {
  const clean = (value?: string) => (value || "").trim().toLocaleLowerCase();
  return Boolean(clean(a?.album)) && clean(a?.album) === clean(b?.album) && clean(a?.artist) === clean(b?.artist);
}

export function readTagNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) return Math.floor(value);
  if (typeof value !== "string") return undefined;
  const match = value.match(/\d+/);
  if (!match) return undefined;
  const number = Number(match[0]);
  return Number.isFinite(number) && number > 0 ? number : undefined;
}

export function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const minutes = Math.floor(seconds / 60);
  const remaining = Math.floor(seconds % 60);
  return `${minutes}:${String(remaining).padStart(2, "0")}`;
}

export function makeShuffleOrder(count: number, first?: number, avoidFirst?: number): number[] {
  const rest = Array.from({ length: count }, (_, i) => i).filter((i) => i !== first);
  for (let i = rest.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  if (first !== undefined) return [first, ...rest];
  if (rest.length > 1 && rest[0] === avoidFirst) [rest[0], rest[1]] = [rest[1], rest[0]];
  return rest;
}

export function artworkKey(data: ArrayLike<number>): string {
  const step = Math.max(1, Math.floor(data.length / 256));
  let hash = 0;
  for (let i = 0; i < data.length; i += step) hash = (hash * 31 + data[i]) | 0;
  return `${data.length}:${hash}`;
}

export function imageMime(format?: string, data?: ArrayLike<number>): string {
  const f = String(format || "")
    .trim()
    .toLowerCase();
  if (f && f !== "undefined" && f !== "null") {
    if (f.startsWith("image/")) return f;
    return f === "jpg" ? "image/jpeg" : `image/${f}`;
  }
  if (data && data.length >= 12) {
    if (data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47) return "image/png";
    if (data[0] === 0x47 && data[1] === 0x49 && data[2] === 0x46) return "image/gif";
    if (data[0] === 0x52 && data[1] === 0x49 && data[8] === 0x57 && data[9] === 0x45) return "image/webp";
  }
  return "image/jpeg";
}

export function extractTagText(raw: unknown): string | undefined {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    return trimmed || undefined;
  }
  if (raw && typeof raw === "object") {
    const record = raw as Record<string, unknown>;
    if (typeof record.data === "string") {
      const trimmed = record.data.trim();
      return trimmed || undefined;
    }
    if (typeof record.text === "string") {
      const trimmed = record.text.trim();
      return trimmed || undefined;
    }
  }
  return undefined;
}

export function extractEmbeddedPicture(
  tags: Record<string, any>,
): { data: ArrayLike<number>; format?: string } | null {
  const candidates: unknown[] = [tags.picture, tags.APIC, tags.covr];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const item = Array.isArray(candidate) ? candidate[0] : candidate;
    if (item && typeof item === "object") {
      const rec = item as Record<string, any>;
      const rawData = rec.data?.data ?? rec.data;
      if (rawData && typeof rawData.length === "number" && rawData.length > 0) {
        return { data: rawData as ArrayLike<number>, format: rec.format ?? rec.data?.format };
      }
    }
  }
  return null;
}

export function guessLocalTrackFromPath(
  relativePath: string,
  fileName: string,
): { title: string; artist: string; album: string; trackNumber?: number } {
  const stem = fileName.replace(/\.[^/.]+$/, "").trim();
  let trackNumber: number | undefined;
  let cleanStem = stem;
  const numMatch = cleanStem.match(/^(\d{1,3})\s*(?:\.\s*|\s+-\s+)(.+)$/);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (Number.isFinite(n) && n > 0) {
      trackNumber = n;
      cleanStem = numMatch[2].trim();
    }
  }

  let parsedArtist = "";
  let parsedTitle = cleanStem || stem || fileName;
  const dashIdx = cleanStem.indexOf(" - ");
  if (dashIdx > 0 && dashIdx < cleanStem.length - 3) {
    parsedArtist = cleanStem.slice(0, dashIdx).trim();
    parsedTitle = cleanStem.slice(dashIdx + 3).trim() || parsedTitle;
  }

  const folders = relativePath.split(/[\\/]/).filter(Boolean);
  const folderArtist = folders.length >= 4 ? folders[folders.length - 3] : "";
  const album = folders.length >= 3 ? folders[folders.length - 2] : "";

  return {
    title: parsedTitle,
    artist: parsedArtist || folderArtist || "Unknown artist",
    album,
    trackNumber,
  };
}

export function normaliseCollectionName(value?: string): string {
  return (value || "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
}

const PROTECTED_COMMA_RE = /,\s+(?:The\s+Creator|Jr\.?|Sr\.?|II|III|IV|Inc\.?|LLC)(?=\s*$|\s*[,/;])/gi;
const PROTECTED_SLASH_RE = /\b(AC\/DC|M\/A\/R\/R\/S|N\/A)\b/gi;
const ARTIST_CHANNEL_NOISE_RE = /\s*-\s*Topic$/i;
const ARTIST_VEVO_NOISE_RE = /(?:\s+|(?<=[\p{L}\p{N}]))VEVO$/u;
const PAREN_FEAT_RE = /[[(]\s*(?:feat\.?|ft\.?|featuring)\s+([^\]()]+)[\])]/gi;

export function cleanArtistToken(raw?: string): string {
  return (raw || "")
    .trim()
    .replace(ARTIST_CHANNEL_NOISE_RE, "")
    .replace(ARTIST_VEVO_NOISE_RE, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Splits multi-artist ID3/streaming strings (`A/B`, `A, B`, `A; B`, `A feat. B`) while preserving bands like `AC/DC`, `Tyler, The Creator`, and `Angus & Julia Stone`. */
export function splitArtists(raw?: string): string[] {
  const cleaned = cleanArtistToken(raw);
  if (!cleaned) return [];

  const commaTokens: string[] = [];
  const slashTokens: string[] = [];
  let prepared = cleaned
    .replace(PAREN_FEAT_RE, "; $1")
    .replace(PROTECTED_COMMA_RE, (match) => {
      const idx = commaTokens.push(match) - 1;
      return `\u0001C${idx}\u0001`;
    })
    .replace(PROTECTED_SLASH_RE, (match) => {
      const idx = slashTokens.push(match) - 1;
      return `\u0001S${idx}\u0001`;
    });

  const parts = prepared.split(/\s*[/;]\s*|,\s+|\s+(?:feat\.?|ft\.?|featuring)\s+/i);
  const seen = new Set<string>();
  const result: string[] = [];

  for (const part of parts) {
    const restored = cleanArtistToken(
      part
        .replace(/\u0001C(\d+)\u0001/g, (_, idx) => commaTokens[Number(idx)] || "")
        .replace(/\u0001S(\d+)\u0001/g, (_, idx) => slashTokens[Number(idx)] || ""),
    ).replace(/^[\s"'([{]+|[\s"')\]}]+$/g, "");
    const norm = normaliseCollectionName(restored);
    if (!restored || !norm || seen.has(norm)) continue;
    seen.add(norm);
    result.push(restored);
  }

  return result.length > 0 ? result : [cleaned];
}

export function primaryArtistName(raw?: string): string {
  return splitArtists(raw)[0] || cleanArtistToken(raw) || "Unknown artist";
}

const TITLE_UNRELEASED_PREFIX_RE = /^(?:\[\s*unreleased\s*\]|\(\s*unreleased\s*\)|unreleased\s*:?)\s+/i;
const NON_ARTIST_PREFIX_RE =
  /^(?:official|unreleased|remix|slowed|reverb|nightcore|sped\s*up|extended|bonus|intro|outro|interlude|skit|freestyle|live|acoustic|instrumental|clean|explicit|demo|leak|snippet|exclusive|archive|pt\.?\s*\d+|part\s*\d+|vol\.?\s*\d+|chapter\s*\d+|episode\s*\d+|track\s*\d+|disc\s*\d+|prod\.?\b)/i;
const TITLE_VERSION_SUFFIX_RE =
  /^(?:remix|edit|version|acoustic|live|instrumental|slowed|reverb|nightcore|sped\s*up|extended|clean|explicit|demo|vip|flip|pt\.?\s*\d+|part\s*\d+|remaster(?:ed)?|radio\s+edit)(?:\b|\s|\(|\[|$)/i;
const UPLOADER_CHANNEL_RE =
  /(?:radio|audios?|archive|leaks?|exclusives?|unreleased|promo|channel|uploads?|records?|sounds?|mixes|edits?|reupload|\btv\b|\bfm\b|slowed|reverb|beats|podcast|anonymous_music|^\s*dj\b|~|\$|💫|💔|🎵|🎶|🔥)/i;

export function extractArtistsFromTitle(title?: string): { artists: string[]; cleanTitle: string } | null {
  const stripped = (title || "").trim().replace(TITLE_UNRELEASED_PREFIX_RE, "").trim();
  const dashMatch = stripped.match(/^(.{2,65}?)\s+[-–—:]\s+(.+)$/);
  if (!dashMatch) return null;

  const rawPrefix = dashMatch[1].trim();
  const restTitle = dashMatch[2].trim();
  if (!rawPrefix || !restTitle) return null;
  if (/^\d+$/.test(rawPrefix) || NON_ARTIST_PREFIX_RE.test(rawPrefix) || TITLE_VERSION_SUFFIX_RE.test(restTitle)) {
    return null;
  }

  const artists = splitArtists(rawPrefix.replace(/\s+\+\s+/g, ", "));
  if (artists.length === 0 || artists.length > 4) return null;
  if (artists.some((name) => name.split(/\s+/).length > 5)) return null;
  return { artists, cleanTitle: restTitle };
}

export function buildKnownArtistSet(tracks: Array<Pick<Track, "source" | "artist" | "title">>): Set<string> {
  const known = new Set<string>();
  for (const track of tracks) {
    if (track.source === "local") {
      for (const name of splitArtists(track.artist)) {
        const norm = normaliseCollectionName(name);
        if (norm && norm !== "unknown artist") known.add(norm);
      }
      continue;
    }
    const raw = (track.artist || "").trim();
    if (!raw || UPLOADER_CHANNEL_RE.test(raw) || !/[\p{L}\p{N}]/u.test(raw)) continue;
    if (extractArtistsFromTitle(track.title)) continue;
    for (const name of splitArtists(raw)) {
      const norm = normaliseCollectionName(name);
      if (norm && norm !== "unknown artist") known.add(norm);
    }
  }
  return known;
}

/** Resolves effective artist names for a track, re-attributing SoundCloud/YouTube `"Original Artist - Title"` re-uploads/remixes to the original artist. */
export function resolveTrackArtists(
  track: Pick<Track, "source" | "artist" | "title">,
  knownArtists?: ReadonlySet<string>,
): string[] {
  const base = splitArtists(track.artist);
  const rawArtist = (track.artist || "").trim();
  const isStreaming = track.source === "soundcloud" || track.source === "youtube";
  const isMissingArtist = !rawArtist || normaliseCollectionName(rawArtist) === "unknown artist";

  if (isStreaming || isMissingArtist) {
    const parsed = extractArtistsFromTitle(track.title);
    if (parsed) {
      const matchesKnown = knownArtists ? parsed.artists.some((name) => knownArtists.has(normaliseCollectionName(name))) : false;
      const looksLikeUploader =
        isMissingArtist || UPLOADER_CHANNEL_RE.test(rawArtist) || !/[\p{L}\p{N}]/u.test(rawArtist);
      const uploaderDiffers =
        isStreaming &&
        rawArtist.length > 0 &&
        !parsed.artists.some((name) => normaliseCollectionName(name) === normaliseCollectionName(rawArtist));
      if (matchesKnown || looksLikeUploader || uploaderDiffers) {
        return parsed.artists;
      }
    }
  }

  return base.length > 0 ? base : rawArtist ? [rawArtist] : [];
}

/** Normalises incoming streaming track metadata so SoundCloud/YouTube re-uploads save under the original artist rather than the channel/uploader name. */
export function normalizeTrackForLibrary(track: Track, knownArtists?: ReadonlySet<string>): Track {
  if (track.source !== "soundcloud" && track.source !== "youtube") return track;
  const resolved = resolveTrackArtists(track, knownArtists);
  if (resolved.length === 0) return track;

  const parsed = extractArtistsFromTitle(track.title);
  const rawNorm = normaliseCollectionName(track.artist);
  const resolvedJoined = resolved.join(", ");
  const resolvedFirstNorm = normaliseCollectionName(resolved[0]);

  if (!parsed || (resolvedFirstNorm === rawNorm && !TITLE_UNRELEASED_PREFIX_RE.test(track.title))) {
    return resolvedJoined !== track.artist ? { ...track, artist: resolvedJoined } : track;
  }

  return {
    ...track,
    artist: resolvedJoined,
    title: parsed.cleanTitle || track.title,
  };
}

const SOURCE_DUPLICATE_PRIORITY: Record<TrackSource, number> = {
  local: 5,
  soundcloud: 4,
  apple: 3,
  spotify: 2,
  youtube: 1,
};

const TITLE_NOISE_BODY =
  "(?:official(?:\\s+(?:music|lyric|audio))?\\s*(?:video|audio)?|lyric\\s*video|lyrics?|audio\\s*only|music\\s*video|visualizer|explicit|clean|unreleased|leak(?:ed)?|snippet|exclusive|archive|hq|hd|4k|dir\\.?\\s+[^)\\]]*|shot\\s*by\\s+[^)\\]]*|(?:prod\\.?(?:\\s*by)?|produced\\s*by|p\\.?)\\s+[^)\\]]*|[^)\\]]*\\b(?:exclusive|reupload|leaks?)\\b[^)\\]]*|(?:feat\\.?|ft\\.?|featuring|with)\\s+[^)\\]]*)";

const TITLE_NOISE_RE = new RegExp(`\\s*(?:\\(\\s*${TITLE_NOISE_BODY}\\s*\\)|\\[\\s*${TITLE_NOISE_BODY}\\s*\\])`, "gi");

const TRAILING_PROD_OR_FEAT_RE =
  /\s+(?:prod\.?\s*(?:by)?|produced\s+by|feat\.?|ft\.?|featuring)\s+.+$/i;

export function trackFingerprint(
  track: Pick<Track, "title" | "artist"> & { source?: TrackSource },
  knownArtists?: ReadonlySet<string>,
): string {
  const effectiveArtist =
    track.source !== undefined
      ? resolveTrackArtists({ source: track.source, artist: track.artist, title: track.title }, knownArtists)[0] ||
        track.artist
      : primaryArtistName(track.artist);

  const cleanArtist = primaryArtistName(effectiveArtist)
    .split(/\s*(?:,|&|\bwith\b)\s*/i)[0]
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLocaleLowerCase();

  const parsedTitle = extractArtistsFromTitle(track.title);
  const rawTitle = parsedTitle ? parsedTitle.cleanTitle : track.title || "";

  let cleanTitle = rawTitle
    .replace(TITLE_UNRELEASED_PREFIX_RE, "")
    .replace(TITLE_NOISE_RE, "")
    .replace(TRAILING_PROD_OR_FEAT_RE, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .toLocaleLowerCase();

  if (cleanArtist && cleanTitle.startsWith(`${cleanArtist} `) && cleanTitle.length > cleanArtist.length + 1) {
    cleanTitle = cleanTitle.slice(cleanArtist.length + 1).trim();
  }
  return `${cleanArtist}::${cleanTitle}`;
}

export function dedupeIndexedTracks<
  T extends {
    track: Pick<Track, "title" | "artist" | "source" | "artwork">;
    key: string;
  },
>(rows: T[], likedKeys?: Set<string>, knownArtists?: ReadonlySet<string>): { rows: T[]; hiddenCount: number } {
  const resolvedKnown = knownArtists ?? buildKnownArtistSet(rows.map((r) => r.track));
  const bestIndexByPrint = new Map<string, { pos: number; score: number }>();

  rows.forEach((row, pos) => {
    const print = trackFingerprint(row.track, resolvedKnown);
    if (print === "::") return;
    const score =
      (SOURCE_DUPLICATE_PRIORITY[row.track.source] ?? 0) * 10 +
      (likedKeys?.has(row.key) ? 5 : 0) +
      (row.track.artwork ? 2 : 0);
    const prev = bestIndexByPrint.get(print);
    if (!prev || score > prev.score) {
      bestIndexByPrint.set(print, { pos, score });
    }
  });

  const keepPositions = new Set<number>();
  bestIndexByPrint.forEach(({ pos }) => keepPositions.add(pos));

  const deduped = rows.filter((row, pos) => {
    const print = trackFingerprint(row.track, resolvedKnown);
    return print === "::" || keepPositions.has(pos);
  });

  return {
    rows: deduped,
    hiddenCount: Math.max(0, rows.length - deduped.length),
  };
}

export function sortAlbumTracks<
  T extends {
    track: Pick<Track, "discNumber" | "trackNumber" | "fileName">;
    index: number;
  },
>(items: T[]): T[] {
  return [...items].sort((a, b) => {
    const discA = a.track.discNumber ?? 1;
    const discB = b.track.discNumber ?? 1;
    if (discA !== discB) return discA - discB;
    const trackA = a.track.trackNumber;
    const trackB = b.track.trackNumber;
    if (trackA !== undefined && trackB !== undefined && trackA !== trackB) return trackA - trackB;
    if (trackA !== undefined && trackB === undefined) return -1;
    if (trackA === undefined && trackB !== undefined) return 1;
    const fileOrder = a.track.fileName.localeCompare(b.track.fileName, undefined, {
      numeric: true,
      sensitivity: "base",
    });
    return fileOrder || a.index - b.index;
  });
}

export function parseExternalTrackUrl(rawUrl: string): ExternalTrackLink | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Support Spotify URIs directly (e.g. spotify:track:4uLU6hMCjMI75M1A2tKUQC)
  const spotifyUriMatch = trimmed.match(/^spotify:track:([a-zA-Z0-9]+)$/);
  if (spotifyUriMatch) {
    return {
      source: "spotify",
      id: spotifyUriMatch[1],
      url: `https://open.spotify.com/track/${spotifyUriMatch[1]}`,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  const host = parsed.hostname.toLowerCase();

  // YouTube / YouTube Music
  if (host === "youtu.be") {
    const id = parsed.pathname.split("/").filter(Boolean)[0];
    if (id) return { source: "youtube", id, url: `https://www.youtube.com/watch?v=${id}` };
  }
  if (host.endsWith("youtube.com")) {
    const v = parsed.searchParams.get("v");
    if (v) return { source: "youtube", id: v, url: `https://www.youtube.com/watch?v=${v}` };
    const shortsMatch = parsed.pathname.match(/^\/(?:shorts|embed)\/([a-zA-Z0-9_-]+)/);
    if (shortsMatch) {
      return { source: "youtube", id: shortsMatch[1], url: `https://www.youtube.com/watch?v=${shortsMatch[1]}` };
    }
  }

  // Spotify web URL
  if (host === "open.spotify.com") {
    const trackMatch = parsed.pathname.match(/\/track\/([a-zA-Z0-9]+)/);
    if (trackMatch) {
      return { source: "spotify", id: trackMatch[1], url: `https://open.spotify.com/track/${trackMatch[1]}` };
    }
  }

  // SoundCloud web URL
  if (host === "soundcloud.com" || host === "www.soundcloud.com" || host === "m.soundcloud.com") {
    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length >= 2) {
      const cleanUrl = `https://soundcloud.com/${segments[0]}/${segments[1]}`;
      return { source: "soundcloud", id: `${segments[0]}/${segments[1]}`, url: cleanUrl };
    }
  }

  // Apple Music web URL
  if (host === "music.apple.com" || host === "itunes.apple.com") {
    const songParam = parsed.searchParams.get("i");
    if (songParam) {
      return { source: "apple", id: songParam, url: trimmed };
    }
    const idMatch = parsed.pathname.match(/\/(?:song|album)\/[^/]+\/(\d+)/i);
    if (idMatch) {
      return { source: "apple", id: idMatch[1], url: trimmed };
    }
  }

  return null;
}

export function sourceLabel(source: TrackSource): string {
  switch (source) {
    case "spotify":
      return "SPOTIFY";
    case "youtube":
      return "YT MUSIC";
    case "soundcloud":
      return "SOUNDCLOUD";
    case "apple":
      return "APPLE MUSIC";
    default:
      return "LOCAL";
  }
}
