import { invoke } from "@tauri-apps/api/core";
import { formatTime } from "../types/music";
import type { Track } from "../types/music";
import { isTauriDesktopRuntime } from "./dspWebview";

const SPOTIFY_CLIENT_ID_KEY = "untitled-spotify-client-id";
const SPOTIFY_SESSION_KEY = "untitled-spotify-session";
const SPOTIFY_PKCE_STATE_KEY = "untitled-spotify-pkce";
const SPOTIFY_PLAYBACK_MODE_KEY = "untitled-spotify-playback-mode";

export type SpotifyPlaybackMode = "dsp-match" | "sdk";

export function loadSpotifyPlaybackMode(): SpotifyPlaybackMode {
  try {
    return localStorage.getItem(SPOTIFY_PLAYBACK_MODE_KEY) === "sdk" ? "sdk" : "dsp-match";
  } catch {
    return "dsp-match";
  }
}

export function saveSpotifyPlaybackMode(mode: SpotifyPlaybackMode): void {
  try {
    localStorage.setItem(SPOTIFY_PLAYBACK_MODE_KEY, mode);
  } catch {
    /* ignore */
  }
}

export type SpotifySession = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  displayName?: string;
  product?: string;
};

export function loadSpotifyClientId(): string {
  try {
    return localStorage.getItem(SPOTIFY_CLIENT_ID_KEY) || "";
  } catch {
    return "";
  }
}

export function saveSpotifyClientId(clientId: string): void {
  try {
    const clean = clientId.trim();
    if (clean) localStorage.setItem(SPOTIFY_CLIENT_ID_KEY, clean);
    else localStorage.removeItem(SPOTIFY_CLIENT_ID_KEY);
  } catch {
    /* ignore */
  }
}

