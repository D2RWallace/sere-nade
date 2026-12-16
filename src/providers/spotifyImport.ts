import type { Track } from "../types/music";

function formatDurationClock(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return "0:00";
  const rounded = Math.round(totalSeconds);
  const mins = Math.floor(rounded / 60);
  const secs = rounded % 60;
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export type SpotifyFileImportResult = {
  playlists: Array<{ name: string; tracks: Track[]; artwork?: string }>;
  likedTracks: Track[];
};

function fallbackTrackHash(seed: string): string {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `cat-${(hash >>> 0).toString(36)}`;
}

function spotifyIdFromUriOrUrl(raw: string | undefined, artist: string, title: string): string {
  const clean = (raw || "").trim();
  const uriMatch = clean.match(/^spotify:track:([a-zA-Z0-9]+)$/);
  if (uriMatch) return uriMatch[1];
  const urlMatch = clean.match(/open\.spotify\.com\/(?:intl-[a-z-]+\/)?track\/([a-zA-Z0-9]+)/i);
  if (urlMatch) return urlMatch[1];
  return fallbackTrackHash(`${artist.toLowerCase()}::${title.toLowerCase()}`);
}

export function parseCsvRows(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const firstLineEnd = clean.search(/\r?\n/);
  const headerLine = firstLineEnd === -1 ? clean : clean.slice(0, firstLineEnd);
  const commaCount = (headerLine.match(/,/g) || []).length;
  const semiCount = (headerLine.match(/;/g) || []).length;
  const delimiter = semiCount > commaCount ? ";" : ",";

  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i += 1) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(field.trim());
      field = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && clean[i + 1] === "\n") i += 1;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) rows.push(row);
  return rows;
}

