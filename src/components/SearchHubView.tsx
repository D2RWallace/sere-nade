import { useEffect, useMemo, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import {
  buildKnownArtistSet,
  normaliseCollectionName,
  normalizeTrackForLibrary,
  parseExternalTrackUrl,
  resolveTrackArtists,
  sourceLabel,
  trackFingerprint,
} from "../types/music";
import type { Track, TrackSource } from "../types/music";
import {
  fetchSpotifyPublicEntity,
  fetchSpotifyTrackById,
  getValidSpotifyToken,
  searchSpotifyCatalogPublic,
  searchSpotifyTracks,
} from "../providers/spotify";
import { fetchYouTubeOEmbedTrack, searchYouTubeTracks } from "../providers/youtube";
import { fetchAppleMusicCollectionByUrl, searchAppleMusicTracks } from "../providers/appleMusic";
import {
  fetchSoundCloudArtistProfile,
  fetchSoundCloudOEmbedTrack,
  searchSoundCloudTracks,
  searchSoundCloudUsers,
  type SoundCloudArtistProfile,
  type SoundCloudArtistSummary,
} from "../providers/soundcloud";
import { isTauriDesktopRuntime } from "../providers/dspWebview";
import { ArtistPortrait } from "./ArtistView";
import { SoundCloudView } from "./SoundCloudView";
import type { DspEffectsPayload } from "../providers/dspWebview";
import { Icon } from "./Icon";

type SearchTab = "unified" | "soundcloud-browser";
type SourceFilter = "all" | TrackSource;
type ArtistSort = "latest" | "popular";

const PROVIDER_PAGE_SIZE = 25;
const PROFILE_PAGE_SIZE = 30;
const RECENT_SEARCH_QUERIES_KEY = "untitled-recent-search-queries";
const RECENT_SEARCH_TRACKS_KEY = "untitled-recent-search-tracks";
const MAX_RECENT_QUERIES = 10;
const MAX_RECENT_SEARCH_TRACKS = 25;

function loadRecentQueries(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_SEARCH_QUERIES_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((q): q is string => typeof q === "string" && q.trim().length > 0).slice(0, MAX_RECENT_QUERIES) : [];
  } catch {
    return [];
  }
}

function loadRecentSearchTracks(): Track[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_SEARCH_TRACKS_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((t) => t && t.id && t.title && t.source && t.source !== "local").slice(0, MAX_RECENT_SEARCH_TRACKS);
  } catch {
    return [];
  }
}

