import { useEffect, useMemo, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import {
  buildKnownArtistSet,
  normaliseCollectionName,
  normalizeTrackForLibrary,
  resolveTrackArtists,
  trackFingerprint,
} from "../types/music";
import type { SavedPlaylist, Track, TrackSource } from "../types/music";
import { isTauriDesktopRuntime } from "../providers/dspWebview";
import { importExternalPlaylistByUrl } from "../providers/playlistImport";
import {
  fetchSoundCloudArtistProfile,
  searchSoundCloudUsers,
  type SoundCloudArtistProfile,
  type SoundCloudArtistSummary,
  type SoundCloudRelease,
} from "../providers/soundcloud";
import {
  fetchPublicSpotifyAlbumTracks,
  fetchPublicSpotifyArtistDiscography,
  fetchSpotifyAlbumTracks,
  fetchSpotifyArtistDiscography,
  getValidSpotifyToken,
  type SpotifyArtistDiscography,
  type SpotifyArtistRelease,
} from "../providers/spotify";
import { searchYouTubeTracks } from "../providers/youtube";
import { SourceLogo } from "./Icon";
import { TrackRow } from "./TrackRow";

type AlbumGroup = {
  album: string;
  artist: string;
  artwork?: string;
  trackCount?: number;
};

type ReleaseCategory = "all" | "album" | "ep" | "single" | "playlist";

type SelectedReleaseDetail = {
  title: string;
  subtitle: string;
  artwork?: string;
  tracks: Track[];
  numbered: boolean;
};

type CachedArtistDiscography = {
  scCandidates?: SoundCloudArtistSummary[];
  scProfiles?: Map<string, SoundCloudArtistProfile>;
  scError?: string;
  spDiscog?: SpotifyArtistDiscography | null;
  spError?: string;
  ytTracks?: Track[];
  ytError?: string;
};

const artistDiscogCache = new Map<string, CachedArtistDiscography>();
const inflightScDiscog = new Map<string, Promise<void>>();
const inflightSpDiscog = new Map<string, Promise<void>>();
const inflightYtDiscog = new Map<string, Promise<void>>();

function getOrCreateArtistCache(artistKey: string): CachedArtistDiscography {
  let entry = artistDiscogCache.get(artistKey);
  if (!entry) {
    entry = { scProfiles: new Map() };
    artistDiscogCache.set(artistKey, entry);
  } else if (!entry.scProfiles) {
    entry.scProfiles = new Map();
  }
  return entry;
}

function formatCompact(value?: number): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(Math.round(value));
}

function classifyLibraryRelease(albumName: string, count: number): "album" | "ep" | "single" {
  const lower = albumName.toLocaleLowerCase();
  if (/\bep\b|\(ep\)|\[ep\]/i.test(lower)) return "ep";
  if (count >= 7) return "album";
  if (count >= 2) return "ep";
  return "single";
}

function ReleaseCategoryPills({
  value,
  counts,
  onChange,
}: {
  value: ReleaseCategory;
  counts: { album: number; ep: number; single: number; playlist: number };
  onChange: (next: ReleaseCategory) => void;
}) {
  const total = counts.album + counts.ep + counts.single + counts.playlist;
  if (total === 0) return null;
  const tabs: Array<[ReleaseCategory, string, number]> = [
    ["all", "All Releases", total],
    ["album", "Albums", counts.album],
    ["ep", "EPs", counts.ep],
    ["single", "Singles", counts.single],
    ["playlist", "Playlists", counts.playlist],
  ];

  return (
    <div className="sc-artist-sort-pills" role="group" aria-label="Filter releases">
      {tabs
        .filter(([id, , count]) => id === "all" || count > 0)
        .map(([id, label, count]) => (
          <button
            key={id}
            type="button"
            className={value === id ? "is-active" : ""}
            onClick={() => onChange(id)}
          >
            {label} ({count})
          </button>
        ))}
    </div>
  );
}