export function loadSpotifySession(): SpotifySession | null {
  try {
    const raw = localStorage.getItem(SPOTIFY_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SpotifySession;
    return parsed?.accessToken ? parsed : null;
  } catch {
    return null;
  }
}

export function saveSpotifySession(session: SpotifySession | null): void {
  try {
    if (session) localStorage.setItem(SPOTIFY_SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SPOTIFY_SESSION_KEY);
  } catch {
    /* ignore */
  }
}

export const SPOTIFY_LOOPBACK_REDIRECT_URI = "http://127.0.0.1:43821/callback";

export function getSpotifyRedirectUri(): string {
  if (isTauriDesktopRuntime()) {
    return SPOTIFY_LOOPBACK_REDIRECT_URI;
  }
  return `${window.location.origin}/`;
}

export async function connectSpotifyViaDesktopLoopback(clientId: string): Promise<SpotifySession | null> {
  const authUrl = await buildSpotifyAuthUrl(clientId);
  const res = await invoke<{ code?: string | null; state?: string | null; error?: string | null }>(
    "spotify_oauth_listen",
    { authUrl },
  );
  if (res.error) {
    throw new Error(`Spotify authorization cancelled or denied (${res.error}).`);
  }
  if (!res.code || !res.state) {
    throw new Error("Spotify did not return an authorization code.");
  }
  return completeSpotifyAuthFromCallback(res.code, res.state);
}

function base64UrlEncode(bytes: Uint8Array): string {
  let str = "";
  for (let i = 0; i < bytes.length; i += 1) {
    str += String.fromCharCode(bytes[i]);
  }
  return btoa(str).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function generateCodeVerifier(): string {
  const bytes = new Uint8Array(64);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function generateCodeChallenge(verifier: string): Promise<string> {
  const data = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return base64UrlEncode(new Uint8Array(digest));
}

export async function buildSpotifyAuthUrl(clientId: string): Promise<string> {
  const verifier = generateCodeVerifier();
  const challenge = await generateCodeChallenge(verifier);
  const state = base64UrlEncode(crypto.getRandomValues(new Uint8Array(16)));
  const redirectUri = getSpotifyRedirectUri();

  sessionStorage.setItem(
    SPOTIFY_PKCE_STATE_KEY,
    JSON.stringify({ verifier, state, clientId: clientId.trim(), redirectUri }),
  );

  const scopes = [
    "streaming",
    "user-read-email",
    "user-read-private",
    "user-library-read",
    "playlist-read-private",
    "playlist-read-collaborative",
    "user-modify-playback-state",
    "user-read-playback-state",
  ].join(" ");

  const params = new URLSearchParams({
    client_id: clientId.trim(),
    response_type: "code",
    redirect_uri: redirectUri,
    code_challenge_method: "S256",
    code_challenge: challenge,
    state,
    scope: scopes,
  });

  return `https://accounts.spotify.com/authorize?${params.toString()}`;
}

export async function completeSpotifyAuthFromCallback(
  code: string,
  state: string,
): Promise<SpotifySession | null> {
  const raw = sessionStorage.getItem(SPOTIFY_PKCE_STATE_KEY);
  if (!raw) return null;
  const saved = JSON.parse(raw) as { verifier: string; state: string; clientId: string; redirectUri: string };
  if (saved.state !== state) {
    throw new Error("Spotify OAuth state mismatch.");
  }
  sessionStorage.removeItem(SPOTIFY_PKCE_STATE_KEY);

  const body = new URLSearchParams({
    client_id: saved.clientId,
    grant_type: "authorization_code",
    code,
    redirect_uri: saved.redirectUri,
    code_verifier: saved.verifier,
  });

  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!response.ok) {
    throw new Error(`Spotify token exchange failed (${response.status}).`);
  }
  const data = (await response.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };
  const profile = await fetchSpotifyProfile(data.access_token).catch(() => null);
  const session: SpotifySession = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresAt: Date.now() + Math.max(60, data.expires_in - 60) * 1000,
    displayName: profile?.displayName,
    product: profile?.product,
  };
  saveSpotifySession(session);
  return session;
}

export async function getValidSpotifyToken(): Promise<string | null> {
  const session = loadSpotifySession();
  if (!session) return null;
  if (Date.now() < session.expiresAt) return session.accessToken;
  if (!session.refreshToken) {
    saveSpotifySession(null);
    return null;
  }
  const clientId = loadSpotifyClientId();
  if (!clientId) return null;

  const body = new URLSearchParams({
    client_id: clientId,
    grant_type: "refresh_token",
    refresh_token: session.refreshToken,
  });
  const response = await fetch("https://accounts.spotify.com/api/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body.toString(),
  });
  if (!response.ok) {
    saveSpotifySession(null);
    return null;
  }
  const data = (await response.json()) as {
    access_token: string;
    refresh_token?: string;
    expires_in: number;
  };
  const updated: SpotifySession = {
    ...session,
    accessToken: data.access_token,
    refreshToken: data.refresh_token ?? session.refreshToken,
    expiresAt: Date.now() + Math.max(60, data.expires_in - 60) * 1000,
  };
  saveSpotifySession(updated);
  return updated.accessToken;
}

export async function fetchSpotifyProfile(
  token: string,
): Promise<{ id: string; displayName: string; product: string }> {
  const response = await fetch("https://api.spotify.com/v1/me", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`Spotify profile error (${response.status})`);
  const data = (await response.json()) as { id: string; display_name?: string; product?: string };
  return {
    id: data.id,
    displayName: data.display_name || data.id,
    product: data.product || "free",
  };
}