function buildSpotifyTrackFromFields(params: {
  uriOrUrl?: string;
  title: string;
  artist?: string;
  album?: string;
  durationMs?: number;
  artwork?: string;
  trackNumber?: number;
  discNumber?: number;
}): Track | null {
  const title = params.title.trim();
  if (!title) return null;
  const artist = (params.artist || "Unknown artist").trim() || "Unknown artist";
  const id = spotifyIdFromUriOrUrl(params.uriOrUrl, artist, title);
  const isRealSpotifyId = !id.startsWith("cat-");
  const durSec =
    typeof params.durationMs === "number" && Number.isFinite(params.durationMs) && params.durationMs > 0
      ? Math.round(params.durationMs / 1000)
      : undefined;

  return {
    id: `spotify:${id}`,
    source: "spotify",
    externalId: id,
    uri: isRealSpotifyId ? `spotify:track:${id}` : undefined,
    externalUrl: isRealSpotifyId ? `https://open.spotify.com/track/${id}` : undefined,
    title,
    artist,
    album: params.album?.trim() || undefined,
    trackNumber: params.trackNumber,
    discNumber: params.discNumber,
    durationSec: durSec,
    time: durSec ? formatDurationClock(durSec) : "0:00",
    fileName: `${id}.spotify`,
    url: "",
    artwork: params.artwork?.trim() || undefined,
    tagsRead: true,
  };
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function parseCsvPlaylist(fileName: string, content: string): SpotifyFileImportResult {
  const rows = parseCsvRows(content);
  if (rows.length < 2) {
    throw new Error(`No tracks found inside “${fileName}”.`);
  }
  const headers = rows[0].map(normalizeHeader);
  const col = (...aliases: string[]) => {
    for (const alias of aliases) {
      const idx = headers.indexOf(alias);
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const titleCol = col("trackname", "title", "name", "song");
  const artistCol = col("artistnames", "artistname", "artists", "artist");
  const albumCol = col("albumname", "album");
  const uriCol = col("trackuri", "spotifyuri", "uri", "trackurl", "url");
  const durCol = col("durationms", "trackdurationms", "duration");
  const artCol = col("albumimageurl", "artworkurl", "imageurl", "coverurl");
  const trackNumCol = col("tracknumber");
  const discNumCol = col("discnumber");

  if (titleCol === -1) {
    throw new Error(`Could not find a “Track Name” column in “${fileName}”.`);
  }

  const tracks: Track[] = [];
  for (let r = 1; r < rows.length; r += 1) {
    const cells = rows[r];
    const title = cells[titleCol] || "";
    const artist = artistCol >= 0 ? cells[artistCol] : "";
    const album = albumCol >= 0 ? cells[albumCol] : undefined;
    const uriOrUrl = uriCol >= 0 ? cells[uriCol] : undefined;
    const durRaw = durCol >= 0 ? Number(cells[durCol]) : NaN;
    const durationMs =
      Number.isFinite(durRaw) && durRaw > 0
        ? headers[durCol] === "duration" && durRaw < 1800
          ? durRaw * 1000
          : durRaw
        : undefined;
    const artwork = artCol >= 0 ? cells[artCol] : undefined;
    const trackNumber = trackNumCol >= 0 ? Number(cells[trackNumCol]) : NaN;
    const discNumber = discNumCol >= 0 ? Number(cells[discNumCol]) : NaN;

    const mapped = buildSpotifyTrackFromFields({
      uriOrUrl,
      title,
      artist,
      album,
      durationMs,
      artwork,
      trackNumber: Number.isFinite(trackNumber) && trackNumber > 0 ? trackNumber : undefined,
      discNumber: Number.isFinite(discNumber) && discNumber > 0 ? discNumber : undefined,
    });
    if (mapped) tracks.push(mapped);
  }

  if (tracks.length === 0) {
    throw new Error(`No playable track rows found in “${fileName}”.`);
  }

  const baseName = fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Spotify Playlist";
  return {
    playlists: [{ name: baseName, tracks, artwork: tracks.find((t) => t.artwork)?.artwork }],
    likedTracks: [],
  };
}

function parseJsonExport(fileName: string, content: string): SpotifyFileImportResult {
  const data = JSON.parse(content) as any;
  const playlists: Array<{ name: string; tracks: Track[]; artwork?: string }> = [];
  const likedTracks: Track[] = [];

  // 1. Spotify Account Data Export: Playlist1.json ({ playlists: [...] })
  if (Array.isArray(data?.playlists)) {
    for (const pl of data.playlists) {
      const plName = String(pl?.name || "").trim();
      const rawItems = Array.isArray(pl?.items) ? pl.items : Array.isArray(pl?.tracks) ? pl.tracks : [];
      const mapped: Track[] = [];
      for (const entry of rawItems) {
        const inner = entry?.track ?? entry;
        if (!inner) continue;
        const track = buildSpotifyTrackFromFields({
          uriOrUrl: inner.trackUri || inner.uri,
          title: String(inner.trackName || inner.title || inner.name || ""),
          artist: String(inner.artistName || inner.artist || ""),
          album: inner.albumName || inner.album,
        });
        if (track) mapped.push(track);
      }
      if (plName && mapped.length > 0) {
        playlists.push({ name: plName, tracks: mapped });
      }
    }
  }

  // 2. Spotify Account Data Export: YourLibrary.json ({ tracks: [{ artist, album, track, uri }] })
  if (Array.isArray(data?.tracks)) {
    const looksLikeLibrary = data.tracks.some((item: any) => item?.track && item?.artist);
    if (looksLikeLibrary) {
      for (const item of data.tracks) {
        const track = buildSpotifyTrackFromFields({
          uriOrUrl: item.uri,
          title: String(item.track || item.trackName || ""),
          artist: String(item.artist || item.artistName || ""),
          album: item.album || item.albumName,
        });
        if (track) likedTracks.push(track);
      }
    } else if (playlists.length === 0) {
      const mapped = data.tracks
        .map((item: any) =>
          buildSpotifyTrackFromFields({
            uriOrUrl: item?.uri || item?.trackUri,
            title: String(item?.title || item?.name || item?.trackName || ""),
            artist: String(item?.artist || item?.artistName || ""),
            album: item?.album || item?.albumName,
            durationMs: Number(item?.durationMs || item?.duration_ms) || undefined,
            artwork: item?.artwork || item?.artworkUrl,
          }),
        )
        .filter((t: Track | null): t is Track => Boolean(t));
      if (mapped.length > 0) {
        const name = String(data?.name || fileName.replace(/\.[^.]+$/, "")).trim() || "Spotify Playlist";
        playlists.push({ name, tracks: mapped, artwork: mapped.find((t: Track) => t.artwork)?.artwork });
      }
    }
  }

  // 3. Flat JSON array of tracks
  if (Array.isArray(data) && playlists.length === 0 && likedTracks.length === 0) {
    const mapped = data
      .map((item: any) =>
        buildSpotifyTrackFromFields({
          uriOrUrl: item?.uri || item?.trackUri,
          title: String(item?.title || item?.name || item?.trackName || item?.track || ""),
          artist: String(item?.artist || item?.artistName || ""),
          album: item?.album || item?.albumName,
          durationMs: Number(item?.durationMs || item?.duration_ms) || undefined,
          artwork: item?.artwork || item?.artworkUrl,
        }),
      )
      .filter((t: Track | null): t is Track => Boolean(t));
    if (mapped.length > 0) {
      const name = fileName.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim() || "Spotify Import";
      playlists.push({ name, tracks: mapped, artwork: mapped.find((t) => t.artwork)?.artwork });
    }
  }

  if (playlists.length === 0 && likedTracks.length === 0) {
    throw new Error(`No Spotify tracks or playlists were recognized in “${fileName}”.`);
  }

  return { playlists, likedTracks };
}

export function parseSpotifyImportFile(fileName: string, content: string): SpotifyFileImportResult {
  const lower = fileName.toLowerCase();
  if (lower.endsWith(".json") || content.trimStart().startsWith("{") || content.trimStart().startsWith("[")) {
    return parseJsonExport(fileName, content);
  }
  return parseCsvPlaylist(fileName, content);
}
