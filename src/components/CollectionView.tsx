import { useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { dedupeIndexedTracks, sourceLabel, trackKey } from "../types/music";
import type { LibraryView, ListeningHistoryEntry, SavedPlaylist, Track, TrackSource } from "../types/music";
import { Icon, SourceLogo } from "./Icon";
import { TrackRow } from "./TrackRow";

type IndexedTrackRow = {
  track: Track;
  index: number;
  key: string;
  metaBadge?: string;
};

function formatPlayedAgo(playedAt: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - playedAt) / 1000));
  if (diffSec < 60) return "Just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(playedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

const LIBRARY_ROW_HEIGHT = 72;
const LIBRARY_WINDOW_THRESHOLD = 100;

function formatRuntimeSummary(list: Track[]): string {
  let totalSec = 0;
  for (const t of list) {
    if (t.durationSec && Number.isFinite(t.durationSec)) {
      totalSec += t.durationSec;
    } else if (t.time && t.time !== "0:00") {
      const parts = t.time.split(":").map(Number);
      if (parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1])) {
        totalSec += parts[0] * 60 + parts[1];
      }
    }
  }
  if (totalSec <= 0) return "";
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.round((totalSec % 3600) / 60);
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`;
}

type PlaylistCoverDisplay =
  | { kind: "image"; url: string }
  | { kind: "mosaic"; urls: [string, string, string, string] }
  | { kind: "empty" };

function resolvePlaylistCover(
  playlist: SavedPlaylist,
  tracksByKey: Map<string, { track: Track; index: number }>,
): PlaylistCoverDisplay {
  if (playlist.artwork) {
    return { kind: "image", url: playlist.artwork };
  }
  const uniqueCovers: string[] = [];
  const seen = new Set<string>();
  for (const key of playlist.trackKeys) {
    const art = tracksByKey.get(key)?.track.artwork;
    if (!art || seen.has(art)) continue;
    seen.add(art);
    uniqueCovers.push(art);
    if (uniqueCovers.length >= 4) break;
  }
  if (uniqueCovers.length >= 4) {
    return {
      kind: "mosaic",
      urls: [uniqueCovers[0], uniqueCovers[1], uniqueCovers[2], uniqueCovers[3]],
    };
  }
  if (uniqueCovers.length > 0) {
    return { kind: "image", url: uniqueCovers[0] };
  }
  return { kind: "empty" };
}

function resolvePlaylistBadgeSource(
  playlist: SavedPlaylist,
  tracksByKey: Map<string, { track: Track; index: number }>,
): TrackSource {
  if (playlist.source) return playlist.source;
  const counts = new Map<TrackSource, number>();
  for (const key of playlist.trackKeys) {
    const src = tracksByKey.get(key)?.track.source;
    if (!src) continue;
    counts.set(src, (counts.get(src) || 0) + 1);
  }
  if (counts.size === 1) {
    const only = counts.keys().next().value;
    if (only) return only;
  }
  return "local";
}

function PlaylistCoverArtwork({
  name,
  cover,
  source,
}: {
  name: string;
  cover: PlaylistCoverDisplay;
  source: TrackSource;
}) {
  return (
    <div className="collection-playlist-cover">
      {cover.kind === "image" ? (
        <img src={cover.url} alt={name} loading="lazy" />
      ) : cover.kind === "mosaic" ? (
        <div className="collection-playlist-mosaic" aria-hidden="true">
          {cover.urls.map((url, idx) => (
            <img key={`${url}-${idx}`} src={url} alt="" loading="lazy" />
          ))}
        </div>
      ) : (
        <span className="collection-playlist-icon">♫</span>
      )}
      <span
        className={`playlist-platform-badge is-${source}`}
        title={source === "local" ? "Local Playlist" : `${sourceLabel(source)} Playlist`}
        aria-label={`${sourceLabel(source)} playlist`}
      >
        <SourceLogo source={source} size={13} />
      </span>
    </div>
  );
}

export function CollectionView({
  libraryView,
  tracks,
  tracksByKey,
  likedTrackKeySet,
  platformLikedTrackKeySet,
  recentTrackKeys,
  listeningHistory = [],
  onClearHistory,
  onRemoveHistoryEntry,
  onOpenSearch,
  savedPlaylists,
  selectedPlaylistName,
  onSelectPlaylistName,
  librarySearch,
  onLibrarySearchChange,
  librarySort,
  onLibrarySortChange,
  librarySortDirection,
  onToggleLibrarySortDirection,
  libraryFilter,
  onLibraryFilterChange,
  onClearLibraryTools,
  selectedLibraryKeys,
  onSelectedLibraryKeysChange,
  currentTrack,
  isPlaying,
  onPlayTrack,
  onOpenTrackMenu,
  onAddSelectionToQueue,
  onToggleSelectionFavourite,
  onAddSelectionToPlaylist,
  onCreatePlaylist,
  onImportPlaylist,
  onImportSpotifyFile,
  onImportSoundCloudLibrary,
  onImportYouTubeLibrary,
  onRefreshPlaylist,
  onRenamePlaylist,
  onDeletePlaylist,
  onRemoveFromPlaylist,
  onReorderPlaylistTrack,
  onUpdatePlaylistCover,
  onPlayCollection,
  onRemoveSelectionFromLibrary,
  onImportMusicClick,
}: {
  libraryView: Exclude<LibraryView, "discover" | "search">;
  tracks: Track[];
  tracksByKey: Map<string, { track: Track; index: number }>;
  likedTrackKeySet: Set<string>;
  platformLikedTrackKeySet: Set<string>;
  recentTrackKeys: string[];
  listeningHistory?: ListeningHistoryEntry[];
  onClearHistory?: () => void;
  onRemoveHistoryEntry?: (key: string) => void;
  onOpenSearch?: () => void;
  savedPlaylists: SavedPlaylist[];
  selectedPlaylistName: string | null;
  onSelectPlaylistName: (name: string | null) => void;
  librarySearch: string;
  onLibrarySearchChange: (value: string) => void;
  librarySort: string;
  onLibrarySortChange: (value: string) => void;
  librarySortDirection: "asc" | "desc";
  onToggleLibrarySortDirection: () => void;
  libraryFilter: string;
  onLibraryFilterChange: (value: string) => void;
  onClearLibraryTools: () => void;
  selectedLibraryKeys: string[];
  onSelectedLibraryKeysChange: (updater: string[] | ((current: string[]) => string[])) => void;
  currentTrack: number | null;
  isPlaying: boolean;
  onPlayTrack: (index: number) => void;
  onOpenTrackMenu: (event: ReactMouseEvent<HTMLElement>, index: number) => void;
  onAddSelectionToQueue: (playNext: boolean) => void;
  onToggleSelectionFavourite: () => void;
  onAddSelectionToPlaylist: () => void;
  onCreatePlaylist: () => void;
  onImportPlaylist: () => void;
  onImportSpotifyFile?: () => void;
  onImportSoundCloudLibrary?: () => Promise<void>;
  onImportYouTubeLibrary?: () => Promise<void>;
  onRefreshPlaylist: (name: string) => void;
  onRenamePlaylist: (name: string) => void;
  onDeletePlaylist: (name: string) => void;
  onRemoveFromPlaylist: (playlistName: string, key: string) => void;
  onReorderPlaylistTrack?: (playlistName: string, fromKey: string, toKey: string) => void;
  onUpdatePlaylistCover?: (playlistName: string, artwork?: string) => void;
  onPlayCollection: (indexes: number[], shuffle: boolean) => void;
  onRemoveSelectionFromLibrary: () => void;
  onImportMusicClick: () => void;
}) {
  const librarySelectionAnchorRef = useRef<number | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const playlistCoverInputRef = useRef<HTMLInputElement>(null);
  const [draggedTrackKey, setDraggedTrackKey] = useState<string | null>(null);
  const [dragOverTrackKey, setDragOverTrackKey] = useState<string | null>(null);
  const [platformImportBusy, setPlatformImportBusy] = useState(false);
  const dragOverRef = useRef<string | null>(null);
  dragOverRef.current = dragOverTrackKey;

  useEffect(() => {
    if (!draggedTrackKey) return;
    document.body.style.cursor = "grabbing";
    const handlePointerMove = (event: PointerEvent) => {
      const targetRow = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>("[data-playlist-key]");
      const targetKey = targetRow?.dataset.playlistKey ?? null;
      if (targetKey !== dragOverRef.current) {
        setDragOverTrackKey(targetKey);
      }
    };
    const handlePointerUp = () => {
      const targetKey = dragOverRef.current;
      if (targetKey && targetKey !== draggedTrackKey && selectedPlaylistName) {
        onReorderPlaylistTrack?.(selectedPlaylistName, draggedTrackKey, targetKey);
      }
      setDraggedTrackKey(null);
      setDragOverTrackKey(null);
      document.body.style.cursor = "";
    };
    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp, { once: true });
    window.addEventListener("pointercancel", handlePointerUp, { once: true });
    return () => {
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
      window.removeEventListener("pointercancel", handlePointerUp);
    };
  }, [draggedTrackKey, onReorderPlaylistTrack, selectedPlaylistName]);
  const [windowRange, setWindowRange] = useState({ start: 0, end: 60 });
  const [sourceFilter, setSourceFilter] = useState<"all" | TrackSource>("all");
  const [historySearch, setHistorySearch] = useState("");
  const [historySourceFilter, setHistorySourceFilter] = useState<"all" | TrackSource>("all");
  const [activePlatformTab, setActivePlatformTab] = useState<TrackSource>("soundcloud");
  const [platformSubTab, setPlatformSubTab] = useState<"playlists" | "likes" | "tracks">("playlists");
  const [playlistSearch, setPlaylistSearch] = useState("");
  const [favouritesSearch, setFavouritesSearch] = useState("");
  const [hideDuplicates, setHideDuplicates] = useState<boolean>(() => {
    try {
      return localStorage.getItem("untitled-hide-duplicates") !== "false";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("untitled-hide-duplicates", String(hideDuplicates));
    } catch {
      /* storage unavailable */
    }
  }, [hideDuplicates]);

  useEffect(() => {
    const sync = () => {
      try {
        setHideDuplicates(localStorage.getItem("untitled-hide-duplicates") !== "false");
      } catch {
        /* ignore */
      }
    };
    window.addEventListener("untitled-settings-sync", sync);
    return () => window.removeEventListener("untitled-settings-sync", sync);
  }, []);

  const libraryTracks = useMemo(() => tracks.filter((t) => !t.ephemeral), [tracks]);

  const keyedTracks = useMemo<IndexedTrackRow[]>(
    () =>
      tracks
        .map((track, index) => ({ track, index, key: trackKey(track) }))
        .filter(({ track }) => !track.ephemeral),
    [tracks],
  );

  const sourceCounts = useMemo(() => {
    const counts: Record<TrackSource, number> = { local: 0, soundcloud: 0, youtube: 0, spotify: 0, apple: 0 };
    for (const track of libraryTracks) {
      counts[track.source] = (counts[track.source] || 0) + 1;
    }
    return counts;
  }, [libraryTracks]);

  const totalRuntimeText = useMemo(() => formatRuntimeSummary(libraryTracks), [libraryTracks]);

  const selectedKeySet = useMemo(() => new Set(selectedLibraryKeys), [selectedLibraryKeys]);

  const platformPlaylists = useMemo(() => {
    return savedPlaylists.filter((pl) => resolvePlaylistBadgeSource(pl, tracksByKey) === activePlatformTab);
  }, [activePlatformTab, savedPlaylists, tracksByKey]);

  const { rows, hiddenDuplicates } = useMemo<{ rows: IndexedTrackRow[]; hiddenDuplicates: number }>(() => {
    if (libraryView === "recent") {
      const q = historySearch.trim().toLocaleLowerCase();
      const sourceEntries = listeningHistory.length > 0
        ? listeningHistory
        : recentTrackKeys.map((key) => ({ key, playedAt: 0, playCount: 1 }));
      const list = sourceEntries
        .map((entry): IndexedTrackRow | null => {
          const found = tracksByKey.get(entry.key);
          if (!found) return null;
          if (historySourceFilter !== "all" && found.track.source !== historySourceFilter) return null;
          if (q && !`${found.track.title} ${found.track.artist} ${found.track.album || ""}`.toLocaleLowerCase().includes(q)) {
            return null;
          }
          const timeStr = entry.playedAt ? formatPlayedAgo(entry.playedAt) : "";
          const countStr = entry.playCount && entry.playCount > 1 ? `${entry.playCount}×` : "";
          const metaBadge = [timeStr, countStr].filter(Boolean).join(" · ") || undefined;
          return { track: found.track, index: found.index, key: entry.key, metaBadge };
        })
        .filter((item): item is IndexedTrackRow => Boolean(item));
      return { rows: list, hiddenDuplicates: 0 };
    }
    if (libraryView === "platforms") {
      if (platformSubTab === "likes") {
        const list = keyedTracks.filter(
          ({ track, key }) => track.source === activePlatformTab && platformLikedTrackKeySet.has(key),
        );
        const deduped = dedupeIndexedTracks(list, platformLikedTrackKeySet);
        return { rows: deduped.rows, hiddenDuplicates: deduped.hiddenCount };
      }
      if (platformSubTab === "tracks") {
        const list = keyedTracks.filter(({ track }) => track.source === activePlatformTab);
        return { rows: list, hiddenDuplicates: 0 };
      }
      if (selectedPlaylistName) {
        const playlist = savedPlaylists.find((item) => item.name === selectedPlaylistName);
        if (!playlist) return { rows: [], hiddenDuplicates: 0 };
        const q = playlistSearch.trim().toLocaleLowerCase();
        const list = playlist.trackKeys
          .map((key) => {
            const entry = tracksByKey.get(key);
            if (!entry) return null;
            if (q && !`${entry.track.title} ${entry.track.artist} ${entry.track.album || ""}`.toLocaleLowerCase().includes(q)) {
              return null;
            }
            return { track: entry.track, index: entry.index, key };
          })
          .filter((item): item is IndexedTrackRow => Boolean(item));
        return { rows: list, hiddenDuplicates: 0 };
      }
      return { rows: [], hiddenDuplicates: 0 };
    }
    if (libraryView === "favourites") {
      const q = favouritesSearch.trim().toLocaleLowerCase();
      const list = keyedTracks.filter(
        ({ track, key }) =>
          likedTrackKeySet.has(key) &&
          (!q || `${track.title} ${track.artist} ${track.album || ""}`.toLocaleLowerCase().includes(q)),
      );
      const deduped = dedupeIndexedTracks(list, likedTrackKeySet);
      return { rows: deduped.rows, hiddenDuplicates: deduped.hiddenCount };
    }
    if (libraryView === "playlists") {
      const playlist = savedPlaylists.find((item) => item.name === selectedPlaylistName);
      if (!playlist) return { rows: [], hiddenDuplicates: 0 };
      const q = playlistSearch.trim().toLocaleLowerCase();
      const list = playlist.trackKeys
        .map((key) => {
          const entry = tracksByKey.get(key);
          if (!entry) return null;
          if (q && !`${entry.track.title} ${entry.track.artist} ${entry.track.album || ""}`.toLocaleLowerCase().includes(q)) {
            return null;
          }
          return { track: entry.track, index: entry.index, key };
        })
        .filter((item): item is IndexedTrackRow => Boolean(item));
      return { rows: list, hiddenDuplicates: 0 };
    }

    const query = librarySearch.trim().toLocaleLowerCase();
    const filtered = keyedTracks.filter(({ track, key }) => {
      const matchesSource = sourceFilter === "all" || track.source === sourceFilter;
      const matchesSearch =
        !query || `${track.title} ${track.artist} ${track.album || ""}`.toLocaleLowerCase().includes(query);
      const matchesFilter =
        libraryFilter === "all" ||
        (libraryFilter === "favourites" && likedTrackKeySet.has(key)) ||
        (libraryFilter === "albums" && Boolean(track.album?.trim())) ||
        (libraryFilter === "singles" && !track.album?.trim());
      return matchesSource && matchesSearch && matchesFilter;
    });

    const direction = librarySortDirection === "asc" ? 1 : -1;
    const sorted = [...filtered].sort((a, b) => {
      if (librarySort === "recent") {
        return (a.index - b.index) * direction;
      }
      if (librarySort === "duration") {
        const seconds = (t: Track) => {
          if (t.durationSec && Number.isFinite(t.durationSec)) return t.durationSec;
          const parts = (t.time || "").split(":").map(Number);
          return parts.length === 2 ? parts[0] * 60 + parts[1] : 0;
        };
        return (seconds(a.track) - seconds(b.track)) * direction;
      }
      const av =
        librarySort === "artist"
          ? a.track.artist
          : librarySort === "album"
            ? a.track.album || ""
            : librarySort === "source"
              ? sourceLabel(a.track.source)
              : a.track.title;
      const bv =
        librarySort === "artist"
          ? b.track.artist
          : librarySort === "album"
            ? b.track.album || ""
            : librarySort === "source"
              ? sourceLabel(b.track.source)
              : b.track.title;
      return av.localeCompare(bv, undefined, { numeric: true, sensitivity: "base" }) * direction;
    });

    if (!hideDuplicates) {
      return { rows: sorted, hiddenDuplicates: 0 };
    }
    const deduped = dedupeIndexedTracks(sorted, likedTrackKeySet);
    return { rows: deduped.rows, hiddenDuplicates: deduped.hiddenCount };
  }, [
    activePlatformTab,
    favouritesSearch,
    hideDuplicates,
    historySearch,
    historySourceFilter,
    keyedTracks,
    libraryFilter,
    librarySearch,
    librarySort,
    librarySortDirection,
    libraryView,
    likedTrackKeySet,
    platformLikedTrackKeySet,
    listeningHistory,
    platformSubTab,
    playlistSearch,
    recentTrackKeys,
    savedPlaylists,
    selectedPlaylistName,
    sourceFilter,
    tracksByKey,
  ]);

  const shouldWindow = rows.length > LIBRARY_WINDOW_THRESHOLD;

  useEffect(() => {
    if (!shouldWindow) return;
    const listEl = listRef.current;
    const scroller = listEl?.closest<HTMLElement>(".main-content");
    if (!listEl || !scroller) return;

    let frame = 0;
    const computeWindow = () => {
      frame = 0;
      const scrollerRect = scroller.getBoundingClientRect();
      const listRect = listEl.getBoundingClientRect();
      const offsetTop = Math.max(0, scrollerRect.top - listRect.top);
      const viewportHeight = scroller.clientHeight || window.innerHeight;
      const overscan = 10;
      const start = Math.max(0, Math.floor(offsetTop / LIBRARY_ROW_HEIGHT) - overscan);
      const visibleCount = Math.ceil(viewportHeight / LIBRARY_ROW_HEIGHT) + overscan * 2;
      const end = Math.min(rows.length, start + visibleCount);
      setWindowRange((current) => (current.start === start && current.end === end ? current : { start, end }));
    };

    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(computeWindow);
    };

    computeWindow();
    scroller.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      if (frame) cancelAnimationFrame(frame);
      scroller.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [rows.length, shouldWindow]);

  const visibleStart = shouldWindow ? Math.min(windowRange.start, rows.length) : 0;
  const visibleEnd = shouldWindow ? Math.min(windowRange.end, rows.length) : rows.length;
  const visibleRows = shouldWindow ? rows.slice(visibleStart, visibleEnd) : rows;
  const topSpacer = shouldWindow ? visibleStart * LIBRARY_ROW_HEIGHT : 0;
  const bottomSpacer = shouldWindow ? Math.max(0, (rows.length - visibleEnd) * LIBRARY_ROW_HEIGHT) : 0;

  const selectedAllLiked =
    selectedLibraryKeys.length > 0 && selectedLibraryKeys.every((key) => likedTrackKeySet.has(key));

  const heading =
    libraryView === "library"
      ? "My Library"
      : libraryView === "recent"
        ? "Music History"
        : libraryView === "favourites"
          ? "Favourites"
          : libraryView === "platforms"
            ? `${sourceLabel(activePlatformTab)} Hub`
            : selectedPlaylistName || "Your Playlists";

  const playlistTrackCount = rows.length;

  const activePlaylist = useMemo(
    () =>
      libraryView === "playlists" && selectedPlaylistName
        ? savedPlaylists.find((item) => item.name === selectedPlaylistName) ?? null
        : null,
    [libraryView, savedPlaylists, selectedPlaylistName],
  );
  const activePlaylistCover = useMemo(
    () => (activePlaylist ? resolvePlaylistCover(activePlaylist, tracksByKey) : null),
    [activePlaylist, tracksByKey],
  );
  const activePlaylistSource = useMemo(
    () => (activePlaylist ? resolvePlaylistBadgeSource(activePlaylist, tracksByKey) : null),
    [activePlaylist, tracksByKey],
  );

  async function handlePlaylistCoverFile(file: File | null) {
    if (!file || !selectedPlaylistName || !onUpdatePlaylistCover) return;
    if (!file.type.startsWith("image/")) return;
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("Could not read image"));
        reader.onload = () => {
          const img = new Image();
          img.onerror = () => reject(new Error("Invalid image"));
          img.onload = () => {
            const maxDim = 512;
            const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
            const w = Math.max(1, Math.round(img.width * scale));
            const h = Math.max(1, Math.round(img.height * scale));
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext("2d");
            if (!ctx) {
              reject(new Error("Canvas unavailable"));
              return;
            }
            ctx.drawImage(img, 0, 0, w, h);
            resolve(canvas.toDataURL("image/jpeg", 0.86));
          };
          img.src = String(reader.result || "");
        };
        reader.readAsDataURL(file);
      });
      onUpdatePlaylistCover(selectedPlaylistName, dataUrl);
    } catch {
      /* ignore invalid image */
    }
  }

  return (
    <section className="collection-page">
      <input
        ref={playlistCoverInputRef}
        type="file"
        accept="image/*"
        style={{ display: "none" }}
        onChange={(event) => {
          void handlePlaylistCoverFile(event.target.files?.[0] || null);
          event.target.value = "";
        }}
      />
      {activePlaylist && activePlaylistCover && activePlaylistSource ? (
        <div className="playlist-hero-card">
          <div className="playlist-hero-top">
            <button type="button" className="playlist-hero-back" onClick={() => onSelectPlaylistName(null)}>
              ← All playlists
            </button>
            <span className="eyebrow">PLAYLIST · {sourceLabel(activePlaylistSource).toUpperCase()}</span>
          </div>
          <div className="playlist-hero-body">
            <div
              className="playlist-hero-cover"
              onClick={() => onUpdatePlaylistCover && playlistCoverInputRef.current?.click()}
              title={onUpdatePlaylistCover ? "Click to change playlist cover" : undefined}
              role={onUpdatePlaylistCover ? "button" : undefined}
              tabIndex={onUpdatePlaylistCover ? 0 : undefined}
            >
              <PlaylistCoverArtwork
                name={activePlaylist.name}
                cover={activePlaylistCover}
                source={activePlaylistSource}
              />
              {onUpdatePlaylistCover && <span className="playlist-hero-cover-edit">Change cover</span>}
            </div>
            <div className="playlist-hero-meta">
              <h1>{activePlaylist.name}</h1>
              <p className="playlist-hero-stats">
                {playlistTrackCount} {playlistTrackCount === 1 ? "song" : "songs"}
                {rows.length > 0 && formatRuntimeSummary(rows.map((r) => r.track))
                  ? ` · ${formatRuntimeSummary(rows.map((r) => r.track))}`
                  : ""}
              </p>
              <div className="playlist-hero-actions">
                {rows.length > 0 && (
                  <>
                    <button
                      type="button"
                      className="collection-primary"
                      onClick={() => onPlayCollection(rows.map((r) => r.index), false)}
                    >
                      ▶ Play
                    </button>
                    <button type="button" onClick={() => onPlayCollection(rows.map((r) => r.index), true)}>
                      Shuffle
                    </button>
                  </>
                )}
                <button type="button" onClick={() => onRefreshPlaylist(activePlaylist.name)}>
                  ↻ Refresh
                </button>
                {onUpdatePlaylistCover && activePlaylist.artwork && (
                  <button type="button" onClick={() => onUpdatePlaylistCover(activePlaylist.name, undefined)}>
                    Reset cover
                  </button>
                )}
                <button type="button" onClick={() => onRenamePlaylist(activePlaylist.name)}>
                  Rename
                </button>
                <button type="button" className="is-danger" onClick={() => onDeletePlaylist(activePlaylist.name)}>
                  Delete
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : (
      <div className="collection-page-heading">
        <div className="collection-heading-main">
          <div>
            <p className="eyebrow">
              {libraryView === "recent"
                ? "LISTENING HISTORY"
                : libraryView === "platforms"
                  ? "PLATFORM HUB"
                  : "YOUR COLLECTION"}
            </p>
            <h1>{heading}</h1>
            <p>
              {libraryView === "library"
                ? `${libraryTracks.length.toLocaleString()} songs in your unified library${totalRuntimeText ? ` · ${totalRuntimeText}` : ""}`
                : libraryView === "recent"
                  ? `${rows.length.toLocaleString()} ${rows.length === 1 ? "song" : "songs"} in your listening history, newest first`
                  : libraryView === "favourites"
                    ? "The songs you've saved close"
                    : libraryView === "platforms"
                      ? `${sourceCounts[activePlatformTab].toLocaleString()} tracks · ${platformPlaylists.length} playlists`
                      : `${savedPlaylists.length} ${savedPlaylists.length === 1 ? "playlist" : "playlists"}`}
            </p>
          </div>
        </div>
        {libraryView === "library" && (
          <div className="collection-actions">
            {rows.length > 0 && (
              <>
                <button
                  type="button"
                  className="collection-primary"
                  onClick={() => onPlayCollection(rows.map((r) => r.index), false)}
                >
                  ▶ Play
                </button>
                <button type="button" onClick={() => onPlayCollection(rows.map((r) => r.index), true)}>
                  Shuffle
                </button>
              </>
            )}
            <button type="button" onClick={onImportMusicClick}>
              ＋ Import folder
            </button>
          </div>
        )}
        {libraryView === "playlists" && !selectedPlaylistName && (
            <div className="collection-actions">
              <button type="button" onClick={onImportPlaylist}>
                Import link
              </button>
              {onImportSpotifyFile && (
                <button
                  type="button"
                  onClick={onImportSpotifyFile}
                  title="Import full 283+ track playlists or Liked Songs from Spotify CSV / JSON export"
                >
                  Import CSV / JSON
                </button>
              )}
              <button type="button" className="collection-primary" onClick={onCreatePlaylist}>
                ＋ New playlist
              </button>
            </div>
        )}
        {(libraryView === "favourites" || libraryView === "recent") && (
          <div className="collection-actions">
            {rows.length > 0 && (
              <>
                <button
                  type="button"
                  className="collection-primary"
                  onClick={() => onPlayCollection(rows.map((r) => r.index), false)}
                >
                  ▶ Play
                </button>
                <button type="button" onClick={() => onPlayCollection(rows.map((r) => r.index), true)}>
                  Shuffle
                </button>
              </>
            )}
            {libraryView === "recent" && (listeningHistory.length > 0 || recentTrackKeys.length > 0) && onClearHistory && (
              <button type="button" className="is-danger" onClick={onClearHistory}>
                Clear history
              </button>
            )}
          </div>
        )}
        {libraryView === "platforms" && (
          <div className="collection-actions">
            {rows.length > 0 && (
              <>
                <button
                  type="button"
                  className="collection-primary"
                  onClick={() => onPlayCollection(rows.map((r) => r.index), false)}
                >
                  ▶ Play
                </button>
                <button type="button" onClick={() => onPlayCollection(rows.map((r) => r.index), true)}>
                  Shuffle
                </button>
              </>
            )}
            {onOpenSearch && (
              <button type="button" onClick={onOpenSearch}>
                Search {sourceLabel(activePlatformTab)}
              </button>
            )}
          </div>
        )}
      </div>
      )}

      {libraryView === "platforms" && (
        <div className="platform-hub-controls">
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
              gap: 12,
              marginBottom: 14,
            }}
          >
            {(["soundcloud", "spotify", "youtube", "apple"] as const).map((src) => {
              const isSelected = activePlatformTab === src;
              const plCount = savedPlaylists.filter(
                (pl) => resolvePlaylistBadgeSource(pl, tracksByKey) === src,
              ).length;
              return (
                <div
                  key={src}
                  role="tab"
                  tabIndex={0}
                  aria-selected={isSelected}
                  onClick={() => {
                    setActivePlatformTab(src);
                    onSelectPlaylistName(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      setActivePlatformTab(src);
                      onSelectPlaylistName(null);
                    }
                  }}
                  className={`platform-tile${isSelected ? " is-selected" : ""}`}
                  style={{
                    cursor: "pointer",
                    borderColor: isSelected ? "var(--accent, #a855f7)" : undefined,
                    boxShadow: isSelected ? "0 0 0 1px var(--accent, #a855f7)" : undefined,
                  }}
                >
                  <div className="platform-tile-head">
                    <div className={`platform-brand ${src}-brand`}>
                      <SourceLogo source={src} size={18} />
                    </div>
                    <span className={`platform-status-badge${sourceCounts[src] > 0 || plCount > 0 ? " is-connected" : ""}`}>
                      {sourceCounts[src].toLocaleString()} TRACKS · {plCount} PLAYLISTS
                    </span>
                  </div>
                  <div className="platform-copy">
                    <strong>{sourceLabel(src)}</strong>
                    <small>
                      {src === "soundcloud"
                        ? "Import liked songs & playlists, or search SoundCloud directly."
                        : src === "spotify"
                          ? "Import full playlists via CSV / JSON or paste a Spotify link."
                          : src === "apple"
                            ? "Search Apple Music catalog or import Apple Music album & song links."
                            : "Import your Liked Music & playlists, or search YouTube Music."}
                    </small>
                  </div>
                  <div className="platform-action-row" onClick={(e) => e.stopPropagation()}>
                    {src === "soundcloud" && onImportSoundCloudLibrary && (
                      <button
                        type="button"
                        disabled={platformImportBusy}
                        onClick={() => {
                          setActivePlatformTab("soundcloud");
                          setPlatformImportBusy(true);
                          void onImportSoundCloudLibrary().finally(() => setPlatformImportBusy(false));
                        }}
                      >
                        {platformImportBusy ? "Importing…" : "Import Likes & Playlists"}
                      </button>
                    )}
                    {src === "youtube" && onImportYouTubeLibrary && (
                      <button
                        type="button"
                        disabled={platformImportBusy}
                        onClick={() => {
                          setActivePlatformTab("youtube");
                          setPlatformImportBusy(true);
                          void onImportYouTubeLibrary().finally(() => setPlatformImportBusy(false));
                        }}
                      >
                        {platformImportBusy ? "Importing…" : "Import Likes & Playlists"}
                      </button>
                    )}
                    {src === "spotify" && onImportSpotifyFile && (
                      <button
                        type="button"
                        onClick={() => {
                          setActivePlatformTab("spotify");
                          onImportSpotifyFile();
                        }}
                      >
                        Import CSV / JSON
                      </button>
                    )}
                    <button
                      type="button"
                      className="is-subtle"
                      onClick={() => {
                        setActivePlatformTab(src);
                        onImportPlaylist();
                      }}
                    >
                      Import link
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="library-source-pills" role="tablist" aria-label="Platform sections">
            {(
              [
                { id: "playlists", label: "Playlists", count: platformPlaylists.length },
                {
                  id: "likes",
                  label: "Likes",
                  count: keyedTracks.filter(
                    ({ track, key }) => track.source === activePlatformTab && platformLikedTrackKeySet.has(key),
                  ).length,
                },
                { id: "tracks", label: "All Tracks", count: sourceCounts[activePlatformTab] },
              ] as const
            ).map((sub) => (
              <button
                key={sub.id}
                type="button"
                role="tab"
                aria-selected={platformSubTab === sub.id}
                className={`library-source-pill${platformSubTab === sub.id ? " is-active" : ""}`}
                onClick={() => {
                  setPlatformSubTab(sub.id);
                  if (sub.id !== "playlists") onSelectPlaylistName(null);
                }}
              >
                <span>{sub.label}</span>
                <strong>{sub.count.toLocaleString()}</strong>
              </button>
            ))}
            {platformSubTab === "playlists" && selectedPlaylistName && (
              <button type="button" className="library-clear-tools" onClick={() => onSelectPlaylistName(null)}>
                ← Back to {sourceLabel(activePlatformTab)} playlists
              </button>
            )}
          </div>
        </div>
      )}

      {libraryView === "recent" && (
        <div className="library-tools library-tools-premium" aria-label="Filter listening history">
          <label className="library-search">
            <Icon name="search" size={16} />
            <input
              value={historySearch}
              onChange={(event) => setHistorySearch(event.target.value)}
              placeholder="Search your listening history…"
              aria-label="Search listening history"
            />
          </label>
          <div className="library-source-pills" style={{ margin: 0 }}>
            {(["all", "local", "soundcloud", "youtube", "spotify"] as const).map((src) => (
              <button
                key={src}
                type="button"
                className={`library-source-pill${historySourceFilter === src ? " is-active" : ""}`}
                onClick={() => setHistorySourceFilter(src)}
              >
                <span>{src === "all" ? "All" : sourceLabel(src)}</span>
              </button>
            ))}
          </div>
          {(historySearch || historySourceFilter !== "all") && (
            <button
              type="button"
              className="library-clear-tools"
              onClick={() => {
                setHistorySearch("");
                setHistorySourceFilter("all");
              }}
            >
              Clear
            </button>
          )}
        </div>
      )}

      {libraryView === "library" && (
        <>
          <div className="library-source-pills" aria-label="Filter library by platform">
            {(
              [
                { id: "all", label: "All Sources", count: tracks.length },
                { id: "local", label: "Local", count: sourceCounts.local },
                { id: "soundcloud", label: "SoundCloud", count: sourceCounts.soundcloud },
                { id: "youtube", label: "YouTube Music", count: sourceCounts.youtube },
                { id: "spotify", label: "Spotify", count: sourceCounts.spotify },
              ] as const
            )
              .filter((pill) => pill.id === "all" || pill.count > 0)
              .map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  className={`library-source-pill${sourceFilter === pill.id ? " is-active" : ""}`}
                  onClick={() => setSourceFilter(pill.id)}
                >
                  <span>{pill.label}</span>
                  <strong>{pill.count.toLocaleString()}</strong>
                </button>
              ))}
          </div>

          <div className="library-tools library-tools-premium" aria-label="Sort and filter your library">
            <label className="library-search">
              <Icon name="search" size={16} />
              <input
                value={librarySearch}
                onChange={(event) => onLibrarySearchChange(event.target.value)}
                placeholder="Search title, artist, album across all sources…"
                aria-label="Search library"
              />
            </label>
            <label className="library-tool-select">
              <span>Sort</span>
              <select value={librarySort} onChange={(event) => onLibrarySortChange(event.target.value)}>
                <option value="title">Title</option>
                <option value="artist">Artist</option>
                <option value="album">Album</option>
                <option value="duration">Duration</option>
                <option value="source">Platform</option>
                <option value="recent">Added Order</option>
              </select>
            </label>
            <button
              className="library-sort-direction"
              onClick={onToggleLibrarySortDirection}
              title={librarySortDirection === "asc" ? "Ascending" : "Descending"}
            >
              {librarySortDirection === "asc" ? "↑ Asc" : "↓ Desc"}
            </button>
            <label className="library-tool-select">
              <span>Show</span>
              <select value={libraryFilter} onChange={(event) => onLibraryFilterChange(event.target.value)}>
                <option value="all">Everything</option>
                <option value="favourites">Favourites</option>
                <option value="albums">Album tracks</option>
                <option value="singles">Singles</option>
              </select>
            </label>
            <button
              type="button"
              className={`library-sort-direction${hideDuplicates ? " is-active" : ""}`}
              aria-pressed={hideDuplicates}
              onClick={() => setHideDuplicates((value) => !value)}
              title="Collapse matching songs found across multiple platforms (keeps Local copies first)"
            >
              {hideDuplicates
                ? `Duplicates hidden${hiddenDuplicates > 0 ? ` (${hiddenDuplicates})` : ""}`
                : "Hide duplicates"}
            </button>
            {(sourceFilter !== "all" ||
              hideDuplicates ||
              librarySearch ||
              libraryFilter !== "all" ||
              librarySort !== "title" ||
              librarySortDirection !== "asc") && (
              <button
                className="library-clear-tools"
                onClick={() => {
                  setSourceFilter("all");
                  setHideDuplicates(false);
                  onClearLibraryTools();
                }}
              >
                Clear
              </button>
            )}
            <span className="library-results-count">
              <strong>{rows.length.toLocaleString()}</strong> {rows.length === 1 ? "track" : "tracks"}
            </span>
          </div>

          <div className="library-selection-bar">
            <div>
              <strong>
                {selectedLibraryKeys.length ? `${selectedLibraryKeys.length.toLocaleString()} selected` : "Multi-select"}
              </strong>
              <span>
                {selectedLibraryKeys.length
                  ? "Batch actions ready for your selection"
                  : "Click to play · Ctrl / ⌘ click or Shift click to select multiple"}
              </span>
            </div>
            <div className="library-selection-actions">
              {selectedLibraryKeys.length > 0 && (
                <>
                  <button onClick={() => onAddSelectionToQueue(true)}>Play next</button>
                  <button onClick={() => onAddSelectionToQueue(false)}>Add to queue</button>
                  <button onClick={onToggleSelectionFavourite}>{selectedAllLiked ? "Unfavourite" : "Favourite"}</button>
                  <button onClick={onAddSelectionToPlaylist}>Add to playlist</button>
                  <button className="library-selection-danger" onClick={onRemoveSelectionFromLibrary}>
                    Remove
                  </button>
                  <button className="library-selection-clear" onClick={() => onSelectedLibraryKeysChange([])}>
                    Clear
                  </button>
                </>
              )}
              <button
                className="library-select-all"
                onClick={() => onSelectedLibraryKeysChange(rows.map(({ key }) => key))}
              >
                Select all ({rows.length.toLocaleString()})
              </button>
            </div>
          </div>
        </>
      )}

      {libraryView === "favourites" && (
        <div className="library-tools library-tools-premium" aria-label="Search favourites">
          <label className="library-search">
            <Icon name="search" size={16} />
            <input
              value={favouritesSearch}
              onChange={(event) => setFavouritesSearch(event.target.value)}
              placeholder="Search your favourite songs…"
              aria-label="Search favourites"
            />
          </label>
          {favouritesSearch && (
            <button
              type="button"
              className="library-clear-tools"
              onClick={() => setFavouritesSearch("")}
            >
              Clear
            </button>
          )}
          <span className="library-results-count">
            <strong>{rows.length.toLocaleString()}</strong> {rows.length === 1 ? "track" : "tracks"}
          </span>
        </div>
      )}

      {(libraryView === "playlists" || (libraryView === "platforms" && platformSubTab === "playlists")) && (
        <div className="library-tools library-tools-premium" aria-label="Search playlists">
          <label className="library-search">
            <Icon name="search" size={16} />
            <input
              value={playlistSearch}
              onChange={(event) => setPlaylistSearch(event.target.value)}
              placeholder={
                selectedPlaylistName
                  ? `Search songs in ${selectedPlaylistName}…`
                  : "Search playlists…"
              }
              aria-label={selectedPlaylistName ? `Search songs in ${selectedPlaylistName}` : "Search playlists"}
            />
          </label>
          {playlistSearch && (
            <button
              type="button"
              className="library-clear-tools"
              onClick={() => setPlaylistSearch("")}
            >
              Clear
            </button>
          )}
          <span className="library-results-count">
            {selectedPlaylistName ? (
              <>
                <strong>{rows.length.toLocaleString()}</strong> {rows.length === 1 ? "track" : "tracks"}
              </>
            ) : (
              <>
                <strong>
                  {(libraryView === "platforms" ? platformPlaylists : savedPlaylists)
                    .filter((item) => {
                      const q = playlistSearch.trim().toLocaleLowerCase();
                      if (!q) return true;
                      const badge = resolvePlaylistBadgeSource(item, tracksByKey);
                      return `${item.name} ${sourceLabel(badge)}`.toLocaleLowerCase().includes(q);
                    })
                    .length.toLocaleString()}
                </strong>{" "}
                playlists
              </>
            )}
          </span>
        </div>
      )}

      {(libraryView === "playlists" || (libraryView === "platforms" && platformSubTab === "playlists")) &&
      !selectedPlaylistName ? (
        <div className="collection-playlist-grid">
          {(libraryView === "platforms" ? platformPlaylists : savedPlaylists)
            .filter((item) => {
              const q = playlistSearch.trim().toLocaleLowerCase();
              if (!q) return true;
              const badge = resolvePlaylistBadgeSource(item, tracksByKey);
              return `${item.name} ${sourceLabel(badge)}`.toLocaleLowerCase().includes(q);
            })
            .map((item) => {
            const cover = resolvePlaylistCover(item, tracksByKey);
            const badgeSource = resolvePlaylistBadgeSource(item, tracksByKey);
            return (
              <div
                key={item.name}
                role="button"
                tabIndex={0}
                className="collection-playlist-card"
                onClick={() => onSelectPlaylistName(item.name)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelectPlaylistName(item.name);
                  }
                }}
              >
                <button
                  type="button"
                  className="collection-playlist-delete"
                  title={`Delete "${item.name}"`}
                  aria-label={`Delete playlist ${item.name}`}
                  onClick={(event) => {
                    event.stopPropagation();
                    onDeletePlaylist(item.name);
                  }}
                >
                  ×
                </button>
                <PlaylistCoverArtwork name={item.name} cover={cover} source={badgeSource} />
                <div className="collection-playlist-meta">
                  <strong>{item.name}</strong>
                  <small>
                    {item.trackKeys.length} {item.trackKeys.length === 1 ? "song" : "songs"} ·{" "}
                    {sourceLabel(badgeSource)}
                  </small>
                </div>
              </div>
            );
          })}
          {(libraryView === "platforms" ? platformPlaylists : savedPlaylists).length === 0 && (
            <div className="collection-empty">
              <strong>
                {libraryView === "platforms"
                  ? `No ${sourceLabel(activePlatformTab)} playlists yet`
                  : "No playlists yet"}
              </strong>
              <p>Create a playlist or import one from SoundCloud, YouTube Music, or Spotify.</p>
              <div className="collection-actions" style={{ justifyContent: "center", marginTop: 12 }}>
                <button type="button" onClick={onImportPlaylist}>
                  Import link
                </button>
                {onImportSpotifyFile && (
                  <button type="button" onClick={onImportSpotifyFile}>
                    Import CSV / JSON
                  </button>
                )}
                <button type="button" className="collection-primary" onClick={onCreatePlaylist}>
                  Create your first playlist
                </button>
              </div>
            </div>
          )}
        </div>
      ) : (
        <>
          {rows.length ? (
            <div
              ref={listRef}
              className={`track-list collection-track-list${
                libraryView === "library" ? " library-track-list-premium" : ""
              }`}
              onKeyDown={(event) => {
                if (
                  libraryView === "library" &&
                  (event.ctrlKey || event.metaKey) &&
                  event.key.toLowerCase() === "a" &&
                  !(event.target instanceof HTMLInputElement)
                ) {
                  event.preventDefault();
                  onSelectedLibraryKeysChange(rows.map(({ key }) => key));
                }
              }}
              tabIndex={libraryView === "library" ? 0 : undefined}
            >
              {topSpacer > 0 && <div style={{ height: topSpacer }} aria-hidden="true" />}
              {visibleRows.map(({ track, index, key, metaBadge }, offset) => {
                const visiblePosition = visibleStart + offset;
                const canReorderPlaylist =
                  Boolean(selectedPlaylistName) &&
                  Boolean(onReorderPlaylistTrack) &&
                  !playlistSearch.trim() &&
                  (libraryView === "playlists" || (libraryView === "platforms" && platformSubTab === "playlists"));
                const isDragOver = canReorderPlaylist && dragOverTrackKey === key && draggedTrackKey !== key;
                const isDragging = canReorderPlaylist && draggedTrackKey === key;
                return (
                  <div
                    className={`collection-track-row${isDragOver ? " is-drag-over" : ""}${isDragging ? " is-dragging" : ""}`}
                    key={`${key}-${index}`}
                    data-playlist-key={canReorderPlaylist ? key : undefined}
                  >
                    {canReorderPlaylist && (
                      <span
                        className="playlist-drag-handle"
                        title="Drag to reorder"
                        onPointerDown={(event) => {
                          if (event.button !== 0) return;
                          event.preventDefault();
                          event.stopPropagation();
                          setDraggedTrackKey(key);
                          setDragOverTrackKey(key);
                        }}
                      >
                        ⋮⋮
                      </span>
                    )}
                    <TrackRow
                      track={track}
                      index={index}
                      isCurrent={currentTrack === index}
                      isPlayingHere={currentTrack === index && isPlaying}
                      isLiked={likedTrackKeySet.has(key)}
                      metaBadge={metaBadge}
                      selected={libraryView === "library" && selectedKeySet.has(key)}
                      onLibrarySelect={
                        libraryView === "library"
                          ? (clickedIndex, event) => {
                              if (event.shiftKey && librarySelectionAnchorRef.current !== null) {
                                const anchorPosition = rows.findIndex(
                                  (row) => row.index === librarySelectionAnchorRef.current,
                                );
                                const start = Math.min(
                                  anchorPosition < 0 ? visiblePosition : anchorPosition,
                                  visiblePosition,
                                );
                                const end = Math.max(
                                  anchorPosition < 0 ? visiblePosition : anchorPosition,
                                  visiblePosition,
                                );
                                onSelectedLibraryKeysChange(rows.slice(start, end + 1).map((row) => row.key));
                                event.preventDefault();
                              } else if (event.ctrlKey || event.metaKey) {
                                onSelectedLibraryKeysChange((current) =>
                                  current.includes(key)
                                    ? current.filter((item) => item !== key)
                                    : [...current, key],
                                );
                                librarySelectionAnchorRef.current = clickedIndex;
                                event.preventDefault();
                              } else {
                                onSelectedLibraryKeysChange([]);
                                librarySelectionAnchorRef.current = clickedIndex;
                                onPlayTrack(clickedIndex);
                              }
                            }
                          : undefined
                      }
                      onSelect={onPlayTrack}
                      onContextMenu={onOpenTrackMenu}
                    />
                    {libraryView === "playlists" && selectedPlaylistName && (
                      <button
                        className="collection-remove-icon"
                        title="Remove from playlist"
                        aria-label={`Remove ${track.title} from playlist`}
                        onClick={() => onRemoveFromPlaylist(selectedPlaylistName, key)}
                      >
                        ×
                      </button>
                    )}
                    {libraryView === "recent" && onRemoveHistoryEntry && (
                      <button
                        className="collection-remove-icon"
                        title="Remove from history"
                        aria-label={`Remove ${track.title} from history`}
                        onClick={() => onRemoveHistoryEntry(key)}
                      >
                        ×
                      </button>
                    )}
                  </div>
                );
              })}
              {bottomSpacer > 0 && <div style={{ height: bottomSpacer }} aria-hidden="true" />}
            </div>
          ) : (
            <div className="collection-empty">
              <strong>
                {libraryView === "library"
                  ? tracks.length
                    ? "No matching songs"
                    : "Your library is empty"
                  : libraryView === "recent"
                    ? "Nothing played yet"
                    : libraryView === "favourites"
                      ? "No favourites yet"
                      : "This playlist is empty"}
              </strong>
              <p>
                {libraryView === "library"
                  ? tracks.length
                    ? "Try changing your search or filters."
                    : "Import music to see your songs here."
                  : libraryView === "recent"
                    ? "Songs you play will appear here automatically."
                    : libraryView === "favourites"
                      ? "Use a song's Like option to save it here."
                      : "Add songs from the track options menu."}
              </p>
              {libraryView === "library" && <button onClick={onImportMusicClick}>Import music</button>}
            </div>
          )}
        </>
      )}
    </section>
  );
}