function mapSpotifyTrackItem(item: any): Track | null {
  if (!item?.id || !item?.name) return null;
  const artists = Array.isArray(item.artists)
    ? item.artists.map((a: any) => a?.name).filter(Boolean).join(", ")
    : "Unknown artist";
  const images = item.album?.images;
  const artwork = Array.isArray(images) && images.length > 0 ? images[0]?.url : undefined;
  const durationSec = Number.isFinite(Number(item.duration_ms)) ? Number(item.duration_ms) / 1000 : 0;
  const popularity = Number.isFinite(Number(item.popularity)) ? Number(item.popularity) : undefined;
  const publishedAt = item.album?.release_date ? String(item.album.release_date) : undefined;
  return {
    id: `spotify:${item.id}`,
    source: "spotify",
    externalId: String(item.id),
    uri: String(item.uri || `spotify:track:${item.id}`),
    externalUrl: item.external_urls?.spotify || `https://open.spotify.com/track/${item.id}`,
    title: String(item.name),
    artist: artists || "Unknown artist",
    album: item.album?.name ? String(item.album.name) : undefined,
    trackNumber: Number.isFinite(Number(item.track_number)) ? Number(item.track_number) : undefined,
    discNumber: Number.isFinite(Number(item.disc_number)) ? Number(item.disc_number) : undefined,
    durationSec,
    time: formatTime(durationSec),
    fileName: `${item.id}.spotify`,
    url: "",
    artwork,
    stats:
      popularity !== undefined || publishedAt
        ? { popularity, publishedAt }
        : undefined,
    tagsRead: true,
  };
}

export async function searchSpotifyTracks(
  query: string,
  token: string,
  limit = 25,
  offset = 0
): Promise<Track[]> {
  const params = new URLSearchParams({
    q: query,
    type: "track",
    limit: String(limit),
    offset: String(Math.max(0, offset)),
  });
  const response = await fetch(`https://api.spotify.com/v1/search?${params.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`Spotify search failed (${response.status}).`);
  const data = (await response.json()) as { tracks?: { items?: any[] } };
  return (data.tracks?.items || []).map(mapSpotifyTrackItem).filter((t): t is Track => Boolean(t));
}

export async function fetchSpotifyTrackById(id: string, token: string): Promise<Track | null> {
  const response = await fetch(`https://api.spotify.com/v1/tracks/${encodeURIComponent(id)}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) return null;
  const item = await response.json();
  return mapSpotifyTrackItem(item);
}

export async function fetchSpotifySavedTracks(
  token: string,
  limit = 50,
  maxTracks = 2000,
): Promise<Track[]> {
  const collected: Track[] = [];
  let nextUrl: string | null = `https://api.spotify.com/v1/me/tracks?limit=${Math.min(50, Math.max(1, limit))}`;
  while (nextUrl && collected.length < maxTracks) {
    const response = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!response.ok) throw new Error(`Could not load Spotify liked songs (${response.status}).`);
    const data = (await response.json()) as { items?: Array<{ track?: any }>; next?: string | null };
    const page = (data.items || [])
      .map((entry) => mapSpotifyTrackItem(entry.track))
      .filter((t): t is Track => Boolean(t));
    collected.push(...page);
    nextUrl = data.next || null;
  }
  return collected.slice(0, maxTracks);
}

export async function fetchSpotifyPlaylists(
  token: string,
): Promise<Array<{ id: string; name: string; trackCount: number }>> {
  const response = await fetch("https://api.spotify.com/v1/me/playlists?limit=30", {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) throw new Error(`Could not load Spotify playlists (${response.status}).`);
  const data = (await response.json()) as { items?: any[] };
  return (data.items || [])
    .filter((item) => item?.id && item?.name)
    .map((item) => ({
      id: String(item.id),
      name: String(item.name),
      trackCount: Number(item.tracks?.total || 0),
    }));
}

export async function fetchSpotifyPlaylistTracks(
  token: string,
  playlistId: string,
  limit = 100,
  maxTracks = 500,
): Promise<Track[]> {
  const collected: Track[] = [];
  const pageLimit = Math.min(100, Math.max(1, limit));
  const encodedId = encodeURIComponent(playlistId);
  let nextUrl: string | null = `https://api.spotify.com/v1/playlists/${encodedId}/items?limit=${pageLimit}`;
  let triedLegacyTracksEndpoint = false;

  while (nextUrl && collected.length < maxTracks) {
    const response = await fetch(nextUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });

    if (!response.ok) {
      if ((response.status === 404 || response.status === 400) && !triedLegacyTracksEndpoint) {
        triedLegacyTracksEndpoint = true;
        nextUrl = `https://api.spotify.com/v1/playlists/${encodedId}/tracks?limit=${pageLimit}`;
        continue;
      }
      if (response.status === 403 && collected.length === 0) {
        const publicFallback = await fetchSpotifyPublicEntity(`https://open.spotify.com/playlist/${playlistId}`).catch(
          () => null,
        );
        if (publicFallback && publicFallback.tracks.length > 0) {
          return publicFallback.tracks.slice(0, maxTracks);
        }
      }
      throw new Error(`Could not load playlist tracks (${response.status}).`);
    }

    const data = (await response.json()) as {
      items?: Array<{ item?: any; track?: any }>;
      next?: string | null;
    };
    const pageTracks = (data.items || [])
      .map((entry) => mapSpotifyTrackItem(entry.item ?? entry.track))
      .filter((t): t is Track => Boolean(t));
    collected.push(...pageTracks);
    nextUrl = data.next || null;
  }

  return collected.slice(0, maxTracks);
}