export function ArtistDiscographySection({
  artist,
  localTracks,
  artistTracks,
  artistAlbums,
  savedPlaylists,
  tracksByKey,
  currentTrack,
  isPlaying,
  spotifyConnected,
  youtubeApiKey,
  onSelectLocalRow,
  onContextMenu,
  onContextMenuExternalTrack,
  onOpenAlbum,
  onOpenPlaylist,
  onPlayExternalCollection,
  onAddExternalTrackToLibrary,
  onSaveExternalTracks,
  onQueueExternalTrack,
  onOpenSettings,
}: {
  artist: string;
  localTracks: Track[];
  artistTracks: Array<{ track: Track; index: number }>;
  artistAlbums: AlbumGroup[];
  savedPlaylists: SavedPlaylist[];
  tracksByKey: Map<string, { track: Track; index: number }>;
  currentTrack: number | null;
  isPlaying: boolean;
  spotifyConnected: boolean;
  youtubeApiKey: string;
  onSelectLocalRow: (index: number) => void;
  onContextMenu: (event: ReactMouseEvent<HTMLElement>, index: number) => void;
  onContextMenuExternalTrack?: (event: ReactMouseEvent<HTMLElement>, track: Track) => void;
  onOpenAlbum: (album: string, artistName: string) => void;
  onOpenPlaylist: (playlistName: string) => void;
  onPlayExternalCollection: (tracks: Track[], startIndex?: number, shuffle?: boolean) => void;
  onAddExternalTrackToLibrary: (track: Track) => void;
  onSaveExternalTracks: (tracks: Track[]) => void;
  onQueueExternalTrack: (track: Track) => void;
  onOpenSettings: () => void;
}) {
  const [platform, setPlatform] = useState<TrackSource>("local");
  const [releaseFilter, setReleaseFilter] = useState<ReleaseCategory>("all");
  const [showProfilePicker, setShowProfilePicker] = useState(false);
  const [addedKeys, setAddedKeys] = useState<Set<string>>(() => new Set());
  const [queuedTrackIds, setQueuedTrackIds] = useState<Set<string>>(() => new Set());

  // SoundCloud state
  const [scCandidates, setScCandidates] = useState<SoundCloudArtistSummary[]>([]);
  const [scProfile, setScProfile] = useState<SoundCloudArtistProfile | null>(null);
  const [scSort, setScSort] = useState<"popular" | "latest">("popular");
  const [scLoading, setScLoading] = useState(false);
  const [scLoadingMore, setScLoadingMore] = useState(false);
  const [scError, setScError] = useState<string | null>(null);

  // Spotify state
  const [spDiscog, setSpDiscog] = useState<SpotifyArtistDiscography | null>(null);
  const [spLoading, setSpLoading] = useState(false);
  const [spError, setSpError] = useState<string | null>(null);

  // YouTube state
  const [ytTracks, setYtTracks] = useState<Track[]>([]);
  const [ytLoading, setYtLoading] = useState(false);
  const [ytError, setYtError] = useState<string | null>(null);

  // Expanded album/release tracklist
  const [openRelease, setOpenRelease] = useState<SelectedReleaseDetail | null>(null);
  const [releaseLoading, setReleaseLoading] = useState(false);

  const savedLibraryTracks = useMemo(() => localTracks.filter((t) => !t.ephemeral), [localTracks]);
  const knownArtists = useMemo(() => buildKnownArtistSet(savedLibraryTracks), [savedLibraryTracks]);
  const libraryFingerprints = useMemo(() => {
    const ids = new Set<string>();
    const prints = new Set<string>();
    for (const t of savedLibraryTracks) {
      ids.add(t.id);
      const fp = trackFingerprint(t, knownArtists);
      if (fp !== "::") prints.add(fp);
    }
    return { ids, prints };
  }, [savedLibraryTracks, knownArtists]);

  function isSaved(track: Track): boolean {
    if (libraryFingerprints.ids.has(track.id) || addedKeys.has(track.id)) return true;
    const fp = trackFingerprint(normalizeTrackForLibrary(track, knownArtists), knownArtists);
    return fp !== "::" && (libraryFingerprints.prints.has(fp) || addedKeys.has(fp));
  }

  function markSaved(items: Track[]) {
    setAddedKeys((prev) => {
      const next = new Set(prev);
      for (const item of items) {
        next.add(item.id);
        const fp = trackFingerprint(normalizeTrackForLibrary(item, knownArtists), knownArtists);
        if (fp !== "::") next.add(fp);
      }
      return next;
    });
  }

  const artistKey = normaliseCollectionName(artist);

  function loadSoundCloudInitial(sortMode: "popular" | "latest"): Promise<void> {
    if (!isTauriDesktopRuntime()) return Promise.resolve();
    const cache = getOrCreateArtistCache(artistKey);
    const cachedKey = `default::${sortMode}`;
    if (cache.scProfiles?.has(cachedKey) || cache.scError) return Promise.resolve();

    const inflightKey = `${artistKey}::sc::${sortMode}`;
    const existing = inflightScDiscog.get(inflightKey);
    if (existing) return existing;

    const promise = (async () => {
      try {
        const users = cache.scCandidates ?? (await searchSoundCloudUsers(artist, 5));
        cache.scCandidates = users;
        if (users.length === 0) {
          cache.scError = `No SoundCloud artist profile matched “${artist}”.`;
          return;
        }
        const best = users.find((u) => normaliseCollectionName(u.username) === artistKey) || users[0];
        const profile = await fetchSoundCloudArtistProfile(best.permalinkUrl, 25, 0, sortMode, best);
        if (profile) {
          cache.scProfiles?.set(cachedKey, profile);
          cache.scProfiles?.set(`${best.permalinkUrl}::${sortMode}`, profile);
        } else {
          cache.scError = `Could not load SoundCloud profile for “${artist}”.`;
        }
      } catch (err) {
        cache.scError = err instanceof Error ? err.message : "Could not load SoundCloud discography.";
      } finally {
        inflightScDiscog.delete(inflightKey);
      }
    })();

    inflightScDiscog.set(inflightKey, promise);
    return promise;
  }

  function loadSpotifyInitial(): Promise<void> {
    if (!spotifyConnected && !isTauriDesktopRuntime()) return Promise.resolve();
    const cache = getOrCreateArtistCache(artistKey);
    if (cache.spDiscog !== undefined || cache.spError) return Promise.resolve();

    const existing = inflightSpDiscog.get(artistKey);
    if (existing) return existing;

    const promise = (async () => {
      try {
        const token = spotifyConnected ? await getValidSpotifyToken().catch(() => null) : null;
        let res = token
          ? await fetchSpotifyArtistDiscography(artist, token).catch(() => null)
          : null;
        if (!res || (res.releases.length === 0 && res.topTracks.length === 0)) {
          res = await fetchPublicSpotifyArtistDiscography(artist);
        }
        if (!res) {
          cache.spError = `No official releases found for “${artist}”.`;
        } else {
          cache.spDiscog = res;
        }
      } catch (err) {
        cache.spError = err instanceof Error ? err.message : "Could not load Spotify discography.";
      } finally {
        inflightSpDiscog.delete(artistKey);
      }
    })();

    inflightSpDiscog.set(artistKey, promise);
    return promise;
  }

  function loadYouTubeInitial(): Promise<void> {
    if (!youtubeApiKey.trim()) return Promise.resolve();
    const cache = getOrCreateArtistCache(artistKey);
    if (cache.ytTracks !== undefined || cache.ytError) return Promise.resolve();

    const existing = inflightYtDiscog.get(artistKey);
    if (existing) return existing;

    const promise = (async () => {
      try {
        cache.ytTracks = await searchYouTubeTracks(artist, youtubeApiKey, 20);
      } catch (err) {
        cache.ytError = err instanceof Error ? err.message : "Could not load YouTube releases.";
      } finally {
        inflightYtDiscog.delete(artistKey);
      }
    })();

    inflightYtDiscog.set(artistKey, promise);
    return promise;
  }

  // Hydrate from cache & pre-warm SoundCloud/Spotify cleanly
  useEffect(() => {
    const cache = artistDiscogCache.get(artistKey);
    setScCandidates(cache?.scCandidates ?? []);
    setScProfile(cache?.scProfiles?.get(`default::${scSort}`) ?? null);
    setScError(cache?.scError ?? null);
    setSpDiscog(cache?.spDiscog ?? null);
    setSpError(cache?.spError ?? null);
    setYtTracks(cache?.ytTracks ?? []);
    setYtError(cache?.ytError ?? null);
    setOpenRelease(null);
    setReleaseFilter("all");
    setShowProfilePicker(false);
    setPlatform("local");

    const warmTimer = window.setTimeout(() => {
      if (isTauriDesktopRuntime()) {
        void loadSoundCloudInitial("popular");
        void loadSpotifyInitial();
      } else if (spotifyConnected) {
        void loadSpotifyInitial();
      }
    }, 140);
    return () => window.clearTimeout(warmTimer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [artistKey, spotifyConnected]);

  useEffect(() => {
    if (platform !== "soundcloud" || !isTauriDesktopRuntime()) return;
    const cache = getOrCreateArtistCache(artistKey);
    const cached = cache.scProfiles?.get(`default::${scSort}`);
    if (cached) {
      setScCandidates(cache.scCandidates ?? []);
      setScProfile(cached);
      setScError(null);
      return;
    }
    if (cache.scError) {
      setScError(cache.scError);
      return;
    }
    let cancelled = false;
    setScLoading(true);
    void loadSoundCloudInitial(scSort).then(() => {
      if (cancelled) return;
      const latest = getOrCreateArtistCache(artistKey);
      setScCandidates(latest.scCandidates ?? []);
      setScProfile(latest.scProfiles?.get(`default::${scSort}`) ?? null);
      setScError(latest.scError ?? null);
      setScLoading(false);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platform, artistKey, scSort]);

  useEffect(() => {
    if (platform !== "spotify" || (!spotifyConnected && !isTauriDesktopRuntime())) return;
    const cache = getOrCreateArtistCache(artistKey);
    if (cache.spDiscog) {
      setSpDiscog(cache.spDiscog);
      setSpError(null);
      return;
    }
    if (cache.spError) {
      setSpError(cache.spError);
      return;
    }
    let cancelled = false;
    setSpLoading(true);
    void loadSpotifyInitial().then(() => {
      if (cancelled) return;
      const latest = getOrCreateArtistCache(artistKey);
      setSpDiscog(latest.spDiscog ?? null);
      setSpError(latest.spError ?? null);
      setSpLoading(false);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platform, artistKey, spotifyConnected]);

  useEffect(() => {
    if (platform !== "youtube" || !youtubeApiKey.trim()) return;
    const cache = getOrCreateArtistCache(artistKey);
    if (cache.ytTracks) {
      setYtTracks(cache.ytTracks);
      setYtError(null);
      return;
    }
    if (cache.ytError) {
      setYtError(cache.ytError);
      return;
    }
    let cancelled = false;
    setYtLoading(true);
    void loadYouTubeInitial().then(() => {
      if (cancelled) return;
      const latest = getOrCreateArtistCache(artistKey);
      setYtTracks(latest.ytTracks ?? []);
      setYtError(latest.ytError ?? null);
      setYtLoading(false);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [platform, artistKey, youtubeApiKey]);

  async function selectSoundCloudProfile(profileUrl: string, sort = scSort) {
    setOpenRelease(null);
    setShowProfilePicker(false);
    const cache = getOrCreateArtistCache(artistKey);
    const cacheKey = `${profileUrl}::${sort}`;
    const hit = cache.scProfiles?.get(cacheKey);
    if (hit) {
      setScProfile(hit);
      setScError(null);
      return;
    }
    setScLoading(true);
    setScError(null);
    try {
      const candidate = scCandidates.find((c) => c.permalinkUrl === profileUrl);
      const next = await fetchSoundCloudArtistProfile(profileUrl, 25, 0, sort, candidate);
      if (next) cache.scProfiles?.set(cacheKey, next);
      setScProfile(next);
    } catch (err) {
      setScError(err instanceof Error ? err.message : "Could not load SoundCloud profile.");
    } finally {
      setScLoading(false);
    }
  }

  async function loadMoreSoundCloudTracks() {
    if (!scProfile || scProfile.nextOffset === null || scLoadingMore) return;
    setScLoadingMore(true);
    try {
      const nextPage = await fetchSoundCloudArtistProfile(
        scProfile.artist.permalinkUrl,
        25,
        scProfile.nextOffset,
        scSort,
        scProfile.artist,
      );
      if (nextPage) {
        const seen = new Set(scProfile.tracks.map((t) => t.id));
        setScProfile({
          ...scProfile,
          tracks: [...scProfile.tracks, ...nextPage.tracks.filter((t) => !seen.has(t.id))],
          nextOffset: nextPage.nextOffset,
        });
      }
    } finally {
      setScLoadingMore(false);
    }
  }

  async function handleOpenSpotifyRelease(release: SpotifyArtistRelease) {
    setReleaseLoading(true);
    setSpError(null);
    try {
      let tracks: Track[] = [];
      if (release.id.startsWith("dz-")) {
        tracks = await fetchPublicSpotifyAlbumTracks(release.id, release.title, release.artworkUrl);
      } else {
        const token = await getValidSpotifyToken().catch(() => null);
        tracks = token
          ? await fetchSpotifyAlbumTracks(release.id, release.title, release.artworkUrl, token).catch(() => [])
          : [];
        if (tracks.length === 0) {
          tracks = await fetchPublicSpotifyAlbumTracks(release.id, release.title, release.artworkUrl);
        }
      }
      const year = release.releaseDate?.slice(0, 4);
      setOpenRelease({
        title: release.title,
        subtitle: `${release.releaseType.toUpperCase()}${year ? ` · ${year}` : ""} · ${tracks.length} tracks`,
        artwork: release.artworkUrl,
        tracks,
        numbered: release.releaseType !== "single" && tracks.length > 1,
      });
    } catch (err) {
      setSpError(err instanceof Error ? err.message : "Could not load Spotify release.");
    } finally {
      setReleaseLoading(false);
    }
  }

  async function handleOpenSoundCloudRelease(release: SoundCloudRelease) {
    setReleaseLoading(true);
    setScError(null);
    try {
      const imported = await importExternalPlaylistByUrl(release.permalinkUrl);
      const year = release.publishedAt?.slice(0, 4);
      setOpenRelease({
        title: release.title,
        subtitle: `${release.releaseType.toUpperCase()}${year ? ` · ${year}` : ""} · ${imported.tracks.length} tracks`,
        artwork: release.artworkUrl || imported.artwork,
        tracks: imported.tracks,
        numbered: release.releaseType === "album" || release.releaseType === "ep",
      });
    } catch (err) {
      setScError(err instanceof Error ? err.message : "Could not load SoundCloud release tracks.");
    } finally {
      setReleaseLoading(false);
    }
  }

  // Classify Library albums into Albums / EPs / Singles + find matching saved Playlists featuring this artist
  const { localCategorizedReleases, localArtistPlaylists, localCounts } = useMemo(() => {
    const albumTrackCounts = new Map<string, number>();
    for (const { track } of artistTracks) {
      const albumNorm = normaliseCollectionName(track.album);
      if (albumNorm) albumTrackCounts.set(albumNorm, (albumTrackCounts.get(albumNorm) || 0) + 1);
    }

    const categorized = artistAlbums.map((item) => {
      const count = item.trackCount ?? albumTrackCounts.get(normaliseCollectionName(item.album)) ?? 1;
      const type = classifyLibraryRelease(item.album, count);
      return { ...item, count, type };
    });

    const matchedPlaylists = savedPlaylists
      .map((pl) => {
        let matchCount = 0;
        let fallbackArt: string | undefined;
        for (const key of pl.trackKeys) {
          const t = tracksByKey.get(key)?.track;
          if (!t) continue;
          if (!fallbackArt && t.artwork) fallbackArt = t.artwork;
          if (resolveTrackArtists(t, knownArtists).some((a) => normaliseCollectionName(a) === artistKey)) {
            matchCount += 1;
          }
        }
        const nameMatches = normaliseCollectionName(pl.name).includes(artistKey);
        if (!nameMatches && matchCount === 0) return null;
        return {
          playlist: pl,
          matchCount,
          artwork: pl.artwork || fallbackArt,
        };
      })
      .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry));

    const counts = {
      album: categorized.filter((r) => r.type === "album").length,
      ep: categorized.filter((r) => r.type === "ep").length,
      single: categorized.filter((r) => r.type === "single").length,
      playlist: matchedPlaylists.length,
    };

    return { localCategorizedReleases: categorized, localArtistPlaylists: matchedPlaylists, localCounts: counts };
  }, [artistAlbums, artistTracks, savedPlaylists, tracksByKey, knownArtists, artistKey]);

  // Organize SoundCloud releases cleanly into Albums / EPs / Singles / Playlists
  const { scCounts, filteredScReleases } = useMemo(() => {
    const all = scProfile?.releases || [];
    const normType = (t: string): "album" | "ep" | "single" | "playlist" => {
      const low = t.toLowerCase();
      if (low === "album" || low === "compilation") return "album";
      if (low === "ep") return "ep";
      if (low === "single") return "single";
      return "playlist";
    };
    const counts = { album: 0, ep: 0, single: 0, playlist: 0 };
    const orderRank = { album: 0, ep: 1, single: 2, playlist: 3 };
    const normalized = all
      .map((r) => ({ ...r, category: normType(r.releaseType) }))
      .sort((a, b) => orderRank[a.category] - orderRank[b.category]);
    for (const r of normalized) counts[r.category] += 1;
    const filtered = releaseFilter === "all" ? normalized : normalized.filter((r) => r.category === releaseFilter);
    return { scCounts: counts, filteredScReleases: filtered };
  }, [scProfile, releaseFilter]);

  const { spCounts, filteredSpReleases } = useMemo(() => {
    const all = spDiscog?.releases || [];
    const counts = { album: 0, ep: 0, single: 0, playlist: 0 };
    for (const r of all) {
      if (r.releaseType === "album" || r.releaseType === "compilation") counts.album += 1;
      else if (r.releaseType === "ep") counts.ep += 1;
      else counts.single += 1;
    }
    const filtered =
      releaseFilter === "all"
        ? all
        : all.filter((r) =>
            releaseFilter === "album" ? r.releaseType === "album" || r.releaseType === "compilation" : r.releaseType === releaseFilter,
          );
    return { spCounts: counts, filteredSpReleases: filtered };
  }, [spDiscog, releaseFilter]);

  const savedYtForArtist = useMemo(
    () => artistTracks.filter(({ track }) => track.source === "youtube").map(({ track }) => track),
    [artistTracks],
  );

  function renderExternalTrackRows(tracks: Track[], numbered = false) {
    return (
      <div className="discog-track-list">
        {tracks.map((track, idx) => {
          const saved = isSaved(track);
          const plays = formatCompact(track.stats?.plays);
          const likes = formatCompact(track.stats?.likes);
          const pop = track.stats?.popularity;
          return (
            <div
              key={track.id}
              className="discog-track-row"
              onContextMenu={(event) => onContextMenuExternalTrack?.(event, track)}
            >
              {numbered && <span className="sc-profile-track-num">{String(idx + 1).padStart(2, "0")}</span>}
              <button
                type="button"
                className="discog-track-playhit"
                onClick={() => onPlayExternalCollection(tracks, idx, false)}
                title={`Play ${track.title}`}
              >
                <div
                  className="discog-track-art"
                  style={{ backgroundImage: track.artwork ? `url(${track.artwork})` : undefined }}
                >
                  {!track.artwork && "♫"}
                  <span className="discog-track-art-play">▶</span>
                </div>
                <div className="discog-track-copy">
                  <strong>{track.title}</strong>
                  <span>
                    {track.artist}
                    {track.album ? ` · ${track.album}` : ""}
                  </span>
                </div>
              </button>
              {(plays || likes || typeof pop === "number") && (
                <span className="search-stat-pills">
                  {plays && <span className="search-stat-pill">▶ {plays}</span>}
                  {likes && <span className="search-stat-pill is-likes">♥ {likes}</span>}
                  {typeof pop === "number" && <span className="search-stat-pill is-pop">★ {pop}</span>}
                </span>
              )}
              <span className="discog-track-time">{track.time}</span>
              <div className="discog-track-actions">
                <button
                  type="button"
                  className={queuedTrackIds.has(track.id) ? "is-saved" : ""}
                  onClick={() => {
                    onQueueExternalTrack(track);
                    setQueuedTrackIds((prev) => new Set(prev).add(track.id));
                    window.setTimeout(() => {
                      setQueuedTrackIds((prev) => {
                        const next = new Set(prev);
                        next.delete(track.id);
                        return next;
                      });
                    }, 1600);
                  }}
                  title="Add to queue"
                >
                  {queuedTrackIds.has(track.id) ? "Queued ✓" : "+ Queue"}
                </button>
                <button
                  type="button"
                  className={saved ? "is-saved" : ""}
                  onClick={() => {
                    onAddExternalTrackToLibrary(track);
                    markSaved([track]);
                  }}
                >
                  {saved ? "Saved ✓" : "+ Library"}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <section className="discog-section">
      <div className="discog-header">
        <div className="discog-platform-tabs" role="tablist" aria-label="Artist discography platforms">
          {(
            [
              ["local", "In Library"],
              ["soundcloud", "SoundCloud"],
              ["spotify", "Spotify"],
              ["youtube", "YouTube"],
            ] as Array<[TrackSource, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={platform === id}
              className={`discog-platform-tab is-${id}${platform === id ? " is-active" : ""}`}
              onClick={() => {
                setOpenRelease(null);
                setReleaseFilter("all");
                setShowProfilePicker(false);
                setPlatform(id);
              }}
            >
              <SourceLogo source={id} size={14} />
              <span>{label}</span>
              {id === "local" && <small>{artistTracks.length}</small>}
            </button>
          ))}
        </div>

        {platform === "soundcloud" && scCandidates.length > 1 && scProfile && (
          <div className="discog-profile-switcher">
            <button
              type="button"
              className="discog-profile-switch-btn"
              onClick={() => setShowProfilePicker((v) => !v)}
            >
              Profile: <strong>{scProfile.artist.username}</strong>
              {formatCompact(scProfile.artist.followersCount)
                ? ` (${formatCompact(scProfile.artist.followersCount)})`
                : ""}
              <span>▾</span>
            </button>
            {showProfilePicker && (
              <div className="discog-profile-menu">
                {scCandidates.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    className={cand.permalinkUrl === scProfile.artist.permalinkUrl ? "is-active" : ""}
                    onClick={() => selectSoundCloudProfile(cand.permalinkUrl)}
                  >
                    <span>{cand.username}</span>
                    <small>{formatCompact(cand.followersCount) ?? "0"} followers</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {openRelease && (platform === "soundcloud" || platform === "spotify") && (
        <div className="discog-release-detail">
          <div className="sc-artist-profile-topbar">
            <button type="button" className="catalogue-back" onClick={() => setOpenRelease(null)}>
              ← Back to {platform === "spotify" ? "Spotify" : "SoundCloud"} discography
            </button>
          </div>
          <div className="catalogue-heading catalogue-album-hero">
            <div
              className="catalogue-album-hero-art"
              style={{ backgroundImage: openRelease.artwork ? `url(${openRelease.artwork})` : undefined }}
            >
              {!openRelease.artwork && <span>♫</span>}
            </div>
            <div className="catalogue-album-hero-copy">
              <p className="eyebrow">{openRelease.subtitle}</p>
              <h2>{openRelease.title}</h2>
              {openRelease.tracks.length > 0 && (
                <div className="catalogue-hero-actions">
                  <button
                    type="button"
                    className="collection-primary"
                    onClick={() => onPlayExternalCollection(openRelease.tracks, 0, false)}
                  >
                    ▶ Play All
                  </button>
                  <button type="button" onClick={() => onPlayExternalCollection(openRelease.tracks, 0, true)}>
                    Shuffle
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onSaveExternalTracks(openRelease.tracks);
                      markSaved(openRelease.tracks);
                    }}
                  >
                    + Save All ({openRelease.tracks.length})
                  </button>
                </div>
              )}
            </div>
          </div>
          {renderExternalTrackRows(openRelease.tracks, openRelease.numbered)}
        </div>
      )}

      {platform === "local" && (
        <div className="discog-panel">
          {(localCounts.album + localCounts.ep + localCounts.single + localCounts.playlist) > 0 && (
            <>
              <div className="discog-toolbar">
                <h3>Discography in Library</h3>
                <ReleaseCategoryPills value={releaseFilter} counts={localCounts} onChange={setReleaseFilter} />
              </div>

              {(releaseFilter === "all" || releaseFilter === "album" || releaseFilter === "ep" || releaseFilter === "single") &&
                localCategorizedReleases.some((r) => releaseFilter === "all" || r.type === releaseFilter) && (
                  <div className="discover-album-grid discog-release-grid">
                    {localCategorizedReleases
                      .filter((r) => releaseFilter === "all" || r.type === releaseFilter)
                      .map((album) => (
                        <button
                          type="button"
                          className="discover-album-card"
                          key={`${normaliseCollectionName(album.artist)}-${normaliseCollectionName(album.album)}`}
                          onClick={() => onOpenAlbum(album.album, album.artist)}
                        >
                          <div
                            className="discover-album-image"
                            style={{ backgroundImage: album.artwork ? `url(${album.artwork})` : undefined }}
                          >
                            <em className="discog-type-tag">{album.type.toUpperCase()}</em>
                            <span>↗</span>
                          </div>
                          <strong>{album.album}</strong>
                          <small>
                            {album.count} {album.count === 1 ? "song" : "songs"}
                          </small>
                        </button>
                      ))}
                  </div>
                )}

              {(releaseFilter === "all" || releaseFilter === "playlist") && localArtistPlaylists.length > 0 && (
                <>
                  {releaseFilter === "all" && (
                    <div className="catalogue-subheading compact">
                      <h3>Playlists</h3>
                      <span>{localArtistPlaylists.length} PLAYLISTS</span>
                    </div>
                  )}
                  <div className="discover-album-grid discog-release-grid">
                    {localArtistPlaylists.map(({ playlist, matchCount, artwork }) => (
                      <button
                        key={playlist.name}
                        type="button"
                        className="discover-album-card"
                        onClick={() => onOpenPlaylist(playlist.name)}
                      >
                        <div
                          className="discover-album-image"
                          style={{ backgroundImage: artwork ? `url(${artwork})` : undefined }}
                        >
                          <em className="discog-type-tag">PLAYLIST</em>
                          <span>↗</span>
                        </div>
                        <strong>{playlist.name}</strong>
                        <small>
                          {matchCount > 0 ? `${matchCount} ${matchCount === 1 ? "song" : "songs"} by ${artist}` : `${playlist.trackKeys.length} tracks`}
                        </small>
                      </button>
                    ))}
                  </div>
                </>
              )}
            </>
          )}

          <div className="catalogue-subheading compact">
            <h3>Songs in Library</h3>
            <span>{artistTracks.length} TRACKS</span>
          </div>
          <div className="track-list">
            {artistTracks.map(({ track, index }) => (
              <TrackRow
                key={`${track.id}-${index}`}
                track={track}
                index={index}
                isCurrent={currentTrack === index}
                isPlayingHere={currentTrack === index && isPlaying}
                onSelect={onSelectLocalRow}
                onContextMenu={onContextMenu}
              />
            ))}
          </div>
        </div>
      )}

      {platform === "soundcloud" && !openRelease && (
        <div className="discog-panel">
          {!isTauriDesktopRuntime() ? (
            <div className="discog-empty-card">
              <strong>Desktop runtime required</strong>
              <p>Run Untitled Desktop to browse full SoundCloud artist albums, EPs, playlists, and tracks.</p>
            </div>
          ) : scLoading && !scProfile ? (
            <div className="unified-search-notice">Loading SoundCloud discography for {artist}…</div>
          ) : scError && !scProfile ? (
            <div className="discog-empty-card">
              <strong>No matching SoundCloud artist</strong>
              <p>{scError}</p>
            </div>
          ) : (
            scProfile && (
              <>
                {scProfile.releases.length > 0 && (
                  <>
                    <div className="discog-toolbar">
                      <h3>Releases &amp; Playlists</h3>
                      <ReleaseCategoryPills value={releaseFilter} counts={scCounts} onChange={setReleaseFilter} />
                    </div>
                    <div className="discover-album-grid discog-release-grid">
                      {filteredScReleases.map((rel: SoundCloudRelease & { category: string }) => (
                        <button
                          key={rel.id}
                          type="button"
                          className="discover-album-card"
                          disabled={releaseLoading}
                          onClick={() => handleOpenSoundCloudRelease(rel)}
                        >
                          <div
                            className="discover-album-image"
                            style={{ backgroundImage: rel.artworkUrl ? `url(${rel.artworkUrl})` : undefined }}
                          >
                            <em className={`discog-type-tag is-${rel.category}`}>{rel.category.toUpperCase()}</em>
                            <span>↗</span>
                          </div>
                          <strong>{rel.title}</strong>
                          <small>
                            {rel.publishedAt?.slice(0, 4) ? `${rel.publishedAt.slice(0, 4)} · ` : ""}
                            {rel.trackCount ?? 0} {rel.trackCount === 1 ? "track" : "tracks"}
                          </small>
                        </button>
                      ))}
                    </div>
                  </>
                )}

                <div className="discog-toolbar">
                  <h3>Tracks on {scProfile.artist.username}</h3>
                  <div className="sc-artist-sort-pills" role="group" aria-label="Sort SoundCloud tracks">
                    <button
                      type="button"
                      className={scSort === "popular" ? "is-active" : ""}
                      onClick={() => {
                        setScSort("popular");
                        void selectSoundCloudProfile(scProfile.artist.permalinkUrl, "popular");
                      }}
                    >
                      Most Popular
                    </button>
                    <button
                      type="button"
                      className={scSort === "latest" ? "is-active" : ""}
                      onClick={() => {
                        setScSort("latest");
                        void selectSoundCloudProfile(scProfile.artist.permalinkUrl, "latest");
                      }}
                    >
                      Latest
                    </button>
                  </div>
                </div>

                {scLoading ? (
                  <div className="unified-search-notice">Loading tracks…</div>
                ) : scProfile.tracks.length > 0 ? (
                  <>
                    {renderExternalTrackRows(scProfile.tracks)}
                    {scProfile.nextOffset !== null && (
                      <div className="unified-load-more-row">
                        <button
                          type="button"
                          className="discover-show-all-btn"
                          onClick={loadMoreSoundCloudTracks}
                          disabled={scLoadingMore}
                        >
                          {scLoadingMore ? "Loading…" : "Load more tracks"}
                        </button>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="catalogue-empty-note">No public SoundCloud tracks listed for this profile.</p>
                )}
              </>
            )
          )}
        </div>
      )}

      {platform === "spotify" && !openRelease && (
        <div className="discog-panel">
          {!spotifyConnected && !isTauriDesktopRuntime() ? (
            <div className="discog-empty-card">
              <strong>Spotify requires desktop mode or login</strong>
              <p>Run Untitled Desktop for built-in catalog browsing, or connect Spotify in Settings.</p>
              <button type="button" className="discover-show-all-btn" onClick={onOpenSettings}>
                Connect Spotify ↗
              </button>
            </div>
          ) : spLoading ? (
            <div className="unified-search-notice">Loading Spotify discography for {artist}…</div>
          ) : spError ? (
            <div className="discog-empty-card">
              <strong>Spotify discography unavailable</strong>
              <p>{spError}</p>
            </div>
          ) : (
            spDiscog && (
              <>
                {spDiscog.releases.length > 0 && (
                  <>
                    <div className="discog-toolbar">
                      <h3>Releases on Spotify</h3>
                      <ReleaseCategoryPills value={releaseFilter} counts={spCounts} onChange={setReleaseFilter} />
                    </div>
                    <div className="discover-album-grid discog-release-grid">
                      {filteredSpReleases.map((rel) => (
                        <button
                          key={rel.id}
                          type="button"
                          className="discover-album-card"
                          disabled={releaseLoading}
                          onClick={() => handleOpenSpotifyRelease(rel)}
                        >
                          <div
                            className="discover-album-image"
                            style={{ backgroundImage: rel.artworkUrl ? `url(${rel.artworkUrl})` : undefined }}
                          >
                            <em className={`discog-type-tag is-${rel.releaseType}`}>{rel.releaseType.toUpperCase()}</em>
                            <span>↗</span>
                          </div>
                          <strong>{rel.title}</strong>
                          <small>
                            {rel.releaseDate?.slice(0, 4) || "Spotify"}
                            {rel.totalTracks ? ` · ${rel.totalTracks} tracks` : ""}
                          </small>
                        </button>
                      ))}
                    </div>
                  </>
                )}

                {spDiscog.topTracks.length > 0 && (
                  <>
                    <div className="catalogue-subheading compact">
                      <h3>Popular Tracks</h3>
                      <span>{spDiscog.topTracks.length} TRACKS</span>
                    </div>
                    {renderExternalTrackRows(spDiscog.topTracks)}
                  </>
                )}
              </>
            )
          )}
        </div>
      )}

      {platform === "youtube" && (
        <div className="discog-panel">
          {!youtubeApiKey.trim() && savedYtForArtist.length === 0 ? (
            <div className="discog-empty-card">
              <strong>YouTube Music API key not set</strong>
              <p>Add your YouTube Data API key in Settings to browse YouTube Music tracks and view counts.</p>
              <button type="button" className="discover-show-all-btn" onClick={onOpenSettings}>
                Add YouTube Key ↗
              </button>
            </div>
          ) : ytLoading ? (
            <div className="unified-search-notice">Loading YouTube Music catalog for {artist}…</div>
          ) : ytError && savedYtForArtist.length === 0 ? (
            <div className="discog-empty-card">
              <strong>YouTube lookup unavailable</strong>
              <p>{ytError}</p>
            </div>
          ) : (
            <>
              <div className="catalogue-subheading compact">
                <h3>YouTube Music Tracks</h3>
                <span>{ytTracks.length || savedYtForArtist.length} TRACKS</span>
              </div>
              {renderExternalTrackRows(ytTracks.length > 0 ? ytTracks : savedYtForArtist)}
            </>
          )}
        </div>
      )}
    </section>
  );
}