function saveRecentQueries(list: string[]) {
  try {
    localStorage.setItem(RECENT_SEARCH_QUERIES_KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
}

function saveRecentSearchTracks(list: Track[]) {
  try {
    const sanitized = list.map(({ file: _file, url: _url, ephemeral: _eph, ...rest }) => ({ ...rest, url: "" }));
    localStorage.setItem(RECENT_SEARCH_TRACKS_KEY, JSON.stringify(sanitized));
  } catch {
    /* ignore */
  }
}

type SearchSessionCache = {
  tab: SearchTab;
  query: string;
  submittedQuery: string;
  sourceFilter: SourceFilter;
  errorNote: string | null;
  remoteResults: Track[];
  scArtists: SoundCloudArtistSummary[];
  hasMoreRemote: { soundcloud: boolean; spotify: boolean };
  scOffset: number;
  spotifyOffset: number;
  showAllLocal: boolean;
  addedPrints: Set<string>;
  scProfile: SoundCloudArtistProfile | null;
  scProfileSort: ArtistSort;
};

const searchSessionCache: SearchSessionCache = {
  tab: "unified",
  query: "",
  submittedQuery: "",
  sourceFilter: "all",
  errorNote: null,
  remoteResults: [],
  scArtists: [],
  hasMoreRemote: { soundcloud: false, spotify: false },
  scOffset: 0,
  spotifyOffset: 0,
  showAllLocal: false,
  addedPrints: new Set(),
  scProfile: null,
  scProfileSort: "latest",
};

function formatCompactCount(value?: number): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, "")}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, "")}K`;
  return String(Math.round(value));
}

function mergeUniqueTracks(existing: Track[], incoming: Track[]): Track[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing.map((track) => track.id));
  const merged = [...existing];
  for (const track of incoming) {
    if (seen.has(track.id)) continue;
    seen.add(track.id);
    merged.push(track);
  }
  return merged;
}

function TrackStatPills({ track, compact }: { track: Track; compact?: boolean }) {
  const stats = track.stats;
  if (!stats) return null;

  const plays = formatCompactCount(stats.plays);
  const likes = formatCompactCount(stats.likes);
  const reposts = formatCompactCount(stats.reposts);
  const year = stats.publishedAt ? stats.publishedAt.slice(0, 4) : "";

  if (track.source === "spotify") {
    if (typeof stats.popularity !== "number" && !/^\d{4}$/.test(year)) return null;
    return (
      <span className="search-stat-pills" title="Spotify track statistics">
        {typeof stats.popularity === "number" && (
          <span className="search-stat-pill is-pop">★ {stats.popularity}</span>
        )}
        {!compact && /^\d{4}$/.test(year) && <span className="search-stat-pill">{year}</span>}
      </span>
    );
  }

  if (!plays && !likes && (!reposts || stats.reposts === 0)) return null;

  return (
    <span
      className="search-stat-pills"
      title={track.source === "youtube" ? "YouTube views & likes" : "SoundCloud plays & likes"}
    >
      {plays && <span className="search-stat-pill">▶ {plays}</span>}
      {likes && <span className="search-stat-pill is-likes">♥ {likes}</span>}
      {!compact && reposts && (stats.reposts ?? 0) > 0 && (
        <span className="search-stat-pill">↻ {reposts}</span>
      )}
    </span>
  );
}

export function SearchHubView({
  active,
  localTracks,
  uniqueArtists,
  artistStats,
  geniusToken,
  spotifyConnected,
  youtubeApiKey,
  dspEffects,
  insetRightPx,
  saveSearchHistory = true,
  onOpenArtist,
  onPlayExternalTrack,
  onPlayExternalCollection,
  onAddExternalTrackToLibrary,
  onSaveExternalTracks,
  onQueueExternalTrack,
  onPlayLocalIndex,
  onContextMenu,
  onContextMenuExternalTrack,
  onOpenSettings,
}: {
  active: boolean;
  localTracks: Track[];
  uniqueArtists: string[];
  artistStats: Map<string, { trackCount: number; albums: Set<string> }>;
  geniusToken: string;
  spotifyConnected: boolean;
  youtubeApiKey: string;
  dspEffects: DspEffectsPayload;
  insetRightPx: number;
  saveSearchHistory?: boolean;
  onOpenArtist: (artist: string) => void;
  onPlayExternalTrack: (track: Track) => void;
  onPlayExternalCollection: (tracks: Track[], startIndex?: number, shuffle?: boolean) => void;
  onAddExternalTrackToLibrary: (track: Track) => void;
  onSaveExternalTracks: (tracks: Track[]) => void;
  onQueueExternalTrack: (track: Track) => void;
  onPlayLocalIndex: (index: number) => void;
  onContextMenu?: (event: ReactMouseEvent<HTMLElement>, index: number) => void;
  onContextMenuExternalTrack?: (event: ReactMouseEvent<HTMLElement>, track: Track) => void;
  onOpenSettings: () => void;
}) {
  const [tab, setTab] = useState<SearchTab>(() => searchSessionCache.tab);
  const [query, setQuery] = useState(() => searchSessionCache.query);
  const [submittedQuery, setSubmittedQuery] = useState(() => searchSessionCache.submittedQuery);
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>(() => searchSessionCache.sourceFilter);
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [errorNote, setErrorNote] = useState<string | null>(() => searchSessionCache.errorNote);
  const [remoteResults, setRemoteResults] = useState<Track[]>(() => searchSessionCache.remoteResults);
  const [scArtists, setScArtists] = useState<SoundCloudArtistSummary[]>(() => searchSessionCache.scArtists);
  const [hasMoreRemote, setHasMoreRemote] = useState(() => searchSessionCache.hasMoreRemote);
  const [scOffset, setScOffset] = useState(() => searchSessionCache.scOffset);
  const [spotifyOffset, setSpotifyOffset] = useState(() => searchSessionCache.spotifyOffset);
  const [showAllLocal, setShowAllLocal] = useState(() => searchSessionCache.showAllLocal);
  const [addedPrints, setAddedPrints] = useState<Set<string>>(() => searchSessionCache.addedPrints);

  const [scProfile, setScProfile] = useState<SoundCloudArtistProfile | null>(() => searchSessionCache.scProfile);
  const [scProfileSort, setScProfileSort] = useState<ArtistSort>(() => searchSessionCache.scProfileSort);
  const [scProfileLoading, setScProfileLoading] = useState(false);
  const [scProfileLoadingMore, setScProfileLoadingMore] = useState(false);
  const [scProfileError, setScProfileError] = useState<string | null>(null);
  const [recentQueries, setRecentQueries] = useState<string[]>(() => loadRecentQueries());
  const [recentSearchTracks, setRecentSearchTracks] = useState<Track[]>(() => loadRecentSearchTracks());

  function updateRecentQueries(updater: (prev: string[]) => string[]) {
    setRecentQueries((prev) => {
      const next = updater(prev);
      saveRecentQueries(next);
      return next;
    });
  }

  function updateRecentSearchTracks(updater: (prev: Track[]) => Track[]) {
    setRecentSearchTracks((prev) => {
      const next = updater(prev);
      saveRecentSearchTracks(next);
      return next;
    });
  }

  useEffect(() => {
    const syncFromStorage = () => {
      setRecentQueries(loadRecentQueries());
      setRecentSearchTracks(loadRecentSearchTracks());
    };
    window.addEventListener("untitled-search-history-sync", syncFromStorage);
    return () => window.removeEventListener("untitled-search-history-sync", syncFromStorage);
  }, []);

  function recordRecentQuery(raw: string) {
    if (!saveSearchHistory) return;
    const clean = raw.trim();
    if (!clean) return;
    updateRecentQueries((prev) => [
      clean,
      ...prev.filter((q) => q.toLocaleLowerCase() !== clean.toLocaleLowerCase()),
    ].slice(0, MAX_RECENT_QUERIES));
  }

  function recordRecentSearchTrack(track: Track) {
    if (!saveSearchHistory || !track || track.source === "local") return;
    updateRecentSearchTracks((prev) => [
      { ...track, url: "" },
      ...prev.filter((item) => item.id !== track.id),
    ].slice(0, MAX_RECENT_SEARCH_TRACKS));
  }

  function handlePlaySearchedTrack(track: Track) {
    recordRecentSearchTrack(track);
    onPlayExternalTrack(track);
  }

  function handleQueueSearchedTrack(track: Track) {
    recordRecentSearchTrack(track);
    onQueueExternalTrack(track);
  }

  useEffect(() => {
    searchSessionCache.tab = tab;
    searchSessionCache.query = query;
    searchSessionCache.submittedQuery = submittedQuery;
    searchSessionCache.sourceFilter = sourceFilter;
    searchSessionCache.errorNote = errorNote;
    searchSessionCache.remoteResults = remoteResults;
    searchSessionCache.scArtists = scArtists;
    searchSessionCache.hasMoreRemote = hasMoreRemote;
    searchSessionCache.scOffset = scOffset;
    searchSessionCache.spotifyOffset = spotifyOffset;
    searchSessionCache.showAllLocal = showAllLocal;
    searchSessionCache.addedPrints = addedPrints;
    searchSessionCache.scProfile = scProfile;
    searchSessionCache.scProfileSort = scProfileSort;
  }, [
    tab,
    query,
    submittedQuery,
    sourceFilter,
    errorNote,
    remoteResults,
    scArtists,
    hasMoreRemote,
    scOffset,
    spotifyOffset,
    showAllLocal,
    addedPrints,
    scProfile,
    scProfileSort,
  ]);

  const trimmed = query.trim();
  const parsedLink = parseExternalTrackUrl(trimmed);
  const queryNorm = normaliseCollectionName(trimmed);

  const savedLibraryTracks = useMemo(() => localTracks.filter((t) => !t.ephemeral), [localTracks]);

  const knownArtists = useMemo(() => buildKnownArtistSet(savedLibraryTracks), [savedLibraryTracks]);

  const { libraryIds, libraryPrints } = useMemo(() => {
    const ids = new Set<string>();
    const prints = new Set<string>();
    for (const track of savedLibraryTracks) {
      ids.add(track.id);
      const fp = trackFingerprint(track, knownArtists);
      if (fp !== "::") prints.add(fp);
    }
    return { libraryIds: ids, libraryPrints: prints };
  }, [savedLibraryTracks, knownArtists]);

  const localArtistByNorm = useMemo(() => {
    const map = new Map<string, string>();
    for (const artist of uniqueArtists) {
      const norm = normaliseCollectionName(artist);
      if (norm && !map.has(norm)) map.set(norm, artist);
    }
    return map;
  }, [uniqueArtists]);

  const matchedArtists =
    queryNorm && !parsedLink
      ? uniqueArtists.filter((artist) => normaliseCollectionName(artist).includes(queryNorm)).slice(0, 14)
      : [];

  const allLocalMatchesUnfiltered = useMemo(() => {
    if (!trimmed) return [];
    const lower = trimmed.toLocaleLowerCase();
    return localTracks
      .map((track, index) => ({ track, index }))
      .filter(
        ({ track }) =>
          !track.ephemeral &&
          `${track.title} ${track.artist} ${track.album || ""}`.toLocaleLowerCase().includes(lower),
      );
  }, [localTracks, trimmed]);

  const allLocalMatches = useMemo(() => {
    return allLocalMatchesUnfiltered
      .filter(({ track }) => sourceFilter === "all" || track.source === sourceFilter)
      .slice(0, 80);
  }, [allLocalMatchesUnfiltered, sourceFilter]);

  const visibleLocalMatches = showAllLocal ? allLocalMatches : allLocalMatches.slice(0, 20);

  const sourceCounts = useMemo(() => {
    const counts: Record<SourceFilter, number> = {
      all: allLocalMatchesUnfiltered.length + remoteResults.length,
      local: 0,
      spotify: 0,
      youtube: 0,
      soundcloud: 0,
      apple: 0,
    };
    for (const { track } of allLocalMatchesUnfiltered) {
      counts[track.source] += 1;
    }
    for (const track of remoteResults) {
      counts[track.source] += 1;
    }
    return counts;
  }, [allLocalMatchesUnfiltered, remoteResults]);

  function isTrackSaved(track: Track): boolean {
    if (libraryIds.has(track.id) || addedPrints.has(track.id)) return true;
    const fp = trackFingerprint(normalizeTrackForLibrary(track, knownArtists), knownArtists);
    return fp !== "::" && (libraryPrints.has(fp) || addedPrints.has(fp));
  }

  function markAdded(items: Track[]) {
    setAddedPrints((prev) => {
      const next = new Set(prev);
      for (const item of items) {
        next.add(item.id);
        const fp = trackFingerprint(normalizeTrackForLibrary(item, knownArtists), knownArtists);
        if (fp !== "::") next.add(fp);
      }
      return next;
    });
  }

  async function openSoundCloudArtist(profileUrl: string, sort: ArtistSort = "latest") {
    const cleanUrl = profileUrl.trim();
    if (!cleanUrl) return;
    setScProfileSort(sort);
    setScProfileLoading(true);
    setScProfileError(null);
    window.scrollTo({ top: 0, behavior: "smooth" });
    try {
      const profile = await fetchSoundCloudArtistProfile(cleanUrl, PROFILE_PAGE_SIZE, 0, sort);
      if (!profile) {
        setScProfileError("Could not load that SoundCloud artist profile.");
        return;
      }
      setScProfile(profile);
    } catch (error) {
      setScProfileError(error instanceof Error ? error.message : "Could not load SoundCloud artist profile.");
    } finally {
      setScProfileLoading(false);
    }
  }

  async function switchSoundCloudArtistSort(nextSort: ArtistSort) {
    if (!scProfile || scProfileSort === nextSort || scProfileLoading) return;
    setScProfileSort(nextSort);
    setScProfileLoading(true);
    setScProfileError(null);
    try {
      const profile = await fetchSoundCloudArtistProfile(
        scProfile.artist.permalinkUrl,
        PROFILE_PAGE_SIZE,
        0,
        nextSort,
      );
      if (profile) setScProfile(profile);
    } catch (error) {
      setScProfileError(error instanceof Error ? error.message : "Could not sort artist tracks.");
    } finally {
      setScProfileLoading(false);
    }
  }

  async function loadMoreSoundCloudProfileTracks() {
    if (!scProfile || scProfile.nextOffset === null || scProfileLoadingMore) return;
    setScProfileLoadingMore(true);
    setScProfileError(null);
    try {
      const nextPage = await fetchSoundCloudArtistProfile(
        scProfile.artist.permalinkUrl,
        PROFILE_PAGE_SIZE,
        scProfile.nextOffset,
        scProfileSort,
      );
      if (!nextPage) return;
      setScProfile((current) =>
        current
          ? {
              artist: nextPage.artist,
              tracks: mergeUniqueTracks(current.tracks, nextPage.tracks),
              releases: current.releases,
              nextOffset: nextPage.nextOffset,
            }
          : current,
      );
    } catch (error) {
      setScProfileError(error instanceof Error ? error.message : "Could not load more tracks.");
    } finally {
      setScProfileLoadingMore(false);
    }
  }

  async function runSearch(rawQuery: string) {
    const term = rawQuery.trim();
    if (!term) return;
    const linkMatch = parseExternalTrackUrl(term);
    setErrorNote(null);
    setScProfile(null);
    setScProfileError(null);
    setShowAllLocal(false);

    if (linkMatch) {
      setSearching(true);
      setScArtists([]);
      setHasMoreRemote({ soundcloud: false, spotify: false });
      try {
        let resolved: Track | null = null;
        if (linkMatch.source === "youtube") {
          resolved = await fetchYouTubeOEmbedTrack(linkMatch.url, linkMatch.id);
        } else if (linkMatch.source === "soundcloud") {
          resolved = await fetchSoundCloudOEmbedTrack(linkMatch.url, linkMatch.id);
        } else if (linkMatch.source === "apple") {
          const col = await fetchAppleMusicCollectionByUrl(linkMatch.url).catch(() => null);
          if (col && col.tracks.length > 0) {
            if (col.tracks.length === 1) {
              resolved = col.tracks[0];
            } else {
              setRemoteResults(col.tracks);
              setErrorNote(null);
              setSearching(false);
              return;
            }
          }
        } else if (linkMatch.source === "spotify") {
          const token = await getValidSpotifyToken();
          if (token) {
            resolved = await fetchSpotifyTrackById(linkMatch.id, token).catch(() => null);
          }
          if (!resolved) {
            const pub = await fetchSpotifyPublicEntity(linkMatch.url).catch(() => null);
            if (pub && pub.tracks.length > 0) {
              if (pub.tracks.length === 1) {
                resolved = pub.tracks[0];
              } else {
                setRemoteResults(pub.tracks);
                setErrorNote(null);
                setSearching(false);
                return;
              }
            }
          }
          if (!resolved && !token) {
            setErrorNote("Could not read that Spotify link. Make sure it is a public track, album, or playlist.");
            return;
          }
        }
        if (resolved) {
          setRemoteResults([resolved]);
          recordRecentSearchTrack(resolved);
        } else {
          setErrorNote("Could not resolve that track link.");
        }
      } catch (error) {
        setErrorNote(error instanceof Error ? error.message : "Could not load that link.");
      } finally {
        setSearching(false);
      }
      return;
    }

    const wantSpotify =
      (sourceFilter === "all" || sourceFilter === "spotify") &&
      (spotifyConnected || isTauriDesktopRuntime());
    const wantYouTube = (sourceFilter === "all" || sourceFilter === "youtube") && Boolean(youtubeApiKey.trim());
    const wantSoundCloud = (sourceFilter === "all" || sourceFilter === "soundcloud") && isTauriDesktopRuntime();
    const wantApple = sourceFilter === "all" || sourceFilter === "apple";

    if (!wantSpotify && !wantYouTube && !wantSoundCloud && !wantApple && sourceFilter !== "local") {
      setRemoteResults([]);
      setScArtists([]);
      setHasMoreRemote({ soundcloud: false, spotify: false });
      setErrorNote(
        "Run Untitled Desktop for built-in SoundCloud & Catalog search, or add a YouTube Data API key in Settings.",
      );
      return;
    }

    recordRecentQuery(term);
    setSubmittedQuery(term);
    setSearching(true);
    try {
      const scTrackPromise = wantSoundCloud
        ? searchSoundCloudTracks(term, PROVIDER_PAGE_SIZE, 0)
        : Promise.resolve<Track[]>([]);
      const scArtistPromise = wantSoundCloud
        ? searchSoundCloudUsers(term, 12)
        : Promise.resolve<SoundCloudArtistSummary[]>([]);
      const spTrackPromise = wantSpotify
        ? getValidSpotifyToken().then((token) =>
            token
              ? searchSpotifyTracks(term, token, PROVIDER_PAGE_SIZE, 0).catch(() =>
                  searchSpotifyCatalogPublic(term, PROVIDER_PAGE_SIZE, 0),
                )
              : searchSpotifyCatalogPublic(term, PROVIDER_PAGE_SIZE, 0),
          )
        : Promise.resolve<Track[]>([]);
      const ytTrackPromise = wantYouTube
        ? searchYouTubeTracks(term, youtubeApiKey, PROVIDER_PAGE_SIZE)
        : Promise.resolve<Track[]>([]);
      const appleTrackPromise = wantApple
        ? searchAppleMusicTracks(term, PROVIDER_PAGE_SIZE)
        : Promise.resolve<Track[]>([]);

      const [scRes, scUserRes, spRes, ytRes, appleRes] = await Promise.allSettled([
        scTrackPromise,
        scArtistPromise,
        spTrackPromise,
        ytTrackPromise,
        appleTrackPromise,
      ]);

      const collected: Track[] = [];
      const errors: string[] = [];

      const scTracks = scRes.status === "fulfilled" ? scRes.value : [];
      if (scRes.status === "rejected") {
        errors.push(scRes.reason instanceof Error ? scRes.reason.message : "SoundCloud search failed.");
      }

      const spTracks = spRes.status === "fulfilled" ? spRes.value : [];
      if (spRes.status === "rejected") {
        errors.push(spRes.reason instanceof Error ? spRes.reason.message : "Spotify search failed.");
      }

      const ytTracks = ytRes.status === "fulfilled" ? ytRes.value : [];
      if (ytRes.status === "rejected") {
        errors.push(ytRes.reason instanceof Error ? ytRes.reason.message : "YouTube search failed.");
      }

      const appleTracks = appleRes.status === "fulfilled" ? appleRes.value : [];
      if (appleRes.status === "rejected") {
        errors.push(appleRes.reason instanceof Error ? appleRes.reason.message : "Apple Music search failed.");
      }

      const foundScArtists = scUserRes.status === "fulfilled" ? scUserRes.value : [];
      setScArtists(foundScArtists);

      collected.push(...scTracks, ...spTracks, ...ytTracks, ...appleTracks);
      setRemoteResults(mergeUniqueTracks([], collected));
      setScOffset(scTracks.length);
      setSpotifyOffset(spTracks.length);
      setHasMoreRemote({
        soundcloud: wantSoundCloud && scTracks.length >= 15,
        spotify: wantSpotify && spTracks.length >= PROVIDER_PAGE_SIZE,
      });

      if (errors.length > 0 && collected.length === 0 && foundScArtists.length === 0) {
        setErrorNote(errors.join(" "));
      }
    } finally {
      setSearching(false);
    }
  }

  async function handleSearchSubmit(event: React.FormEvent) {
    event.preventDefault();
    await runSearch(query);
  }

  async function handleLoadMoreRemote() {
    if (!submittedQuery || loadingMore) return;
    const wantSoundCloud =
      (sourceFilter === "all" || sourceFilter === "soundcloud") &&
      hasMoreRemote.soundcloud &&
      isTauriDesktopRuntime();
    const wantSpotify =
      (sourceFilter === "all" || sourceFilter === "spotify") &&
      hasMoreRemote.spotify &&
      (spotifyConnected || isTauriDesktopRuntime());

    if (!wantSoundCloud && !wantSpotify) return;

    setLoadingMore(true);
    setErrorNote(null);
    try {
      const [scNext, spNext] = await Promise.allSettled([
        wantSoundCloud
          ? searchSoundCloudTracks(submittedQuery, PROVIDER_PAGE_SIZE, scOffset)
          : Promise.resolve<Track[]>([]),
        wantSpotify
          ? getValidSpotifyToken().then((token) =>
              token
                ? searchSpotifyTracks(submittedQuery, token, PROVIDER_PAGE_SIZE, spotifyOffset).catch(() =>
                    searchSpotifyCatalogPublic(submittedQuery, PROVIDER_PAGE_SIZE, spotifyOffset),
                  )
                : searchSpotifyCatalogPublic(submittedQuery, PROVIDER_PAGE_SIZE, spotifyOffset),
            )
          : Promise.resolve<Track[]>([]),
      ]);

      const scBatch = scNext.status === "fulfilled" ? scNext.value : [];
      const spBatch = spNext.status === "fulfilled" ? spNext.value : [];

      setRemoteResults((current) => mergeUniqueTracks(current, [...scBatch, ...spBatch]));
      if (wantSoundCloud) setScOffset((offset) => offset + scBatch.length);
      if (wantSpotify) setSpotifyOffset((offset) => offset + spBatch.length);
      setHasMoreRemote((prev) => ({
        soundcloud: wantSoundCloud ? scBatch.length >= 15 : prev.soundcloud,
        spotify: wantSpotify ? spBatch.length >= PROVIDER_PAGE_SIZE : prev.spotify,
      }));
    } finally {
      setLoadingMore(false);
    }
  }

  const visibleRemote = remoteResults.filter((track) => sourceFilter === "all" || track.source === sourceFilter);
  const showScArtists = scArtists.length > 0 && (sourceFilter === "all" || sourceFilter === "soundcloud");
  const canLoadMoreRemote =
    ((sourceFilter === "all" || sourceFilter === "soundcloud") && hasMoreRemote.soundcloud) ||
    ((sourceFilter === "all" || sourceFilter === "spotify") && hasMoreRemote.spotify);

  if (tab === "soundcloud-browser") {
    return (
      <div>
        <div className="search-hub-tabs">
          <button type="button" onClick={() => setTab("unified")}>
            Unified Search
          </button>
          <button type="button" className="is-active" onClick={() => setTab("soundcloud-browser")}>
            Browse SoundCloud &amp; YT Music
          </button>
        </div>
        <SoundCloudView
          active={active && tab === "soundcloud-browser"}
          dspEffects={dspEffects}
          insetRightPx={insetRightPx}
        />
      </div>
    );
  }

  function renderStreamingArtist(track: Track) {
    const resolvedArtists = resolveTrackArtists(track, knownArtists);
    const displayArtist = resolvedArtists[0] || track.artist;
    const isReattributed =
      normaliseCollectionName(displayArtist) !== normaliseCollectionName(track.artist);
    const localArtist = localArtistByNorm.get(normaliseCollectionName(displayArtist));

    if (localArtist) {
      return (
        <>
          <button
            type="button"
            className="unified-artist-link"
            onClick={() => onOpenArtist(localArtist)}
            title={`Open ${localArtist} in your library`}
          >
            {localArtist}
          </button>
          {isReattributed && track.artistUrl && (
            <>
              {" · "}
              <button
                type="button"
                className="unified-uploader-link"
                onClick={() => openSoundCloudArtist(track.artistUrl!)}
                title={`Uploaded by ${track.artist} — visit uploader profile`}
              >
                via {track.artist}
              </button>
            </>
          )}
        </>
      );
    }

    if (track.source === "soundcloud" && track.artistUrl) {
      return (
        <>
          {isReattributed ? `${displayArtist} · ` : ""}
          <button
            type="button"
            className="unified-artist-link"
            onClick={() => openSoundCloudArtist(track.artistUrl!)}
            title={`View ${track.artist} on SoundCloud`}
          >
            {isReattributed ? `via ${track.artist}` : track.artist}
          </button>
        </>
      );
    }

    return <>{displayArtist}</>;
  }

  return (
    <section className="untitled-search-page">
      <div className="search-hub-tabs">
        <button type="button" className="is-active" onClick={() => setTab("unified")}>
          Unified Search
        </button>
        <button type="button" onClick={() => setTab("soundcloud-browser")}>
          Browse SoundCloud &amp; YT Music
        </button>
      </div>

      <div className="untitled-search-heading is-compact">
        <p className="eyebrow">UNTITLED / SEARCH &amp; STREAM</p>
        <h1>
          Every source, <em>one space.</em>
        </h1>
      </div>

      <form className="unified-search-bar" onSubmit={handleSearchSubmit}>
        <Icon name="search" size={18} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search songs, artists, or paste a Spotify / YouTube / SoundCloud URL…"
          aria-label="Unified music search or link"
        />
        {query && (
          <button
            type="button"
            className="unified-search-clear"
            onClick={() => {
              setQuery("");
              setSubmittedQuery("");
              setRemoteResults([]);
              setScArtists([]);
              setHasMoreRemote({ soundcloud: false, spotify: false });
              setScProfile(null);
              setScProfileError(null);
              setErrorNote(null);
            }}
          >
            Clear
          </button>
        )}
        <button type="submit" className="unified-search-submit" disabled={searching || !trimmed}>
          {searching ? "Searching…" : parsedLink ? "Load link" : "Search"}
        </button>
      </form>

      <div className="unified-source-bar">
        <div className="unified-source-pills" role="tablist" aria-label="Filter sources">
          {(
            [
              ["all", "All Sources"],
              ["local", "Local"],
              ["soundcloud", "SoundCloud"],
              ["spotify", "Spotify"],
              ["youtube", "YouTube"],
              ["apple", "Apple Music"],
            ] as Array<[SourceFilter, string]>
          ).map(([id, label]) => {
            const count = sourceCounts[id];
            return (
              <button
                key={id}
                type="button"
                className={sourceFilter === id ? "is-active" : ""}
                onClick={() => setSourceFilter(id)}
              >
                {label}
                {count > 0 ? ` (${count})` : ""}
              </button>
            );
          })}
        </div>

        <button type="button" className="unified-settings-link" onClick={onOpenSettings}>
          {spotifyConnected || youtubeApiKey ? "Connections ↗" : "Connect Platforms ↗"}
        </button>
      </div>

      {errorNote && (
        <div className="unified-search-notice" role="status">
          {errorNote}
        </div>
      )}

      {scProfileError && (
        <div className="unified-search-notice" role="status">
          {scProfileError}
        </div>
      )}

      {(scProfileLoading || scProfile) && (
        <div className="sc-artist-profile-view">
          <div className="sc-artist-profile-topbar">
            <button
              type="button"
              className="catalogue-back"
              onClick={() => {
                setScProfile(null);
                setScProfileError(null);
              }}
            >
              ← Back to search results
            </button>
          </div>

          {scProfileLoading && !scProfile ? (
            <div className="unified-search-notice">Loading SoundCloud artist profile…</div>
          ) : (
            scProfile && (
              <>
                <div className="artist-profile-hero sc-artist-hero">
                  <div className="artist-profile-photo sc-artist-avatar">
                    <div className="catalogue-artist-photo">
                      {scProfile.artist.avatarUrl ? (
                        <img src={scProfile.artist.avatarUrl} alt={scProfile.artist.username} />
                      ) : (
                        <span className="catalogue-artist-monogram">
                          {scProfile.artist.username.slice(0, 2).toUpperCase()}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="artist-profile-copy sc-artist-copy">
                    <p className="eyebrow">
                      SOUNDCLOUD ARTIST
                      {scProfile.artist.city ? ` · ${scProfile.artist.city.toUpperCase()}` : ""}
                    </p>
                    <h1>{scProfile.artist.username}</h1>
                    <p className="artist-profile-stats">
                      {formatCompactCount(scProfile.artist.followersCount)
                        ? `${formatCompactCount(scProfile.artist.followersCount)} followers`
                        : "SoundCloud creator"}
                      {typeof scProfile.artist.trackCount === "number" && (
                        <>
                          <span>·</span>
                          {scProfile.artist.trackCount} uploads
                        </>
                      )}
                      {typeof scProfile.artist.likesCount === "number" && scProfile.artist.likesCount > 0 && (
                        <>
                          <span>·</span>
                          {formatCompactCount(scProfile.artist.likesCount)} likes
                        </>
                      )}
                    </p>
                    {scProfile.artist.description && (
                      <p className="artist-profile-note sc-artist-bio">{scProfile.artist.description}</p>
                    )}
                    {scProfile.tracks.length > 0 && (
                      <div className="catalogue-hero-actions">
                        <button
                          type="button"
                          className="collection-primary"
                          onClick={() => onPlayExternalCollection(scProfile.tracks, 0, false)}
                        >
                          ▶ Play All
                        </button>
                        <button type="button" onClick={() => onPlayExternalCollection(scProfile.tracks, 0, true)}>
                          Shuffle
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onSaveExternalTracks(scProfile.tracks);
                            markAdded(scProfile.tracks);
                          }}
                        >
                          + Save All ({scProfile.tracks.length})
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                <div className="unified-results-group">
                  <div className="unified-results-head sc-profile-head">
                    <span>
                      UPLOADS BY {scProfile.artist.username.toUpperCase()} ({scProfile.tracks.length})
                    </span>
                    <div className="sc-artist-sort-pills" role="group" aria-label="Sort artist tracks">
                      <button
                        type="button"
                        className={scProfileSort === "latest" ? "is-active" : ""}
                        onClick={() => switchSoundCloudArtistSort("latest")}
                        disabled={scProfileLoading}
                      >
                        Latest
                      </button>
                      <button
                        type="button"
                        className={scProfileSort === "popular" ? "is-active" : ""}
                        onClick={() => switchSoundCloudArtistSort("popular")}
                        disabled={scProfileLoading}
                      >
                        Most Popular
                      </button>
                    </div>
                  </div>

                  {scProfileLoading ? (
                    <div className="unified-search-notice">
                      Sorting {scProfileSort === "popular" ? "most popular" : "latest"} tracks…
                    </div>
                  ) : scProfile.tracks.length > 0 ? (
                    <>
                      <div className="unified-results-list">
                        {scProfile.tracks.map((track, idx) => {
                          const saved = isTrackSaved(track);
                          return (
                            <div
                              key={track.id}
                              className="unified-result-row"
                              onContextMenu={(event) => onContextMenuExternalTrack?.(event, track)}
                            >
                              <div
                                className="unified-result-art"
                                style={{ backgroundImage: track.artwork ? `url(${track.artwork})` : undefined }}
                              >
                                {!track.artwork && "♫"}
                              </div>
                              <div className="unified-result-copy">
                                <strong>{track.title}</strong>
                                <span>{track.artist}</span>
                              </div>
                              <TrackStatPills track={track} />
                              <span className="unified-result-time">{track.time}</span>
                              <div className="unified-result-actions">
                                <button
                                  type="button"
                                  className="is-primary"
                                  onClick={() => {
                                    recordRecentSearchTrack(track);
                                    onPlayExternalCollection(scProfile.tracks, idx, false);
                                  }}
                                >
                                  Play
                                </button>
                                <button type="button" onClick={() => handleQueueSearchedTrack(track)}>
                                  Queue
                                </button>
                                <button
                                  type="button"
                                  className={saved ? "is-saved" : ""}
                                  onClick={() => {
                                    onAddExternalTrackToLibrary(track);
                                    markAdded([track]);
                                  }}
                                >
                                  {saved ? "In Library" : "+ Library"}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {scProfile.nextOffset !== null && (
                        <div className="unified-load-more-row">
                          <button
                            type="button"
                            className="discover-show-all-btn"
                            onClick={loadMoreSoundCloudProfileTracks}
                            disabled={scProfileLoadingMore}
                          >
                            {scProfileLoadingMore ? "Loading more tracks…" : "Load more tracks"}
                          </button>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="unified-search-empty">
                      <strong>No public tracks found</strong>
                      <p>This SoundCloud profile has no streamable tracks listed right now.</p>
                    </div>
                  )}
                </div>
              </>
            )
          )}
        </div>
      )}

      {!scProfile && !scProfileLoading && (
        <>
          {matchedArtists.length > 0 && (
            <div className="unified-results-group">
              <div className="unified-results-head">
                <span>ARTISTS IN YOUR LIBRARY</span>
                <small>{matchedArtists.length} artists</small>
              </div>
              <div className="search-artist-strip">
                {matchedArtists.map((artist) => {
                  const norm = normaliseCollectionName(artist);
                  const stats = artistStats.get(norm);
                  const count = stats?.trackCount ?? 0;
                  const albumCount = stats?.albums.size ?? 0;
                  return (
                    <button key={norm} type="button" className="search-artist-pill" onClick={() => onOpenArtist(artist)}>
                      <div className="search-artist-pill-art">
                        <ArtistPortrait artist={artist} geniusToken={geniusToken} />
                      </div>
                      <span className="search-artist-pill-copy">
                        <strong>{artist}</strong>
                        <small>
                          {count} {count === 1 ? "track" : "tracks"}
                          {albumCount > 0 ? ` · ${albumCount} ${albumCount === 1 ? "album" : "albums"}` : ""}
                        </small>
                      </span>
                      <b>↗</b>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {showScArtists && (
            <div className="unified-results-group">
              <div className="unified-results-head">
                <span>SOUNDCLOUD ARTISTS</span>
                <small>{scArtists.length} profiles</small>
              </div>
              <div className="search-artist-strip">
                {scArtists.map((artist) => {
                  const followers = formatCompactCount(artist.followersCount);
                  return (
                    <button
                      key={artist.id}
                      type="button"
                      className="search-artist-pill"
                      onClick={() => openSoundCloudArtist(artist.permalinkUrl, "latest")}
                    >
                      <div className="search-artist-pill-art">
                        <div className="catalogue-artist-photo">
                          {artist.avatarUrl ? (
                            <img src={artist.avatarUrl} alt={artist.username} loading="lazy" />
                          ) : (
                            <span className="catalogue-artist-monogram">
                              {artist.username.slice(0, 2).toUpperCase()}
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="search-artist-pill-copy">
                        <strong>{artist.username}</strong>
                        <small>
                          {followers ? `${followers} followers` : "SoundCloud"}
                          {typeof artist.trackCount === "number" ? ` · ${artist.trackCount} tracks` : ""}
                        </small>
                      </span>
                      <b>↗</b>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {visibleLocalMatches.length > 0 && (
            <div className="unified-results-group">
              <div className="unified-results-head">
                <span>IN YOUR LIBRARY</span>
                <small>
                  {allLocalMatches.length === visibleLocalMatches.length
                    ? `${allLocalMatches.length} matches`
                    : `${visibleLocalMatches.length} of ${allLocalMatches.length}`}
                </small>
              </div>
              <div className="unified-results-list">
                {visibleLocalMatches.map(({ track, index }) => {
                  const displayArtist =
                    resolveTrackArtists(track, knownArtists)[0] || track.artist;
                  return (
                    <div
                      key={`${track.id}-${index}`}
                      className="unified-result-row"
                      onContextMenu={(event) => onContextMenu?.(event, index)}
                    >
                      <div
                        className="unified-result-art"
                        style={{ backgroundImage: track.artwork ? `url(${track.artwork})` : undefined }}
                      >
                        {!track.artwork && "♫"}
                      </div>
                      <div className="unified-result-copy">
                        <strong>{track.title}</strong>
                        <span>
                          <button
                            type="button"
                            className="unified-artist-link"
                            onClick={() => onOpenArtist(displayArtist)}
                            title={`Open ${displayArtist} in your library`}
                          >
                            {displayArtist}
                          </button>
                          {track.album ? ` · ${track.album}` : ""}
                        </span>
                      </div>
                      <TrackStatPills track={track} compact />
                      <span className={`track-source-pill source-${track.source}`}>{sourceLabel(track.source)}</span>
                      <span className="unified-result-time">{track.time}</span>
                      <div className="unified-result-actions">
                        <button type="button" className="is-primary" onClick={() => onPlayLocalIndex(index)}>
                          Play
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {allLocalMatches.length > visibleLocalMatches.length && (
                <div className="unified-load-more-row">
                  <button type="button" className="discover-show-all-btn" onClick={() => setShowAllLocal(true)}>
                    Show all {allLocalMatches.length} library matches
                  </button>
                </div>
              )}
            </div>
          )}

          {visibleRemote.length > 0 && (
            <div className="unified-results-group">
              <div className="unified-results-head">
                <span>STREAMING RESULTS</span>
                <small>{visibleRemote.length} tracks</small>
              </div>
              <div className="unified-results-list">
                {visibleRemote.map((track) => {
                  const saved = isTrackSaved(track);
                  return (
                    <div
                      key={track.id}
                      className="unified-result-row"
                      onContextMenu={(event) => onContextMenuExternalTrack?.(event, track)}
                    >
                      <div
                        className="unified-result-art"
                        style={{ backgroundImage: track.artwork ? `url(${track.artwork})` : undefined }}
                      >
                        {!track.artwork && "♫"}
                      </div>
                      <div className="unified-result-copy">
                        <strong>{track.title}</strong>
                        <span>
                          {renderStreamingArtist(track)}
                          {track.album ? ` · ${track.album}` : ""}
                        </span>
                      </div>
                      <TrackStatPills track={track} compact />
                      <span className={`track-source-pill source-${track.source}`}>{sourceLabel(track.source)}</span>
                      <span className="unified-result-time">{track.time}</span>
                      <div className="unified-result-actions">
                        <button type="button" className="is-primary" onClick={() => handlePlaySearchedTrack(track)}>
                          Play
                        </button>
                        <button type="button" onClick={() => handleQueueSearchedTrack(track)}>
                          Queue
                        </button>
                        <button
                          type="button"
                          className={saved ? "is-saved" : ""}
                          onClick={() => {
                            onAddExternalTrackToLibrary(track);
                            markAdded([track]);
                          }}
                          title={
                            saved
                              ? "Already in your library"
                              : `Save to library (${resolveTrackArtists(track, knownArtists)[0] || track.artist})`
                          }
                        >
                          {saved ? "In Library" : "+ Library"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {canLoadMoreRemote && (
                <div className="unified-load-more-row">
                  <button
                    type="button"
                    className="discover-show-all-btn"
                    onClick={handleLoadMoreRemote}
                    disabled={loadingMore}
                  >
                    {loadingMore ? "Loading more results…" : "Load more streaming results"}
                  </button>
                </div>
              )}
            </div>
          )}

          {(recentQueries.length > 0 || recentSearchTracks.length > 0) && (
            <div className="unified-results-group recently-searched-group">
              <div className="unified-results-head">
                <span>RECENTLY SEARCHED</span>
                <button
                  type="button"
                  className="recent-search-clear-btn"
                  onClick={() => {
                    updateRecentQueries(() => []);
                    updateRecentSearchTracks(() => []);
                  }}
                >
                  Clear history
                </button>
              </div>

              {recentQueries.length > 0 && (
                <div className="recent-search-queries">
                  {recentQueries.map((q) => (
                    <span key={q} className="recent-query-pill">
                      <button
                        type="button"
                        className="recent-query-chip"
                        onClick={() => {
                          setQuery(q);
                          void runSearch(q);
                        }}
                      >
                        <Icon name="search" size={12} />
                        <span>{q}</span>
                      </button>
                      <button
                        type="button"
                        className="recent-query-remove"
                        title={`Remove “${q}” from search history`}
                        aria-label={`Remove ${q} from search history`}
                        onClick={() => updateRecentQueries((prev) => prev.filter((item) => item !== q))}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}

              {recentSearchTracks.length > 0 && (
                <div className="unified-results-list">
                  {recentSearchTracks.map((track) => {
                    const saved = isTrackSaved(track);
                    return (
                      <div
                        key={`recent-${track.id}`}
                        className="unified-result-row"
                        onContextMenu={(event) => onContextMenuExternalTrack?.(event, track)}
                      >
                        <div
                          className="unified-result-art"
                          style={{ backgroundImage: track.artwork ? `url(${track.artwork})` : undefined }}
                        >
                          {!track.artwork && "♫"}
                        </div>
                        <div className="unified-result-copy">
                          <strong>{track.title}</strong>
                          <span>
                            {renderStreamingArtist(track)}
                            {track.album ? ` · ${track.album}` : ""}
                          </span>
                        </div>
                        <TrackStatPills track={track} compact />
                        <span className={`track-source-pill source-${track.source}`}>{sourceLabel(track.source)}</span>
                        <span className="unified-result-time">{track.time}</span>
                        <div className="unified-result-actions">
                          <button type="button" className="is-primary" onClick={() => handlePlaySearchedTrack(track)}>
                            Play
                          </button>
                          <button type="button" onClick={() => handleQueueSearchedTrack(track)}>
                            Queue
                          </button>
                          <button
                            type="button"
                            className={saved ? "is-saved" : ""}
                            onClick={() => {
                              onAddExternalTrackToLibrary(track);
                              markAdded([track]);
                            }}
                            title={
                              saved
                                ? "Already in your library"
                                : `Save to library (${resolveTrackArtists(track, knownArtists)[0] || track.artist})`
                            }
                          >
                            {saved ? "In Library" : "+ Library"}
                          </button>
                          <button
                            type="button"
                            className="recent-search-remove-btn"
                            title="Remove from Recently Searched"
                            aria-label={`Remove ${track.title} from recently searched`}
                            onClick={() =>
                              updateRecentSearchTracks((prev) => prev.filter((item) => item.id !== track.id))
                            }
                          >
                            ×
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {!searching &&
            visibleRemote.length === 0 &&
            !showScArtists &&
            visibleLocalMatches.length === 0 &&
            matchedArtists.length === 0 &&
            recentQueries.length === 0 &&
            recentSearchTracks.length === 0 && (
              <div className="unified-search-empty">
                <strong>{trimmed ? "No matches yet" : "Ready to search or import"}</strong>
                <p>
                  {trimmed
                    ? "Try another search term, or paste a direct Spotify, YouTube / YouTube Music, or SoundCloud link."
                    : "Search artists or songs across Local, SoundCloud, Spotify, and YouTube Music—or paste any link to play and add to your library."}
                </p>
              </div>
            )}
        </>
      )}
    </section>
  );
}