export type SpotifyArtistRelease = {
  id: string;
  title: string;
  releaseType: "album" | "single" | "ep" | "compilation";
  artworkUrl?: string;
  releaseDate?: string;
  totalTracks?: number;
  externalUrl?: string;
};

export type SpotifyArtistDiscography = {
  artistName: string;
  imageUrl?: string;
  followers?: number;
  genres: string[];
  releases: SpotifyArtistRelease[];
  topTracks: Track[];
};

export async function fetchSpotifyArtistDiscography(
  artistName: string,
  token: string,
): Promise<SpotifyArtistDiscography | null> {
  const cleanName = artistName.trim();
  if (!cleanName || !token) return null;

  const searchParams = new URLSearchParams({
    q: cleanName,
    type: "artist",
    limit: "5",
  });
  const searchRes = await fetch(`https://api.spotify.com/v1/search?${searchParams.toString()}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!searchRes.ok) throw new Error(`Spotify artist search failed (${searchRes.status}).`);
  const searchJson = (await searchRes.json()) as { artists?: { items?: any[] } };
  const candidates = searchJson.artists?.items || [];
  if (candidates.length === 0) return null;

  const targetLower = cleanName.toLocaleLowerCase();
  const best =
    candidates.find((c) => String(c?.name || "").trim().toLocaleLowerCase() === targetLower) || candidates[0];
  if (!best?.id) return null;

  const artistId = encodeURIComponent(String(best.id));
  const [albumsRes, topRes] = await Promise.all([
    fetch(
      `https://api.spotify.com/v1/artists/${artistId}/albums?include_groups=album,single&limit=30`,
      { headers: { Authorization: `Bearer ${token}` } },
    ),
    fetch(`https://api.spotify.com/v1/artists/${artistId}/top-tracks?market=from_token`, {
      headers: { Authorization: `Bearer ${token}` },
    }),
  ]);

  const releases: SpotifyArtistRelease[] = [];
  if (albumsRes.ok) {
    const albumsJson = (await albumsRes.json()) as { items?: any[] };
    const seenTitle = new Set<string>();
    for (const item of albumsJson.items || []) {
      const title = String(item?.name || "").trim();
      if (!item?.id || !title) continue;
      const dedupeKey = `${item.album_group || item.album_type || ""}::${title.toLocaleLowerCase()}`;
      if (seenTitle.has(dedupeKey)) continue;
      seenTitle.add(dedupeKey);
      const groupRaw = String(item.album_group || item.album_type || "album").toLowerCase();
      const totalTracks = Number.isFinite(Number(item.total_tracks)) ? Number(item.total_tracks) : undefined;
      let releaseType: SpotifyArtistRelease["releaseType"] = "album";
      if (groupRaw === "compilation") releaseType = "compilation";
      else if (groupRaw === "single") releaseType = totalTracks && totalTracks >= 3 ? "ep" : "single";
      releases.push({
        id: String(item.id),
        title,
        releaseType,
        artworkUrl: Array.isArray(item.images) && item.images[0]?.url ? String(item.images[0].url) : undefined,
        releaseDate: item.release_date ? String(item.release_date) : undefined,
        totalTracks,
        externalUrl: item.external_urls?.spotify ? String(item.external_urls.spotify) : undefined,
      });
    }
  }

  let topTracks: Track[] = [];
  if (topRes.ok) {
    const topJson = (await topRes.json()) as { tracks?: any[] };
    topTracks = (topJson.tracks || []).map(mapSpotifyTrackItem).filter((t): t is Track => Boolean(t));
  }

  if (releases.length === 0 && topTracks.length === 0) {
    return null;
  }

  return {
    artistName: String(best.name || cleanName),
    imageUrl: Array.isArray(best.images) && best.images[0]?.url ? String(best.images[0].url) : undefined,
    followers: Number.isFinite(Number(best.followers?.total)) ? Number(best.followers.total) : undefined,
    genres: Array.isArray(best.genres) ? best.genres.slice(0, 4).map(String) : [],
    releases,
    topTracks,
  };
}

export async function fetchSpotifyAlbumTracks(
  albumId: string,
  albumTitle: string,
  albumArtwork: string | undefined,
  token: string,
): Promise<Track[]> {
  const response = await fetch(
    `https://api.spotify.com/v1/albums/${encodeURIComponent(albumId)}/tracks?limit=50`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!response.ok) throw new Error(`Could not load Spotify album tracks (${response.status}).`);
  const data = (await response.json()) as { items?: any[] };
  return (data.items || [])
    .map((item) =>
      mapSpotifyTrackItem({
        ...item,
        album: {
          name: albumTitle,
          images: albumArtwork ? [{ url: albumArtwork }] : [],
        },
      }),
    )
    .filter((t): t is Track => Boolean(t));
}

export type PublicSpotifyEntity = {
  kind: "track" | "album" | "playlist" | "artist";
  id: string;
  name: string;
  artwork?: string;
  expectedCount?: number;
  tracks: Track[];
};

type RawPublicSpotifyTrack = {
  id?: string;
  uri?: string;
  externalUrl?: string;
  title?: string;
  artist?: string;
  album?: string | null;
  artwork?: string | null;
  durationSec?: number;
  trackNumber?: number | null;
};

export async function fetchSpotifyPublicEntity(urlOrUri: string): Promise<PublicSpotifyEntity | null> {
  const clean = urlOrUri.trim();
  if (!clean || !isTauriDesktopRuntime()) return null;
  const raw = await invoke<{
    kind?: string;
    id?: string;
    name?: string;
    artwork?: string | null;
    expectedCount?: number | null;
    tracks?: RawPublicSpotifyTrack[];
  } | null>("fetch_spotify_public_entity", { url: clean });
  if (!raw?.kind || !raw?.id) return null;

  const fallbackArtwork = raw.artwork?.trim() || undefined;
  const trackFallbackArtwork = raw.kind === "playlist" ? undefined : fallbackArtwork;
  const tracks: Track[] = (raw.tracks || [])
    .filter((t) => t?.title)
    .map((t, idx) => {
      const id = String(t.id || `${raw.id}-${idx}`);
      const dur = typeof t.durationSec === "number" && Number.isFinite(t.durationSec) && t.durationSec > 0
        ? t.durationSec
        : undefined;
      return {
        id: `spotify:${id}`,
        source: "spotify" as const,
        externalId: id,
        uri: t.uri || `spotify:track:${id}`,
        externalUrl: t.externalUrl || `https://open.spotify.com/track/${id}`,
        title: String(t.title).trim(),
        artist: String(t.artist || "Spotify").trim(),
        album: t.album ? String(t.album) : undefined,
        trackNumber: typeof t.trackNumber === "number" ? t.trackNumber : undefined,
        durationSec: dur,
        time: dur ? formatTime(dur) : "0:00",
        fileName: `${id}.spotify`,
        url: "",
        artwork: t.artwork?.trim() || trackFallbackArtwork,
        tagsRead: true,
      };
    });

  return {
    kind: raw.kind as PublicSpotifyEntity["kind"],
    id: raw.id,
    name: raw.name?.trim() || "Spotify",
    artwork: fallbackArtwork || tracks.find((t) => t.artwork)?.artwork,
    expectedCount:
      typeof raw.expectedCount === "number" && Number.isFinite(raw.expectedCount) && raw.expectedCount > 0
        ? raw.expectedCount
        : undefined,
    tracks,
  };
}

export async function fetchSpotifyFullPlaylistViaWebview(
  urlOrUri: string,
  expectedCount?: number,
): Promise<PublicSpotifyEntity | null> {
  const clean = urlOrUri.trim();
  if (!clean || !isTauriDesktopRuntime()) return null;
  const raw = await invoke<{
    kind?: string;
    id?: string;
    name?: string;
    artwork?: string | null;
    expectedCount?: number | null;
    tracks?: RawPublicSpotifyTrack[];
  } | null>("scrape_spotify_playlist_webview", {
    url: clean,
    expectedCount: expectedCount ?? null,
  });
  if (!raw?.id || !Array.isArray(raw.tracks) || raw.tracks.length === 0) return null;

  const tracks: Track[] = raw.tracks
    .filter((t) => t?.title)
    .map((t, idx) => {
      const id = String(t.id || `${raw.id}-${idx}`);
      const dur =
        typeof t.durationSec === "number" && Number.isFinite(t.durationSec) && t.durationSec > 0
          ? t.durationSec
          : undefined;
      return {
        id: `spotify:${id}`,
        source: "spotify" as const,
        externalId: id,
        uri: t.uri || `spotify:track:${id}`,
        externalUrl: t.externalUrl || `https://open.spotify.com/track/${id}`,
        title: String(t.title).trim(),
        artist: String(t.artist || "Spotify").trim(),
        album: t.album ? String(t.album) : undefined,
        durationSec: dur,
        time: dur ? formatTime(dur) : "0:00",
        fileName: `${id}.spotify`,
        url: "",
        artwork: t.artwork?.trim() || undefined,
        tagsRead: true,
      };
    });

  return {
    kind: "playlist",
    id: raw.id,
    name: raw.name?.trim() || "Spotify Playlist",
    artwork: raw.artwork?.trim() || tracks.find((t) => t.artwork)?.artwork,
    expectedCount:
      typeof raw.expectedCount === "number" && Number.isFinite(raw.expectedCount) && raw.expectedCount > 0
        ? raw.expectedCount
        : expectedCount,
    tracks,
  };
}

type RawPublicCatalogTrack = {
  id?: string;
  title?: string;
  artist?: string;
  album?: string | null;
  artwork?: string | null;
  durationSec?: number;
  trackNumber?: number;
  externalUrl?: string;
};

function mapPublicCatalogTrack(item: RawPublicCatalogTrack): Track | null {
  const title = item.title?.trim();
  const id = item.id?.trim();
  if (!title || !id) return null;
  const dur = typeof item.durationSec === "number" && Number.isFinite(item.durationSec) && item.durationSec > 0
    ? item.durationSec
    : undefined;
  return {
    id: `spotify:${id}`,
    source: "spotify",
    externalId: id,
    uri: `spotify:track:${id}`,
    externalUrl: item.externalUrl?.trim() || undefined,
    title,
    artist: item.artist?.trim() || "Unknown artist",
    album: item.album?.trim() || undefined,
    trackNumber: typeof item.trackNumber === "number" ? item.trackNumber : undefined,
    durationSec: dur,
    time: dur ? formatTime(dur) : "0:00",
    fileName: `${id}.spotify`,
    url: "",
    artwork: item.artwork?.trim() || undefined,
    tagsRead: true,
  };
}

export async function searchSpotifyCatalogPublic(
  query: string,
  limit = 25,
  offset = 0,
): Promise<Track[]> {
  const clean = query.trim();
  if (!clean || !isTauriDesktopRuntime()) return [];
  const rows = await invoke<RawPublicCatalogTrack[]>("search_spotify_public_catalog", {
    query: clean,
    limit,
    offset: Math.max(0, offset),
  });
  if (!Array.isArray(rows)) return [];
  return rows.map(mapPublicCatalogTrack).filter((t): t is Track => Boolean(t));
}

export async function fetchPublicSpotifyArtistDiscography(
  artistName: string,
): Promise<SpotifyArtistDiscography | null> {
  const clean = artistName.trim();
  if (!clean || !isTauriDesktopRuntime()) return null;
  const raw = await invoke<{
    artistName?: string;
    imageUrl?: string | null;
    followers?: number | null;
    genres?: string[];
    releases?: SpotifyArtistRelease[];
    topTracks?: RawPublicCatalogTrack[];
  } | null>("fetch_public_artist_discography", { artist: clean });
  if (!raw?.artistName) return null;
  return {
    artistName: raw.artistName,
    imageUrl: raw.imageUrl || undefined,
    followers: typeof raw.followers === "number" ? raw.followers : undefined,
    genres: Array.isArray(raw.genres) ? raw.genres : [],
    releases: Array.isArray(raw.releases) ? raw.releases : [],
    topTracks: (raw.topTracks || []).map(mapPublicCatalogTrack).filter((t): t is Track => Boolean(t)),
  };
}

export async function fetchPublicSpotifyAlbumTracks(
  albumId: string,
  albumTitle: string,
  albumArtwork: string | undefined,
): Promise<Track[]> {
  if (!albumId.trim() || !isTauriDesktopRuntime()) return [];
  const rows = await invoke<RawPublicCatalogTrack[]>("fetch_public_album_tracks", {
    albumId,
    albumTitle,
    albumArtwork: albumArtwork || null,
  });
  if (!Array.isArray(rows)) return [];
  return rows.map(mapPublicCatalogTrack).filter((t): t is Track => Boolean(t));
}

export type DspMatchedStream = {
  provider: "youtube" | "soundcloud";
  externalId: string;
  url: string;
  matchedTitle?: string;
};

const dspMatchCache = new Map<string, DspMatchedStream>();

export async function resolveDspStreamForTrack(track: Track): Promise<DspMatchedStream | null> {
  if (!isTauriDesktopRuntime()) return null;
  const key = `${track.artist.trim().toLowerCase()}::${track.title.trim().toLowerCase()}`;
  const cached = dspMatchCache.get(key);
  if (cached) {
    return cached;
  }
  const match = await invoke<DspMatchedStream | null>("resolve_dsp_audio_stream", {
    artist: track.artist,
    title: track.title,
    durationSec: track.durationSec ? Math.round(track.durationSec) : null,
  });
  if (match?.url) {
    dspMatchCache.set(key, match);
    return match;
  }
  return null;
}

type SpotifyPlayerCallbacks = {
  onStateChange: (state: {
    positionSec: number;
    durationSec: number;
    isPlaying: boolean;
    ended: boolean;
  }) => void;
  onError: (message: string) => void;
};

let spotifySdkPromise: Promise<void> | null = null;

function loadSpotifySdk(): Promise<void> {
  if ((window as any).Spotify?.Player) return Promise.resolve();
  if (spotifySdkPromise) return spotifySdkPromise;
  spotifySdkPromise = new Promise<void>((resolve, reject) => {
    (window as any).onSpotifyWebPlaybackSDKReady = () => resolve();
    const script = document.createElement("script");
    script.src = "https://sdk.scdn.co/spotify-player.js";
    script.async = true;
    script.onerror = () => reject(new Error("Could not load Spotify Web Playback SDK."));
    document.head.appendChild(script);
  });
  return spotifySdkPromise;
}

export class SpotifyPlayerController {
  private player: any = null;
  private deviceId: string | null = null;
  private callbacks: SpotifyPlayerCallbacks;
  private lastPositionSec = 0;
  private lastDurationSec = 0;
  private wasPlaying = false;
  private lastTrackUri: string | null = null;

  constructor(callbacks: SpotifyPlayerCallbacks) {
    this.callbacks = callbacks;
  }

  private async ensureReady(volume: number): Promise<string> {
    if (this.deviceId && this.player) return this.deviceId;
    await loadSpotifySdk();
    const SpotifyCtor = (window as any).Spotify?.Player;
    if (!SpotifyCtor) throw new Error("Spotify Web Playback SDK unavailable.");

    return new Promise<string>((resolve, reject) => {
      const player = new SpotifyCtor({
        name: "Untitled",
        getOAuthToken: (cb: (token: string) => void) => {
          void getValidSpotifyToken().then((token) => {
            if (token) cb(token);
          });
        },
        volume,
      });

      player.addListener("ready", ({ device_id }: { device_id: string }) => {
        this.deviceId = device_id;
        resolve(device_id);
      });
      player.addListener("not_ready", () => {
        this.deviceId = null;
      });
      player.addListener("initialization_error", ({ message }: { message: string }) => {
        this.callbacks.onError(message);
        reject(new Error(message));
      });
      player.addListener("authentication_error", ({ message }: { message: string }) => {
        this.callbacks.onError(message);
        reject(new Error(message));
      });
      player.addListener("account_error", ({ message }: { message: string }) => {
        this.callbacks.onError(`Spotify Premium is required for in-app playback (${message}).`);
        reject(new Error(message));
      });
      player.addListener("player_state_changed", (state: any) => {
        if (!state) return;
        const pos = (state.position || 0) / 1000;
        const dur = (state.duration || 0) / 1000;
        const playing = !state.paused;
        const currentUri = state.track_window?.current_track?.uri || null;
        const ended =
          Boolean(this.wasPlaying && state.paused && pos === 0 && currentUri === this.lastTrackUri && this.lastPositionSec > 1);
        this.lastPositionSec = pos;
        this.lastDurationSec = dur;
        this.wasPlaying = playing;
        this.lastTrackUri = currentUri;
        this.callbacks.onStateChange({ positionSec: pos, durationSec: dur, isPlaying: playing, ended });
      });

      this.player = player;
      void player.connect().then((ok: boolean) => {
        if (!ok) reject(new Error("Could not connect Spotify player."));
      });
    });
  }

  async playUri(uri: string, volume: number): Promise<void> {
    const token = await getValidSpotifyToken();
    if (!token) throw new Error("Connect Spotify in Settings first.");
    const deviceId = await this.ensureReady(volume);
    const response = await fetch(
      `https://api.spotify.com/v1/me/player/play?device_id=${encodeURIComponent(deviceId)}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ uris: [uri] }),
      },
    );
    if (!response.ok) {
      throw new Error(`Spotify playback failed (${response.status}). Spotify Premium is required.`);
    }
  }

  async pause(): Promise<void> {
    await this.player?.pause?.().catch(() => undefined);
  }

  async resume(): Promise<void> {
    await this.player?.resume?.().catch(() => undefined);
  }

  async seek(seconds: number): Promise<void> {
    await this.player?.seek?.(Math.max(0, Math.round(seconds * 1000))).catch(() => undefined);
  }

  async setVolume(volume: number): Promise<void> {
    await this.player?.setVolume?.(Math.max(0, Math.min(1, volume))).catch(() => undefined);
  }

  async getCurrentTime(): Promise<number> {
    try {
      const state = await this.player?.getCurrentState?.();
      if (state) {
        this.lastPositionSec = (state.position || 0) / 1000;
      }
    } catch {
      /* ignore */
    }
    return this.lastPositionSec;
  }

  getDuration(): number {
    return this.lastDurationSec;
  }

  destroy(): void {
    try {
      this.player?.disconnect?.();
    } catch {
      /* ignore */
    }
    this.player = null;
    this.deviceId = null;
  }
}
