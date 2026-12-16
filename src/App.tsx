import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import jsmediatags from "jsmediatags";
import type { CSSProperties, MouseEvent as ReactMouseEvent } from "react";
import "./App.css";
import "./modes.css";
import "./catalogue.css";
import "./theme-glass.css";
import { useArtworkTint } from "./tint";
import { Icon, SourceLogo } from "./components/Icon";
import { SerenadeLogo } from "./components/SerenadeLogo";
import { ArtistBiography, ArtistPortrait } from "./components/ArtistView";
import { ArtistDiscographySection } from "./components/ArtistDiscographySection";
import { Elapsed, LyricsLines, TrackRow } from "./components/TrackRow";
import { ModalDialog } from "./components/ModalDialog";
import type { AppModalState } from "./components/ModalDialog";
import { AudioEffectsPanel } from "./components/AudioEffectsPanel";
import { QueueDrawer } from "./components/QueueDrawer";
import { WelcomeModal } from "./components/WelcomeModal";
import type { AccentThemeId, SurfaceThemeId } from "./components/WelcomeModal";
import { fetchOnlineLyrics } from "./lyrics/lyricsService";
import {
  AUDIO_PRESET_VALUES,
  EQ_PRESETS,
  createAudioEffectsGraph,
  setNaturalPitchSpeed,
} from "./audio/effectsGraph";
import type { AudioEffectGraph } from "./audio/effectsGraph";
import {
  SpotifyPlayerController,
  buildSpotifyAuthUrl,
  completeSpotifyAuthFromCallback,
  connectSpotifyViaDesktopLoopback,
  fetchSpotifyPlaylistTracks,
  fetchSpotifyPlaylists,
  fetchSpotifySavedTracks,
  getValidSpotifyToken,
  loadSpotifyClientId,
  loadSpotifyPlaybackMode,
  loadSpotifySession,
  resolveDspStreamForTrack,
  saveSpotifyClientId,
  saveSpotifyPlaybackMode,
  saveSpotifySession,
} from "./providers/spotify";
import type { SpotifyPlaybackMode, SpotifySession } from "./providers/spotify";
import {
  YouTubeEmbedController,
  importYouTubeUserLibrary,
  loadYouTubeApiKey,
  saveYouTubeApiKey,
} from "./providers/youtube";
import {
  SoundCloudWidgetController,
  fetchSoundCloudOEmbedTrack,
  importSoundCloudUserLibrary,
} from "./providers/soundcloud";
import { importExternalPlaylistByUrl } from "./providers/playlistImport";
import { parseSpotifyImportFile } from "./providers/spotifyImport";
import {
  DEFAULT_DISCORD_CLIENT_ID,
  DEFAULT_DISCORD_SETTINGS,
  buildDiscordPresencePayload,
  clearDiscordPresence,
  updateDiscordPresence,
} from "./providers/discord";
import type { DiscordPresenceStatus, DiscordSettings } from "./providers/discord";
import {
  loadObsSettings,
  pushObsNowPlaying,
  saveObsSettings,
  syncObsOverlayServer,
} from "./providers/obs";
import type { ObsOverlaySettings, ObsOverlayStatus } from "./providers/obs";
import {
  TauriDspMediaController,
  broadcastDspEffects,
  closeDspWebview,
  controlDspWebview,
  isTauriDesktopRuntime,
} from "./providers/dspWebview";
import type { DspEffectsPayload } from "./providers/dspWebview";
import { checkForAppUpdate } from "./providers/updater";
import {
  cacheAudioLibraryFiles,
  forEachAudioLibraryFile,
  initAudioLibraryMetadata,
  loadAudioFileBlobUrl,
  loadCachedLibraryMetadata,
  loadCoverflowBackground,
  loadStreamingTracksFromDb,
  saveCoverflowBackground,
  saveStreamingTracksToDb,
  saveTrackMetadataBatch,
} from "./storage/libraryDb";
import type { SavedTrackMetadata } from "./storage/libraryDb";
import {
  EMPTY_QUEUE,
  artworkKey,
  buildKnownArtistSet,
  extractEmbeddedPicture,
  extractTagText,
  folderPickerProps,
  formatTime,
  guessLocalTrackFromPath,
  imageMime,
  makeShuffleOrder,
  normaliseCollectionName,
  normalizeTrackForLibrary,
  parseExternalTrackUrl,
  primaryArtistName,
  readTagNumber,
  resolveTrackArtists,
  sameAlbum,
  sortAlbumTracks,
  sourceLabel,
  trackFingerprint,
  trackKey,
} from "./types/music";
import type {
  AudioPreset,
  Crossfade,
  LibraryView,
  ListeningHistoryEntry,
  NextStep,
  PlaybackClock,
  PlayerMode,
  SavedPlaylist,
  ShuffleQueue,
  Track,
  TrackMenuState,
  TrackSource,
} from "./types/music";

import { loadReactionStudioConfig, resolveDiscordAttachmentBlobUrl } from "./providers/discordReactions";
import {
  DEFAULT_DISCOVER_LAYOUT,
  DEFAULT_DISCOVER_WIDGETS,
  DEFAULT_THEME_TOKENS,
  THEME_PRESETS,
  sanitizeThemeTokens,
} from "./theme/themeTokens";
import type {
  CornerRadiusStyle,
  DiscoverLayoutConfig,
  DiscoverWidgetsConfig,
  PlayerBarStyle,
  ThemeColorTokens,
  ThemePreset,
  UiSkinId,
} from "./theme/themeTokens";

const VisualizerStudio = lazy(() => import("./components/VisualizerStudio"));
const SettingsView = lazy(() =>
  import("./components/SettingsView").then((m) => ({ default: m.SettingsView })),
);
const ReactionQueueView = lazy(() =>
  import("./components/ReactionQueueView").then((m) => ({ default: m.ReactionQueueView })),
);
const CoverFlowView = lazy(() =>
  import("./components/CoverFlowView").then((m) => ({ default: m.CoverFlowView })),
);
const SearchHubView = lazy(() =>
  import("./components/SearchHubView").then((m) => ({ default: m.SearchHubView })),
);
const CollectionView = lazy(() =>
  import("./components/CollectionView").then((m) => ({ default: m.CollectionView })),
);

const STREAMING_TRACKS_KEY = "untitled-streaming-tracks";
const APPEARANCE_PREFS_KEY = "serenade-appearance-v1";

let appearanceCache: Record<string, unknown> | null | undefined;
function readAppearancePref<T = unknown>(key: string, legacyKey?: string): T | undefined {
  try {
    if (appearanceCache === undefined) {
      const raw = localStorage.getItem(APPEARANCE_PREFS_KEY);
      appearanceCache = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
    }
    if (appearanceCache && key in appearanceCache) {
      return appearanceCache[key] as T;
    }
    if (legacyKey) {
      const legacy = localStorage.getItem(legacyKey);
      if (legacy !== null) return legacy as unknown as T;
    }
  } catch {
    /* ignore */
  }
  return undefined;
}

function loadSavedStreamingTracks(): Track[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STREAMING_TRACKS_KEY) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((item) => item && item.id && item.source && item.source !== "local");
  } catch {
    return [];
  }
}

let streamingSaveTimer: number | null = null;
let pendingStreamingAllTracks: Track[] | null = null;

function flushStreamingTracksNow(allTracks?: Track[]): void {
  const source = allTracks ?? pendingStreamingAllTracks;
  if (!source) return;
  pendingStreamingAllTracks = null;
  if (streamingSaveTimer !== null) {
    window.clearTimeout(streamingSaveTimer);
    streamingSaveTimer = null;
  }
  const external = source
    .filter((t) => t.source !== "local" && !t.ephemeral)
    .map(({ file: _file, url: _url, ephemeral: _eph, ...rest }) => ({ ...rest, url: "" }));
  void saveStreamingTracksToDb(external).catch(() => undefined);
  try {
    localStorage.setItem(STREAMING_TRACKS_KEY, JSON.stringify(external));
  } catch {
    /* localStorage quota exceeded; IndexedDB still holds the full catalog */
  }
}

function saveStreamingTracks(allTracks: Track[]): void {
  pendingStreamingAllTracks = allTracks;
  if (streamingSaveTimer !== null) window.clearTimeout(streamingSaveTimer);
  streamingSaveTimer = window.setTimeout(() => {
    flushStreamingTracksNow();
  }, 600);
}

function toSavedMetadata(track: Track): SavedTrackMetadata {
  return {
    id: track.id,
    fileName: track.fileName,
    relativePath: track.id,
    title: track.title,
    artist: track.artist,
    album: track.album,
    trackNumber: track.trackNumber,
    discNumber: track.discNumber,
    time: track.time,
    artworkKey: track.artworkKey,
    artworkUrl: track.artwork && /^https?:\/\//i.test(track.artwork) ? track.artwork : undefined,
    tagsRead: track.tagsRead,
  };
}

function App() {
  const [modal, setModal] = useState<AppModalState | null>(null);
  const closeModal = useCallback(() => setModal(null), []);
  const [isEffectsOpen, setIsEffectsOpen] = useState(false);
  const [savedEffects] = useState<{
    preset: AudioPreset;
    speed: number;
    reverb: number;
    echo: number;
    bass: number;
    muffle: number;
    spatial: number;
    preservePitch: boolean;
  }>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("untitled-audio-effects") || "{}");
      const preset: AudioPreset = raw?.preset in AUDIO_PRESET_VALUES ? raw.preset : "Original";
      return {
        preset,
        speed: Number.isFinite(Number(raw?.speed)) ? Math.max(0.5, Math.min(1.5, Number(raw.speed))) : 1,
        reverb: Number.isFinite(Number(raw?.reverb)) ? Math.max(0, Math.min(100, Number(raw.reverb))) : 0,
        echo: Number.isFinite(Number(raw?.echo)) ? Math.max(0, Math.min(100, Number(raw.echo))) : 0,
        bass: Number.isFinite(Number(raw?.bass)) ? Math.max(0, Math.min(100, Number(raw.bass))) : 0,
        muffle: Number.isFinite(Number(raw?.muffle)) ? Math.max(0, Math.min(100, Number(raw.muffle))) : 0,
        spatial: Number.isFinite(Number(raw?.spatial)) ? Math.max(0, Math.min(100, Number(raw.spatial))) : 0,
        preservePitch: Boolean(raw?.preservePitch),
      };
    } catch {
      return {
        preset: "Original" as AudioPreset,
        speed: 1,
        reverb: 0,
        echo: 0,
        bass: 0,
        muffle: 0,
        spatial: 0,
        preservePitch: false,
      };
    }
  });
  const [audioPreset, setAudioPreset] = useState<AudioPreset>(savedEffects.preset);
  const [playbackSpeed, setPlaybackSpeed] = useState(savedEffects.speed);
  const [crossfadeSeconds, setCrossfadeSeconds] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("untitled-crossfade"));
      return Number.isFinite(saved) ? Math.max(0, Math.min(12, saved)) : 0;
    } catch {
      return 0;
    }
  });
  const [crossfadeSkipAlbum, setCrossfadeSkipAlbum] = useState<boolean>(() => {
    try {
      return localStorage.getItem("untitled-crossfade-album") !== "off";
    } catch {
      return true;
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem("untitled-crossfade", String(crossfadeSeconds));
    } catch {
      /* storage unavailable */
    }
  }, [crossfadeSeconds]);
  useEffect(() => {
    try {
      localStorage.setItem("untitled-crossfade-album", crossfadeSkipAlbum ? "on" : "off");
    } catch {
      /* storage unavailable */
    }
  }, [crossfadeSkipAlbum]);

  const [geniusToken, setGeniusToken] = useState(() => {
    try {
      return localStorage.getItem("untitled-genius-token") || "";
    } catch {
      return "";
    }
  });
  const saveGeniusToken = (token: string) => {
    setGeniusToken(token);
    try {
      if (token) localStorage.setItem("untitled-genius-token", token);
      else localStorage.removeItem("untitled-genius-token");
    } catch {
      /* storage unavailable */
    }
  };

  const [spotifyClientId, setSpotifyClientId] = useState<string>(loadSpotifyClientId);
  const [spotifySession, setSpotifySession] = useState<SpotifySession | null>(loadSpotifySession);
  const [spotifyPlaybackMode, setSpotifyPlaybackMode] = useState<SpotifyPlaybackMode>(loadSpotifyPlaybackMode);
  const spotifyPlaybackModeRef = useRef(spotifyPlaybackMode);
  spotifyPlaybackModeRef.current = spotifyPlaybackMode;
  useEffect(() => {
    saveSpotifyPlaybackMode(spotifyPlaybackMode);
  }, [spotifyPlaybackMode]);
  const [youtubeApiKey, setYoutubeApiKey] = useState<string>(loadYouTubeApiKey);

  const [reverbAmount, setReverbAmount] = useState(savedEffects.reverb);
  const [echoAmount, setEchoAmount] = useState(savedEffects.echo);
  const [bassBoostAmount, setBassBoostAmount] = useState(savedEffects.bass);
  const [muffleAmount, setMuffleAmount] = useState(savedEffects.muffle);
  const [spatial8dAmount, setSpatial8dAmount] = useState(savedEffects.spatial);
  const [preservePitch, setPreservePitch] = useState(savedEffects.preservePitch);
  const [dspWebAudioActive, setDspWebAudioActive] = useState<boolean | null>(null);
  useEffect(() => {
    try {
      localStorage.setItem(
        "untitled-audio-effects",
        JSON.stringify({
          preset: audioPreset,
          speed: playbackSpeed,
          reverb: reverbAmount,
          echo: echoAmount,
          bass: bassBoostAmount,
          muffle: muffleAmount,
          spatial: spatial8dAmount,
          preservePitch,
        }),
      );
    } catch {
      /* storage unavailable */
    }
  }, [
    audioPreset,
    playbackSpeed,
    reverbAmount,
    echoAmount,
    bassBoostAmount,
    muffleAmount,
    spatial8dAmount,
    preservePitch,
  ]);
  const [equalizerEnabled, setEqualizerEnabled] = useState(() => localStorage.getItem("untitled-eq-enabled") !== "false");
  const [equalizerGains, setEqualizerGains] = useState<number[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("untitled-eq-gains") || "[]");
      return Array.isArray(saved) && saved.length === 10
        ? saved.map((v) => Math.max(-12, Math.min(12, Number(v) || 0)))
        : Array(10).fill(0);
    } catch {
      return Array(10).fill(0);
    }
  });
  const [equalizerPreset, setEqualizerPreset] = useState("Flat");
  const audioGraphRef = useRef<AudioEffectGraph | null>(null);

  const [tracks, setTracks] = useState<Track[]>([]);
  const tracksRef = useRef<Track[]>([]);
  tracksRef.current = tracks;
  const urlLoadPromisesRef = useRef<Map<string, Promise<string | null>>>(new Map());

  const [librarySort, setLibrarySort] = useState("title");
  const [librarySortDirection, setLibrarySortDirection] = useState<"asc" | "desc">("asc");
  const [libraryFilter, setLibraryFilter] = useState("all");
  const [librarySearch, setLibrarySearch] = useState("");
  const [albumSearch, setAlbumSearch] = useState("");
  const [showAllAlbums, setShowAllAlbums] = useState(false);
  const [artistSearch, setArtistSearch] = useState("");
  const [showAllArtists, setShowAllArtists] = useState(false);
  const [selectedLibraryKeys, setSelectedLibraryKeys] = useState<string[]>([]);
  const [trackMenu, setTrackMenu] = useState<TrackMenuState>(null);

  const [lyricOffsets, setLyricOffsets] = useState<Record<string, number>>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("serenade-lyric-offsets") || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch {
      return {};
    }
  });
  const [likedTrackKeys, setLikedTrackKeys] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("untitled-liked-tracks") || "[]");
    } catch {
      return [];
    }
  });
  const [platformLikedTrackKeys, setPlatformLikedTrackKeys] = useState<string[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("serenade-platform-liked-tracks") || "[]");
    } catch {
      return [];
    }
  });
  const [savedPlaylists, setSavedPlaylists] = useState<SavedPlaylist[]>(() => {
    try {
      return JSON.parse(localStorage.getItem("untitled-playlists") || "[]");
    } catch {
      return [];
    }
  });
  const savedPlaylistsRef = useRef<SavedPlaylist[]>(savedPlaylists);
  savedPlaylistsRef.current = savedPlaylists;
  const [playerMode, setPlayerMode] = useState<PlayerMode>("library");
  const [startupView, setStartupView] = useState<LibraryView>(() => {
    try {
      const saved = localStorage.getItem("untitled-startup-view") as LibraryView | null;
      return saved && ["discover", "library", "playlists", "search"].includes(saved) ? saved : "discover";
    } catch {
      return "discover";
    }
  });
  const [libraryView, setLibraryView] = useState<LibraryView>(startupView);
  const [seekStepSeconds, setSeekStepSeconds] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("untitled-seek-step"));
      return [5, 10, 15, 30].includes(saved) ? saved : 5;
    } catch {
      return 5;
    }
  });
  const [showCoverflowClock, setShowCoverflowClock] = useState<boolean>(() => {
    try {
      return localStorage.getItem("untitled-coverflow-clock") !== "false";
    } catch {
      return true;
    }
  });
  const [reducedMotion, setReducedMotion] = useState<boolean>(() => {
    try {
      return localStorage.getItem("untitled-reduced-motion") === "true";
    } catch {
      return false;
    }
  });
  const [accentTheme, setAccentTheme] = useState<AccentThemeId>(() => {
    const saved = readAppearancePref<string>("accentTheme", "untitled-accent-theme");
    if (
      saved === "silver" ||
      saved === "amethyst" ||
      saved === "crimson" ||
      saved === "cyan" ||
      saved === "emerald" ||
      saved === "gold" ||
      saved === "adaptive" ||
      saved === "custom"
    ) {
      return saved;
    }
    return "silver";
  });
  const [customAccentColor, setCustomAccentColor] = useState<string>(() => {
    return readAppearancePref<string>("customAccentColor", "untitled-custom-accent") || "#ffffff";
  });
  const [glassIntensity, setGlassIntensity] = useState<"subtle" | "balanced" | "deep">(() => {
    const saved = readAppearancePref<string>("glassIntensity", "untitled-glass-intensity");
    if (saved === "subtle" || saved === "deep") return saved;
    return "balanced";
  });
  const [spaceName, setSpaceName] = useState<string>(() => {
    return readAppearancePref<string>("spaceName", "untitled-space-name") || "Your space";
  });
  const [compactRows, setCompactRows] = useState<boolean>(() => {
    const saved = readAppearancePref<boolean | string>("compactRows", "untitled-compact-rows");
    return saved === true || saved === "true";
  });
  const [showSplash, setShowSplash] = useState<boolean>(() => {
    const saved = readAppearancePref<boolean | string>("showSplash", "untitled-show-splash");
    return saved !== false && saved !== "false";
  });
  const [uiSkin, setUiSkin] = useState<UiSkinId>(() => {
    const saved = readAppearancePref<string>("uiSkin", "untitled-ui-skin");
    if (saved === "glass" || saved === "minimal" || saved === "studio" || saved === "bento") return saved;
    return "glass";
  });
  const [playerBarStyle, setPlayerBarStyle] = useState<PlayerBarStyle>(() => {
    const saved = readAppearancePref<string>("playerBarStyle", "untitled-player-bar-style");
    return saved === "docked" ? "docked" : "floating";
  });
  const [cornerRadius, setCornerRadius] = useState<CornerRadiusStyle>(() => {
    const saved = readAppearancePref<string>("cornerRadius", "untitled-corner-radius");
    if (saved === "sharp" || saved === "rounded" || saved === "pill") return saved;
    return "rounded";
  });
  const [artworkGlowEnabled, setArtworkGlowEnabled] = useState<boolean>(() => {
    const saved = readAppearancePref<boolean | string>("artworkGlowEnabled", "untitled-artwork-glow");
    return saved !== false && saved !== "false";
  });
  const [themeTokens, setThemeTokens] = useState<ThemeColorTokens>(() => {
    try {
      const raw = readAppearancePref<unknown>("themeTokens", "untitled-theme-tokens");
      if (typeof raw === "string") return sanitizeThemeTokens(JSON.parse(raw));
      if (raw && typeof raw === "object") return sanitizeThemeTokens(raw);
    } catch {
      /* ignore */
    }
    return DEFAULT_THEME_TOKENS;
  });
  const [customThemePresets, setCustomThemePresets] = useState<ThemePreset[]>(() => {
    try {
      const raw = readAppearancePref<unknown>("customThemePresets", "untitled-custom-theme-presets");
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (Array.isArray(parsed)) {
        return parsed
          .filter((p) => p && typeof p.id === "string" && typeof p.name === "string" && p.tokens)
          .map((p) => ({
            id: p.id,
            name: p.name.trim() || "Custom Preset",
            subtitle: typeof p.subtitle === "string" ? p.subtitle : "Custom preset",
            tokens: sanitizeThemeTokens(p.tokens),
          }));
      }
    } catch {
      /* ignore */
    }
    return [];
  });
  const [discoverLayout, setDiscoverLayout] = useState<DiscoverLayoutConfig>(() => {
    try {
      const raw = readAppearancePref<unknown>("discoverLayout", "untitled-discover-layout");
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        return {
          order: Array.isArray(obj.order) && obj.order.length ? (obj.order as DiscoverLayoutConfig["order"]) : DEFAULT_DISCOVER_LAYOUT.order,
          hidden: Array.isArray(obj.hidden) ? (obj.hidden as DiscoverLayoutConfig["hidden"]) : [],
          showRightRail: typeof obj.showRightRail === "boolean" ? obj.showRightRail : true,
          heroStyle:
            obj.heroStyle === "compact" || obj.heroStyle === "banner" || obj.heroStyle === "split"
              ? obj.heroStyle
              : "split",
        };
      }
    } catch {
      /* ignore */
    }
    return DEFAULT_DISCOVER_LAYOUT;
  });
  const [discoverWidgets, setDiscoverWidgets] = useState<DiscoverWidgetsConfig>(() => {
    try {
      const raw = readAppearancePref<unknown>("discoverWidgets", "untitled-discover-widgets");
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        return {
          clockGreeting: typeof obj.clockGreeting === "boolean" ? obj.clockGreeting : true,
          clock24h: typeof obj.clock24h === "boolean" ? obj.clock24h : false,
          quickAudioFx: typeof obj.quickAudioFx === "boolean" ? obj.quickAudioFx : true,
          listeningStats: typeof obj.listeningStats === "boolean" ? obj.listeningStats : false,
        };
      }
    } catch {
      /* ignore */
    }
    return DEFAULT_DISCOVER_WIDGETS;
  });
  const [grayscaleMode, setGrayscaleMode] = useState<boolean>(() => {
    const saved = readAppearancePref<boolean | string>("grayscaleMode", "untitled-grayscale-mode");
    return saved === true || saved === "true";
  });
  const [reactionStudioUnlocked, setReactionStudioUnlocked] = useState(false);
  const [showCreatorPasscodePrompt, setShowCreatorPasscodePrompt] = useState(false);
  const [creatorPasscodeInput, setCreatorPasscodeInput] = useState("");
  const [creatorPasscodeError, setCreatorPasscodeError] = useState<string | null>(null);
  const brandTapRef = useRef<{ count: number; lastAt: number }>({ count: 0, lastAt: 0 });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "r") {
        event.preventDefault();
        if (reactionStudioUnlocked) {
          setPlayerMode("reactions");
        } else {
          setCreatorPasscodeInput("");
          setCreatorPasscodeError(null);
          setShowCreatorPasscodePrompt(true);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [reactionStudioUnlocked]);
  const [squareCovers, setSquareCovers] = useState<boolean>(() => {
    const saved = readAppearancePref<boolean | string>("squareCovers", "untitled-square-covers");
    return saved === true || saved === "true";
  });
  const [showWelcomeSetup, setShowWelcomeSetup] = useState<boolean>(() => {
    try {
      return localStorage.getItem("untitled-onboarding-done") !== "true";
    } catch {
      return false;
    }
  });
  const [fontFamily, setFontFamily] = useState<"modern" | "geometric" | "editorial" | "mono" | "system" | "custom">(() => {
    const saved = readAppearancePref<string>("fontFamily", "untitled-font-family");
    if (
      saved === "geometric" ||
      saved === "editorial" ||
      saved === "mono" ||
      saved === "system" ||
      saved === "custom"
    ) {
      return saved;
    }
    return "modern";
  });
  const [customFont, setCustomFont] = useState<{ name: string; dataUrl: string } | null>(() => {
    try {
      const raw = readAppearancePref<unknown>("customFont", "untitled-custom-font");
      const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
      return parsed && typeof parsed.name === "string" && typeof parsed.dataUrl === "string" ? parsed : null;
    } catch {
      return null;
    }
  });
  const [surfaceTheme, setSurfaceTheme] = useState<SurfaceThemeId>(() => {
    const saved = readAppearancePref<string>("surfaceTheme", "untitled-surface-theme");
    if (saved === "midnight") return "obsidian";
    if (
      saved === "obsidian" ||
      saved === "nebula" ||
      saved === "ocean" ||
      saved === "crimson" ||
      saved === "sunset" ||
      saved === "custom"
    ) {
      return saved;
    }
    return "obsidian";
  });
  const [customSurfaceColor, setCustomSurfaceColor] = useState<string>(() => {
    return readAppearancePref<string>("customSurfaceColor", "untitled-custom-surface") || "#ffffff";
  });
  const [privateSession, setPrivateSession] = useState<boolean>(() => {
    try {
      return localStorage.getItem("untitled-private-session") === "true";
    } catch {
      return false;
    }
  });
  const privateSessionRef = useRef(privateSession);
  privateSessionRef.current = privateSession;
  const [saveSearchHistory, setSaveSearchHistory] = useState<boolean>(() => {
    try {
      return localStorage.getItem("untitled-save-search-history") !== "false";
    } catch {
      return true;
    }
  });
  const [externalMetadataEnabled, setExternalMetadataEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem("untitled-external-metadata") !== "false";
    } catch {
      return true;
    }
  });
  const [discordSettings, setDiscordSettings] = useState<DiscordSettings>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("untitled-discord-settings") || "{}");
      const merged = { ...DEFAULT_DISCORD_SETTINGS, ...(saved && typeof saved === "object" ? saved : {}) };
      if (!merged.clientId?.trim()) {
        merged.clientId = DEFAULT_DISCORD_CLIENT_ID;
      }
      return merged;
    } catch {
      return DEFAULT_DISCORD_SETTINGS;
    }
  });
  const [discordStatus, setDiscordStatus] = useState<DiscordPresenceStatus>({
    connected: false,
    status: "Disabled",
  });
  const [discordSyncVersion, setDiscordSyncVersion] = useState(0);
  const discordArtCacheRef = useRef<Map<string, string | null>>(new Map());
  const [obsSettings, setObsSettings] = useState<ObsOverlaySettings>(() => loadObsSettings());
  const [obsStatus, setObsStatus] = useState<ObsOverlayStatus>(() => ({
    running: false,
    port: loadObsSettings().port,
    url: `http://127.0.0.1:${loadObsSettings().port}/overlay`,
  }));

  useEffect(() => {
    try {
      localStorage.setItem("untitled-private-session", String(privateSession));
    } catch {
      /* ignore */
    }
  }, [privateSession]);

  useEffect(() => {
    try {
      localStorage.setItem("untitled-save-search-history", String(saveSearchHistory));
    } catch {
      /* ignore */
    }
  }, [saveSearchHistory]);

  useEffect(() => {
    try {
      localStorage.setItem("untitled-external-metadata", String(externalMetadataEnabled));
    } catch {
      /* ignore */
    }
  }, [externalMetadataEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem("untitled-discord-settings", JSON.stringify(discordSettings));
    } catch {
      /* ignore */
    }
  }, [discordSettings]);

  useEffect(() => {
    saveObsSettings(obsSettings);
    let cancelled = false;
    void syncObsOverlayServer(obsSettings).then((status) => {
      if (!cancelled) setObsStatus(status);
    });
    return () => {
      cancelled = true;
    };
  }, [obsSettings.enabled, obsSettings.port]);

  useEffect(() => {
    try {
      localStorage.setItem("untitled-startup-view", startupView);
    } catch {
      /* ignore */
    }
  }, [startupView]);

  useEffect(() => {
    try {
      localStorage.setItem("untitled-seek-step", String(seekStepSeconds));
    } catch {
      /* ignore */
    }
  }, [seekStepSeconds]);

  useEffect(() => {
    try {
      localStorage.setItem("untitled-coverflow-clock", String(showCoverflowClock));
    } catch {
      /* ignore */
    }
  }, [showCoverflowClock]);

  useEffect(() => {
    try {
      localStorage.setItem("untitled-reduced-motion", String(reducedMotion));
    } catch {
      /* ignore */
    }
  }, [reducedMotion]);

  useEffect(() => {
    const splash = document.getElementById("app-splash");
    if (!splash) return;
    let done = false;
    const dismiss = (fast = false) => {
      if (done) return;
      done = true;
      splash.classList.add("is-leaving");
      window.setTimeout(() => splash.remove(), fast ? 220 : 560);
    };
    const onSplashClick = () => dismiss(true);
    splash.style.cursor = "pointer";
    splash.title = "Click to skip";
    splash.addEventListener("click", onSplashClick, { once: true });
    const holdMs = !showSplash ? 0 : reducedMotion ? 250 : 2600;
    const hideTimer = window.setTimeout(() => dismiss(!showSplash), holdMs);
    return () => {
      window.clearTimeout(hideTimer);
      splash.removeEventListener("click", onSplashClick);
    };
  }, []);

  useEffect(() => {
    if (!isTauriDesktopRuntime()) return;
    const timer = window.setTimeout(() => {
      void checkForAppUpdate().then((res) => {
        if (res.status !== "available") return;
        setModal({
          kind: "confirm",
          eyebrow: "APP UPDATE",
          title: `Sere:nade v${res.version} is available`,
          message: res.body || "A new version of Sere:nade is ready to download and install.",
          confirmLabel: "Update & Restart",
          onConfirm: () => {
            void res.install();
          },
        });
      });
    }, 4500);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const payload = {
          accentTheme,
          glassIntensity,
          spaceName,
          compactRows,
          showSplash,
          fontFamily,
          surfaceTheme,
          customAccentColor,
          customSurfaceColor,
          grayscaleMode,
          squareCovers,
          uiSkin,
          playerBarStyle,
          cornerRadius,
          artworkGlowEnabled,
          themeTokens,
          customThemePresets,
          discoverLayout,
          discoverWidgets,
          customFont,
        };
        appearanceCache = payload;
        localStorage.setItem(APPEARANCE_PREFS_KEY, JSON.stringify(payload));
      } catch {
        /* ignore */
      }
    }, 150);
    return () => window.clearTimeout(timer);
  }, [
    accentTheme,
    glassIntensity,
    spaceName,
    compactRows,
    showSplash,
    fontFamily,
    surfaceTheme,
    customAccentColor,
    customSurfaceColor,
    customFont,
    grayscaleMode,
    squareCovers,
    uiSkin,
    playerBarStyle,
    cornerRadius,
    artworkGlowEnabled,
    themeTokens,
    customThemePresets,
    discoverLayout,
    discoverWidgets,
  ]);

  useEffect(() => {
    const existing = document.getElementById("untitled-custom-font-style");
    if (!customFont?.dataUrl) {
      existing?.remove();
      return;
    }
    const styleEl = existing ?? document.createElement("style");
    styleEl.id = "untitled-custom-font-style";
    styleEl.textContent = `@font-face { font-family: 'UntitledCustomFont'; src: url("${customFont.dataUrl}"); font-display: swap; }`;
    if (!existing) document.head.appendChild(styleEl);
  }, [customFont]);
  const [browseSelection, setBrowseSelection] = useState<{
    kind: "artist" | "album";
    value: string;
    artist?: string;
  } | null>(null);
  const [selectedPlaylistName, setSelectedPlaylistName] = useState<string | null>(null);
  const [playbackContext, setPlaybackContext] = useState<string>("My Library");
  const [listeningHistory, setListeningHistory] = useState<ListeningHistoryEntry[]>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("untitled-listening-history") || "null");
      if (Array.isArray(saved)) {
        return saved.filter((e): e is ListeningHistoryEntry => Boolean(e && typeof e.key === "string"));
      }
      const legacy: string[] = JSON.parse(localStorage.getItem("untitled-recent-tracks") || "[]");
      if (Array.isArray(legacy)) {
        return legacy
          .filter((k): k is string => typeof k === "string")
          .map((key, idx) => ({ key, playedAt: Date.now() - idx * 60_000, playCount: 1 }));
      }
      return [];
    } catch {
      return [];
    }
  });
  const recentTrackKeys = useMemo(() => listeningHistory.map((e) => e.key), [listeningHistory]);

  const modeContentRef = useRef<HTMLDivElement>(null);
  const [currentTrack, setCurrentTrack] = useState<number | null>(null);
  const currentTrackRef = useRef<number | null>(null);
  currentTrackRef.current = currentTrack;
  const [isMuted, setIsMuted] = useState(false);
  const isMutedRef = useRef(false);
  isMutedRef.current = isMuted;
  const [volume, setVolume] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("untitled-volume"));
      return Number.isFinite(saved) ? Math.max(0, Math.min(1, saved)) : 0.8;
    } catch {
      return 0.8;
    }
  });
  const previousVolumeRef = useRef(volume > 0 ? volume : 0.8);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [coverflowBackground, setCoverflowBackground] = useState<string | null>(null);
  const [coverflowBackgroundIsVideo, setCoverflowBackgroundIsVideo] = useState(false);
  const coverflowBackgroundInputRef = useRef<HTMLInputElement>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const isPlayingRef = useRef(false);
  isPlayingRef.current = isPlaying;
  const [duration, setDuration] = useState(0);
  const volumeRef = useRef(volume);
  useEffect(() => {
    try {
      localStorage.setItem("untitled-volume", String(volume));
    } catch {
      /* storage unavailable */
    }
  }, [volume]);
  const seekInputRef = useRef<HTMLInputElement>(null);
  const isSeekingRef = useRef(false);
  const [isShuffle, setIsShuffle] = useState(false);
  const [queue, setQueue] = useState<ShuffleQueue>(EMPTY_QUEUE);
  const queueActive = isShuffle && tracks.length > 0 && queue.order.length === tracks.length;
  const coverflowBackgroundUrlRef = useRef<string | null>(null);

  const errorStreakRef = useRef(0);
  const importIdRef = useRef(0);
  const pendingRef = useRef<Map<string, Partial<Track>>>(new Map());
  const pendingArtworkBlobsRef = useRef<Map<string, Blob>>(new Map());
  const flushTimerRef = useRef<number | undefined>(undefined);
  const artCacheRef = useRef<Map<string, string>>(new Map());
  const initMetadataPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const metadataWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const saveLibraryPromiseRef = useRef<Promise<void>>(Promise.resolve());
  const localRescanPromiseRef = useRef<Promise<{ scanned: number; updatedCovers: number; totalLocal: number }> | null>(null);
  const artworkLookupDoneRef = useRef<Set<string>>(new Set());

  // Shared playback clock that supports both local <audio> and streaming SDK players.
  const playbackTimeRef = useRef(0);
  const clockListenersRef = useRef<Set<(time: number) => void>>(new Set());
  const notifyClock = useCallback((nextTime: number) => {
    playbackTimeRef.current = nextTime;
    clockListenersRef.current.forEach((listener) => listener(nextTime));
  }, []);
  const playbackClock = useMemo<PlaybackClock>(
    () => ({
      getTime: () => playbackTimeRef.current,
      subscribe: (listener) => {
        clockListenersRef.current.add(listener);
        return () => {
          clockListenersRef.current.delete(listener);
        };
      },
    }),
    [],
  );

  // External streaming provider controllers
  const nextTrackRef = useRef<() => void>(() => undefined);
  const handleErrorRef = useRef<() => void>(() => undefined);

  const ytControllerRef = useRef<YouTubeEmbedController | null>(null);
  const ytDecksRef = useRef<[YouTubeEmbedController | null, YouTubeEmbedController | null]>([null, null]);
  const activeYtDeckRef = useRef<0 | 1>(0);
  const spotifyControllerRef = useRef<SpotifyPlayerController | null>(null);
  const scControllerRef = useRef<SoundCloudWidgetController | null>(null);
  const dspControllerRef = useRef<TauriDspMediaController | null>(null);
  const activeFallbackEngineRef = useRef<"youtube" | "soundcloud" | null>(null);
  const loadingExternalTrackRef = useRef<string | null>(null);
  const streamingSpectrumRef = useRef<number[]>([]);

  function getYouTubeController(deckIndex: 0 | 1 = activeYtDeckRef.current): YouTubeEmbedController {
    if (!ytDecksRef.current[deckIndex]) {
      const ctrl = new YouTubeEmbedController({
        onDuration: (dur) => {
          if (ytControllerRef.current !== ctrl) return;
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (
            active &&
            (active.source === "youtube" || active.source === "apple" || active.source === "spotify") &&
            dur > 0
          ) {
            setDuration(dur);
            if (active.time === "0:00") {
              patchTrackById(active.id, { durationSec: dur, time: formatTime(dur) });
            }
          }
        },
        onPlayState: (playing) => {
          if (ytControllerRef.current !== ctrl) return;
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (active && (active.source === "youtube" || active.source === "apple" || active.source === "spotify")) {
            if (!playing && loadingExternalTrackRef.current === active.id) return;
            if (!playing && externalFadeRef.current?.toIndex === idx) return;
            if (playing && loadingExternalTrackRef.current === active.id) {
              loadingExternalTrackRef.current = null;
            }
            setIsPlaying(playing);
            if (playing) notifyIncomingReadyForFade(active.source);
          }
        },
        onEnded: () => {
          if (ytControllerRef.current !== ctrl) return;
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (active && (active.source === "youtube" || active.source === "apple" || active.source === "spotify")) {
            nextTrackRef.current();
          }
        },
        onError: (msg) => {
          if (ytControllerRef.current !== ctrl) return;
          console.warn("YouTube playback error:", msg);
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (active && (active.source === "youtube" || active.source === "apple" || active.source === "spotify")) {
            handleErrorRef.current();
          }
        },
      });
      ytDecksRef.current[deckIndex] = ctrl;
    }
    const activeCtrl = ytDecksRef.current[deckIndex]!;
    if (deckIndex === activeYtDeckRef.current) {
      ytControllerRef.current = activeCtrl;
    }
    return activeCtrl;
  }

  const ytSlotElRef = useRef<HTMLElement | null>(null);
  const attachYouTubeSlot = useCallback((el: HTMLElement | null) => {
    ytSlotElRef.current = el;
    getYouTubeController().attachToSlot(el);
  }, []);

  function getSpotifyController(): SpotifyPlayerController {
    if (!spotifyControllerRef.current) {
      spotifyControllerRef.current = new SpotifyPlayerController({
        onStateChange: ({ positionSec, durationSec, isPlaying: playing, ended }) => {
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (active?.source !== "spotify") return;
          if (durationSec > 0) setDuration(durationSec);
          if (!isSeekingRef.current && seekInputRef.current) {
            seekInputRef.current.value = String(positionSec);
          }
          notifyClock(positionSec);
          if (ended) {
            nextTrackRef.current();
          } else {
            if (!playing && externalFadeRef.current?.toIndex === idx) return;
            setIsPlaying(playing);
            if (playing) notifyIncomingReadyForFade("spotify");
          }
        },
        onError: (message) => {
          setIsPlaying(false);
          setModal({
            kind: "alert",
            eyebrow: "SPOTIFY PLAYBACK",
            title: "Could not play in-app",
            message,
          });
        },
      });
    }
    return spotifyControllerRef.current;
  }

  function getSoundCloudController(): SoundCloudWidgetController {
    if (!scControllerRef.current) {
      scControllerRef.current = new SoundCloudWidgetController({
        onDuration: (dur) => {
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (active?.source === "soundcloud" && dur > 0) {
            setDuration(dur);
            if (active.time === "0:00") {
              patchTrackById(active.id, { durationSec: dur, time: formatTime(dur) });
            }
          }
        },
        onMetadata: (meta) => {
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (active?.source !== "soundcloud") return;
          const patch: Partial<Track> = {};
          if (meta.title) patch.title = meta.title;
          if (meta.artist) patch.artist = meta.artist;
          if (meta.artwork) patch.artwork = meta.artwork;
          if (meta.durationSec && meta.durationSec > 0) {
            setDuration(meta.durationSec);
            if (active.time === "0:00") {
              patch.durationSec = meta.durationSec;
              patch.time = formatTime(meta.durationSec);
            }
          }
          if (Object.keys(patch).length > 0) {
            patchTrackById(active.id, patch);
          }
        },
        onPlayState: (playing) => {
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (
            active &&
            (active.source === "soundcloud" ||
              ((active.source === "spotify" || active.source === "apple") &&
                activeFallbackEngineRef.current === "soundcloud"))
          ) {
            if (!playing && loadingExternalTrackRef.current === active.id) return;
            if (!playing && externalFadeRef.current?.toIndex === idx) return;
            if (playing && loadingExternalTrackRef.current === active.id) {
              loadingExternalTrackRef.current = null;
            }
            setIsPlaying(playing);
            if (playing) notifyIncomingReadyForFade(active.source);
          }
        },
        onEnded: () => {
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (
            active &&
            (active.source === "soundcloud" ||
              ((active.source === "spotify" || active.source === "apple") &&
                activeFallbackEngineRef.current === "soundcloud"))
          ) {
            nextTrackRef.current();
          }
        },
        onError: (msg) => {
          console.warn("SoundCloud playback error:", msg);
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (
            active &&
            (active.source === "soundcloud" ||
              ((active.source === "spotify" || active.source === "apple") &&
                activeFallbackEngineRef.current === "soundcloud"))
          ) {
            handleErrorRef.current();
          }
        },
      });
    }
    return scControllerRef.current;
  }

  function getDspController(): TauriDspMediaController {
    if (!dspControllerRef.current) {
      dspControllerRef.current = new TauriDspMediaController({
        onDuration: (dur) => {
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (active && active.source !== "local" && dur > 0) {
            setDuration(dur);
            if (active.time === "0:00") {
              patchTrackById(active.id, { durationSec: dur, time: formatTime(dur) });
            }
          }
        },
        onMetadata: (meta) => {
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (!active || active.source === "local") return;
          const patch: Partial<Track> = {};
          if (meta.artwork && !active.artwork) patch.artwork = meta.artwork;
          if (active.source !== "spotify") {
            if (meta.title && (!active.title || active.title.includes("/") || active.title === active.externalId)) {
              patch.title = meta.title;
            }
            if (meta.artist && (!active.artist || active.artist === "SoundCloud")) {
              patch.artist = meta.artist;
            }
          }
          if (Object.keys(patch).length > 0) {
            patchTrackById(active.id, patch);
          }
        },
        onPlayState: (playing) => {
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (active && active.source !== "local") {
            if (!playing && loadingExternalTrackRef.current === active.id) return;
            if (!playing && externalFadeRef.current?.toIndex === idx) return;
            if (playing && loadingExternalTrackRef.current === active.id) {
              loadingExternalTrackRef.current = null;
            }
            setIsPlaying(playing);
            if (playing) notifyIncomingReadyForFade(active.source);
          }
        },
        onEnded: () => {
          const idx = currentTrackRef.current;
          const active = idx === null ? null : tracksRef.current[idx];
          if (active && active.source !== "local") {
            nextTrackRef.current();
          }
        },
        onStatus: ({ webAudioActive }) => {
          setDspWebAudioActive((prev) => (prev === webAudioActive ? prev : webAudioActive));
        },
        onSpectrum: (bins) => {
          const prev = streamingSpectrumRef.current;
          if (prev.length !== bins.length) {
            streamingSpectrumRef.current = [...bins];
          } else {
            for (let i = 0; i < bins.length; i += 1) {
              prev[i] = prev[i] * 0.3 + bins[i] * 0.7;
            }
          }
        },
      });
    }
    return dspControllerRef.current;
  }

  function pauseAllExternalPlayers() {
    ytControllerRef.current?.pause();
    void spotifyControllerRef.current?.pause();
    scControllerRef.current?.pause();
    dspControllerRef.current?.pause();
  }

  useEffect(() => {
    return () => {
      ytDecksRef.current[0]?.destroy();
      ytDecksRef.current[1]?.destroy();
      spotifyControllerRef.current?.destroy();
      scControllerRef.current?.destroy();
      dspControllerRef.current?.destroy();
    };
  }, []);

  // Handle Spotify PKCE OAuth redirect callback if returning from accounts.spotify.com.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("code");
    const state = params.get("state");
    if (!code || !state) return;

    void completeSpotifyAuthFromCallback(code, state)
      .then((session) => {
        if (session) setSpotifySession(session);
        window.history.replaceState({}, document.title, window.location.pathname);
      })
      .catch((error) => {
        window.history.replaceState({}, document.title, window.location.pathname);
        setModal({
          kind: "alert",
          eyebrow: "SPOTIFY",
          title: "Connection failed",
          message: error instanceof Error ? error.message : "Could not complete Spotify login.",
        });
      });
  }, []);

  useEffect(() => {
    return () => window.clearTimeout(flushTimerRef.current);
  }, []);

  useEffect(() => {
    if (playerMode !== "library" && modeContentRef.current) {
      modeContentRef.current.scrollTop = 0;
    }
  }, [playerMode]);

  const [repeatMode, setRepeatMode] = useState<"off" | "all" | "one">("off");
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const [editableQueue, setEditableQueue] = useState<number[] | null>(null);
  const [queueWasCleared, setQueueWasCleared] = useState(false);
  const [isEditingQueue, setIsEditingQueue] = useState(false);
  const [queueScrollTop, setQueueScrollTop] = useState(0);
  const [isFastQueueSwitch, setIsFastQueueSwitch] = useState(false);
  const lyricsInFlightRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    loadCoverflowBackground()
      .then((saved) => {
        if (cancelled || !saved) return;
        const isVideo = typeof saved !== "string" && saved.type.startsWith("video/");
        const url = typeof saved === "string" ? saved : URL.createObjectURL(saved);
        coverflowBackgroundUrlRef.current = url;
        setCoverflowBackgroundIsVideo(isVideo);
        setCoverflowBackground(url);
      })
      .catch(() => {
        /* browser storage unavailable */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function releaseCoverflowBackgroundUrl() {
    const url = coverflowBackgroundUrlRef.current;
    if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
    coverflowBackgroundUrlRef.current = null;
  }

  async function handleCoverflowBackgroundChange(file: File | null) {
    if (!file) return;
    const isImage = file.type.startsWith("image/") || /\.(gif|jpe?g|png|webp|avif)$/i.test(file.name);
    const isVideo = file.type.startsWith("video/") || /\.(mp4|webm|mov)$/i.test(file.name);
    if (!isImage && !isVideo) {
      setModal({
        kind: "alert",
        eyebrow: "COVER FLOW",
        title: "Unsupported file",
        message: "Please choose an image, GIF, or MP4/WebM video file.",
      });
      return;
    }
    const maxBytes = isVideo ? 250 * 1024 * 1024 : 25 * 1024 * 1024;
    if (file.size > maxBytes) {
      setModal({
        kind: "alert",
        eyebrow: "COVER FLOW",
        title: "File is too large",
        message: isVideo
          ? "That video is larger than 250 MB. Please choose a shorter or smaller clip."
          : "That file is larger than 25 MB. Please choose a smaller image or GIF.",
      });
      return;
    }
    try {
      releaseCoverflowBackgroundUrl();
      const url = URL.createObjectURL(file);
      coverflowBackgroundUrlRef.current = url;
      setCoverflowBackgroundIsVideo(isVideo);
      setCoverflowBackground(url);
      void saveCoverflowBackground(file).catch(() => undefined);
    } catch {
      setModal({
        kind: "alert",
        eyebrow: "COVER FLOW",
        title: "Could not save background",
        message: "I couldn't save that background. Please try a smaller file.",
      });
    }
  }

  async function clearCoverflowBackground() {
    releaseCoverflowBackgroundUrl();
    setCoverflowBackground(null);
    setCoverflowBackgroundIsVideo(false);
    try {
      await saveCoverflowBackground(null);
    } catch {
      /* keep the in-session reset */
    }
    if (coverflowBackgroundInputRef.current) coverflowBackgroundInputRef.current.value = "";
  }

  const pendingCoverPatchesRef = useRef<Map<string, Partial<Track>>>(new Map());
  const coverPatchTimerRef = useRef<number | null>(null);

  function patchTracksBatch(patches: Map<string, Partial<Track>>) {
    if (patches.size === 0) return;
    const current = tracksRef.current;
    const updatedLocals: Track[] = [];
    let anyChanged = false;
    const next = current.map((track) => {
      const patch = patches.get(track.id);
      if (!patch) return track;
      anyChanged = true;
      const merged = { ...track, ...patch };
      if (merged.source === "local") updatedLocals.push(merged);
      return merged;
    });
    if (!anyChanged) return;
    tracksRef.current = next;
    setTracks(next);
    saveStreamingTracks(next);
    if (updatedLocals.length > 0) {
      const metas = updatedLocals.map((t) => toSavedMetadata(t));
      void saveLibraryPromiseRef.current.then(() => saveTrackMetadataBatch(metas)).catch(() => undefined);
    }
  }

  function flushCoverPatches() {
    if (coverPatchTimerRef.current !== null) {
      window.clearTimeout(coverPatchTimerRef.current);
      coverPatchTimerRef.current = null;
    }
    if (pendingCoverPatchesRef.current.size === 0) return;
    const batch = new Map(pendingCoverPatchesRef.current);
    pendingCoverPatchesRef.current.clear();
    patchTracksBatch(batch);
  }

  function queueTrackCoverPatch(id: string, artwork: string) {
    pendingCoverPatchesRef.current.set(id, { artwork });
    if (pendingCoverPatchesRef.current.size >= 15) {
      flushCoverPatches();
      return;
    }
    if (coverPatchTimerRef.current === null) {
      coverPatchTimerRef.current = window.setTimeout(() => {
        flushCoverPatches();
      }, 450);
    }
  }

  function patchTrackById(id: string, patch: Partial<Track>) {
    const map = new Map<string, Partial<Track>>([[id, patch]]);
    patchTracksBatch(map);
  }

  async function lookupMissingTrackCover(track: Track, options?: { deferPatch?: boolean }): Promise<string | null> {
    if (track.artwork || !isTauriDesktopRuntime()) return null;
    const cacheKey = `${track.artist.toLowerCase()}::${track.title.toLowerCase()}`;
    if (artworkLookupDoneRef.current.has(cacheKey)) return null;
    artworkLookupDoneRef.current.add(cacheKey);
    try {
      const found = await invoke<string | null>("fetch_track_artwork", {
        artist: track.artist,
        title: track.title,
        album: track.album || null,
        externalUrl: track.externalUrl || null,
      });
      if (found) {
        if (options?.deferPatch) {
          queueTrackCoverPatch(track.id, found);
        } else {
          patchTrackById(track.id, { artwork: found });
        }
        return found;
      }
    } catch {
      /* ignore */
    }
    return null;
  }

  async function findMissingLocalCovers(): Promise<number> {
    const embeddedResult = await rescanLocalTags({ onlyMissing: true });
    let foundCount = embeddedResult.updatedCovers;
    const missing = tracksRef.current.filter((t) => t.source === "local" && !t.artwork);
    if (missing.length === 0 || !isTauriDesktopRuntime()) return foundCount;
    let cursor = 0;
    const targets = missing.slice(0, 120);
    const workers = Array.from({ length: 4 }, async () => {
      while (cursor < targets.length) {
        const nextTrack = targets[cursor++];
        if (!nextTrack) break;
        const url = await lookupMissingTrackCover(nextTrack, { deferPatch: true });
        if (url) foundCount += 1;
      }
    });
    await Promise.all(workers);
    flushCoverPatches();
    return foundCount;
  }

  function retryLyrics() {
    if (!activeTrack) return;
    patchTrackById(activeTrack.id, { lyricsLookup: undefined, lyricsNote: undefined });
  }

  async function findOnlineLyrics(track: Track, trackDuration: number) {
    const key = track.id;
    if (lyricsInFlightRef.current.has(key)) return;
    lyricsInFlightRef.current.add(key);

    patchTrackById(key, { lyricsLookup: "searching", lyricsNote: "Searching free lyrics sources…" });

    try {
      const result = await fetchOnlineLyrics(track.title, track.artist, trackDuration, (note) => {
        patchTrackById(key, { lyricsNote: note });
      });
      patchTrackById(key, result);
    } catch (error) {
      console.warn("Lyrics lookup failed:", error);
      patchTrackById(key, {
        lyricsLookup: "error",
        lyricsNote: "Lyrics services could not be reached. Check your connection and try again.",
      });
    } finally {
      lyricsInFlightRef.current.delete(key);
    }
  }

  // Two audio players ("decks") allow the next local song to start before the current one ends.
  const deckElsRef = useRef<(HTMLAudioElement | null)[]>([null, null]);
  const activeDeckRef = useRef<0 | 1>(0);
  const [activeDeck, setActiveDeck] = useState<0 | 1>(0);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const crossfadeRef = useRef<Crossfade | null>(null);
  type ExternalFade = {
    toIndex: number;
    phase: "waiting" | "fading";
    seconds: number;
    startedAt: number;
    waitTimer: number;
    rampTimer: number;
    fromSource: TrackSource;
    toSource: TrackSource;
    fromDeck: HTMLAudioElement | null;
    fromDspLabel: string | null;
    fromYtController: YouTubeEmbedController | null;
    fromUseFallbackYt: boolean;
    fromUseFallbackSc: boolean;
    lastSentFromVol: number;
    lastSentToVol: number;
  };
  const externalFadeRef = useRef<ExternalFade | null>(null);
  const setDeckA = useCallback((el: HTMLAudioElement | null) => {
    deckElsRef.current[0] = el;
    if (el && activeDeckRef.current === 0) audioRef.current = el;
  }, []);
  const setDeckB = useCallback((el: HTMLAudioElement | null) => {
    deckElsRef.current[1] = el;
    if (el && activeDeckRef.current === 1) audioRef.current = el;
  }, []);

  function ensureAudioEffectsGraph() {
    const decks = deckElsRef.current;
    if (!decks[0] || !decks[1]) return null;
    if (audioGraphRef.current) return audioGraphRef.current;
    audioGraphRef.current = createAudioEffectsGraph(
      [decks[0], decks[1]],
      equalizerEnabled,
      equalizerGains,
    );
    return audioGraphRef.current;
  }

  function activateAudioGraph() {
    const graph = ensureAudioEffectsGraph();
    if (graph && graph.context.state === "suspended") {
      void graph.context.resume().catch(() => undefined);
    }
    return graph;
  }

  function buildDspPayload(
    speed = playbackSpeed,
    reverb = reverbAmount,
    echoValue = echoAmount,
    bass = bassBoostAmount,
    muffle = muffleAmount,
    spatial = spatial8dAmount,
    keepPitch = preservePitch,
    eqOn = equalizerEnabled,
    eqGains = equalizerGains,
  ): DspEffectsPayload {
    return {
      speed,
      reverb,
      echo: echoValue,
      bass,
      muffle,
      spatial,
      preservePitch: keepPitch,
      eqEnabled: eqOn,
      eqGains,
    };
  }

  function handoffActiveTrackToDsp(payload: DspEffectsPayload) {
    const idx = currentTrackRef.current;
    const hasDspFx =
      Math.abs(payload.speed - 1) > 0.005 ||
      payload.reverb > 0 ||
      payload.echo > 0 ||
      payload.bass > 0 ||
      payload.muffle > 0 ||
      payload.spatial > 0 ||
      (payload.eqEnabled && payload.eqGains.some((g) => Math.abs(g) > 0.05));
    if (
      idx === null ||
      !hasDspFx ||
      !isPlayingRef.current ||
      !isTauriDesktopRuntime() ||
      dspControllerRef.current?.isActive()
    ) {
      return;
    }
    const curTrack = tracksRef.current[idx];
    if (!curTrack || (curTrack.source !== "spotify" && curTrack.source !== "apple" && curTrack.source !== "youtube")) {
      return;
    }
    const resumePos =
      activeFallbackEngineRef.current === "soundcloud"
        ? scControllerRef.current?.getCurrentTime() || 0
        : ytControllerRef.current?.getCurrentTime() || 0;

    loadingExternalTrackRef.current = curTrack.id;
    if (curTrack.source === "youtube") {
      const ytId = curTrack.externalId || parseExternalTrackUrl(curTrack.externalUrl || "")?.id;
      if (!ytId) return;
      ytControllerRef.current?.pause();
      activeFallbackEngineRef.current = null;
      void getDspController()
        .playStreamUrl(
          `https://www.youtube.com/watch?v=${ytId}`,
          volumeRef.current,
          isMutedRef.current,
          payload,
        )
        .then(() => {
          if (resumePos > 1) dspControllerRef.current?.seekTo(resumePos);
        });
      return;
    }

    ytControllerRef.current?.pause();
    scControllerRef.current?.pause();
    void spotifyControllerRef.current?.pause();
    activeFallbackEngineRef.current = null;
    void resolveDspStreamForTrack(curTrack).then((match) => {
      if (!match?.url) return;
      const scMatch = parseExternalTrackUrl(match.url);
      const streamUrl =
        scMatch?.source === "soundcloud"
          ? `https://w.soundcloud.com/player/?url=${encodeURIComponent(match.url)}&auto_play=true&visual=true`
          : match.url;
      return getDspController()
        .playStreamUrl(streamUrl, volumeRef.current, isMutedRef.current, payload)
        .then(() => {
          if (resumePos > 1) dspControllerRef.current?.seekTo(resumePos);
        });
    });
  }

  function updateAudioEffects(
    speed = playbackSpeed,
    reverb = reverbAmount,
    echoValue = echoAmount,
    bass = bassBoostAmount,
    muffle = muffleAmount,
    spatial = spatial8dAmount,
    keepPitch = preservePitch,
  ) {
    deckElsRef.current.forEach((audio) => {
      if (audio) setNaturalPitchSpeed(audio, speed, keepPitch);
    });
    const idx = currentTrackRef.current;
    const activeSrc = idx !== null ? tracksRef.current[idx]?.source : null;
    if (
      (activeSrc === "youtube" || activeSrc === "apple" || activeSrc === "spotify") &&
      !dspControllerRef.current?.isActive()
    ) {
      ytControllerRef.current?.setPlaybackRate(speed);
    }
    const payload = buildDspPayload(speed, reverb, echoValue, bass, muffle, spatial, keepPitch);
    broadcastDspEffects(payload);
    dspControllerRef.current?.setEffects(payload);
    handoffActiveTrackToDsp(payload);

    const graph = audioGraphRef.current;
    if (!graph) return;
    const now = graph.context.currentTime;
    const reverbNorm = Math.max(0, Math.min(1, reverb / 100));
    const echoNorm = Math.max(0, Math.min(1, echoValue / 100));
    const bassNorm = Math.max(0, Math.min(1, bass / 100));
    const muffleNorm = Math.max(0, Math.min(1, muffle / 100));
    const spatialNorm = Math.max(0, Math.min(1, spatial / 100));

    graph.wet.gain.setTargetAtTime(reverbNorm * 0.72, now, 0.04);
    graph.dry.gain.setTargetAtTime(1 - reverbNorm * 0.28, now, 0.04);
    graph.echo.gain.setTargetAtTime(echoNorm * 0.58, now, 0.04);
    graph.bassFilter.gain.setTargetAtTime(bassNorm * 12, now, 0.04);
    graph.muffleFilter.frequency.setTargetAtTime(20000 * Math.pow(480 / 20000, muffleNorm), now, 0.04);
    graph.lfoGain.gain.setTargetAtTime(spatialNorm * 0.9, now, 0.06);
  }

  async function openAudioEffects() {
    setIsEffectsOpen((open) => !open);
    const graph = ensureAudioEffectsGraph();
    if (graph?.context.state === "suspended") await graph.context.resume();
    updateAudioEffects();
  }

  function applyAudioPreset(preset: AudioPreset) {
    const p = AUDIO_PRESET_VALUES[preset];
    setAudioPreset(preset);
    setPlaybackSpeed(p.speed);
    setReverbAmount(p.reverb);
    setEchoAmount(p.echo);
    setBassBoostAmount(p.bass);
    setMuffleAmount(p.muffle);
    setSpatial8dAmount(p.spatial);
    setPreservePitch(false);
    const graph = ensureAudioEffectsGraph();
    if (graph?.context.state === "suspended") void graph.context.resume();
    updateAudioEffects(p.speed, p.reverb, p.echo, p.bass, p.muffle, p.spatial, false);
  }

  function togglePreservePitch(checked: boolean) {
    setPreservePitch(checked);
    updateAudioEffects(
      playbackSpeed,
      reverbAmount,
      echoAmount,
      bassBoostAmount,
      muffleAmount,
      spatial8dAmount,
      checked,
    );
  }

  function changePlaybackSpeed(value: number) {
    setPlaybackSpeed(value);
    setAudioPreset("Original");
    updateAudioEffects(value, reverbAmount, echoAmount, bassBoostAmount, muffleAmount, spatial8dAmount);
  }

  function changeReverb(value: number) {
    setReverbAmount(value);
    setAudioPreset("Original");
    const graph = ensureAudioEffectsGraph();
    if (graph?.context.state === "suspended") void graph.context.resume();
    updateAudioEffects(playbackSpeed, value, echoAmount, bassBoostAmount, muffleAmount, spatial8dAmount);
  }

  function changeEcho(value: number) {
    setEchoAmount(value);
    setAudioPreset("Original");
    const graph = ensureAudioEffectsGraph();
    if (graph?.context.state === "suspended") void graph.context.resume();
    updateAudioEffects(playbackSpeed, reverbAmount, value, bassBoostAmount, muffleAmount, spatial8dAmount);
  }

  function changeBassBoost(value: number) {
    setBassBoostAmount(value);
    setAudioPreset("Original");
    const graph = ensureAudioEffectsGraph();
    if (graph?.context.state === "suspended") void graph.context.resume();
    updateAudioEffects(playbackSpeed, reverbAmount, echoAmount, value, muffleAmount, spatial8dAmount);
  }

  function changeMuffle(value: number) {
    setMuffleAmount(value);
    setAudioPreset("Original");
    const graph = ensureAudioEffectsGraph();
    if (graph?.context.state === "suspended") void graph.context.resume();
    updateAudioEffects(playbackSpeed, reverbAmount, echoAmount, bassBoostAmount, value, spatial8dAmount);
  }

  function changeSpatial8d(value: number) {
    setSpatial8dAmount(value);
    setAudioPreset("Original");
    const graph = ensureAudioEffectsGraph();
    if (graph?.context.state === "suspended") void graph.context.resume();
    updateAudioEffects(playbackSpeed, reverbAmount, echoAmount, bassBoostAmount, muffleAmount, value);
  }

  useEffect(() => {
    const closeGraph = () => {
      if (audioGraphRef.current) {
        try {
          audioGraphRef.current.lfo.stop();
        } catch {
          /* ignore */
        }
        audioGraphRef.current.sources.forEach((source) => source.disconnect());
        try {
          audioGraphRef.current.analyser.disconnect();
        } catch {
          /* ignore */
        }
        void audioGraphRef.current.context.close();
        audioGraphRef.current = null;
      }
    };
    window.addEventListener("pagehide", closeGraph);
    return () => {
      window.removeEventListener("pagehide", closeGraph);
      if (crossfadeRef.current) {
        window.clearInterval(crossfadeRef.current.timer);
        crossfadeRef.current = null;
      }
      if (externalFadeRef.current) {
        window.clearTimeout(externalFadeRef.current.waitTimer);
        window.clearInterval(externalFadeRef.current.rampTimer);
        if (externalFadeRef.current.fromDspLabel) {
          void closeDspWebview(externalFadeRef.current.fromDspLabel);
        }
        externalFadeRef.current = null;
      }
      if (audioRef.current) audioRef.current.playbackRate = 1;
    };
  }, []);

  useEffect(() => {
    localStorage.setItem("untitled-eq-enabled", String(equalizerEnabled));
    localStorage.setItem("untitled-eq-gains", JSON.stringify(equalizerGains));
    const graph = audioGraphRef.current;
    if (graph) {
      graph.equalizer.forEach((filter, index) =>
        filter.gain.setTargetAtTime(equalizerEnabled ? equalizerGains[index] : 0, graph.context.currentTime, 0.035),
      );
    }
    const payload = buildDspPayload();
    broadcastDspEffects(payload);
    dspControllerRef.current?.setEffects(payload);
    handoffActiveTrackToDsp(payload);
  }, [equalizerEnabled, equalizerGains]);

  function setEqualizerBand(index: number, value: number) {
    const nextGains = equalizerGains.map((gain, i) => (i === index ? value : gain));
    setEqualizerGains(nextGains);
    setEqualizerPreset("Custom");
    const graph = ensureAudioEffectsGraph();
    if (graph?.context.state === "suspended") void graph.context.resume();
    if (graph) {
      graph.equalizer[index].gain.setTargetAtTime(equalizerEnabled ? value : 0, graph.context.currentTime, 0.035);
    }
    const payload = buildDspPayload(
      playbackSpeed,
      reverbAmount,
      echoAmount,
      bassBoostAmount,
      muffleAmount,
      spatial8dAmount,
      preservePitch,
      equalizerEnabled,
      nextGains,
    );
    broadcastDspEffects(payload);
    dspControllerRef.current?.setEffects(payload);
    handoffActiveTrackToDsp(payload);
  }

  function applyEqualizerPreset(name: string) {
    const gains = EQ_PRESETS[name] || EQ_PRESETS.Flat;
    setEqualizerPreset(name);
    setEqualizerGains(gains);
    const graph = ensureAudioEffectsGraph();
    if (graph?.context.state === "suspended") void graph.context.resume();
    if (graph) {
      graph.equalizer.forEach((filter, index) =>
        filter.gain.setTargetAtTime(equalizerEnabled ? gains[index] : 0, graph.context.currentTime, 0.035),
      );
    }
    const payload = buildDspPayload(
      playbackSpeed,
      reverbAmount,
      echoAmount,
      bassBoostAmount,
      muffleAmount,
      spatial8dAmount,
      preservePitch,
      equalizerEnabled,
      gains,
    );
    broadcastDspEffects(payload);
    dspControllerRef.current?.setEffects(payload);
    handoffActiveTrackToDsp(payload);
  }

  useEffect(() => {
    void loadStreamingTracksFromDb()
      .then((raw) => {
        if (!Array.isArray(raw) || raw.length === 0) return;
        const valid = (raw as Track[]).filter((item) => item && item.id && item.source && item.source !== "local");
        if (valid.length > 0) upsertExternalTracks(valid, { preview: false });
      })
      .catch(() => undefined);

    const handleUnload = () => {
      flushCoverPatches();
      flushStreamingTracksNow();
    };
    window.addEventListener("pagehide", handleUnload);
    window.addEventListener("beforeunload", handleUnload);
    return () => {
      window.removeEventListener("pagehide", handleUnload);
      window.removeEventListener("beforeunload", handleUnload);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("serenade-lyric-offsets", JSON.stringify(lyricOffsets));
    } catch {
      /* ignore */
    }
  }, [lyricOffsets]);
  useEffect(() => {
    localStorage.setItem("untitled-liked-tracks", JSON.stringify(likedTrackKeys));
  }, [likedTrackKeys]);
  useEffect(() => {
    localStorage.setItem("serenade-platform-liked-tracks", JSON.stringify(platformLikedTrackKeys));
  }, [platformLikedTrackKeys]);
  useEffect(() => {
    localStorage.setItem("untitled-playlists", JSON.stringify(savedPlaylists));
  }, [savedPlaylists]);
  useEffect(() => {
    try {
      localStorage.setItem("untitled-listening-history", JSON.stringify(listeningHistory.slice(0, 500)));
      localStorage.setItem("untitled-recent-tracks", JSON.stringify(listeningHistory.slice(0, 100).map((e) => e.key)));
    } catch {
      /* storage full */
    }
  }, [listeningHistory]);

  const likedTrackKeySet = useMemo(() => new Set(likedTrackKeys), [likedTrackKeys]);
  const platformLikedTrackKeySet = useMemo(() => new Set(platformLikedTrackKeys), [platformLikedTrackKeys]);

  function upsertExternalTracks(
    incoming: Track[],
    options?: { preview?: boolean; refreshArtwork?: boolean },
  ): number {
    if (incoming.length === 0) return -1;
    const isPreview = Boolean(options?.preview);
    const refreshArtwork = Boolean(options?.refreshArtwork);
    let firstIndex = -1;
    const currentList = tracksRef.current;
    const nextList = [...currentList];
    const known = buildKnownArtistSet(currentList);
    const indexById = new Map(currentList.map((t, idx) => [t.id, idx]));
    const indexByPrint = new Map<string, number>();
    currentList.forEach((t, idx) => {
      const fp = trackFingerprint(t, known);
      if (fp !== "::" && !indexByPrint.has(fp)) indexByPrint.set(fp, idx);
    });

    let changed = false;
    let persistentChanged = false;
    for (const rawItem of incoming) {
      const normalized = normalizeTrackForLibrary(rawItem, known);
      const fp = trackFingerprint(normalized, known);
      const existingIdx = indexById.get(normalized.id) ?? (fp !== "::" ? indexByPrint.get(fp) : undefined);

      if (existingIdx !== undefined) {
        if (firstIndex < 0) firstIndex = existingIdx;
        const existing = nextList[existingIdx];
        if (existing) {
          const shouldPromote = !isPreview && Boolean(existing.ephemeral);
          const shouldRefreshArt = Boolean(
            refreshArtwork && normalized.artwork && existing.artwork !== normalized.artwork,
          );
          const needsMeta =
            (!existing.artwork && normalized.artwork) ||
            shouldRefreshArt ||
            (!existing.artistUrl && normalized.artistUrl) ||
            (!existing.stats && normalized.stats) ||
            (!existing.durationSec && normalized.durationSec);
          if (shouldPromote || needsMeta) {
            nextList[existingIdx] = {
              ...existing,
              ...(shouldPromote ? { ephemeral: undefined } : {}),
              artwork: shouldRefreshArt ? normalized.artwork : existing.artwork || normalized.artwork,
              artistUrl: existing.artistUrl || normalized.artistUrl,
              stats: existing.stats || normalized.stats,
              durationSec: existing.durationSec || normalized.durationSec,
              time: existing.durationSec ? existing.time : normalized.time,
            };
            changed = true;
            if (!nextList[existingIdx].ephemeral) persistentChanged = true;
          }
        }
      } else {
        const nextIdx = nextList.length;
        const entry: Track = isPreview ? { ...normalized, ephemeral: true } : { ...normalized, ephemeral: undefined };
        indexById.set(entry.id, nextIdx);
        if (fp !== "::") indexByPrint.set(fp, nextIdx);
        if (firstIndex < 0) firstIndex = nextIdx;
        nextList.push(entry);
        changed = true;
        if (!isPreview) persistentChanged = true;
      }
    }

    if (changed) {
      tracksRef.current = nextList;
      setTracks(nextList);
      if (persistentChanged) {
        saveStreamingTracks(nextList);
      }
    }
    return firstIndex;
  }

  function resolveUpsertedTrackKeys(incoming: Track[], refreshArtwork = false): string[] {
    if (incoming.length === 0) return [];
    const knownBefore = buildKnownArtistSet(tracksRef.current);
    upsertExternalTracks(incoming, { preview: false, refreshArtwork });
    const currentList = tracksRef.current;
    const byId = new Map(currentList.map((t) => [t.id, t]));
    const byPrint = new Map<string, Track>();
    currentList.forEach((t) => {
      const fp = trackFingerprint(t, knownBefore);
      if (fp !== "::" && !byPrint.has(fp)) byPrint.set(fp, t);
    });
    const keys: string[] = [];
    const seen = new Set<string>();
    for (const raw of incoming) {
      const norm = normalizeTrackForLibrary(raw, knownBefore);
      const fp = trackFingerprint(norm, knownBefore);
      const stored = byId.get(norm.id) ?? (fp !== "::" ? byPrint.get(fp) : undefined) ?? norm;
      const key = trackKey(stored);
      if (!seen.has(key)) {
        seen.add(key);
        keys.push(key);
      }
    }
    return keys;
  }

  function playExternalCollection(incoming: Track[], startIndex = 0, shuffle = false, preview = true) {
    if (incoming.length === 0) return;
    const known = buildKnownArtistSet(tracksRef.current);
    upsertExternalTracks(incoming, { preview });
    const currentList = tracksRef.current;
    const indexById = new Map(currentList.map((t, idx) => [t.id, idx]));
    const indexByPrint = new Map<string, number>();
    currentList.forEach((t, idx) => {
      const fp = trackFingerprint(t, known);
      if (fp !== "::" && !indexByPrint.has(fp)) indexByPrint.set(fp, idx);
    });
    const allIndexes = incoming
      .map((item) => {
        const direct = indexById.get(item.id);
        if (direct !== undefined) return direct;
        const fp = trackFingerprint(normalizeTrackForLibrary(item, known), known);
        return fp !== "::" ? indexByPrint.get(fp) : undefined;
      })
      .filter((idx): idx is number => typeof idx === "number" && idx >= 0);
    if (allIndexes.length === 0) return;
    if (shuffle) {
      playCollection(allIndexes, true);
      return;
    }
    const safeStart = Math.max(0, Math.min(startIndex, allIndexes.length - 1));
    const ordered = [...allIndexes.slice(safeStart), ...allIndexes.slice(0, safeStart)];
    playCollection(ordered, false);
  }

  function openTrackMenu(event: ReactMouseEvent<HTMLElement>, index: number) {
    event.preventDefault();
    setTrackMenu({
      x: Math.min(event.clientX, window.innerWidth - 230),
      y: Math.min(event.clientY, window.innerHeight - 300),
      index,
    });
  }

  function addTrackToQueue(index: number, openDrawer = false) {
    setQueueWasCleared(false);
    setEditableQueue((current) => {
      const base = current ?? (currentTrackRef.current !== null ? playbackQueue : []);
      return [...base, index];
    });
    if (openDrawer) setIsQueueOpen(true);
    setTrackMenu(null);
  }

  function openExternalTrackMenu(event: ReactMouseEvent<HTMLElement>, track: Track) {
    event.preventDefault();
    event.stopPropagation();
    const idx = upsertExternalTracks([track], { preview: true });
    if (idx < 0) return;
    setTrackMenu({ x: event.clientX, y: event.clientY, index: idx });
  }

  function addTrackNext(index: number) {
    setQueueWasCleared(false);
    setEditableQueue((current) => {
      const upcoming = current ?? playbackQueue;
      return [index, ...upcoming.filter((queuedIndex) => queuedIndex !== index)];
    });
    setIsQueueOpen(true);
    setIsEditingQueue(false);
    setTrackMenu(null);
  }

  function addLibrarySelectionToQueue(playNext = false) {
    const selectedSet = new Set(selectedLibraryKeys);
    const indexes = tracks
      .map((track, index) => (selectedSet.has(trackKey(track)) ? index : -1))
      .filter((index) => index >= 0);
    if (!indexes.length) return;
    setQueueWasCleared(false);
    setEditableQueue((current) => {
      const upcoming = current ?? playbackQueue;
      if (playNext) return [...indexes, ...upcoming.filter((queuedIndex) => !indexes.includes(queuedIndex))];
      return [...upcoming, ...indexes.filter((index) => !upcoming.includes(index))];
    });
    setIsQueueOpen(true);
  }

  function addKeysToPlaylist(
    cleanName: string,
    keys: string[],
    meta?: { source?: TrackSource; sourceUrl?: string; artwork?: string },
  ) {
    setSavedPlaylists((current) => {
      const found = current.find((playlist) => playlist.name.toLocaleLowerCase() === cleanName.toLocaleLowerCase());
      if (found) {
        return current.map((playlist) =>
          playlist === found
            ? {
                ...playlist,
                trackKeys: [...new Set([...playlist.trackKeys, ...keys])],
                ...(meta?.source ? { source: meta.source } : {}),
                ...(meta?.sourceUrl ? { sourceUrl: meta.sourceUrl } : {}),
                ...(meta?.artwork ? { artwork: meta.artwork } : {}),
              }
            : playlist,
        );
      }
      return [
        ...current,
        {
          name: cleanName,
          trackKeys: [...new Set(keys)],
          ...(meta?.source ? { source: meta.source } : {}),
          ...(meta?.sourceUrl ? { sourceUrl: meta.sourceUrl } : {}),
          ...(meta?.artwork ? { artwork: meta.artwork } : {}),
        },
      ];
    });
  }

  function addLibrarySelectionToPlaylist() {
    const selectedSet = new Set(selectedLibraryKeys);
    const keys = tracks.filter((track) => selectedSet.has(trackKey(track))).map(trackKey);
    if (!keys.length) return;
    setModal({
      kind: "prompt",
      eyebrow: "PLAYLISTS",
      title: "Add selection to playlist",
      message: "Choose an existing playlist or type a new playlist name.",
      placeholder: "Playlist name…",
      confirmLabel: "Add tracks",
      suggestions: savedPlaylists.map((p) => p.name),
      onConfirm: (cleanName) => {
        addKeysToPlaylist(cleanName, keys);
        setSelectedLibraryKeys([]);
      },
    });
  }

  function toggleLibrarySelectionFavourite() {
    const selectedSet = new Set(selectedLibraryKeys);
    const keys = tracks.filter((track) => selectedSet.has(trackKey(track))).map(trackKey);
    if (!keys.length) return;
    const allLiked = keys.every((key) => likedTrackKeySet.has(key));
    setLikedTrackKeys((current) =>
      allLiked ? current.filter((key) => !keys.includes(key)) : [...new Set([...current, ...keys])],
    );
  }

  function removeSelectionFromLibrary() {
    const selectedSet = new Set(selectedLibraryKeys);
    const count = tracks.filter((track) => selectedSet.has(trackKey(track))).length;
    if (count === 0) return;
    setModal({
      kind: "confirm",
      eyebrow: "MY LIBRARY",
      title: `Remove ${count} ${count === 1 ? "song" : "songs"} from library?`,
      message: "This removes them from Untitled's library and queues (your local files on disk are not deleted).",
      confirmLabel: "Remove",
      danger: true,
      onConfirm: () => {
        finishCrossfadeNow();
        finishExternalFadeNow();
        const activeTrackObj = currentTrackRef.current !== null ? tracksRef.current[currentTrackRef.current] : null;
        const activeKey = activeTrackObj ? trackKey(activeTrackObj) : null;
        const remaining = tracksRef.current.filter((track) => !selectedSet.has(trackKey(track)));

        if (activeKey && selectedSet.has(activeKey)) {
          pauseAllExternalPlayers();
          dspControllerRef.current?.stop();
          eachDeck((deck) => deck.pause());
          setIsPlaying(false);
          setCurrentTrack(null);
        } else if (activeKey) {
          const nextIdx = remaining.findIndex((track) => trackKey(track) === activeKey);
          setCurrentTrack(nextIdx >= 0 ? nextIdx : null);
        }

        tracksRef.current = remaining;
        setTracks(remaining);
        saveStreamingTracks(remaining);
        setEditableQueue(null);
        setQueue(EMPTY_QUEUE);
        setSelectedLibraryKeys([]);
      },
    });
  }

  function clearUpcomingQueue() {
    setEditableQueue([]);
    setQueueWasCleared(true);
    setQueue(EMPTY_QUEUE);
    setIsEditingQueue(false);
    setQueueScrollTop(0);
  }

  function toggleTrackLike(index: number) {
    const track = tracks[index];
    if (!track) return;
    if (track.ephemeral) upsertExternalTracks([track], { preview: false });
    const key = trackKey(track);
    setLikedTrackKeys((current) => (current.includes(key) ? current.filter((item) => item !== key) : [...current, key]));
    setTrackMenu(null);
  }

  function addTrackToPlaylist(index: number) {
    const track = tracks[index];
    setTrackMenu(null);
    if (!track) return;
    if (track.ephemeral) upsertExternalTracks([track], { preview: false });
    const key = trackKey(track);
    setModal({
      kind: "prompt",
      eyebrow: "PLAYLISTS",
      title: `Add “${track.title}” to playlist`,
      message: "Choose an existing playlist or enter a new playlist name.",
      placeholder: "Playlist name…",
      confirmLabel: "Add to playlist",
      suggestions: savedPlaylists.map((p) => p.name),
      onConfirm: (cleanName) => addKeysToPlaylist(cleanName, [key]),
    });
  }

  function createPlaylist() {
    setModal({
      kind: "prompt",
      eyebrow: "YOUR COLLECTION",
      title: "Create playlist",
      placeholder: "Name your playlist…",
      confirmLabel: "Create",
      onConfirm: (clean) => {
        if (savedPlaylists.some((item) => item.name.toLocaleLowerCase() === clean.toLocaleLowerCase())) {
          setModal({
            kind: "alert",
            eyebrow: "PLAYLISTS",
            title: "Playlist already exists",
            message: `A playlist named “${clean}” already exists.`,
          });
          return;
        }
        setSavedPlaylists((current) => [...current, { name: clean, trackKeys: [] }]);
        setSelectedPlaylistName(clean);
      },
    });
  }

  function runPlaylistSync(rawUrl: string, targetPlaylistName?: string) {
    setModal({
      kind: "alert",
      eyebrow: "IMPORTING PLAYLIST",
      title: targetPlaylistName ? `Refreshing “${targetPlaylistName}”…` : "Fetching tracks…",
      message: "Resolving tracks and artwork from your playlist link.",
    });
    void importExternalPlaylistByUrl(rawUrl, { youtubeApiKey })
      .then((result) => {
        const importedKeys = resolveUpsertedTrackKeys(result.tracks, true);
        const finalName = targetPlaylistName || result.name;
        const existingPl = savedPlaylistsRef.current.find(
          (pl) => pl.name.toLocaleLowerCase() === finalName.toLocaleLowerCase(),
        );
        const previousKeys = existingPl?.trackKeys || [];
        const mergedKeys = [...new Set([...previousKeys, ...importedKeys])];
        const addedNew = Math.max(0, mergedKeys.length - previousKeys.length);
        const nextTotal = mergedKeys.length;
        addKeysToPlaylist(finalName, importedKeys, {
          source: result.source,
          sourceUrl: rawUrl.trim(),
          artwork: result.artwork,
        });
        setLibraryView("playlists");
        setSelectedPlaylistName(finalName);
        const skipped =
          result.expectedCount && result.expectedCount > result.tracks.length
            ? result.source === "spotify"
              ? ` (${result.tracks.length} of ${result.expectedCount} tracks loaded — Spotify limits public links to ~100 tracks without API. Use “Import CSV / JSON” for all ${result.expectedCount} songs.)`
              : ` (${result.expectedCount - result.tracks.length} private, deleted, or Go+ tracks out of ${result.expectedCount} could not be resolved).`
            : ".";
        setModal({
          kind: "alert",
          eyebrow: `${result.source.toUpperCase()} PLAYLIST ${targetPlaylistName ? "REFRESHED" : "IMPORTED"}`,
          title: finalName,
          message: targetPlaylistName
            ? `Playlist now has ${nextTotal} tracks (${addedNew} new added)${skipped}`
            : `Added ${result.tracks.length} tracks into your “${finalName}” playlist${skipped}`,
        });
      })
      .catch((error) => {
        setModal({
          kind: "alert",
          eyebrow: "PLAYLIST IMPORT",
          title: "Could not import playlist",
          message: error instanceof Error ? error.message : "Failed to load that playlist link.",
        });
      });
  }

  function promptImportPlaylist(targetPlaylistName?: string) {
    setModal({
      kind: "prompt",
      eyebrow: "PLAYLISTS · CROSS-PLATFORM IMPORT",
      title: targetPlaylistName ? `Link & refresh “${targetPlaylistName}”` : "Import playlist from link",
      message: targetPlaylistName
        ? "Paste this playlist's SoundCloud, YouTube Music, Spotify, or Apple Music URL once so you can refresh it in one click anytime."
        : "Paste any SoundCloud, YouTube / YT Music, Spotify, or Apple Music playlist URL.",
      placeholder: "https://soundcloud.com/user/sets/my-likes",
      confirmLabel: targetPlaylistName ? "Refresh playlist" : "Import playlist",
      onConfirm: (rawUrl) => runPlaylistSync(rawUrl, targetPlaylistName),
    });
  }

  function refreshPlaylist(name: string) {
    const found = savedPlaylists.find((item) => item.name === name);
    if (found?.sourceUrl) {
      runPlaylistSync(found.sourceUrl, found.name);
      return;
    }
    if (found?.source === "spotify" && spotifySession) {
      void getValidSpotifyToken()
        .then(async (token) => {
          if (!token) {
            promptImportPlaylist(name);
            return;
          }
          const lists = await fetchSpotifyPlaylists(token);
          const match = lists.find(
            (pl) => pl.name.trim().toLocaleLowerCase() === found.name.trim().toLocaleLowerCase(),
          );
          if (match) {
            runPlaylistSync(`https://open.spotify.com/playlist/${match.id}`, found.name);
          } else {
            promptImportPlaylist(name);
          }
        })
        .catch(() => promptImportPlaylist(name));
      return;
    }
    promptImportPlaylist(name);
  }

  function renamePlaylist(name: string) {
    setModal({
      kind: "prompt",
      eyebrow: "YOUR COLLECTION",
      title: "Rename playlist",
      initialValue: name,
      placeholder: "Playlist name…",
      confirmLabel: "Rename",
      onConfirm: (clean) => {
        if (clean === name) return;
        if (savedPlaylists.some((item) => item.name.toLocaleLowerCase() === clean.toLocaleLowerCase())) {
          setModal({
            kind: "alert",
            eyebrow: "PLAYLISTS",
            title: "Playlist already exists",
            message: `A playlist named “${clean}” already exists.`,
          });
          return;
        }
        setSavedPlaylists((current) => current.map((item) => (item.name === name ? { ...item, name: clean } : item)));
        setSelectedPlaylistName(clean);
      },
    });
  }

  function deletePlaylist(name: string) {
    setModal({
      kind: "confirm",
      eyebrow: "YOUR COLLECTION",
      title: `Delete “${name}”?`,
      message: "This removes the playlist only. Your songs will stay in your library.",
      confirmLabel: "Delete playlist",
      danger: true,
      onConfirm: () => {
        setSavedPlaylists((current) => current.filter((item) => item.name !== name));
        setSelectedPlaylistName((current) => (current === name ? null : current));
      },
    });
  }

  function removeFromPlaylist(name: string, key: string) {
    setSavedPlaylists((current) =>
      current.map((item) =>
        item.name === name ? { ...item, trackKeys: item.trackKeys.filter((entry) => entry !== key) } : item,
      ),
    );
  }

  function reorderPlaylistTrack(name: string, fromKey: string, toKey: string) {
    if (fromKey === toKey) return;
    setSavedPlaylists((current) =>
      current.map((item) => {
        if (item.name !== name) return item;
        const fromIdx = item.trackKeys.indexOf(fromKey);
        const toIdx = item.trackKeys.indexOf(toKey);
        if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return item;
        const nextKeys = [...item.trackKeys];
        const [moved] = nextKeys.splice(fromIdx, 1);
        nextKeys.splice(toIdx, 0, moved);
        return { ...item, trackKeys: nextKeys };
      }),
    );
  }

  function updatePlaylistCover(name: string, artwork?: string) {
    setSavedPlaylists((current) =>
      current.map((item) => (item.name === name ? { ...item, artwork } : item)),
    );
  }

  function goToTrackArtist(index: number) {
    const track = tracks[index];
    if (track) {
      const targetArtist = resolveTrackArtists(track, knownArtists)[0] || primaryArtistName(track.artist);
      openCollection("artist", targetArtist);
    }
    setTrackMenu(null);
  }

  function viewTrackAlbum(index: number) {
    const track = tracks[index];
    if (track?.album) {
      const targetArtist = resolveTrackArtists(track, knownArtists)[0] || primaryArtistName(track.artist);
      openCollection("album", track.album, targetArtist);
    }
    setTrackMenu(null);
  }

  useEffect(() => {
    const close = (event: MouseEvent) => {
      if (!(event.target as HTMLElement)?.closest('[role="menu"]')) setTrackMenu(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTrackMenu(null);
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", escape);
    };
  }, []);

  const folderInputRef = useRef<HTMLInputElement>(null);
  const spotifyFileInputRef = useRef<HTMLInputElement>(null);

  async function handleSpotifyImportFiles(files: FileList | null) {
    if (!files || files.length === 0) return;
    let totalPlaylistTracks = 0;
    let importedPlaylistCount = 0;
    let totalLikedCount = 0;
    let firstPlaylistName: string | null = null;
    const allTracksNeedingCovers: Track[] = [];
    const errors: string[] = [];

    for (const file of Array.from(files)) {
      try {
        const text = await file.text();
        const parsed = parseSpotifyImportFile(file.name, text);
        for (const pl of parsed.playlists) {
          const keys = resolveUpsertedTrackKeys(pl.tracks, true);
          addKeysToPlaylist(pl.name, keys, {
            source: "spotify",
            artwork: pl.artwork,
          });
          totalPlaylistTracks += pl.tracks.length;
          importedPlaylistCount += 1;
          if (!firstPlaylistName) firstPlaylistName = pl.name;
          pl.tracks.forEach((t) => {
            if (!t.artwork) allTracksNeedingCovers.push(t);
          });
        }
        if (parsed.likedTracks.length > 0) {
          const likedKeys = resolveUpsertedTrackKeys(parsed.likedTracks, true);
          setPlatformLikedTrackKeys((current) => [...new Set([...current, ...likedKeys])]);
          totalLikedCount += parsed.likedTracks.length;
          parsed.likedTracks.forEach((t) => {
            if (!t.artwork) allTracksNeedingCovers.push(t);
          });
        }
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Could not read ${file.name}`);
      }
    }

    if (spotifyFileInputRef.current) spotifyFileInputRef.current.value = "";

    if (importedPlaylistCount === 0 && totalLikedCount === 0) {
      setModal({
        kind: "alert",
        eyebrow: "SPOTIFY FILE IMPORT",
        title: "Nothing imported",
        message: errors[0] || "Choose a Spotify CSV (Exportify) or JSON export file (Playlist1.json / YourLibrary.json).",
      });
      return;
    }

    setBrowseSelection(null);
    setPlayerMode("library");
    if (firstPlaylistName) {
      setLibraryView("playlists");
      setSelectedPlaylistName(firstPlaylistName);
    } else if (totalLikedCount > 0) {
      setLibraryView("platforms");
    }

    // Hydrate cover art in the background for tracks missing embedded URLs.
    if (allTracksNeedingCovers.length > 0 && isTauriDesktopRuntime()) {
      const targets = allTracksNeedingCovers.slice(0, 500);
      let cursor = 0;
      void Promise.all(
        Array.from({ length: 4 }, async () => {
          while (cursor < targets.length) {
            const nextTrack = targets[cursor++];
            if (nextTrack) await lookupMissingTrackCover(nextTrack, { deferPatch: true });
          }
        }),
      ).finally(() => flushCoverPatches());
    }

    const parts: string[] = [];
    if (importedPlaylistCount > 0) {
      parts.push(`${importedPlaylistCount} ${importedPlaylistCount === 1 ? "playlist" : "playlists"} (${totalPlaylistTracks} tracks)`);
    }
    if (totalLikedCount > 0) {
      parts.push(`${totalLikedCount} Liked Songs added to Platform Hub`);
    }
    setModal({
      kind: "alert",
      eyebrow: "SPOTIFY FILE IMPORTED",
      title: firstPlaylistName || "Spotify Library Imported",
      message: `Imported ${parts.join(" and ")}.${errors.length > 0 ? ` (${errors[0]})` : ""}`,
    });
  }

  function flushPending(): Promise<void> {
    if (flushTimerRef.current !== undefined) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = undefined;
    }
    const patches = pendingRef.current;
    const artworkBlobs = pendingArtworkBlobsRef.current;
    if (patches.size === 0) return metadataWriteQueueRef.current;
    pendingRef.current = new Map();
    pendingArtworkBlobsRef.current = new Map();

    const updatedForStorage: SavedTrackMetadata[] = [];
    const nextTracks = tracksRef.current.map((track) => {
      if (track.source !== "local") return track;
      const patch = patches.get(track.id);
      if (!patch) return track;
      const merged = { ...track, ...patch };
      updatedForStorage.push(toSavedMetadata(merged));
      return merged;
    });
    tracksRef.current = nextTracks;
    setTracks(nextTracks);

    if (updatedForStorage.length > 0 || artworkBlobs.size > 0) {
      const blobs = Array.from(artworkBlobs.entries()).map(([id, blob]) => ({ id, blob }));
      const previousWrite = metadataWriteQueueRef.current;
      // Never block metadata/artwork persistence behind the multi-GB audio file blob cache.
      metadataWriteQueueRef.current = initMetadataPromiseRef.current
        .catch(() => undefined)
        .then(() => previousWrite.catch(() => undefined))
        .then(() => saveTrackMetadataBatch(updatedForStorage, blobs))
        .catch((error) => console.warn("Could not cache track metadata:", error));
    }
    return metadataWriteQueueRef.current;
  }

  function queuePatch(id: string, patch: Partial<Track>, artworkBlob?: Blob) {
    pendingRef.current.set(id, { ...pendingRef.current.get(id), ...patch });
    if (patch.artworkKey && artworkBlob) {
      pendingArtworkBlobsRef.current.set(patch.artworkKey, artworkBlob);
    }
    if (flushTimerRef.current === undefined) {
      flushTimerRef.current = window.setTimeout(() => {
        void flushPending();
      }, 250);
    }
  }

  function resetPlaybackStateForLibrary() {
    finishCrossfadeNow();
    pauseAllExternalPlayers();
    eachDeck((deck) => {
      deck.pause();
      deck.removeAttribute("src");
      deck.load();
    });
    activeDeckRef.current = 0;
    setActiveDeck(0);
    audioRef.current = deckElsRef.current[0];

    window.clearTimeout(flushTimerRef.current);
    flushTimerRef.current = undefined;
    pendingRef.current = new Map();
    pendingArtworkBlobsRef.current = new Map();
    urlLoadPromisesRef.current = new Map();
    preloadedUrlsRef.current.clear();
    artCacheRef.current = new Map();
    setQueue(EMPTY_QUEUE);
    setEditableQueue(null);
    setQueueWasCleared(false);
    setIsEditingQueue(false);
    setBrowseSelection(null);
    errorStreakRef.current = 0;
    setCurrentTrack(null);
    setIsPlaying(false);
    notifyClock(0);
    if (seekInputRef.current) seekInputRef.current.value = "0";
  }

  function collectFolderCoverImages(allFiles: File[]): Map<string, File> {
    const byDir = new Map<string, File[]>();
    for (const file of allFiles) {
      if (!/\.(jpe?g|png|webp|gif)$/i.test(file.name)) continue;
      const rel = file.webkitRelativePath || file.name;
      const slash = rel.lastIndexOf("/");
      const dir = slash >= 0 ? rel.slice(0, slash) : "";
      const list = byDir.get(dir) || [];
      list.push(file);
      byDir.set(dir, list);
    }
    const preferredNames = /^(cover|folder|front|album|artwork|thumb)\./i;
    const chosen = new Map<string, File>();
    byDir.forEach((images, dir) => {
      const preferred = images.find((img) => preferredNames.test(img.name));
      if (preferred) chosen.set(dir, preferred);
      else if (images.length === 1) chosen.set(dir, images[0]);
    });
    return chosen;
  }

  function importMusic(files: FileList | null) {
    if (!files) return;
    const allFiles = Array.from(files);
    const audioFiles = allFiles
      .filter((file) => /\.(mp3|wav|flac|m4a|aac|ogg|opus|webm)$/i.test(file.name))
      .sort((a, b) =>
        (a.webkitRelativePath || a.name).localeCompare(b.webkitRelativePath || b.name, undefined, { numeric: true }),
      );
    if (audioFiles.length === 0) return;

    const folderCovers = collectFolderCoverImages(allFiles);
    const initialTracks = importMusicFiles(audioFiles, folderCovers);
    const initMetaPromise = initAudioLibraryMetadata(initialTracks.map((track) => toSavedMetadata(track))).catch((error) =>
      console.error("Could not initialize music metadata store:", error),
    );
    initMetadataPromiseRef.current = initMetaPromise;
    saveLibraryPromiseRef.current = initMetaPromise
      .then(() => cacheAudioLibraryFiles(audioFiles))
      .catch((error) => console.error("Could not cache the music files locally:", error));
  }

  function readTrackTagsFromFile(
    file: File,
    options?: {
      token?: number;
      loadFolderCover?: (trackId: string) => Promise<{ key: string; url: string; blob?: Blob } | null>;
      onFolderArtDiscovered?: (dir: string, info: { artworkKey: string; artwork: string }) => void;
      onMissingArt?: (item: { trackId: string; dir: string }) => void;
    },
  ): Promise<void> {
    const trackId = file.webkitRelativePath || file.name;
    const slash = trackId.lastIndexOf("/");
    const dir = slash >= 0 ? trackId.slice(0, slash) : "";
    const token = options?.token;

    return new Promise((resolve) => {
      let settled = false;
      const finish = () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(safetyTimer);
          resolve();
        }
      };
      // Never let a corrupt/unsupported file hang a tag worker forever.
      const safetyTimer = window.setTimeout(() => {
        if (token === undefined || importIdRef.current === token) {
          queuePatch(trackId, { tagsRead: true });
        }
        finish();
      }, 8000);

      const handleNoPicture = (patch: Partial<Track>) => {
        if (!options?.loadFolderCover) {
          options?.onMissingArt?.({ trackId, dir });
          queuePatch(trackId, patch);
          finish();
          return;
        }
        void options.loadFolderCover(trackId).then((cover) => {
          if (token !== undefined && importIdRef.current !== token) {
            finish();
            return;
          }
          if (cover) {
            patch.artworkKey = cover.key;
            patch.artwork = cover.url;
            queuePatch(trackId, patch, cover.blob);
          } else {
            options?.onMissingArt?.({ trackId, dir });
            queuePatch(trackId, patch);
          }
          finish();
        });
      };

      try {
        jsmediatags.read(file, {
          onSuccess: (result) => {
            if (token !== undefined && importIdRef.current !== token) {
              finish();
              return;
            }
            const tags = (result.tags || {}) as Record<string, any>;
            const patch: Partial<Track> = { tagsRead: true };
            let artworkBlob: Blob | undefined;

            const tagTitle = extractTagText(tags.title) || extractTagText(tags.TIT2);
            const tagArtist =
              extractTagText(tags.artist) ||
              extractTagText(tags.TPE1) ||
              extractTagText(tags.albumartist) ||
              extractTagText(tags.TPE2) ||
              extractTagText(tags.aART);
            const tagAlbum = extractTagText(tags.album) || extractTagText(tags.TALB);

            if (tagTitle) patch.title = tagTitle;
            if (tagArtist) patch.artist = tagArtist;
            if (tagAlbum) patch.album = tagAlbum;

            const trackNum = readTagNumber(tags.track ?? tags.trackNumber ?? tags.trkn);
            if (trackNum !== undefined) patch.trackNumber = trackNum;
            const discNum = readTagNumber(tags.disc ?? tags.discNumber ?? tags.disk ?? tags.partOfSet ?? tags.tpos);
            if (discNum !== undefined) patch.discNumber = discNum;

            const picture = extractEmbeddedPicture(tags);
            if (picture?.data) {
              const key = artworkKey(picture.data);
              patch.artworkKey = key;
              let artworkUrl = artCacheRef.current.get(key);
              if (!artworkUrl) {
                artworkBlob = new Blob([new Uint8Array(picture.data)], {
                  type: imageMime(picture.format, picture.data),
                });
                artworkUrl = URL.createObjectURL(artworkBlob);
                artCacheRef.current.set(key, artworkUrl);
              }
              patch.artwork = artworkUrl;
              if (dir) {
                options?.onFolderArtDiscovered?.(dir, { artworkKey: key, artwork: artworkUrl });
              }
              queuePatch(trackId, patch, artworkBlob);
              finish();
              return;
            }

            handleNoPicture(patch);
          },
          onError: () => {
            if (token !== undefined && importIdRef.current !== token) {
              finish();
              return;
            }
            handleNoPicture({ tagsRead: true });
          },
        });
      } catch {
        if (token !== undefined && importIdRef.current !== token) {
          finish();
          return;
        }
        handleNoPicture({ tagsRead: true });
      }
    });
  }

  function importMusicFiles(audioFiles: File[], folderCovers?: Map<string, File>): Track[] {
    if (audioFiles.length === 0) return [];
    resetPlaybackStateForLibrary();
    const importId = ++importIdRef.current;

    const importedTracks: Track[] = audioFiles.map((file) => {
      const path = file.webkitRelativePath || file.name;
      const guessed = guessLocalTrackFromPath(path, file.name);

      return {
        id: path,
        source: "local",
        title: guessed.title,
        artist: guessed.artist,
        album: guessed.album,
        trackNumber: guessed.trackNumber,
        time: "0:00",
        fileName: file.name,
        file,
        url: URL.createObjectURL(file),
        tagsRead: false,
      };
    });

    const previousTracks = tracksRef.current;
    const preservedExternal = previousTracks.filter((track) => track.source !== "local");
    previousTracks.forEach((track) => {
      if (track.source === "local") {
        if (track.url.startsWith("blob:")) URL.revokeObjectURL(track.url);
        if (track.artwork?.startsWith("blob:")) URL.revokeObjectURL(track.artwork);
      }
    });
    const nextList = [...importedTracks, ...preservedExternal];
    tracksRef.current = nextList;
    setTracks(nextList);

    const dirCoverCache = new Map<string, Promise<{ key: string; url: string; blob?: Blob } | null>>();
    const loadFolderCoverForTrack = (trackId: string) => {
      if (!folderCovers) return Promise.resolve(null);
      const slash = trackId.lastIndexOf("/");
      const dir = slash >= 0 ? trackId.slice(0, slash) : "";
      const coverFile = folderCovers.get(dir);
      if (!coverFile) return Promise.resolve(null);
      const existing = dirCoverCache.get(dir);
      if (existing) return existing;
      const promise = coverFile
        .arrayBuffer()
        .then((buf) => {
          const bytes = new Uint8Array(buf);
          const key = artworkKey(bytes);
          let url = artCacheRef.current.get(key);
          let blob: Blob | undefined;
          if (!url) {
            blob = new Blob([bytes], { type: imageMime(coverFile.type, bytes) });
            url = URL.createObjectURL(blob);
            artCacheRef.current.set(key, url);
          }
          return { key, url, blob };
        })
        .catch(() => null);
      dirCoverCache.set(dir, promise);
      return promise;
    };

    const parsedArtByFolder = new Map<string, { artworkKey: string; artwork: string }>();
    const missingArtTrackIds: Array<{ trackId: string; dir: string }> = [];

    // Process ID3/MP4/FLAC reads in bounded batches so large folders don't stall WebView2.
    let cursor = 0;
    const workerCount = Math.min(6, audioFiles.length);
    const runWorker = async () => {
      while (cursor < audioFiles.length && importIdRef.current === importId) {
        const nextFile = audioFiles[cursor++];
        if (nextFile) {
          await readTrackTagsFromFile(nextFile, {
            token: importId,
            loadFolderCover: loadFolderCoverForTrack,
            onFolderArtDiscovered: (dir, info) => {
              if (!parsedArtByFolder.has(dir)) parsedArtByFolder.set(dir, info);
            },
            onMissingArt: (item) => missingArtTrackIds.push(item),
          });
        }
      }
    };
    void Promise.all(Array.from({ length: workerCount }, () => runWorker())).then(() => {
      if (importIdRef.current !== importId) return;
      for (const item of missingArtTrackIds) {
        if (!item.dir) continue;
        const siblingArt = parsedArtByFolder.get(item.dir);
        if (siblingArt) {
          queuePatch(item.trackId, { artworkKey: siblingArt.artworkKey, artwork: siblingArt.artwork });
        }
      }
      void flushPending();
    });

    return importedTracks;
  }

  async function rescanLocalTags(options?: {
    onlyMissing?: boolean;
  }): Promise<{ scanned: number; updatedCovers: number; totalLocal: number }> {
    if (localRescanPromiseRef.current) return localRescanPromiseRef.current;

    const run = async () => {
      const scanToken = importIdRef.current;
      const localTracks = tracksRef.current.filter((t) => t.source === "local");
      const totalLocal = localTracks.length;
      if (totalLocal === 0) return { scanned: 0, updatedCovers: 0, totalLocal: 0 };

      const hadArtBefore = new Set(localTracks.filter((t) => Boolean(t.artwork)).map((t) => t.id));
      let onlyIds: Set<string> | undefined;
      if (options?.onlyMissing) {
        onlyIds = new Set(
          localTracks
            .filter((t) => {
              const segs = t.id.split("/").filter(Boolean);
              const needsArtistRescan = segs.length === 3 && t.artist === segs[0];
              return !t.artwork || !t.tagsRead || needsArtistRescan;
            })
            .map((t) => t.id),
        );
        if (onlyIds.size === 0) return { scanned: 0, updatedCovers: 0, totalLocal };
      }

      const parsedArtByFolder = new Map<string, { artworkKey: string; artwork: string }>();
      const missingArtTrackIds: Array<{ trackId: string; dir: string }> = [];

      const result = await forEachAudioLibraryFile(
        async (batch) => {
          if (importIdRef.current !== scanToken) return;
          let cursor = 0;
          const workerCount = Math.min(6, batch.length);
          const workers = Array.from({ length: workerCount }, async () => {
            while (cursor < batch.length && importIdRef.current === scanToken) {
              const file = batch[cursor++];
              if (!file) break;
              await readTrackTagsFromFile(file, {
                token: scanToken,
                onFolderArtDiscovered: (dir, info) => {
                  if (!parsedArtByFolder.has(dir)) parsedArtByFolder.set(dir, info);
                },
                onMissingArt: (item) => missingArtTrackIds.push(item),
              });
            }
          });
          await Promise.all(workers);
        },
        { batchSize: 16, onlyIds },
      );

      if (importIdRef.current === scanToken) {
        for (const item of missingArtTrackIds) {
          if (!item.dir) continue;
          const siblingArt = parsedArtByFolder.get(item.dir);
          if (siblingArt) {
            queuePatch(item.trackId, { artworkKey: siblingArt.artworkKey, artwork: siblingArt.artwork });
          }
        }
        await flushPending();
      }

      const updatedCovers = tracksRef.current.filter(
        (t) => t.source === "local" && Boolean(t.artwork) && !hadArtBefore.has(t.id),
      ).length;
      return { scanned: result.processed, updatedCovers, totalLocal };
    };

    const promise = run().finally(() => {
      if (localRescanPromiseRef.current === promise) {
        localRescanPromiseRef.current = null;
      }
    });
    localRescanPromiseRef.current = promise;
    return promise;
  }

  // Restore cached local metadata + saved streaming tracks on launch.
  useEffect(() => {
    const restoreToken = importIdRef.current;
    let cancelled = false;

    async function restoreLibrary() {
      const savedStreaming = loadSavedStreamingTracks();
      const { metadata, artworkUrls } = await loadCachedLibraryMetadata();
      if (cancelled || importIdRef.current !== restoreToken) {
        artworkUrls.forEach((url) => URL.revokeObjectURL(url));
        return;
      }

      if (metadata.length > 0) {
        artCacheRef.current = artworkUrls;
        const restoredTracks: Track[] = metadata.map((meta) => ({
          id: meta.id,
          source: "local",
          title: meta.title,
          artist: meta.artist,
          album: meta.album,
          trackNumber: meta.trackNumber,
          discNumber: meta.discNumber,
          time: meta.time,
          fileName: meta.fileName,
          url: "",
          artwork: (meta.artworkKey ? artworkUrls.get(meta.artworkKey) : undefined) || meta.artworkUrl,
          artworkKey: meta.artworkKey,
          tagsRead: meta.tagsRead ?? Boolean(meta.artworkKey || meta.artworkUrl),
        }));
        tracksRef.current = [...restoredTracks, ...savedStreaming];
        setTracks(tracksRef.current);

        // Hydrate missing covers for saved streaming/CSV tracks in the background.
        const missingStreamingCovers = savedStreaming.filter((t) => !t.artwork).slice(0, 500);
        if (missingStreamingCovers.length > 0 && isTauriDesktopRuntime()) {
          let cursor = 0;
          void Promise.all(
            Array.from({ length: 4 }, async () => {
              while (cursor < missingStreamingCovers.length) {
                const nextTrack = missingStreamingCovers[cursor++];
                if (nextTrack && !cancelled) await lookupMissingTrackCover(nextTrack);
              }
            }),
          );
        }

        // Non-destructively heal any tracks missing covers/tags from cached audio files in the background.
        const hasTracksNeedingScan = restoredTracks.some((track) => {
          const segs = track.id.split("/").filter(Boolean);
          const needsArtistRescan = segs.length === 3 && track.artist === segs[0];
          return !track.artwork || !track.tagsRead || needsArtistRescan;
        });
        if (hasTracksNeedingScan) {
          void rescanLocalTags({ onlyMissing: true });
        }
        return;
      }

      const restoredFiles: File[] = [];
      await forEachAudioLibraryFile((batch) => {
        restoredFiles.push(...batch);
      });
      if (!cancelled && restoredFiles.length > 0 && importIdRef.current === restoreToken) {
        importMusicFiles(restoredFiles);
      } else if (!cancelled && savedStreaming.length > 0) {
        tracksRef.current = savedStreaming;
        setTracks(savedStreaming);
      }
    }

    void restoreLibrary().catch((error) => console.warn("No saved music library could be restored:", error));
    return () => {
      cancelled = true;
    };
  }, []);

  const preloadedUrlsRef = useRef<Map<string, string>>(new Map());

  function ensureTrackUrl(trackId: string, preloadOnly = false): Promise<string | null> {
    const existing = tracksRef.current.find((t) => t.id === trackId);
    if (!existing) return Promise.resolve(null);
    if (existing.url) return Promise.resolve(existing.url);

    const cached = preloadedUrlsRef.current.get(trackId);
    if (cached) {
      if (!preloadOnly) patchTrackById(trackId, { url: cached });
      return Promise.resolve(cached);
    }

    const inflight = urlLoadPromisesRef.current.get(trackId);
    if (inflight) return inflight;

    const promise = loadAudioFileBlobUrl(trackId)
      .then((url) => {
        if (url) {
          preloadedUrlsRef.current.set(trackId, url);
          if (!preloadOnly) {
            patchTrackById(trackId, { url });
          }
        }
        return url;
      })
      .finally(() => {
        urlLoadPromisesRef.current.delete(trackId);
      });
    urlLoadPromisesRef.current.set(trackId, promise);
    return promise;
  }

  useEffect(() => {
    if (!isFastQueueSwitch) return;
    const timer = window.setTimeout(() => setIsFastQueueSwitch(false), 360);
    return () => window.clearTimeout(timer);
  }, [currentTrack, isFastQueueSwitch]);

  // Unified track loader & provider switcher
  useEffect(() => {
    const track = currentTrack === null ? null : tracksRef.current[currentTrack];
    if (!track) return;

    let cancelled = false;
    notifyClock(0);
    if (seekInputRef.current) seekInputRef.current.value = "0";

    if (track.source !== "local") {
      loadingExternalTrackRef.current = track.id;
      if (externalMetadataEnabled && !track.artwork) {
        void lookupMissingTrackCover(track);
      }
      finishCrossfadeNow();
      const activeFade = externalFadeRef.current;
      const keepFadeDeck = activeFade && activeFade.toIndex === currentTrack ? activeFade.fromDeck : null;
      eachDeck((deck) => {
        if (deck !== keepFadeDeck) deck.pause();
      });
      if (
        track.source !== "youtube" &&
        track.source !== "spotify" &&
        track.source !== "apple" &&
        !(activeFade && activeFade.toIndex === currentTrack && activeFade.fromUseFallbackYt)
      ) {
        ytControllerRef.current?.pause();
      }
      if (track.source !== "spotify" && !(activeFade && activeFade.toIndex === currentTrack && activeFade.fromSource === "spotify")) {
        void spotifyControllerRef.current?.pause();
      }
      if (track.source !== "soundcloud" && !(activeFade && activeFade.toIndex === currentTrack && activeFade.fromUseFallbackSc)) {
        scControllerRef.current?.pause();
      }

      const incomingVol = activeFade && activeFade.toIndex === currentTrack ? 0 : volumeRef.current;
      setDuration(track.durationSec || 0);
      setDspWebAudioActive(null);
      if (!isPlayingRef.current) return;

      if (track.source === "youtube" && track.externalId) {
        const dsp = buildDspPayload();
        const hasDspFx =
          Math.abs(dsp.speed - 1) > 0.005 ||
          dsp.reverb > 0 ||
          dsp.echo > 0 ||
          dsp.bass > 0 ||
          dsp.muffle > 0 ||
          dsp.spatial > 0 ||
          (dsp.eqEnabled && dsp.eqGains.some((g) => Math.abs(g) > 0.05));
        if (isTauriDesktopRuntime() && hasDspFx) {
          if (!activeFade?.fromUseFallbackYt) ytControllerRef.current?.pause();
          if (!activeFade?.fromUseFallbackSc) scControllerRef.current?.pause();
          activeFallbackEngineRef.current = null;
          const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(track.externalId)}`;
          void getDspController()
            .playStreamUrl(watchUrl, incomingVol, isMutedRef.current, dsp)
            .catch(() =>
              getYouTubeController()
                .playVideo(track.externalId!, incomingVol, isMutedRef.current)
                .then(() => ytControllerRef.current?.setPlaybackRate(playbackSpeed)),
            )
            .catch((error) => {
              if (!cancelled) {
                setIsPlaying(false);
                setModal({
                  kind: "alert",
                  eyebrow: "YOUTUBE MUSIC",
                  title: "Playback unavailable",
                  message: error instanceof Error ? error.message : "Could not load YouTube player.",
                });
              }
            });
        } else {
          activeFallbackEngineRef.current = "youtube";
          dspControllerRef.current?.stop();
          void getYouTubeController()
            .playVideo(track.externalId, incomingVol, isMutedRef.current)
            .then(() => {
              ytControllerRef.current?.setPlaybackRate(playbackSpeed);
            })
            .catch((error) => {
              if (!cancelled) {
                setIsPlaying(false);
                setModal({
                  kind: "alert",
                  eyebrow: "YOUTUBE MUSIC",
                  title: "Playback unavailable",
                  message: error instanceof Error ? error.message : "Could not load YouTube player.",
                });
              }
            });
        }
      } else if (track.source === "spotify" || track.source === "apple") {
        const dsp = buildDspPayload();
        const hasDspFx =
          Math.abs(dsp.speed - 1) > 0.005 ||
          dsp.reverb > 0 ||
          dsp.echo > 0 ||
          dsp.bass > 0 ||
          dsp.muffle > 0 ||
          dsp.spatial > 0 ||
          (dsp.eqEnabled && dsp.eqGains.some((g) => Math.abs(g) > 0.05));
        const useSdk =
          track.source === "spotify" &&
          !hasDspFx &&
          spotifyPlaybackModeRef.current === "sdk" &&
          Boolean(spotifySession) &&
          Boolean(track.uri) &&
          !track.externalId?.startsWith("cat-");
        if (useSdk && track.uri) {
          dspControllerRef.current?.stop();
          void getSpotifyController()
            .playUri(track.uri, isMutedRef.current ? 0 : incomingVol)
            .catch((error) => {
              if (!cancelled) {
                setIsPlaying(false);
                setModal({
                  kind: "alert",
                  eyebrow: "SPOTIFY",
                  title: "Spotify playback",
                  message: error instanceof Error ? error.message : "Could not start Spotify playback.",
                });
              }
            });
        } else if (isTauriDesktopRuntime()) {
          if (!activeFade?.fromUseFallbackYt) ytControllerRef.current?.pause();
          if (!activeFade?.fromUseFallbackSc) scControllerRef.current?.pause();
          void resolveDspStreamForTrack(track)
            .then((match) => {
              if (cancelled) return null;
              if (!match?.url) {
                throw new Error(`Could not find a playable Audio FX stream for “${track.title}”.`);
              }
              const ytMatch = parseExternalTrackUrl(match.url);
              const latestDsp = buildDspPayload();
              const latestHasFx =
                Math.abs(latestDsp.speed - 1) > 0.005 ||
                latestDsp.reverb > 0 ||
                latestDsp.echo > 0 ||
                latestDsp.bass > 0 ||
                latestDsp.muffle > 0 ||
                latestDsp.spatial > 0 ||
                (latestDsp.eqEnabled && latestDsp.eqGains.some((g) => Math.abs(g) > 0.05));
              if (!latestHasFx && ytMatch?.source === "youtube" && ytMatch.id) {
                activeFallbackEngineRef.current = "youtube";
                dspControllerRef.current?.stop();
                return getYouTubeController()
                  .playVideo(ytMatch.id, incomingVol, isMutedRef.current)
                  .then(() => {
                    ytControllerRef.current?.setPlaybackRate(playbackSpeed);
                  });
              }
              if (!latestHasFx && ytMatch?.source === "soundcloud") {
                activeFallbackEngineRef.current = "soundcloud";
                dspControllerRef.current?.stop();
                return getSoundCloudController().playUrl(match.url, incomingVol, isMutedRef.current);
              }
              activeFallbackEngineRef.current = null;
              const dspStreamUrl =
                ytMatch?.source === "soundcloud"
                  ? `https://w.soundcloud.com/player/?url=${encodeURIComponent(match.url)}&auto_play=true&visual=true`
                  : match.url;
              return getDspController().playStreamUrl(
                dspStreamUrl,
                incomingVol,
                isMutedRef.current,
                latestDsp,
              );
            })
            .catch((error) => {
              if (!cancelled) {
                setIsPlaying(false);
                setModal({
                  kind: "alert",
                  eyebrow: `${track.source === "apple" ? "APPLE MUSIC" : "SPOTIFY"} · AUDIO FX`,
                  title: "Stream match unavailable",
                  message: error instanceof Error ? error.message : "Could not match audio stream for this track.",
                });
              }
            });
        } else {
          setIsPlaying(false);
          setModal({
            kind: "alert",
            eyebrow: track.source === "apple" ? "APPLE MUSIC" : "SPOTIFY",
            title: "Desktop engine required",
            message: "Run the Sere:nade desktop app to stream Spotify, Apple Music & catalog tracks with Audio FX.",
          });
        }
      } else if (track.source === "soundcloud" && track.externalUrl) {
        if (!track.artwork) {
          void fetchSoundCloudOEmbedTrack(track.externalUrl, track.externalId || track.id).then((hydrated) => {
            if (cancelled || !hydrated.artwork) return;
            patchTrackById(track.id, {
              artwork: hydrated.artwork,
              title: track.title.includes("/") ? hydrated.title : track.title,
              artist: track.artist === "SoundCloud" ? hydrated.artist : track.artist,
            });
          });
        }
        if (isTauriDesktopRuntime()) {
          if (!activeFade?.fromUseFallbackYt) ytControllerRef.current?.pause();
          if (!activeFade?.fromUseFallbackSc) scControllerRef.current?.pause();
          const scWidgetUrl = `https://w.soundcloud.com/player/?url=${encodeURIComponent(track.externalUrl)}&auto_play=true&visual=true`;
          void getDspController()
            .playStreamUrl(scWidgetUrl, incomingVol, isMutedRef.current, buildDspPayload())
            .catch(() => getSoundCloudController().playUrl(track.externalUrl!, incomingVol, isMutedRef.current))
            .catch(() => {
              if (!cancelled) setIsPlaying(false);
            });
        } else {
          void getSoundCloudController()
            .playUrl(track.externalUrl, incomingVol, isMutedRef.current)
            .catch(() => {
              if (!cancelled) setIsPlaying(false);
            });
        }
      }
      return () => {
        cancelled = true;
      };
    }

    // Local track playback on dual <audio> decks
    if (externalMetadataEnabled && !track.artwork) {
      void lookupMissingTrackCover(track);
    }
    const activeFadeForLocal = externalFadeRef.current;
    const isFadeIncomingLocal = Boolean(activeFadeForLocal && activeFadeForLocal.toIndex === currentTrack);
    if (!isFadeIncomingLocal) {
      pauseAllExternalPlayers();
      dspControllerRef.current?.stop();
    } else {
      if (ytControllerRef.current && !activeFadeForLocal?.fromUseFallbackYt) ytControllerRef.current.pause();
      if (spotifyControllerRef.current && activeFadeForLocal?.fromSource !== "spotify") {
        void spotifyControllerRef.current.pause();
      }
      if (scControllerRef.current && !activeFadeForLocal?.fromUseFallbackSc) scControllerRef.current.pause();
    }
    setDspWebAudioActive(null);
    const audio = audioRef.current;
    if (!audio) return;

    const loadAndPlay = async () => {
      const url = track.url || (await ensureTrackUrl(track.id));
      if (cancelled || !url) return;

      const standbyIndex: 0 | 1 = activeDeckRef.current === 0 ? 1 : 0;
      const standbyDeck = deckElsRef.current[standbyIndex];
      let targetAudio = audio;
      if (
        !isFadeIncomingLocal &&
        !crossfadeRef.current &&
        standbyDeck &&
        standbyDeck.src === url &&
        standbyDeck.readyState >= 2
      ) {
        audio.pause();
        activeDeckRef.current = standbyIndex;
        setActiveDeck(standbyIndex);
        audioRef.current = standbyDeck;
        targetAudio = standbyDeck;
      }

      if (targetAudio.src !== url) {
        setDuration(0);
        targetAudio.preload = "auto";
        targetAudio.src = url;
      } else if (Number.isFinite(targetAudio.duration) && targetAudio.duration > 0) {
        setDuration(targetAudio.duration);
      }
      const graph = ensureAudioEffectsGraph();
      if (graph?.context.state === "suspended") void graph.context.resume();
      updateAudioEffects();
      targetAudio.volume = isFadeIncomingLocal ? 0 : volumeRef.current;
      targetAudio.muted = isMuted;
      setNaturalPitchSpeed(targetAudio, playbackSpeed, preservePitch);
      if (isPlayingRef.current) {
        targetAudio.play().catch((error) => {
          console.error("Playback could not start:", error);
          setIsPlaying(false);
        });
      }
    };

    void loadAndPlay();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentTrack]);

  // Preload the next local track onto the standby deck so track transitions are instant.
  useEffect(() => {
    if (!isPlaying || currentTrack === null) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled || crossfadeRef.current || externalFadeRef.current) return;
      const step = resolveNext();
      const nextTrackObj = step ? tracksRef.current[step.index] : undefined;
      if (!nextTrackObj) return;
      if (nextTrackObj.source === "spotify" || nextTrackObj.source === "apple") {
        void resolveDspStreamForTrack(nextTrackObj).catch(() => undefined);
        return;
      }
      if (nextTrackObj.source !== "local") return;
      void ensureTrackUrl(nextTrackObj.id, true).then((url) => {
        if (cancelled || !url || crossfadeRef.current) return;
        const standbyIndex: 0 | 1 = activeDeckRef.current === 0 ? 1 : 0;
        const standbyDeck = deckElsRef.current[standbyIndex];
        if (!standbyDeck || !standbyDeck.paused || standbyDeck.src === url) return;
        standbyDeck.preload = "auto";
        standbyDeck.src = url;
        standbyDeck.load();
      });
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [currentTrack, isPlaying, isShuffle, repeatMode, editableQueue, queue]);

  // Play / Pause synchronization across active provider
  useEffect(() => {
    const track = currentTrack === null ? null : tracksRef.current[currentTrack];
    if (!track) return;

    if (track.source !== "local") {
      if (isPlaying) {
        if (dspControllerRef.current?.isActive()) {
          dspControllerRef.current.resume();
        } else if (track.source === "youtube") {
          getYouTubeController().resume();
        } else if (track.source === "apple") {
          if (activeFallbackEngineRef.current === "soundcloud") getSoundCloudController().resume();
          else getYouTubeController().resume();
        } else if (track.source === "spotify") {
          const usingSdk =
            spotifyPlaybackModeRef.current === "sdk" &&
            Boolean(spotifySession) &&
            Boolean(track.uri) &&
            !track.externalId?.startsWith("cat-");
          if (usingSdk) void getSpotifyController().resume();
          else if (activeFallbackEngineRef.current === "soundcloud") getSoundCloudController().resume();
          else getYouTubeController().resume();
        } else if (track.source === "soundcloud") {
          getSoundCloudController().resume();
        }
      } else {
        finishExternalFadeNow();
        pauseAllExternalPlayers();
      }
      return;
    }

    const audio = audioRef.current;
    if (!audio) return;
    if (isPlaying) {
      activateAudioGraph();
      if (audio.src) {
        audio.play().catch(() => setIsPlaying(false));
      }
    } else {
      finishCrossfadeNow();
      finishExternalFadeNow();
      eachDeck((deck) => deck.pause());
    }
  }, [isPlaying, currentTrack]);

  // Poll playback progress for streaming providers so progress bar, lyrics, and visualizer FFT move smoothly.
  useEffect(() => {
    const track = currentTrack === null ? null : tracks[currentTrack];
    if (!track || track.source === "local" || !isPlaying) {
      streamingSpectrumRef.current = [];
      return;
    }

    const intervalMs = playerMode === "visualizer" ? 65 : playerMode === "lyrics" ? 80 : 250;
    const timer = window.setInterval(async () => {
      let t = 0;
      const usesYtFallback =
        track.source === "youtube" ||
        ((track.source === "apple" || (track.source === "spotify" && (!spotifySession || spotifyPlaybackModeRef.current !== "sdk"))) &&
          activeFallbackEngineRef.current !== "soundcloud");
      const usesScFallback =
        track.source === "soundcloud" ||
        ((track.source === "apple" || (track.source === "spotify" && (!spotifySession || spotifyPlaybackModeRef.current !== "sdk"))) &&
          activeFallbackEngineRef.current === "soundcloud");
      if (dspControllerRef.current?.isActive()) {
        t = await dspControllerRef.current.pollState();
      } else if (usesYtFallback) {
        t = ytControllerRef.current?.getCurrentTime() ?? 0;
      } else if (usesScFallback) {
        t = scControllerRef.current?.getCurrentTime() ?? 0;
      } else if (track.source === "spotify") {
        t = (await spotifyControllerRef.current?.getCurrentTime()) ?? 0;
      }
      if (!isSeekingRef.current && seekInputRef.current) {
        seekInputRef.current.value = String(t);
      }
      notifyClock(t);
      const trackDur = track.durationSec || (dspControllerRef.current?.isActive()
        ? dspControllerRef.current.getDuration()
        : usesYtFallback
          ? ytControllerRef.current?.getDuration() ?? 0
          : usesScFallback
            ? scControllerRef.current?.getDuration() ?? 0
            : duration);
      if (trackDur > 0) {
        maybeStartStreamingCrossfade(track, t, trackDur);
      }
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [currentTrack, duration, isPlaying, notifyClock, playerMode, tracks]);

  function eachDeck(fn: (deck: HTMLAudioElement) => void) {
    deckElsRef.current.forEach((deck) => {
      if (deck) fn(deck);
    });
  }

  function finishCrossfadeNow() {
    const fade = crossfadeRef.current;
    if (!fade) return;
    crossfadeRef.current = null;
    window.clearInterval(fade.timer);
    if (fade.phase === "loading") {
      fade.to.pause();
      return;
    }
    fade.from.pause();
    fade.to.volume = volumeRef.current;
  }

  function applyFadeOutgoingVolume(fade: ExternalFade, nextVol: number, force = false) {
    if (!force && Math.abs(nextVol - fade.lastSentFromVol) < 0.02 && nextVol > 0 && nextVol < 1) return;
    fade.lastSentFromVol = nextVol;
    if (fade.fromDeck) {
      fade.fromDeck.volume = nextVol;
    } else if (fade.fromDspLabel) {
      void controlDspWebview(fade.fromDspLabel, "volume", nextVol);
    } else if (fade.fromYtController) {
      fade.fromYtController.setVolume(nextVol, false);
    } else if (fade.fromUseFallbackYt) {
      ytControllerRef.current?.setVolume(nextVol, false);
    } else if (fade.fromUseFallbackSc) {
      scControllerRef.current?.setVolume(nextVol, false);
    } else if (fade.fromSource === "spotify") {
      void spotifyControllerRef.current?.setVolume(nextVol);
    }
  }

  function applyFadeIncomingVolume(fade: ExternalFade, nextVol: number, force = false) {
    if (!force && Math.abs(nextVol - fade.lastSentToVol) < 0.02 && nextVol > 0 && nextVol < 1) return;
    fade.lastSentToVol = nextVol;
    if (fade.toSource === "local") {
      if (audioRef.current) audioRef.current.volume = nextVol;
    } else if (dspControllerRef.current?.isActive()) {
      dspControllerRef.current.setVolume(nextVol, isMutedRef.current);
    } else if (fade.toSource === "youtube") {
      ytControllerRef.current?.setVolume(nextVol, isMutedRef.current);
    } else if (fade.toSource === "apple") {
      if (activeFallbackEngineRef.current === "soundcloud") scControllerRef.current?.setVolume(nextVol, isMutedRef.current);
      else ytControllerRef.current?.setVolume(nextVol, isMutedRef.current);
    } else if (fade.toSource === "soundcloud") {
      scControllerRef.current?.setVolume(nextVol, isMutedRef.current);
    } else if (fade.toSource === "spotify") {
      if (activeFallbackEngineRef.current === "youtube") ytControllerRef.current?.setVolume(nextVol, isMutedRef.current);
      else if (activeFallbackEngineRef.current === "soundcloud") scControllerRef.current?.setVolume(nextVol, isMutedRef.current);
      else void spotifyControllerRef.current?.setVolume(isMutedRef.current ? 0 : nextVol);
    }
  }

  function stopFadeOutgoing(fade: ExternalFade) {
    if (fade.fromDeck) {
      fade.fromDeck.pause();
      fade.fromDeck.volume = volumeRef.current;
    }
    if (fade.fromDspLabel) {
      const label = fade.fromDspLabel;
      void controlDspWebview(label, "pause").then(() => closeDspWebview(label));
    }
    if (fade.fromYtController) {
      fade.fromYtController.pause();
    } else if (fade.fromUseFallbackYt && fade.toSource !== "youtube" && activeFallbackEngineRef.current !== "youtube") {
      ytControllerRef.current?.pause();
    }
    if (fade.fromUseFallbackSc && fade.toSource !== "soundcloud" && activeFallbackEngineRef.current !== "soundcloud") {
      scControllerRef.current?.pause();
    }
    if (fade.fromSource === "spotify" && fade.toSource !== "spotify") {
      void spotifyControllerRef.current?.pause();
    }
  }

  function finishExternalFadeNow() {
    const fade = externalFadeRef.current;
    if (!fade) return;
    externalFadeRef.current = null;
    window.clearTimeout(fade.waitTimer);
    window.clearInterval(fade.rampTimer);
    stopFadeOutgoing(fade);
    applyFadeIncomingVolume(fade, volumeRef.current, true);
  }

  function beginExternalFadeRamp(fade: ExternalFade) {
    if (externalFadeRef.current !== fade || fade.phase === "fading") return;
    window.clearTimeout(fade.waitTimer);
    fade.phase = "fading";
    fade.startedAt = performance.now();
    fade.rampTimer = window.setInterval(() => {
      if (externalFadeRef.current !== fade) return;
      const progress = Math.min(1, (performance.now() - fade.startedAt) / (fade.seconds * 1000));
      const master = isMutedRef.current ? 0 : volumeRef.current;
      const fromVol = master * Math.max(0, Math.cos((progress * Math.PI) / 2));
      const toVol = master * Math.sin((progress * Math.PI) / 2);
      applyFadeOutgoingVolume(fade, fromVol, progress >= 1);
      applyFadeIncomingVolume(fade, toVol, progress >= 1);
      if (progress >= 1) {
        finishExternalFadeNow();
      }
    }, 60);
  }

  function notifyIncomingReadyForFade(source: TrackSource) {
    const fade = externalFadeRef.current;
    if (!fade || fade.phase !== "waiting" || fade.toSource !== source) return;
    beginExternalFadeRamp(fade);
  }

  function startCrossPlatformCrossfade(fromTrack: Track, toIndex: number, requestedSeconds: number) {
    const targetTrack = tracksRef.current[toIndex];
    if (!targetTrack) return;
    if (
      fromTrack.source === "spotify" &&
      targetTrack.source === "spotify" &&
      spotifyPlaybackModeRef.current === "sdk" &&
      !dspControllerRef.current?.isActive()
    ) {
      setCurrentTrack(toIndex);
      setIsPlaying(true);
      return;
    }

    finishCrossfadeNow();
    finishExternalFadeNow();

    let fromDeck: HTMLAudioElement | null = null;
    let fromDspLabel: string | null = null;
    let fromYtController: YouTubeEmbedController | null = null;
    let fromUseFallbackYt = false;
    let fromUseFallbackSc = false;

    if (fromTrack.source === "local") {
      fromDeck = audioRef.current;
    } else if (dspControllerRef.current?.isActive()) {
      fromDspLabel = dspControllerRef.current.detachForCrossfade();
    } else if (fromTrack.source === "youtube") {
      fromUseFallbackYt = true;
    } else if (fromTrack.source === "soundcloud") {
      fromUseFallbackSc = true;
    } else if (fromTrack.source === "apple" || fromTrack.source === "spotify") {
      if (activeFallbackEngineRef.current === "soundcloud") fromUseFallbackSc = true;
      else if (activeFallbackEngineRef.current === "youtube") fromUseFallbackYt = true;
    }

    if (fromUseFallbackYt && ytControllerRef.current) {
      fromYtController = ytControllerRef.current;
      const nextYtDeck: 0 | 1 = activeYtDeckRef.current === 0 ? 1 : 0;
      activeYtDeckRef.current = nextYtDeck;
      ytControllerRef.current = getYouTubeController(nextYtDeck);
      if (ytSlotElRef.current) {
        fromYtController.attachToSlot(null);
        ytControllerRef.current.attachToSlot(ytSlotElRef.current);
      }
    }

    const fade: ExternalFade = {
      toIndex,
      phase: "waiting",
      seconds: Math.max(0.5, requestedSeconds),
      startedAt: 0,
      waitTimer: 0,
      rampTimer: 0,
      fromSource: fromTrack.source,
      toSource: targetTrack.source,
      fromDeck,
      fromDspLabel,
      fromYtController,
      fromUseFallbackYt,
      fromUseFallbackSc,
      lastSentFromVol: volumeRef.current,
      lastSentToVol: 0,
    };
    externalFadeRef.current = fade;
    const maxWaitMs =
      targetTrack.source === "local" ? 2000 : 10000;
    fade.waitTimer = window.setTimeout(() => beginExternalFadeRamp(fade), maxWaitMs);
    setCurrentTrack(toIndex);
    setIsPlaying(true);
  }

  function abortCrossfade(fade: Crossfade) {
    if (crossfadeRef.current !== fade || fade.phase !== "loading") return;
    crossfadeRef.current = null;
    fade.to.pause();
    setCurrentTrack(fade.toIndex);
    setIsPlaying(true);
  }

  function handleDeckError(deck: HTMLAudioElement) {
    const fade = crossfadeRef.current;
    if (fade && fade.to === deck && fade.phase === "loading") {
      abortCrossfade(fade);
      return;
    }
    if (deck === audioRef.current) handleAudioError();
  }

  function beginCrossfadeRamp(fade: Crossfade) {
    const { from, to } = fade;
    const rate = from.playbackRate || 1;
    const remaining = Number.isFinite(from.duration) ? (from.duration - from.currentTime) / rate : fade.seconds;
    fade.seconds = Math.max(0.3, Math.min(fade.seconds, remaining - 0.1));
    fade.phase = "fading";
    fade.startedAt = performance.now();
    activeDeckRef.current = fade.toDeck;
    audioRef.current = to;
    setActiveDeck(fade.toDeck);
    setCurrentTrack(fade.toIndex);
    setIsPlaying(true);
    setDuration(Number.isFinite(to.duration) ? to.duration : 0);
    if (Number.isFinite(to.duration)) handleLoadedMetadata(to.duration, fade.toIndex);
    if (seekInputRef.current) seekInputRef.current.value = "0";
    fade.timer = window.setInterval(() => {
      if (crossfadeRef.current !== fade) return;
      const progress = Math.min(1, (performance.now() - fade.startedAt) / (fade.seconds * 1000));
      const master = volumeRef.current;
      from.volume = master * Math.max(0, Math.cos((progress * Math.PI) / 2));
      to.volume = master * Math.sin((progress * Math.PI) / 2);
      if (progress >= 1) {
        window.clearInterval(fade.timer);
        crossfadeRef.current = null;
        from.pause();
      }
    }, 30);
  }

  function startCrossfade(index: number, requestedSeconds: number) {
    const from = audioRef.current;
    const track = tracks[index];
    if (!from || !track || track.source !== "local") return;
    finishCrossfadeNow();
    const toDeck: 0 | 1 = activeDeckRef.current === 0 ? 1 : 0;
    const to = deckElsRef.current[toDeck];
    if (!to) {
      setCurrentTrack(index);
      setIsPlaying(true);
      return;
    }
    const fade: Crossfade = {
      from,
      to,
      toDeck,
      toIndex: index,
      phase: "loading",
      seconds: requestedSeconds,
      startedAt: 0,
      timer: 0,
    };
    crossfadeRef.current = fade;
    to.pause();

    void (track.url ? Promise.resolve(track.url) : ensureTrackUrl(track.id)).then((url) => {
      if (crossfadeRef.current !== fade || !url) {
        abortCrossfade(fade);
        return;
      }
      to.src = url;
      to.volume = 0;
      to.muted = from.muted;
      setNaturalPitchSpeed(to, playbackSpeed, preservePitch);
      to.play()
        .then(() => {
          if (crossfadeRef.current === fade) beginCrossfadeRamp(fade);
        })
        .catch(() => abortCrossfade(fade));
    });
  }

  function resolveNext(): NextStep | null {
    const count = tracks.length;
    if (count === 0) return null;
    if (editableQueue !== null) {
      if (editableQueue.length > 0) {
        const [next, ...remaining] = editableQueue;
        return { index: next, commit: () => setEditableQueue(remaining) };
      }
      if (queueWasCleared) return null;
      if (repeatMode === "all") {
        const next = tracks.findIndex((_, index) => index !== currentTrack);
        if (next < 0) return null;
        return {
          index: next,
          commit: () =>
            setEditableQueue(tracks.map((_, index) => index).filter((index) => index !== currentTrack && index !== next)),
        };
      }
      return null;
    }
    if (isShuffle && count > 1) {
      let order = queueActive ? queue.order : makeShuffleOrder(count, currentTrack ?? undefined);
      let nextPos = queueActive ? queue.pos + 1 : currentTrack === null ? 0 : 1;
      if (nextPos >= order.length) {
        if (repeatMode !== "all") return null;
        order = makeShuffleOrder(count, undefined, currentTrack ?? undefined);
        nextPos = 0;
      }
      const chosenOrder = order;
      const chosenPos = nextPos;
      return { index: chosenOrder[chosenPos], commit: () => setQueue({ order: chosenOrder, pos: chosenPos }) };
    }
    const next = currentTrack === null ? 0 : currentTrack + 1;
    if (next >= count) return repeatMode === "all" ? { index: 0, commit: () => {} } : null;
    return { index: next, commit: () => {} };
  }

  function recordRecentTrack(index: number) {
    if (privateSessionRef.current) return;
    const selected = tracksRef.current[index];
    if (!selected) return;
    const key = trackKey(selected);
    const now = Date.now();
    setListeningHistory((current) => {
      const existing = current.find((item) => item.key === key);
      const nextEntry: ListeningHistoryEntry = {
        key,
        playedAt: now,
        playCount: (existing?.playCount || 0) + 1,
      };
      return [nextEntry, ...current.filter((item) => item.key !== key)].slice(0, 500);
    });
  }

  function maybeStartCrossfade(deck: HTMLAudioElement) {
    if (crossfadeSeconds <= 0 || !isPlaying || repeatMode === "one") return;
    if (crossfadeRef.current || externalFadeRef.current || deck !== audioRef.current || currentTrack === null) return;
    const currentObj = tracks[currentTrack];
    if (!currentObj || currentObj.source !== "local") return;
    const length = deck.duration;
    if (!Number.isFinite(length) || length <= 0) return;
    const rate = deck.playbackRate || 1;
    const seconds = Math.min(crossfadeSeconds, (length / rate) * 0.4);
    if (seconds < 0.5) return;
    const remaining = (length - deck.currentTime) / rate;
    const step = resolveNext();
    const targetTrack = step ? tracks[step.index] : undefined;
    if (
      !step ||
      !targetTrack ||
      (crossfadeSkipAlbum && sameAlbum(currentObj, targetTrack))
    ) {
      return;
    }
    const triggerThreshold =
      targetTrack.source === "local"
        ? seconds + 0.3
        : targetTrack.source === "spotify" || targetTrack.source === "apple" || targetTrack.source === "youtube"
          ? seconds + 4.5
          : seconds + 2.8;
    if (remaining > triggerThreshold) return;
    step.commit();
    recordRecentTrack(step.index);
    if (targetTrack.source === "local") {
      startCrossfade(step.index, seconds);
    } else {
      startCrossPlatformCrossfade(currentObj, step.index, Math.min(seconds, Math.max(0.8, remaining - 0.15)));
    }
  }

  function maybeStartStreamingCrossfade(track: Track, currentSec: number, trackDur: number) {
    if (crossfadeSeconds <= 0 || !isPlaying || repeatMode === "one") return;
    if (crossfadeRef.current || externalFadeRef.current || currentTrack === null) return;
    if (!Number.isFinite(trackDur) || trackDur <= 4) return;
    const rate = playbackSpeed || 1;
    const seconds = Math.min(crossfadeSeconds, (trackDur / rate) * 0.4);
    if (seconds < 0.5) return;
    const remaining = (trackDur - currentSec) / rate;
    const step = resolveNext();
    const targetTrack = step ? tracks[step.index] : undefined;
    if (!step || !targetTrack) return;
    const skipSameAlbum =
      crossfadeSkipAlbum &&
      track.source === "local" &&
      targetTrack.source === "local" &&
      sameAlbum(track, targetTrack);
    const usingSpotifySdk =
      track.source === "spotify" &&
      targetTrack.source === "spotify" &&
      spotifyPlaybackModeRef.current === "sdk" &&
      Boolean(spotifySession) &&
      !dspControllerRef.current?.isActive();
    if (usingSpotifySdk || skipSameAlbum) {
      return;
    }
    const triggerThreshold =
      targetTrack.source === "local"
        ? seconds + 0.45
        : targetTrack.source === "spotify" || targetTrack.source === "apple" || targetTrack.source === "youtube"
          ? seconds + 4.5
          : seconds + 2.8;
    if (remaining <= 0.4 || remaining > triggerThreshold) return;
    step.commit();
    recordRecentTrack(step.index);
    startCrossPlatformCrossfade(track, step.index, Math.min(seconds, Math.max(0.8, remaining - 0.8)));
  }

  function playIndex(index: number) {
    activateAudioGraph();
    const audio = audioRef.current;
    const targetTrack = tracksRef.current[index];
    const currentObj = currentTrack !== null ? tracksRef.current[currentTrack] : null;
    recordRecentTrack(index);
    if (index === currentTrack) {
      if (targetTrack?.source === "local" && audio) {
        finishCrossfadeNow();
        finishExternalFadeNow();
        audio.currentTime = 0;
        audio.play().catch(() => setIsPlaying(false));
      } else {
        handleSeek(0);
        setIsPlaying(true);
      }
      return;
    }
    const usingSpotifySdk =
      currentObj?.source === "spotify" &&
      targetTrack?.source === "spotify" &&
      spotifyPlaybackModeRef.current === "sdk" &&
      Boolean(spotifySession) &&
      !dspControllerRef.current?.isActive();
    if (
      crossfadeSeconds > 0 &&
      isPlaying &&
      currentTrack !== null &&
      currentObj &&
      targetTrack &&
      !usingSpotifySdk
    ) {
      if (currentObj.source === "local" && targetTrack.source === "local") {
        if (audio && !audio.paused && !audio.ended && !audio.error && audio.readyState >= 2) {
          startCrossfade(index, Math.min(1, crossfadeSeconds));
          return;
        }
      } else {
        startCrossPlatformCrossfade(currentObj, index, Math.min(2, crossfadeSeconds));
        return;
      }
    }
    finishCrossfadeNow();
    finishExternalFadeNow();
    setCurrentTrack(index);
    setIsPlaying(true);
  }

  function resolveActivePlaybackContext(): string {
    if (browseSelection?.kind === "album") return `Album · ${browseSelection.value}`;
    if (browseSelection?.kind === "artist") return `Artist · ${browseSelection.value}`;
    if (libraryView === "playlists" && selectedPlaylistName) return `Playlist · ${selectedPlaylistName}`;
    if (libraryView === "playlists") return "Playlists";
    if (libraryView === "favourites") return "Favourites";
    if (libraryView === "recent") return "Music History";
    if (libraryView === "platforms") return "Platforms";
    if (libraryView === "search") return "Search";
    if (libraryView === "discover") return "Discover";
    return "My Library";
  }

  function selectTrack(index: number) {
    setPlaybackContext(resolveActivePlaybackContext());
    if (isShuffle && tracksRef.current.length > 0) {
      setQueue({ order: makeShuffleOrder(tracksRef.current.length, index), pos: 0 });
    }
    playIndex(index);
  }

  function playCollection(indexes: number[], shuffle: boolean) {
    if (indexes.length === 0) return;
    setPlaybackContext(resolveActivePlaybackContext());
    const order = [...indexes];
    if (shuffle) {
      for (let i = order.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
    }
    setIsShuffle(shuffle);
    setQueueWasCleared(false);
    setEditableQueue(order.slice(1));
    playIndex(order[0]);
  }

  function selectCoverflowTrack(index: number, queueIndex: number) {
    if (editableQueue !== null) {
      const sequence = currentTrack === null ? [...editableQueue] : [currentTrack, ...editableQueue];
      const selectedPosition = sequence.indexOf(index);
      if (selectedPosition >= 0) {
        const remaining = sequence.slice(selectedPosition + 1);
        const earlierUpcoming = sequence.slice(1, selectedPosition);
        setEditableQueue([...remaining, ...earlierUpcoming]);
      }
      playIndex(index);
      return;
    }
    if (queueActive) {
      setQueue((q) => ({ ...q, pos: queueIndex }));
      playIndex(index);
      return;
    }
    selectTrack(index);
  }

  function toggleShuffle() {
    const turningOn = !isShuffle;
    if (turningOn && tracks.length > 0) {
      setQueue({ order: makeShuffleOrder(tracks.length, currentTrack ?? undefined), pos: 0 });
    } else {
      setQueue(EMPTY_QUEUE);
    }
    setIsShuffle(turningOn);
  }

  function togglePlayback() {
    activateAudioGraph();
    if (currentTrack === null) {
      if (tracks.length > 0) selectTrack(0);
      else folderInputRef.current?.click();
    } else {
      setIsPlaying((playing) => !playing);
    }
  }

  function nextTrack() {
    const list = tracksRef.current;
    const count = list.length;
    if (count === 0) return;

    if (editableQueue !== null) {
      if (editableQueue.length > 0) {
        const [next, ...remaining] = editableQueue;
        setEditableQueue(remaining);
        playIndex(next);
      } else if (!queueWasCleared && repeatMode === "all" && count > 0) {
        setEditableQueue(list.map((_, index) => index).filter((index) => index !== currentTrackRef.current));
        const next = list.findIndex((_, index) => index !== currentTrackRef.current);
        if (next >= 0) playIndex(next);
        else setIsPlaying(false);
      } else {
        setIsPlaying(false);
      }
      return;
    }

    if (isShuffle && count > 1) {
      let order = queueActive ? queue.order : makeShuffleOrder(count, currentTrackRef.current ?? undefined);
      let nextPos = queueActive ? queue.pos + 1 : currentTrackRef.current === null ? 0 : 1;

      if (nextPos >= order.length) {
        if (repeatMode !== "all") {
          setIsPlaying(false);
          return;
        }
        order = makeShuffleOrder(count, undefined, currentTrackRef.current ?? undefined);
        nextPos = 0;
      }

      setQueue({ order, pos: nextPos });
      playIndex(order[nextPos]);
      return;
    }

    const next = currentTrackRef.current === null ? 0 : currentTrackRef.current + 1;
    if (next >= count) {
      if (repeatMode === "all") playIndex(0);
      else setIsPlaying(false);
      return;
    }
    playIndex(next);
  }
  nextTrackRef.current = nextTrack;

  function handleAudioError() {
    if (currentTrackRef.current === null) return;
    errorStreakRef.current += 1;
    if (errorStreakRef.current >= tracksRef.current.length) {
      errorStreakRef.current = 0;
      setIsPlaying(false);
      return;
    }
    nextTrack();
  }
  handleErrorRef.current = handleAudioError;

  function handleLoadedMetadata(loadedDuration: number, forIndex: number | null = currentTrack) {
    setDuration(loadedDuration);
    if (seekInputRef.current) seekInputRef.current.value = "0";
    if (forIndex === null) return;
    const target = tracksRef.current[forIndex];
    if (!target || target.time !== "0:00") return;
    const formatted = formatTime(loadedDuration);
    setTracks((list) =>
      list.map((track, index) => (index === forIndex && track.time === "0:00" ? { ...track, time: formatted } : track)),
    );
    if (target.source === "local") {
      void saveTrackMetadataBatch([toSavedMetadata({ ...target, time: formatted })]).catch(() => undefined);
    }
  }

  function handleTrackEnded() {
    const pendingFade = crossfadeRef.current;
    if (pendingFade) {
      if (pendingFade.phase === "loading") abortCrossfade(pendingFade);
      return;
    }
    if (repeatMode === "one" && audioRef.current) {
      audioRef.current.currentTime = 0;
      audioRef.current.play().catch(() => setIsPlaying(false));
      return;
    }
    nextTrack();
  }

  function handleVolumeChange(value: number) {
    const nextVolume = Math.max(0, Math.min(1, value));
    volumeRef.current = nextVolume;
    setVolume(nextVolume);
    if (nextVolume > 0) {
      previousVolumeRef.current = nextVolume;
      isMutedRef.current = false;
      setIsMuted(false);
    }
    eachDeck((deck) => {
      deck.volume = nextVolume;
      deck.muted = false;
    });
    ytControllerRef.current?.setVolume(nextVolume, false);
    void spotifyControllerRef.current?.setVolume(nextVolume);
    scControllerRef.current?.setVolume(nextVolume, false);
    dspControllerRef.current?.setVolume(nextVolume, false);
  }

  function toggleMute() {
    if (isMuted) {
      const restore = previousVolumeRef.current || 0.8;
      isMutedRef.current = false;
      eachDeck((deck) => {
        deck.muted = false;
        deck.volume = restore;
      });
      ytControllerRef.current?.setVolume(restore, false);
      void spotifyControllerRef.current?.setVolume(restore);
      scControllerRef.current?.setVolume(restore, false);
      dspControllerRef.current?.setVolume(restore, false);
      volumeRef.current = restore;
      setVolume(restore);
      setIsMuted(false);
    } else {
      if (volumeRef.current > 0) previousVolumeRef.current = volumeRef.current;
      isMutedRef.current = true;
      eachDeck((deck) => {
        deck.muted = true;
      });
      ytControllerRef.current?.setVolume(volumeRef.current, true);
      void spotifyControllerRef.current?.setVolume(0);
      scControllerRef.current?.setVolume(volumeRef.current, true);
      dspControllerRef.current?.setVolume(volumeRef.current, true);
      setIsMuted(true);
    }
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch (error) {
      console.warn("Fullscreen is unavailable:", error);
    }
  }

  useEffect(() => {
    const updateFullscreen = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", updateFullscreen);
    return () => document.removeEventListener("fullscreenchange", updateFullscreen);
  }, []);

  const shortcutHandlersRef = useRef({
    togglePlayback: () => undefined as void,
    nextTrack: () => undefined as void,
    previousTrack: () => undefined as void,
    seekBy: (_delta: number) => undefined as void,
    adjustVolume: (_delta: number) => undefined as void,
    toggleMute: () => undefined as void,
    openSearch: () => undefined as void,
    seekStep: 5,
    hasModal: false,
  });
  shortcutHandlersRef.current = {
    togglePlayback,
    nextTrack,
    previousTrack,
    seekBy: (delta: number) => handleSeek(playbackTimeRef.current + delta),
    adjustVolume: (delta: number) => handleVolumeChange(volumeRef.current + delta),
    toggleMute,
    openSearch: () => {
      setBrowseSelection(null);
      setPlayerMode("library");
      setLibraryView("search");
    },
    seekStep: seekStepSeconds,
    hasModal: Boolean(modal),
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const isTextField =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        shortcutHandlersRef.current.openSearch();
        return;
      }
      if (isTextField || shortcutHandlersRef.current.hasModal) return;

      if (event.code === "Space") {
        event.preventDefault();
        shortcutHandlersRef.current.togglePlayback();
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        if (event.shiftKey || event.ctrlKey || event.metaKey) shortcutHandlersRef.current.nextTrack();
        else shortcutHandlersRef.current.seekBy(shortcutHandlersRef.current.seekStep);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (event.shiftKey || event.ctrlKey || event.metaKey) shortcutHandlersRef.current.previousTrack();
        else shortcutHandlersRef.current.seekBy(-shortcutHandlersRef.current.seekStep);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        shortcutHandlersRef.current.adjustVolume(0.05);
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        shortcutHandlersRef.current.adjustVolume(-0.05);
      } else if (event.key.toLowerCase() === "m" && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
        shortcutHandlersRef.current.toggleMute();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  function openCollection(kind: "artist" | "album", value: string, artist?: string) {
    if (!value || value === "Unknown artist") return;
    setBrowseSelection({ kind, value: value.trim(), artist: artist?.trim() });
    setPlayerMode("library");
    setIsQueueOpen(false);
  }

  function handleSeek(value: number) {
    const track = currentTrack === null ? null : tracks[currentTrack];
    const maxDur = duration || 0;
    const nextTime = maxDur > 0 ? Math.max(0, Math.min(maxDur, value)) : Math.max(0, value);

    if (track && track.source !== "local") {
      const usesYtFallback =
        track.source === "youtube" ||
        ((track.source === "apple" || (track.source === "spotify" && (!spotifySession || spotifyPlaybackModeRef.current !== "sdk"))) &&
          activeFallbackEngineRef.current !== "soundcloud");
      const usesScFallback =
        track.source === "soundcloud" ||
        ((track.source === "apple" || (track.source === "spotify" && (!spotifySession || spotifyPlaybackModeRef.current !== "sdk"))) &&
          activeFallbackEngineRef.current === "soundcloud");
      if (dspControllerRef.current?.isActive()) {
        dspControllerRef.current.seekTo(nextTime);
      } else if (usesYtFallback) {
        ytControllerRef.current?.seekTo(nextTime);
      } else if (usesScFallback) {
        scControllerRef.current?.seekTo(nextTime);
      } else if (track.source === "spotify") void spotifyControllerRef.current?.seek(nextTime);
      notifyClock(nextTime);
      setDiscordSyncVersion((v) => v + 1);
      if (seekInputRef.current) seekInputRef.current.value = String(nextTime);
      return;
    }

    const audio = audioRef.current;
    if (!audio || !Number.isFinite(audio.duration)) return;
    const clamped = Math.max(0, Math.min(audio.duration, value));
    audio.currentTime = clamped;
    notifyClock(clamped);
    setDiscordSyncVersion((v) => v + 1);
    if (seekInputRef.current) seekInputRef.current.value = String(clamped);
  }

  function finishSeeking() {
    isSeekingRef.current = false;
  }

  function previousTrack() {
    if (tracks.length === 0) return;

    if (playbackTimeRef.current > 3) {
      handleSeek(0);
      return;
    }

    if (editableQueue !== null) {
      handleSeek(0);
      return;
    }

    if (queueActive) {
      const pos = Math.max(0, queue.pos - 1);
      setQueue({ ...queue, pos });
      playIndex(queue.order[pos]);
      return;
    }

    playIndex(currentTrack === null ? 0 : (currentTrack - 1 + tracks.length) % tracks.length);
  }

  // Spotify Connect & Library Import handlers
  async function handleConnectSpotify(clientId: string) {
    try {
      saveSpotifyClientId(clientId);
      setSpotifyClientId(clientId.trim());
      if (isTauriDesktopRuntime()) {
        const session = await connectSpotifyViaDesktopLoopback(clientId);
        if (session) setSpotifySession(session);
        return;
      }
      const authUrl = await buildSpotifyAuthUrl(clientId);
      window.location.assign(authUrl);
    } catch (error) {
      setModal({
        kind: "alert",
        eyebrow: "SPOTIFY",
        title: "Could not start Spotify login",
        message: error instanceof Error ? error.message : "Check your Spotify Client ID and try again.",
      });
    }
  }

  function handleDisconnectSpotify() {
    spotifyControllerRef.current?.destroy();
    spotifyControllerRef.current = null;
    saveSpotifySession(null);
    setSpotifySession(null);
  }

  async function handleImportSpotifyLiked() {
    try {
      const token = await getValidSpotifyToken();
      if (!token) throw new Error("Spotify session expired. Please reconnect.");
      const liked = await fetchSpotifySavedTracks(token, 50, 2000);
      const keys = resolveUpsertedTrackKeys(liked);
      setPlatformLikedTrackKeys((current) => [...new Set([...current, ...keys])]);
      setModal({
        kind: "alert",
        eyebrow: "SPOTIFY IMPORT",
        title: "Liked songs imported",
        message: `Added ${liked.length} Spotify liked songs to Platform Hub → Likes.`,
      });
    } catch (error) {
      setModal({
        kind: "alert",
        eyebrow: "SPOTIFY IMPORT",
        title: "Import failed",
        message: error instanceof Error ? error.message : "Could not import liked songs.",
      });
    }
  }

  async function handleImportSpotifyPlaylists() {
    try {
      const token = await getValidSpotifyToken();
      if (!token) throw new Error("Spotify session expired. Please reconnect.");
      const lists = await fetchSpotifyPlaylists(token);
      let importedTracks = 0;
      let skippedPlaylists = 0;
      const newPlaylists: SavedPlaylist[] = [];
      for (const pl of lists.slice(0, 50)) {
        try {
          const plTracks = await fetchSpotifyPlaylistTracks(token, pl.id, 100, 2500);
          if (plTracks.length > 0) {
            const keys = resolveUpsertedTrackKeys(plTracks);
            importedTracks += plTracks.length;
            newPlaylists.push({
              name: pl.name,
              trackKeys: keys,
              source: "spotify",
              sourceUrl: `spotify:playlist:${pl.id}`,
            });
          }
        } catch {
          skippedPlaylists += 1;
        }
      }
      newPlaylists.forEach((pl) =>
        addKeysToPlaylist(pl.name, pl.trackKeys, { source: pl.source, sourceUrl: pl.sourceUrl }),
      );
      if (newPlaylists.length === 0 && skippedPlaylists > 0) {
        throw new Error(
          `Spotify blocked API access (403) for ${skippedPlaylists} playlist${skippedPlaylists === 1 ? "" : "s"}. Spotify Development Mode restricts playlist track reads — use Exportify ↗ + Import CSV / JSON in Settings to import all playlists cleanly.`,
        );
      }
      setModal({
        kind: "alert",
        eyebrow: "SPOTIFY IMPORT",
        title: "Playlists imported",
        message:
          skippedPlaylists > 0
            ? `Imported ${newPlaylists.length} playlists (${importedTracks} tracks). ${skippedPlaylists} restricted playlist${skippedPlaylists === 1 ? " was" : "s were"} skipped (use Exportify CSV / JSON for those).`
            : `Imported ${newPlaylists.length} playlists (${importedTracks} tracks) into Sere:nade.`,
      });
    } catch (error) {
      setModal({
        kind: "alert",
        eyebrow: "SPOTIFY IMPORT",
        title: "Import failed",
        message: error instanceof Error ? error.message : "Could not import Spotify playlists.",
      });
    }
  }

  async function handleImportSoundCloudLibrary(username?: string) {
    try {
      const result = await importSoundCloudUserLibrary(username);
      if (result.likedTracks.length > 0) {
        const likedKeys = resolveUpsertedTrackKeys(result.likedTracks);
        setPlatformLikedTrackKeys((current) => [...new Set([...current, ...likedKeys])]);
      }
      let playlistTrackCount = 0;
      for (const pl of result.playlists) {
        const keys = resolveUpsertedTrackKeys(pl.tracks);
        playlistTrackCount += pl.tracks.length;
        addKeysToPlaylist(
          pl.name,
          keys,
          { source: "soundcloud", sourceUrl: pl.permalinkUrl || `soundcloud:playlist:${pl.id}` },
        );
      }
      setModal({
        kind: "alert",
        eyebrow: "SOUNDCLOUD IMPORT",
        title: `Imported ${result.displayName}`,
        message: `Added ${result.likedTracks.length} liked tracks and ${result.playlists.length} playlists (${playlistTrackCount} tracks).`,
      });
    } catch (error) {
      setModal({
        kind: "alert",
        eyebrow: "SOUNDCLOUD IMPORT",
        title: "Import failed",
        message: error instanceof Error ? error.message : "Could not import SoundCloud likes and playlists.",
      });
    }
  }

  async function handleImportYouTubeLibrary() {
    try {
      const result = await importYouTubeUserLibrary();
      if (result.likedTracks.length > 0) {
        const likedKeys = resolveUpsertedTrackKeys(result.likedTracks);
        setPlatformLikedTrackKeys((current) => [...new Set([...current, ...likedKeys])]);
      }
      let playlistTrackCount = 0;
      for (const pl of result.playlists) {
        const keys = resolveUpsertedTrackKeys(pl.tracks);
        playlistTrackCount += pl.tracks.length;
        addKeysToPlaylist(
          pl.name,
          keys,
          { source: "youtube", sourceUrl: `https://music.youtube.com/playlist?list=${pl.id.replace(/^VL/, "")}` },
        );
      }
      setModal({
        kind: "alert",
        eyebrow: "YOUTUBE MUSIC IMPORT",
        title: "Library imported",
        message: `Added ${result.likedTracks.length} liked songs and ${result.playlists.length} playlists (${playlistTrackCount} tracks).`,
      });
    } catch (error) {
      setModal({
        kind: "alert",
        eyebrow: "YOUTUBE MUSIC IMPORT",
        title: "Import failed",
        message: error instanceof Error ? error.message : "Could not import YouTube Music likes and playlists.",
      });
    }
  }

  const activeTrack = currentTrack === null ? null : tracks[currentTrack];
  const artworkTint = useArtworkTint(activeTrack?.artwork);

  useEffect(() => {
    let cancelled = false;
    const clientId = discordSettings.clientId.trim();

    const sync = async () => {
      if (!discordSettings.enabled) {
        await clearDiscordPresence(clientId);
        if (!cancelled) setDiscordStatus({ connected: false, status: "Off" });
        return;
      }
      if (!clientId) {
        await clearDiscordPresence();
        if (!cancelled) {
          setDiscordStatus({ connected: false, status: "Enter a Discord Application ID to connect." });
        }
        return;
      }
      if (privateSession) {
        await clearDiscordPresence(clientId);
        if (!cancelled) {
          setDiscordStatus({ connected: false, status: "Hidden while Private Session is active." });
        }
        return;
      }
      if (!activeTrack) {
        const idleResult = await updateDiscordPresence({
          clientId,
          details: "Sere:nade",
          state: "Your music. Your world. Your escape.",
          largeImage: null,
          largeText: "Sere:nade",
          smallText: "Sere:nade",
          startTimestamp: null,
          endTimestamp: null,
          activityType: 2,
        });
        if (!cancelled) setDiscordStatus(idleResult);
        return;
      }
      if (!isPlaying && discordSettings.hideWhenPaused) {
        await clearDiscordPresence(clientId);
        if (!cancelled) {
          setDiscordStatus({ connected: false, status: "Hidden while playback is paused." });
        }
        return;
      }

      const cachedArt = discordArtCacheRef.current.get(activeTrack.id) ?? null;
      const payload = buildDiscordPresencePayload({
        track: activeTrack,
        settings: discordSettings,
        isPlaying,
        currentTimeSec: playbackTimeRef.current,
        durationSec: duration || activeTrack.durationSec || 0,
        playbackRate: playbackSpeed,
        audioPreset,
        artworkOverride: cachedArt,
      });
      const result = await updateDiscordPresence(payload);
      if (!cancelled) setDiscordStatus(result);

      const hasHttpArt = Boolean(activeTrack.artwork && /^https?:\/\//i.test(activeTrack.artwork));
      if (
        !cancelled &&
        discordSettings.showArtwork &&
        !hasHttpArt &&
        !discordArtCacheRef.current.has(activeTrack.id) &&
        isTauriDesktopRuntime()
      ) {
        void invoke<string | null>("fetch_track_artwork", {
          artist: activeTrack.artist,
          title: activeTrack.title,
          album: activeTrack.album ?? null,
        })
          .then(async (foundUrl) => {
            const cleanUrl = foundUrl && /^https?:\/\//i.test(foundUrl) ? foundUrl : null;
            discordArtCacheRef.current.set(activeTrack.id, cleanUrl);
            if (!cancelled && cleanUrl) {
              const artPayload = buildDiscordPresencePayload({
                track: activeTrack,
                settings: discordSettings,
                isPlaying,
                currentTimeSec: playbackTimeRef.current,
                durationSec: duration || activeTrack.durationSec || 0,
                playbackRate: playbackSpeed,
                audioPreset,
                artworkOverride: cleanUrl,
              });
              const updatedRes = await updateDiscordPresence(artPayload);
              if (!cancelled) setDiscordStatus(updatedRes);
            }
          })
          .catch(() => {
            discordArtCacheRef.current.set(activeTrack.id, null);
          });
      }
    };

    void sync();
    return () => {
      cancelled = true;
    };
  }, [
    discordSettings,
    privateSession,
    activeTrack?.id,
    activeTrack?.title,
    activeTrack?.artist,
    activeTrack?.album,
    activeTrack?.artwork,
    activeTrack?.source,
    activeTrack?.durationSec,
    isPlaying,
    duration,
    playbackSpeed,
    audioPreset,
    discordSyncVersion,
  ]);

  useEffect(() => {
    saveObsSettings(obsSettings);
    const active = currentTrack !== null ? tracks[currentTrack] ?? null : null;
    void pushObsNowPlaying(active, isPlaying, obsSettings);
  }, [currentTrack, isPlaying, tracks, obsSettings]);

  async function testDiscordPresence(clientIdOverride?: string): Promise<DiscordPresenceStatus> {
    const effectiveSettings =
      clientIdOverride !== undefined
        ? { ...discordSettings, enabled: true, clientId: clientIdOverride.trim() }
        : { ...discordSettings, enabled: true };
    if (!effectiveSettings.clientId.trim()) {
      const missing = { connected: false, status: "Enter your Discord Application ID first." };
      setDiscordStatus(missing);
      return missing;
    }
    const sampleTrack =
      activeTrack ??
      ({
        id: "discord-test",
        title: "Sere:nade",
        artist: "Connected from Desktop",
        album: "Personal listening",
        time: "0:00",
        source: "local",
      } as Track);
    const payload = buildDiscordPresencePayload({
      track: sampleTrack,
      settings: effectiveSettings,
      isPlaying: activeTrack ? isPlaying : true,
      currentTimeSec: activeTrack ? playbackTimeRef.current : 0,
      durationSec: activeTrack ? duration || activeTrack.durationSec || 0 : 0,
      playbackRate: playbackSpeed,
      audioPreset,
    });
    const result = await updateDiscordPresence(payload);
    setDiscordStatus(result);
    return result;
  }
  const lyricLines = activeTrack?.lyrics ?? [];
  const lyricsStatus = !activeTrack
    ? "Choose a track to find lyrics."
    : activeTrack.lyricsNote ?? "Searching for lyrics…";

  useEffect(() => {
    if (playerMode !== "lyrics" || !activeTrack) return;
    if (!activeTrack.tagsRead || activeTrack.lyrics?.length || activeTrack.lyricsLookup) return;
    if (activeTrack.source === "local") {
      const audio = audioRef.current;
      if (!audio || !activeTrack.url || audio.currentSrc !== activeTrack.url || audio.readyState < 1) return;
      if (!Number.isFinite(audio.duration)) return;
      void findOnlineLyrics(activeTrack, audio.duration);
    } else {
      const dur = duration || activeTrack.durationSec || 0;
      void findOnlineLyrics(activeTrack, dur);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerMode, activeTrack?.id, activeTrack?.url, activeTrack?.tagsRead, activeTrack?.lyricsLookup, duration]);

  const selectRef = useRef(selectTrack);
  selectRef.current = selectTrack;
  const handleRowSelect = useCallback((index: number) => selectRef.current(index), []);
  const openTrackMenuRef = useRef(openTrackMenu);
  openTrackMenuRef.current = openTrackMenu;
  const handleStableTrackMenu = useCallback(
    (event: ReactMouseEvent<HTMLElement>, index: number) => openTrackMenuRef.current(event, index),
    [],
  );

  const coverflowOrder =
    editableQueue !== null
      ? currentTrack === null
        ? [...editableQueue]
        : [currentTrack, ...editableQueue]
      : queueActive
        ? queue.order
        : tracks.map((_, index) => index);
  const coverflowTrackIndex = editableQueue !== null ? 0 : queueActive ? queue.pos : currentTrack ?? 0;
  const shownTrack = activeTrack ?? tracks[coverflowOrder[coverflowTrackIndex]];
  useEffect(() => {
    if (externalMetadataEnabled && playerMode === "coverflow" && shownTrack && !shownTrack.artwork) {
      void lookupMissingTrackCover(shownTrack);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externalMetadataEnabled, playerMode, shownTrack?.id, shownTrack?.artwork]);
  const playbackQueue =
    editableQueue !== null
      ? editableQueue
      : queueActive
        ? queue.order.slice(queue.pos + 1)
        : tracks.map((_, index) => index).slice((currentTrack ?? -1) + 1);

  function beginQueueEditing() {
    if (editableQueue === null) setEditableQueue([...playbackQueue]);
    setIsEditingQueue(true);
  }

  function moveQueuedTrack(from: number, to: number) {
    if (from === to) return;
    setEditableQueue((current) => {
      const list = [...(current ?? playbackQueue)];
      if (to < 0 || to >= list.length) return list;
      const [item] = list.splice(from, 1);
      list.splice(to, 0, item);
      return list;
    });
  }

  function removeQueuedTrack(position: number) {
    setEditableQueue((current) => (current ?? playbackQueue).filter((_, index) => index !== position));
  }

  const tracksByKey = useMemo(
    () => new Map(tracks.map((track, index) => [trackKey(track), { track, index }])),
    [tracks],
  );

  const { uniqueArtists, artistStats, uniqueAlbums, knownArtists } = useMemo(() => {
    const savedOnly = tracks.filter((t) => !t.ephemeral);
    const known = buildKnownArtistSet(savedOnly);
    const artistNames = new Map<string, string>();
    const stats = new Map<string, { trackCount: number; albums: Set<string> }>();
    const albumsMap = new Map<
      string,
      { artist: string; album: string; artwork?: string; index: number; artists: Set<string> }
    >();

    tracks.forEach((track, index) => {
      if (track.ephemeral) return;
      const artistsForTrack = resolveTrackArtists(track, known);
      const albumNorm = normaliseCollectionName(track.album);
      const trackArtistNorms: string[] = [];

      for (const candidate of artistsForTrack) {
        const artistNorm = normaliseCollectionName(candidate);
        if (!artistNorm) continue;
        trackArtistNorms.push(artistNorm);

        const existingDisplay = artistNames.get(artistNorm);
        // Prefer mixed/capitalized artist spelling over all-lowercase duplicates (e.g. "Pasto Flocco" over "pasto flocco").
        if (!existingDisplay || (existingDisplay === existingDisplay.toLowerCase() && candidate !== candidate.toLowerCase())) {
          artistNames.set(artistNorm, candidate);
        }

        let entry = stats.get(artistNorm);
        if (!entry) {
          entry = { trackCount: 0, albums: new Set() };
          stats.set(artistNorm, entry);
        }
        entry.trackCount += 1;
        if (albumNorm) entry.albums.add(albumNorm);
      }

      const albumTrimmed = track.album?.trim();
      if (albumTrimmed) {
        const albumArtist = artistsForTrack[0] || track.artist?.trim() || "Unknown artist";
        const albumArtistNorm = normaliseCollectionName(albumArtist);
        const albumKey = `${albumArtistNorm}::${albumNorm}`;
        const existingAlbum = albumsMap.get(albumKey);
        if (!existingAlbum) {
          albumsMap.set(albumKey, {
            artist: albumArtist,
            album: albumTrimmed,
            artwork: track.artwork,
            index,
            artists: new Set(trackArtistNorms),
          });
        } else {
          if (!existingAlbum.artwork && track.artwork) existingAlbum.artwork = track.artwork;
          trackArtistNorms.forEach((norm) => existingAlbum.artists.add(norm));
        }
      }
    });

    const sortedArtists = Array.from(artistNames.values()).sort((a, b) => a.localeCompare(b));
    return {
      uniqueArtists: sortedArtists,
      artistStats: stats,
      uniqueAlbums: Array.from(albumsMap.values()),
      knownArtists: known,
    };
  }, [tracks]);

  const filteredAlbums = useMemo(() => {
    const q = normaliseCollectionName(albumSearch);
    if (!q) return uniqueAlbums;
    return uniqueAlbums.filter(
      (album) =>
        normaliseCollectionName(album.album).includes(q) || normaliseCollectionName(album.artist).includes(q),
    );
  }, [uniqueAlbums, albumSearch]);

  const visibleAlbums = albumSearch.trim() || showAllAlbums ? filteredAlbums : filteredAlbums.slice(0, 12);

  const filteredArtists = useMemo(() => {
    const q = normaliseCollectionName(artistSearch);
    if (!q) return uniqueArtists;
    return uniqueArtists.filter((artist) => normaliseCollectionName(artist).includes(q));
  }, [uniqueArtists, artistSearch]);

  const visibleArtists = useMemo(() => {
    if (artistSearch.trim() || showAllArtists) return filteredArtists;
    return [...filteredArtists]
      .sort((a, b) => {
        const countDiff =
          (artistStats.get(normaliseCollectionName(b))?.trackCount ?? 0) -
          (artistStats.get(normaliseCollectionName(a))?.trackCount ?? 0);
        return countDiff || a.localeCompare(b);
      })
      .slice(0, 18);
  }, [filteredArtists, artistSearch, showAllArtists, artistStats]);

  const recentQuickTracks = useMemo(() => {
    const out: Array<{ track: Track; index: number }> = [];
    for (const key of recentTrackKeys) {
      const hit = tracksByKey.get(key);
      if (hit) out.push(hit);
      if (out.length >= 6) break;
    }
    return out;
  }, [recentTrackKeys, tracksByKey]);

  const libraryTrackCount = useMemo(
    () => tracks.reduce((count, t) => count + (t.ephemeral ? 0 : 1), 0),
    [tracks],
  );

  const recentlyAddedTracks = useMemo(() => {
    const libraryRows = tracks
      .map((track, index) => ({ track, index }))
      .filter(({ track }) => !track.ephemeral);
    return libraryRows.slice(-8).reverse();
  }, [tracks]);

  const selectedArtistTracks = useMemo(() => {
    if (browseSelection?.kind !== "artist") return [];
    const target = normaliseCollectionName(browseSelection.value);
    return tracks
      .map((track, index) => ({ track, index }))
      .filter(
        ({ track }) =>
          !track.ephemeral &&
          resolveTrackArtists(track, knownArtists).some((artistName) => normaliseCollectionName(artistName) === target),
      );
  }, [browseSelection, tracks, knownArtists]);

  const selectedAlbumTracks = useMemo(() => {
    if (browseSelection?.kind !== "album") return [];
    const albumTarget = normaliseCollectionName(browseSelection.value);
    const artistTarget = browseSelection.artist ? normaliseCollectionName(browseSelection.artist) : "";
    const filtered = tracks
      .map((track, index) => ({ track, index }))
      .filter(
        ({ track }) =>
          !track.ephemeral &&
          normaliseCollectionName(track.album) === albumTarget &&
          (!artistTarget ||
            resolveTrackArtists(track, knownArtists).some(
              (artistName) => normaliseCollectionName(artistName) === artistTarget,
            )),
      );
    return sortAlbumTracks(filtered);
  }, [browseSelection, tracks, knownArtists]);

  const artistAlbums = useMemo(() => {
    if (browseSelection?.kind !== "artist") return [];
    const target = normaliseCollectionName(browseSelection.value);
    return uniqueAlbums.filter(
      (album) => album.artists.has(target) || normaliseCollectionName(album.artist) === target,
    );
  }, [browseSelection, uniqueAlbums]);

  const isActiveLiked = activeTrack ? likedTrackKeySet.has(trackKey(activeTrack)) : false;

  const resolvedAccentHex =
    accentTheme === "custom"
      ? customAccentColor
      : accentTheme === "amethyst"
        ? "#a78bfa"
        : accentTheme === "crimson"
          ? "#fb7185"
          : accentTheme === "cyan"
            ? "#38bdf8"
            : accentTheme === "emerald"
              ? "#34d399"
              : accentTheme === "gold"
                ? "#fbbf24"
                : "#f4f4f8";

  const resolvedGlassBlur = glassIntensity === "subtle" ? "14px" : glassIntensity === "deep" ? "34px" : "24px";

  const resolvedFontCss =
    fontFamily === "custom" && customFont
      ? "'UntitledCustomFont', 'Manrope', sans-serif"
      : fontFamily === "editorial"
        ? "Georgia, Cambria, 'Times New Roman', serif"
        : fontFamily === "mono"
          ? "'Cascadia Code', 'JetBrains Mono', Consolas, monospace"
          : fontFamily === "geometric"
            ? "'Segoe UI Variable', 'Outfit', 'Manrope', sans-serif"
            : fontFamily === "system"
              ? "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
              : "'Manrope', 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

  const resolvedThemeGlow =
    surfaceTheme === "custom"
      ? customSurfaceColor
      : surfaceTheme === "nebula"
        ? "#8b5cf6"
        : surfaceTheme === "ocean"
          ? "#0ea5e9"
          : surfaceTheme === "crimson"
            ? "#e11d48"
            : surfaceTheme === "sunset"
              ? "#f59e0b"
              : "#d4d4d8";

  return (
    <main
      className={`app-shell${reducedMotion ? " is-reduced-motion" : ""}${compactRows ? " is-compact-rows" : ""}${grayscaleMode ? " is-grayscale-mode" : ""}${squareCovers ? " is-square-covers" : ""} is-glass-${glassIntensity} theme-${surfaceTheme} skin-${uiSkin} player-bar-${playerBarStyle} radius-${cornerRadius}${artworkGlowEnabled ? "" : " no-artwork-glow"}`}
      style={
        {
          "--artwork-tint": themeTokens.glow || themeTokens.accent || resolvedThemeGlow,
          "--app-accent": themeTokens.accent || resolvedAccentHex,
          "--theme-glow": themeTokens.glow || resolvedThemeGlow,
          "--custom-surface-color": themeTokens.surface || customSurfaceColor,
          "--glass-blur": resolvedGlassBlur,
          "--app-font": resolvedFontCss,
          "--ui-bg": themeTokens.bg,
          "--ui-surface": themeTokens.surface,
          "--ui-card": themeTokens.card,
          "--ui-accent": themeTokens.accent,
          "--ui-text": themeTokens.text,
          "--ui-muted": themeTokens.muted,
          "--ui-border": themeTokens.border,
          "--ui-glow": themeTokens.glow,
        } as CSSProperties
      }
    >
      {([0, 1] as const).map((deck) => (
        <audio
          key={deck}
          ref={deck === 0 ? setDeckA : setDeckB}
          onTimeUpdate={(event) => {
            const element = event.currentTarget;
            if (externalFadeRef.current?.fromDeck === element) return;
            if (element !== audioRef.current) return;
            notifyClock(element.currentTime);
            if (seekInputRef.current && !isSeekingRef.current) seekInputRef.current.value = String(element.currentTime);
            maybeStartCrossfade(element);
          }}
          onLoadedMetadata={(event) => {
            if (event.currentTarget === audioRef.current) handleLoadedMetadata(event.currentTarget.duration);
          }}
          onPlaying={(event) => {
            errorStreakRef.current = 0;
            activateAudioGraph();
            if (event.currentTarget === audioRef.current) notifyIncomingReadyForFade("local");
          }}
          onError={(event) => handleDeckError(event.currentTarget)}
          onEnded={(event) => {
            if (externalFadeRef.current?.fromDeck === event.currentTarget) return;
            if (event.currentTarget === audioRef.current) handleTrackEnded();
          }}
        />
      ))}
      <input
        ref={folderInputRef}
        type="file"
        accept="audio/*,image/*"
        multiple
        onChange={(event) => importMusic(event.target.files)}
        {...folderPickerProps}
        style={{ display: "none" }}
      />
      <input
        ref={spotifyFileInputRef}
        type="file"
        accept=".csv,.json,text/csv,application/json"
        multiple
        onChange={(event) => void handleSpotifyImportFiles(event.target.files)}
        style={{ display: "none" }}
      />

      {playerMode === "library" ? (
        <>
          <aside className="sidebar">
            <div
              className="brand"
              onClick={() => {
                const now = Date.now();
                const prev = brandTapRef.current;
                const nextCount = now - prev.lastAt < 2200 ? prev.count + 1 : 1;
                brandTapRef.current = { count: nextCount, lastAt: now };
                if (nextCount >= 5) {
                  brandTapRef.current = { count: 0, lastAt: 0 };
                  if (reactionStudioUnlocked) {
                    setPlayerMode("reactions");
                  } else {
                    setCreatorPasscodeInput("");
                    setCreatorPasscodeError(null);
                    setShowCreatorPasscodePrompt(true);
                  }
                }
              }}
            >
              <div
                className="brand-mark"
                style={{
                  width: 48,
                  height: 48,
                  flexShrink: 0,
                  padding: 0,
                  overflow: "hidden",
                  background: "transparent",
                  boxShadow: "none",
                }}
              >
                <SerenadeLogo
                  accentHex={accentTheme === "adaptive" ? artworkTint : themeTokens.accent || resolvedAccentHex}
                  size={48}
                />
              </div>
              <span>Sere:nade</span>
            </div>
            <div className="nav-section">
              <p className="section-label">MENU</p>
              <button
                className={`nav-item${libraryView === "discover" ? " active" : ""}`}
                onClick={() => {
                  setLibraryView("discover");
                  setBrowseSelection(null);
                }}
              >
                <Icon name="home" size={17} /> <span>Discover</span>
              </button>
              <button
                className={`nav-item${libraryView === "library" ? " active" : ""}`}
                onClick={() => {
                  setLibraryView("library");
                  setBrowseSelection(null);
                }}
              >
                <Icon name="songs" size={17} /> <span>My Library</span>
              </button>
              <button
                className={`nav-item${libraryView === "recent" ? " active" : ""}`}
                onClick={() => {
                  setLibraryView("recent");
                  setBrowseSelection(null);
                }}
              >
                <Icon name="note" size={17} /> <span>Music History</span>
              </button>
            </div>
            <div className="nav-section">
              <p className="section-label">YOUR COLLECTION</p>
              <button
                className={`nav-item${libraryView === "favourites" ? " active" : ""}`}
                onClick={() => {
                  setLibraryView("favourites");
                  setBrowseSelection(null);
                }}
              >
                <Icon name="albums" size={17} /> <span>Favourites</span>
              </button>
              <button
                className={`nav-item${libraryView === "playlists" ? " active" : ""}`}
                onClick={() => {
                  setLibraryView("playlists");
                  setBrowseSelection(null);
                  setSelectedPlaylistName(null);
                }}
              >
                <Icon name="queue" size={17} /> <span>Playlists</span>
              </button>
              <button
                className={`nav-item${libraryView === "platforms" ? " active" : ""}`}
                onClick={() => {
                  setLibraryView("platforms");
                  setBrowseSelection(null);
                  setSelectedPlaylistName(null);
                }}
              >
                <Icon name="albums" size={17} /> <span>Platforms</span>
              </button>
              <button className="nav-item" onClick={() => folderInputRef.current?.click()}>
                <Icon name="plus" size={17} /> <span>Add music</span>
              </button>
            </div>
            <div className="nav-section sidebar-playlists-section">
              <div className="sidebar-playlists-head">
                <p className="section-label">PLAYLISTS</p>
                <button
                  type="button"
                  className="sidebar-playlist-add"
                  onClick={createPlaylist}
                  title="New playlist"
                  aria-label="Create new playlist"
                >
                  +
                </button>
              </div>
              <div className="sidebar-playlists-list">
                {savedPlaylists.slice(0, 6).map((pl) => (
                  <button
                    key={pl.name}
                    type="button"
                    className={`nav-item sidebar-playlist-item${
                      libraryView === "playlists" && selectedPlaylistName === pl.name ? " active" : ""
                    }`}
                    onClick={() => {
                      setLibraryView("playlists");
                      setSelectedPlaylistName(pl.name);
                      setBrowseSelection(null);
                    }}
                    title={pl.name}
                  >
                    <span className="sidebar-playlist-dot">♫</span>
                    <span className="sidebar-playlist-name">{pl.name}</span>
                  </button>
                ))}
                {savedPlaylists.length === 0 && (
                  <button type="button" className="nav-item sidebar-playlist-item" onClick={createPlaylist}>
                    <span className="sidebar-playlist-dot">+</span>
                    <span className="sidebar-playlist-name">Create playlist</span>
                  </button>
                )}
              </div>
            </div>
            <div className="sidebar-bottom">
              {reactionStudioUnlocked && (
                <button
                  className="nav-item"
                  onClick={() => {
                    setBrowseSelection(null);
                    setPlayerMode("reactions");
                  }}
                >
                  <Icon name="visualizer" size={17} /> <span>Reaction Queue</span>
                </button>
              )}
              <button
                className="nav-item settings-nav"
                onClick={() => {
                  setBrowseSelection(null);
                  setPlayerMode("settings");
                }}
              >
                <Icon name="settings" size={17} /> <span>Settings</span>
              </button>
              <button
                type="button"
                className="sidebar-profile-trigger"
                onClick={() => {
                  setBrowseSelection(null);
                  setPlayerMode("settings");
                }}
                title="Open settings"
              >
                <div className="profile-avatar">{(spaceName.trim()[0] || "U").toUpperCase()}</div>
                <div>
                  <p className="profile-name">{spaceName.trim() || "Your space"}</p>
                  <p className="profile-subtitle">
                    {privateSession ? "Private session" : "Personal listening"}
                  </p>
                </div>
                <span className="profile-menu">···</span>
              </button>
            </div>
          </aside>

          <section className="main-content">
            <header className="topbar">
              <div className="breadcrumb">
                {(spaceName.trim() || "YOUR SPACE").toUpperCase()} <span>/</span>{" "}
                {libraryView === "discover"
                  ? "DISCOVER"
                  : libraryView === "search"
                    ? "SEARCH"
                    : libraryView === "library"
                      ? "MY LIBRARY"
                      : libraryView === "recent"
                        ? "MUSIC HISTORY"
                        : libraryView === "favourites"
                          ? "FAVOURITES"
                          : libraryView === "platforms"
                            ? "PLATFORMS"
                            : "PLAYLISTS"}
              </div>
              <div className="topbar-right">
                <span className="status-dot" />
                <span>{libraryTrackCount > 0 ? `${libraryTrackCount} TRACKS IN LIBRARY` : "LOCAL & STREAMING"}</span>
                <button
                  className="icon-button"
                  onClick={() => setPlayerMode("coverflow")}
                  title="Open listening modes"
                >
                  <Icon name="coverflow" size={18} />
                </button>
                <button
                  className={`icon-button${libraryView === "search" ? " active" : ""}`}
                  onClick={() => {
                    setLibraryView("search");
                    setBrowseSelection(null);
                  }}
                  title="Search music"
                >
                  <Icon name="search" size={18} />
                </button>
              </div>
            </header>

            {!browseSelection && libraryView === "discover" && (
              <div className={`discover-layout-shell${discoverLayout.showRightRail ? "" : " no-right-rail"}`}>
                <div className="discover-main-col">
                  {(discoverWidgets.clockGreeting || discoverWidgets.quickAudioFx || discoverWidgets.listeningStats) && (
                    <div className="discover-widgets-row">
                      {discoverWidgets.clockGreeting && (() => {
                        const now = new Date();
                        const hour = now.getHours();
                        const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
                        const timeStr = now.toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                          hour12: !discoverWidgets.clock24h,
                        });
                        const dateStr = now.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
                        return (
                          <div className="discover-widget-card">
                            <span className="eyebrow">{dateStr.toUpperCase()}</span>
                            <div className="discover-widget-clock">
                              <strong>{timeStr}</strong>
                              <small>{greet}, {spaceName.trim() || "listener"}</small>
                            </div>
                          </div>
                        );
                      })()}
                      {discoverWidgets.quickAudioFx && (
                        <div className="discover-widget-card">
                          <span className="eyebrow">AUDIO FX PRESET</span>
                          <div className="discover-widget-fx-pills">
                            {(["Original", "Slowed + Reverb", "Nightcore", "Dreamy", "Lo-Fi"] as AudioPreset[]).map((preset) => (
                              <button
                                key={preset}
                                type="button"
                                className={audioPreset === preset ? "is-active" : ""}
                                onClick={() => applyAudioPreset(preset)}
                              >
                                {preset}
                              </button>
                            ))}
                          </div>
                        </div>
                      )}
                      {discoverWidgets.listeningStats && (
                        <div className="discover-widget-card">
                          <span className="eyebrow">YOUR SPACE STATS</span>
                          <div className="discover-widget-stats">
                            <div><strong>{libraryTrackCount}</strong><span>Songs</span></div>
                            <div><strong>{likedTrackKeys.length}</strong><span>Likes</span></div>
                            <div><strong>{savedPlaylists.length}</strong><span>Playlists</span></div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                {(() => {
                  const showHero = !discoverLayout.hidden.includes("hero");
                  const showQuickAccess = !discoverLayout.hidden.includes("quickAccess");
                  if (!showHero && !showQuickAccess) return null;
                  const heroTrack = activeTrack || tracks[0] || null;
                  const heroIndex = currentTrack !== null ? currentTrack : tracks.length > 0 ? 0 : null;
                  const heroArtist = heroTrack
                    ? resolveTrackArtists(heroTrack, knownArtists)[0] || heroTrack.artist
                    : "";
                  const singleCol = !(showHero && showQuickAccess) || discoverLayout.heroStyle === "banner";
                  const quickOrderFirst =
                    discoverLayout.order.indexOf("quickAccess") !== -1 &&
                    discoverLayout.order.indexOf("hero") !== -1 &&
                    discoverLayout.order.indexOf("quickAccess") < discoverLayout.order.indexOf("hero");
                  return (
                    <section
                      className="discover-dashboard-hero"
                      style={{
                        gridTemplateColumns: singleCol ? "1fr" : undefined,
                        order: discoverLayout.order.indexOf("recentAlbums") < Math.min(
                          discoverLayout.order.indexOf("hero") === -1 ? 99 : discoverLayout.order.indexOf("hero"),
                          discoverLayout.order.indexOf("quickAccess") === -1 ? 99 : discoverLayout.order.indexOf("quickAccess"),
                        ) ? 2 : 1,
                      }}
                    >
                      {showHero && (
                      <div
                        className={`discover-now-card${discoverLayout.heroStyle === "compact" ? " is-compact" : discoverLayout.heroStyle === "banner" ? " is-banner" : ""}`}
                        style={{ order: quickOrderFirst ? 2 : 1 }}
                      >
                        <button
                          type="button"
                          className="discover-now-art"
                          style={{ backgroundImage: heroTrack?.artwork ? `url(${heroTrack.artwork})` : undefined }}
                          onClick={() => {
                            if (tracks.length === 0) folderInputRef.current?.click();
                            else if (currentTrack === null) selectTrack(0);
                            else togglePlayback();
                          }}
                          title={heroTrack ? (isPlaying ? "Pause" : "Play") : "Import music"}
                        >
                          {!heroTrack?.artwork && <span className="discover-now-art-fallback">✳</span>}
                          <span className="discover-now-art-play">{tracks.length && isPlaying ? "Ⅱ" : "▶"}</span>
                        </button>
                        <div className="discover-now-copy">
                          <div className="discover-now-kicker">
                            <span className={`discover-live-badge${isPlaying ? " is-playing" : ""}`}>
                              {activeTrack ? (isPlaying ? "● NOW PLAYING" : "PAUSED") : tracks.length ? "READY TO PLAY" : "WELCOME"}
                            </span>
                            {activeTrack && (
                              <span className="discover-context-pill" title={`Playing from ${playbackContext}`}>
                                FROM {playbackContext.toUpperCase()}
                              </span>
                            )}
                            {heroTrack && heroTrack.source !== "local" && (
                              <span className={`track-source-pill source-${heroTrack.source}`}>
                                {heroTrack.source.toUpperCase()}
                              </span>
                            )}
                          </div>
                          <h1>{heroTrack?.title || "Your listening space is ready"}</h1>
                          {heroTrack ? (
                            <div className="discover-now-meta">
                              <button type="button" onClick={() => openCollection("artist", heroArtist)}>
                                {heroTrack.artist}
                              </button>
                              {heroTrack.album && (
                                <>
                                  <span>·</span>
                                  <button type="button" onClick={() => openCollection("album", heroTrack.album!, heroArtist)}>
                                    {heroTrack.album}
                                  </button>
                                </>
                              )}
                            </div>
                          ) : (
                            <p className="discover-now-empty-copy">
                              Import your local music folder or search Spotify, YouTube Music, and SoundCloud.
                            </p>
                          )}
                          <div className="discover-now-actions">
                            <button
                              type="button"
                              className="discover-primary"
                              onClick={() =>
                                tracks.length
                                  ? heroIndex !== null && currentTrack === null
                                    ? selectTrack(heroIndex)
                                    : togglePlayback()
                                  : folderInputRef.current?.click()
                              }
                            >
                              {tracks.length && isPlaying
                                ? "Ⅱ  Pause"
                                : tracks.length
                                  ? "▶  Play"
                                  : "+  Import Music"}
                            </button>
                            {heroTrack && (
                              <button
                                type="button"
                                className={`discover-pill-btn${likedTrackKeySet.has(trackKey(heroTrack)) ? " is-liked" : ""}`}
                                onClick={() => {
                                  const k = trackKey(heroTrack);
                                  setLikedTrackKeys((current) =>
                                    current.includes(k) ? current.filter((item) => item !== k) : [...current, k],
                                  );
                                }}
                                title="Favourite"
                              >
                                {likedTrackKeySet.has(trackKey(heroTrack)) ? "♥ Liked" : "♡ Favourite"}
                              </button>
                            )}
                            {libraryTrackCount > 1 && (
                              <button
                                type="button"
                                className="discover-pill-btn"
                                onClick={() =>
                                  playCollection(
                                    tracks.reduce<number[]>((acc, t, idx) => {
                                      if (!t.ephemeral) acc.push(idx);
                                      return acc;
                                    }, []),
                                    true,
                                  )
                                }
                              >
                                Shuffle Library
                              </button>
                            )}
                            <button
                              type="button"
                              className="discover-pill-btn"
                              onClick={() => setPlayerMode("coverflow")}
                            >
                              Cover Flow ↗
                            </button>
                            <button
                              type="button"
                              className="discover-pill-btn"
                              onClick={() => setPlayerMode("visualizer")}
                            >
                              Visualizer
                            </button>
                          </div>
                          {heroTrack && (
                            <div className={`discover-waveform${isPlaying ? " is-playing" : ""}`} aria-hidden="true">
                              {Array.from({ length: 28 }, (_, i) => (
                                <span
                                  key={i}
                                  style={{
                                    height: `${24 + Math.round(Math.abs(Math.sin(i * 0.72 + 0.4)) * 68)}%`,
                                    animationDelay: `${(i % 7) * 0.11}s`,
                                  }}
                                />
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                      )}

                      {showQuickAccess && (
                      <aside className="discover-space-card" style={{ order: quickOrderFirst ? 1 : 2 }}>
                        <div className="discover-space-head">
                          <div>
                            <p className="eyebrow">{(spaceName.trim() || "YOUR SPACE").toUpperCase()}</p>
                            <h3>Quick Access</h3>
                          </div>
                          <span className="discover-space-count">{libraryTrackCount} tracks</span>
                        </div>
                        <div className="discover-space-stats">
                          <div>
                            <strong>{uniqueAlbums.length}</strong>
                            <span>Albums</span>
                          </div>
                          <div>
                            <strong>{uniqueArtists.length}</strong>
                            <span>Artists</span>
                          </div>
                          <div>
                            <strong>{savedPlaylists.length}</strong>
                            <span>Playlists</span>
                          </div>
                        </div>
                        <div className="discover-space-shortcuts">
                          <button type="button" onClick={() => setLibraryView("library")}>
                            <strong>My Library</strong>
                            <small>All songs &amp; filters</small>
                          </button>
                          <button type="button" onClick={() => setLibraryView("playlists")}>
                            <strong>Playlists</strong>
                            <small>Local &amp; synced</small>
                          </button>
                          <button type="button" onClick={() => setLibraryView("search")}>
                            <strong>Search</strong>
                            <small>Local, SC, YT, Spotify</small>
                          </button>
                          <button type="button" onClick={openAudioEffects}>
                            <strong>Audio FX</strong>
                            <small>{audioPreset}</small>
                          </button>
                        </div>
                      </aside>
                      )}
                    </section>
                  );
                })()}

                {!discoverLayout.hidden.includes("recentAlbums") && (
                  <div
                    style={{
                      order:
                        discoverLayout.order.indexOf("recentAlbums") <
                        Math.min(
                          discoverLayout.order.indexOf("hero") === -1 ? 99 : discoverLayout.order.indexOf("hero"),
                          discoverLayout.order.indexOf("quickAccess") === -1 ? 99 : discoverLayout.order.indexOf("quickAccess"),
                        )
                          ? 1
                          : 2,
                    }}
                  >

                {recentQuickTracks.length > 0 && (
                  <section className="discover-jump-back">
                    <div className="discover-section-head compact">
                      <div>
                        <p className="eyebrow">PICK UP WHERE YOU LEFT OFF</p>
                        <h2>Jump back in</h2>
                      </div>
                      <button type="button" className="see-all" onClick={() => setLibraryView("recent")}>
                        VIEW ALL ↗
                      </button>
                    </div>
                    <div className="discover-jump-grid">
                      {recentQuickTracks.map(({ track, index }) => (
                        <button
                          key={`recent-${track.id}-${index}`}
                          type="button"
                          className={`discover-jump-card${currentTrack === index ? " is-current" : ""}`}
                          onClick={() => selectTrack(index)}
                          onContextMenu={(event) => handleStableTrackMenu(event, index)}
                        >
                          <div
                            className="discover-jump-art"
                            style={{ backgroundImage: track.artwork ? `url(${track.artwork})` : undefined }}
                          >
                            {!track.artwork && <span>♫</span>}
                            <b>{currentTrack === index && isPlaying ? "Ⅱ" : "▶"}</b>
                          </div>
                          <div className="discover-jump-copy">
                            <strong>{track.title}</strong>
                            <small>{track.artist}</small>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}

                <section className="discover-rotation">
                  <div className="discover-section-head catalogue-artists-head">
                    <div>
                      <p className="eyebrow">YOUR RECORD COLLECTION</p>
                      <h2>Albums in your library</h2>
                    </div>
                    <div className="catalogue-artist-controls">
                      <label className="catalogue-artist-search">
                        <Icon name="search" size={14} />
                        <input
                          type="search"
                          value={albumSearch}
                          onChange={(event) => setAlbumSearch(event.target.value)}
                          placeholder="Search albums…"
                          aria-label="Search albums"
                        />
                        {albumSearch && (
                          <button
                            type="button"
                            className="catalogue-artist-search-clear"
                            onClick={() => setAlbumSearch("")}
                            aria-label="Clear album search"
                          >
                            ×
                          </button>
                        )}
                      </label>
                      {!albumSearch.trim() && filteredAlbums.length > 12 && (
                        <button
                          type="button"
                          className="discover-show-all-btn"
                          onClick={() => setShowAllAlbums((value) => !value)}
                        >
                          {showAllAlbums ? "SHOW LESS" : `SHOW ALL (${filteredAlbums.length})`}
                        </button>
                      )}
                      <span className="discover-total">
                        {albumSearch.trim()
                          ? `${filteredAlbums.length} / ${uniqueAlbums.length} ALBUMS`
                          : `${uniqueAlbums.length} ALBUMS`}
                      </span>
                    </div>
                  </div>
                  {tracks.length === 0 ? (
                    <div className="discover-empty">
                      <span>✳</span>
                      <strong>Your listening room is waiting.</strong>
                      <p>Import a music folder or search Spotify, YouTube Music, and SoundCloud.</p>
                      <button onClick={() => folderInputRef.current?.click()}>CHOOSE MUSIC FOLDER ↗</button>
                    </div>
                  ) : visibleAlbums.length === 0 ? (
                    <p className="catalogue-empty-note">No albums match “{albumSearch.trim()}”.</p>
                  ) : (
                    <div className="discover-album-grid">
                      {visibleAlbums.map((album) => (
                        <button
                          className="discover-album-card"
                          key={`${normaliseCollectionName(album.artist)}-${normaliseCollectionName(album.album)}`}
                          onClick={() => openCollection("album", album.album, album.artist)}
                        >
                          <div
                            className="discover-album-image"
                            style={{ backgroundImage: album.artwork ? `url(${album.artwork})` : undefined }}
                          >
                            <span>↗</span>
                          </div>
                          <strong>{album.album}</strong>
                          <small>{album.artist}</small>
                        </button>
                      ))}
                    </div>
                  )}
                </section>

                <section className="catalogue-artists">
                  <div className="discover-section-head compact catalogue-artists-head">
                    <div>
                      <p className="eyebrow">{artistSearch.trim() || showAllArtists ? "ALL ARTISTS" : "MOST PLAYED ARTISTS"}</p>
                      <h2>{artistSearch.trim() || showAllArtists ? "Artists" : "Top Artists"}</h2>
                    </div>
                    <div className="catalogue-artist-controls">
                      <label className="catalogue-artist-search">
                        <Icon name="search" size={14} />
                        <input
                          type="search"
                          value={artistSearch}
                          onChange={(event) => setArtistSearch(event.target.value)}
                          placeholder="Search artists…"
                          aria-label="Search artists"
                        />
                        {artistSearch && (
                          <button
                            type="button"
                            className="catalogue-artist-search-clear"
                            onClick={() => setArtistSearch("")}
                            aria-label="Clear artist search"
                          >
                            ×
                          </button>
                        )}
                      </label>
                      {!artistSearch.trim() && filteredArtists.length > 18 && (
                        <button
                          type="button"
                          className="discover-show-all-btn"
                          onClick={() => setShowAllArtists((value) => !value)}
                        >
                          {showAllArtists ? "TOP ARTISTS" : `SHOW ALL (${filteredArtists.length})`}
                        </button>
                      )}
                      <span className="discover-total">
                        {artistSearch.trim()
                          ? `${filteredArtists.length} / ${uniqueArtists.length} ARTISTS`
                          : `${uniqueArtists.length} ARTISTS`}
                      </span>
                    </div>
                  </div>
                  {visibleArtists.length === 0 ? (
                    <p className="catalogue-empty-note">No artists match “{artistSearch.trim()}”.</p>
                  ) : (
                    <div className="catalogue-artist-list">
                      {visibleArtists.map((artist) => {
                        const norm = normaliseCollectionName(artist);
                        const stats = artistStats.get(norm);
                        const count = stats?.trackCount ?? 0;
                        const albumCount = stats?.albums.size ?? 0;
                        return (
                          <button
                            key={norm}
                            className="catalogue-artist-chip"
                            onClick={() => openCollection("artist", artist)}
                          >
                            <ArtistPortrait
                              artist={artist}
                              geniusToken={geniusToken}
                              allowExternalLookups={externalMetadataEnabled}
                            />
                            <span className="catalogue-artist-card-info">
                              <strong>{artist}</strong>
                              <small>
                                {count} {count === 1 ? "TRACK" : "TRACKS"} <i>·</i> {albumCount}{" "}
                                {albumCount === 1 ? "ALBUM" : "ALBUMS"}
                              </small>
                            </span>
                            <b>↗</b>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </section>

                {tracks.length > 0 && (
                  <section className="discover-library-list">
                    <div className="discover-section-head compact">
                      <div>
                        <p className="eyebrow">YOUR LIBRARY, READY WHEN YOU ARE</p>
                        <h2>Recently added</h2>
                      </div>
                      <span className="discover-total">{libraryTrackCount} TRACKS</span>
                    </div>
                    <div className="track-list">
                      {recentlyAddedTracks.map(({ track, index }) => (
                        <TrackRow
                          key={`${track.id}-${index}`}
                          track={track}
                          index={index}
                          isCurrent={currentTrack === index}
                          isPlayingHere={currentTrack === index && isPlaying}
                          onSelect={handleRowSelect}
                          onContextMenu={handleStableTrackMenu}
                        />
                      ))}
                    </div>
                  </section>
                )}
                  </div>
                )}
                </div>

                {discoverLayout.showRightRail && (
                <aside className="discover-right-rail">
                  <div className="discover-rail-card">
                    <div className="discover-rail-head">
                      <strong>Recently Played</strong>
                      <button type="button" onClick={() => setLibraryView("recent")}>
                        See all
                      </button>
                    </div>
                    <div className="discover-rail-list">
                      {(recentQuickTracks.length > 0 ? recentQuickTracks : recentlyAddedTracks).slice(0, 7).map(({ track, index }) => (
                        <button
                          key={`rail-${track.id}-${index}`}
                          type="button"
                          className={`discover-rail-row${currentTrack === index ? " is-current" : ""}`}
                          onClick={() => selectTrack(index)}
                          onContextMenu={(event) => handleStableTrackMenu(event, index)}
                        >
                          <div
                            className="discover-rail-art"
                            style={{ backgroundImage: track.artwork ? `url(${track.artwork})` : undefined }}
                          >
                            {!track.artwork && "♫"}
                          </div>
                          <div className="discover-rail-copy">
                            <strong>{track.title}</strong>
                            <small>{track.artist}</small>
                          </div>
                          <span className="discover-rail-time">{track.time}</span>
                        </button>
                      ))}
                      {tracks.length === 0 && (
                        <p className="discover-rail-empty">Import songs to see recent tracks here.</p>
                      )}
                    </div>
                  </div>

                  {(activeTrack || tracks[0]) && (
                    <div className="discover-rail-card discover-rail-spotlight">
                      <span className="eyebrow">
                        {activeTrack ? `NOW PLAYING · ${playbackContext.toUpperCase()}` : "FEATURED"}
                      </span>
                      <div
                        className="discover-rail-spotlight-art"
                        style={{
                          backgroundImage: (activeTrack || tracks[0])?.artwork
                            ? `url(${(activeTrack || tracks[0])?.artwork})`
                            : undefined,
                        }}
                      >
                        {!(activeTrack || tracks[0])?.artwork && <span className="discover-now-art-fallback">✳</span>}
                      </div>
                      <strong>{(activeTrack || tracks[0])?.title}</strong>
                      <small>{(activeTrack || tracks[0])?.artist}</small>
                    </div>
                  )}
                </aside>
                )}
              </div>
            )}

            {!browseSelection && libraryView === "search" && (
              <Suspense fallback={null}>
              <SearchHubView
                active={playerMode === "library" && libraryView === "search" && !browseSelection}
                localTracks={tracks}
                uniqueArtists={uniqueArtists}
                artistStats={artistStats}
                geniusToken={geniusToken}
                spotifyConnected={Boolean(spotifySession)}
                youtubeApiKey={youtubeApiKey}
                dspEffects={buildDspPayload()}
                insetRightPx={isEffectsOpen || isQueueOpen ? 410 : 0}
                saveSearchHistory={saveSearchHistory}
                onOpenArtist={(artist) => openCollection("artist", artist)}
                onPlayExternalTrack={(track) => {
                  const idx = upsertExternalTracks([track], { preview: true });
                  if (idx >= 0) selectTrack(idx);
                }}
                onPlayExternalCollection={(items, startIndex, shuffle) =>
                  playExternalCollection(items, startIndex, shuffle, true)
                }
                onAddExternalTrackToLibrary={(track) => {
                  upsertExternalTracks([track], { preview: false });
                }}
                onSaveExternalTracks={(items) => {
                  upsertExternalTracks(items, { preview: false });
                }}
                onQueueExternalTrack={(track) => {
                  const idx = upsertExternalTracks([track], { preview: true });
                  if (idx >= 0) addTrackToQueue(idx, false);
                }}
                onContextMenu={handleStableTrackMenu}
                onContextMenuExternalTrack={openExternalTrackMenu}
                onPlayLocalIndex={(index) => selectTrack(index)}
                onOpenSettings={() => {
                  setBrowseSelection(null);
                  setPlayerMode("settings");
                }}
              />
              </Suspense>
            )}

            {!browseSelection && libraryView !== "discover" && libraryView !== "search" && (
              <Suspense fallback={null}>
              <CollectionView
                libraryView={libraryView}
                tracks={tracks}
                tracksByKey={tracksByKey}
                likedTrackKeySet={likedTrackKeySet}
                platformLikedTrackKeySet={platformLikedTrackKeySet}
                recentTrackKeys={recentTrackKeys}
                listeningHistory={listeningHistory}
                onClearHistory={() => setListeningHistory([])}
                onRemoveHistoryEntry={(key) =>
                  setListeningHistory((current) => current.filter((item) => item.key !== key))
                }
                onOpenSearch={() => setLibraryView("search")}
                savedPlaylists={savedPlaylists}
                selectedPlaylistName={selectedPlaylistName}
                onSelectPlaylistName={setSelectedPlaylistName}
                librarySearch={librarySearch}
                onLibrarySearchChange={setLibrarySearch}
                librarySort={librarySort}
                onLibrarySortChange={setLibrarySort}
                librarySortDirection={librarySortDirection}
                onToggleLibrarySortDirection={() =>
                  setLibrarySortDirection((value) => (value === "asc" ? "desc" : "asc"))
                }
                libraryFilter={libraryFilter}
                onLibraryFilterChange={setLibraryFilter}
                onClearLibraryTools={() => {
                  setLibrarySearch("");
                  setLibraryFilter("all");
                  setLibrarySort("title");
                  setLibrarySortDirection("asc");
                }}
                selectedLibraryKeys={selectedLibraryKeys}
                onSelectedLibraryKeysChange={setSelectedLibraryKeys}
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                onPlayTrack={handleRowSelect}
                onOpenTrackMenu={handleStableTrackMenu}
                onAddSelectionToQueue={addLibrarySelectionToQueue}
                onToggleSelectionFavourite={toggleLibrarySelectionFavourite}
                onAddSelectionToPlaylist={addLibrarySelectionToPlaylist}
                onCreatePlaylist={createPlaylist}
                onImportPlaylist={() => promptImportPlaylist()}
                onImportSpotifyFile={() => spotifyFileInputRef.current?.click()}
                onImportSoundCloudLibrary={() => handleImportSoundCloudLibrary()}
                onImportYouTubeLibrary={() => handleImportYouTubeLibrary()}
                onRefreshPlaylist={refreshPlaylist}
                onRenamePlaylist={renamePlaylist}
                onDeletePlaylist={deletePlaylist}
                onRemoveFromPlaylist={removeFromPlaylist}
                onReorderPlaylistTrack={reorderPlaylistTrack}
                onUpdatePlaylistCover={updatePlaylistCover}
                onPlayCollection={playCollection}
                onRemoveSelectionFromLibrary={removeSelectionFromLibrary}
                onImportMusicClick={() => folderInputRef.current?.click()}
              />
              </Suspense>
            )}

            {browseSelection && (
              <section className="catalogue-detail">
                <button className="catalogue-back" onClick={() => setBrowseSelection(null)}>
                  ← BACK TO YOUR LIBRARY
                </button>
                {browseSelection.kind === "artist" ? (
                  <div className="artist-profile-hero">
                    <div className="artist-profile-photo">
                      <ArtistPortrait
                        artist={browseSelection.value}
                        geniusToken={geniusToken}
                        allowExternalLookups={externalMetadataEnabled}
                      />
                    </div>
                    <div className="artist-profile-copy">
                      <p className="eyebrow">ARTIST</p>
                      <h1>{browseSelection.value}</h1>
                      <p className="artist-profile-stats">
                        {selectedArtistTracks.length} {selectedArtistTracks.length === 1 ? "song" : "songs"}{" "}
                        <span>·</span> {artistAlbums.length} {artistAlbums.length === 1 ? "album" : "albums"}
                      </p>
                      {selectedArtistTracks.length > 0 && (
                        <div className="catalogue-hero-actions">
                          <button
                            type="button"
                            className="collection-primary"
                            onClick={() =>
                              playCollection(
                                selectedArtistTracks.map((entry) => entry.index),
                                false,
                              )
                            }
                          >
                            ▶ Play
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              playCollection(
                                selectedArtistTracks.map((entry) => entry.index),
                                true,
                              )
                            }
                          >
                            Shuffle
                          </button>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  (() => {
                    const albumArtwork = selectedAlbumTracks.find((entry) => entry.track.artwork)?.track.artwork;
                    return (
                      <div className="catalogue-heading catalogue-album-hero">
                        <div
                          className="catalogue-album-hero-art"
                          style={{ backgroundImage: albumArtwork ? `url(${albumArtwork})` : undefined }}
                        >
                          {!albumArtwork && <span>✳</span>}
                        </div>
                        <div className="catalogue-album-hero-copy">
                          <p className="eyebrow">ALBUM</p>
                          <h2>{browseSelection.value}</h2>
                          <div className="catalogue-album-hero-meta">
                            {browseSelection.artist && (
                              <button
                                type="button"
                                className="catalogue-album-artist-link"
                                onClick={() => openCollection("artist", browseSelection.artist!)}
                              >
                                {browseSelection.artist}
                              </button>
                            )}
                            <span>
                              {selectedAlbumTracks.length} {selectedAlbumTracks.length === 1 ? "song" : "songs"}
                            </span>
                          </div>
                          {selectedAlbumTracks.length > 0 && (
                            <div className="catalogue-hero-actions">
                              <button
                                type="button"
                                className="collection-primary"
                                onClick={() =>
                                  playCollection(
                                    selectedAlbumTracks.map((entry) => entry.index),
                                    false,
                                  )
                                }
                              >
                                ▶ Play
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  playCollection(
                                    selectedAlbumTracks.map((entry) => entry.index),
                                    true,
                                  )
                                }
                              >
                                Shuffle
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })()
                )}
                {browseSelection.kind === "artist" && (
                  <>
                    <ArtistBiography
                      artist={browseSelection.value}
                      geniusToken={geniusToken}
                      allowExternalLookups={externalMetadataEnabled}
                    />
                    <ArtistDiscographySection
                      artist={browseSelection.value}
                      localTracks={tracks}
                      artistTracks={selectedArtistTracks}
                      artistAlbums={artistAlbums}
                      savedPlaylists={savedPlaylists}
                      tracksByKey={tracksByKey}
                      currentTrack={currentTrack}
                      isPlaying={isPlaying}
                      spotifyConnected={Boolean(spotifySession)}
                      youtubeApiKey={youtubeApiKey}
                      onSelectLocalRow={handleRowSelect}
                      onContextMenu={handleStableTrackMenu}
                      onOpenAlbum={(album, artistName) => openCollection("album", album, artistName)}
                      onOpenPlaylist={(playlistName) => {
                        setBrowseSelection(null);
                        setLibraryView("playlists");
                        setSelectedPlaylistName(playlistName);
                      }}
                      onPlayExternalCollection={(items, startIndex, shuffle) =>
                        playExternalCollection(items, startIndex, shuffle, true)
                      }
                      onAddExternalTrackToLibrary={(track) => {
                        upsertExternalTracks([track], { preview: false });
                      }}
                      onSaveExternalTracks={(items) => {
                        upsertExternalTracks(items, { preview: false });
                      }}
                      onQueueExternalTrack={(track) => {
                        const idx = upsertExternalTracks([track], { preview: true });
                        if (idx >= 0) addTrackToQueue(idx, false);
                      }}
                      onContextMenuExternalTrack={openExternalTrackMenu}
                      onOpenSettings={() => {
                        setBrowseSelection(null);
                        setPlayerMode("settings");
                      }}
                    />
                  </>
                )}
                {browseSelection.kind === "album" && (
                  <div className="track-list">
                    {selectedAlbumTracks.map(({ track, index }, albumPosition) => (
                      <TrackRow
                        key={`${track.id}-${index}`}
                        track={track}
                        index={index}
                        displayNumber={String(albumPosition + 1).padStart(2, "0")}
                        isCurrent={currentTrack === index}
                        isPlayingHere={currentTrack === index && isPlaying}
                        onSelect={handleRowSelect}
                        onContextMenu={handleStableTrackMenu}
                      />
                    ))}
                  </div>
                )}
              </section>
            )}
          </section>
        </>
      ) : (
        <section
          className="mode-stage"
          style={{ display: "flex", flexDirection: "column", height: "100dvh", minHeight: 0, overflow: "hidden" }}
        >
          <div className="mode-topline">
            <div className="mode-topline-left">
              <button
                className="mode-back-button"
                onClick={() => {
                  setBrowseSelection(null);
                  setPlayerMode("library");
                }}
                aria-label="Back"
                title="Back to Library"
              >
                <Icon name="back" size={15} /> <span>Back</span>
              </button>
              <div className="mode-kicker">
                {(spaceName.trim() || "YOUR SPACE").toUpperCase()} /{" "}
                {playerMode === "settings"
                  ? "SETTINGS"
                  : playerMode === "reactions"
                    ? "D2RJAY REACTION STUDIO"
                    : "LISTENING MODES"}
              </div>
            </div>
            {playerMode !== "settings" && playerMode !== "reactions" && (
              <div className="mode-switcher" aria-label="Choose player mode">
                <button
                  className={playerMode === "coverflow" ? "active" : ""}
                  aria-pressed={playerMode === "coverflow"}
                  onClick={() => setPlayerMode("coverflow")}
                >
                  <Icon name="coverflow" size={15} /> Cover Flow
                </button>
                <button
                  className={playerMode === "lyrics" ? "active" : ""}
                  aria-pressed={playerMode === "lyrics"}
                  onClick={() => setPlayerMode("lyrics")}
                >
                  <Icon name="lyrics" size={15} /> Lyrics
                </button>
                <button
                  className={playerMode === "visualizer" ? "active" : ""}
                  aria-pressed={playerMode === "visualizer"}
                  onClick={() => setPlayerMode("visualizer")}
                >
                  <Icon name="visualizer" size={15} /> Visualizer
                </button>
              </div>
            )}
          </div>

          <div
            ref={modeContentRef}
            className={`mode-content${playerMode === "visualizer" ? " visualizer-mode-content" : ""}`}
            style={{
              flex: "1 1 auto",
              minHeight: 0,
              overflowY: playerMode === "visualizer" ? "hidden" : "auto",
              overflowX: "hidden",
              overscrollBehavior: "contain",
            }}
          >
            {playerMode === "reactions" && reactionStudioUnlocked && (
              <Suspense fallback={null}>
              <ReactionQueueView
                activeTrackId={activeTrack?.id}
                activeTrackExternalUrl={activeTrack?.externalUrl || activeTrack?.url}
                isPlaying={isPlaying}
                onTogglePlayback={togglePlayback}
                onAttachYouTubeSlot={attachYouTubeSlot}
                onLockStudio={() => {
                  attachYouTubeSlot(null);
                  setReactionStudioUnlocked(false);
                  setPlayerMode("library");
                }}
                onPlayExternalUrl={(rawUrl, itemTitle, itemArtist) => {
                  const parsed = parseExternalTrackUrl(rawUrl);
                  if (parsed) {
                    const extTrack: Track = {
                      id: `${parsed.source}:${parsed.id}`,
                      source: parsed.source,
                      externalId: parsed.id,
                      externalUrl: parsed.url,
                      uri: parsed.source === "spotify" ? `spotify:track:${parsed.id}` : undefined,
                      title:
                        itemTitle && !/^https?:\/\//i.test(itemTitle)
                          ? itemTitle
                          : `${parsed.source.toUpperCase()} Reaction Track`,
                      artist: itemArtist ? `Submitted by ${itemArtist}` : "Discord #reactions",
                      durationSec: 0,
                      time: "0:00",
                      fileName: `${parsed.id}.${parsed.source}`,
                      url: parsed.url,
                      tagsRead: true,
                    };
                    const idx = upsertExternalTracks([extTrack], { preview: true });
                    if (idx >= 0) selectTrack(idx);
                    return;
                  }
                  void resolveDiscordAttachmentBlobUrl(rawUrl)
                    .catch(() => rawUrl)
                    .then((playableUrl) => {
                      const directTrack: Track = {
                        id: `reaction:${rawUrl}`,
                        source: "local",
                        title: itemTitle || rawUrl.split("/").pop()?.split("?")[0] || "Discord Audio",
                        artist: itemArtist ? `Submitted by ${itemArtist}` : "Discord #reactions",
                        durationSec: 0,
                        time: "0:00",
                        fileName: rawUrl.split("/").pop()?.split("?")[0] || "reaction.mp3",
                        url: playableUrl,
                        tagsRead: true,
                      };
                      const idx = upsertExternalTracks([directTrack], { preview: true });
                      if (idx >= 0) selectTrack(idx);
                    });
                }}
              />
              </Suspense>
            )}

            {playerMode === "settings" && (
              <Suspense fallback={null}>
              <SettingsView
                startupView={startupView}
                onStartupViewChange={setStartupView}
                seekStepSeconds={seekStepSeconds}
                onSeekStepSecondsChange={setSeekStepSeconds}
                showCoverflowClock={showCoverflowClock}
                onShowCoverflowClockChange={setShowCoverflowClock}
                reducedMotion={reducedMotion}
                onReducedMotionChange={setReducedMotion}
                accentTheme={accentTheme}
                onAccentThemeChange={(theme) => {
                  setAccentTheme(theme);
                  const accentMap: Record<string, string> = {
                    amethyst: "#a78bfa",
                    crimson: "#fb7185",
                    cyan: "#38bdf8",
                    emerald: "#34d399",
                    gold: "#fbbf24",
                    silver: "#f4f4f8",
                  };
                  if (theme !== "adaptive" && accentMap[theme]) {
                    setThemeTokens((prev) => ({ ...prev, accent: accentMap[theme] }));
                    setCustomAccentColor(accentMap[theme]);
                  }
                }}
                customAccentColor={customAccentColor}
                onCustomAccentColorChange={(hex) => {
                  setCustomAccentColor(hex);
                  setAccentTheme("custom");
                  setThemeTokens((prev) => ({ ...prev, accent: hex }));
                }}
                glassIntensity={glassIntensity}
                onGlassIntensityChange={setGlassIntensity}
                spaceName={spaceName}
                onSpaceNameChange={setSpaceName}
                compactRows={compactRows}
                onCompactRowsChange={setCompactRows}
                showSplash={showSplash}
                onShowSplashChange={setShowSplash}
                fontFamily={fontFamily}
                onFontFamilyChange={setFontFamily}
                customFontName={customFont?.name ?? null}
                onImportCustomFont={(name, dataUrl) => {
                  setCustomFont({ name, dataUrl });
                  setFontFamily("custom");
                }}
                onClearCustomFont={() => {
                  setCustomFont(null);
                  if (fontFamily === "custom") setFontFamily("modern");
                }}
                onOpenWelcomeSetup={() => setShowWelcomeSetup(true)}
                grayscaleMode={grayscaleMode}
                onGrayscaleModeChange={setGrayscaleMode}
                uiSkin={uiSkin}
                onUiSkinChange={setUiSkin}
                playerBarStyle={playerBarStyle}
                onPlayerBarStyleChange={setPlayerBarStyle}
                cornerRadius={cornerRadius}
                onCornerRadiusChange={setCornerRadius}
                artworkGlowEnabled={artworkGlowEnabled}
                onArtworkGlowEnabledChange={setArtworkGlowEnabled}
                themeTokens={themeTokens}
                customThemePresets={customThemePresets}
                onThemeTokensChange={(next) => {
                  setThemeTokens(next);
                  setCustomAccentColor(next.accent);
                  if (accentTheme === "adaptive") setAccentTheme("custom");
                }}
                onApplyThemePreset={(presetId) => {
                  const found = [...THEME_PRESETS, ...customThemePresets].find((p) => p.id === presetId);
                  if (!found) return;
                  setThemeTokens({ ...found.tokens });
                  setCustomAccentColor(found.tokens.accent);
                  setCustomSurfaceColor(found.tokens.glow);
                  setAccentTheme("custom");
                }}
                onSaveCustomThemePreset={(name) => {
                  const cleanName = name.trim() || `Custom ${customThemePresets.length + 1}`;
                  const preset: ThemePreset = {
                    id: `custom-${Date.now()}`,
                    name: cleanName,
                    subtitle: "Your preset",
                    tokens: { ...themeTokens },
                  };
                  setCustomThemePresets((prev) => {
                    const idx = prev.findIndex((p) => p.name.toLowerCase() === cleanName.toLowerCase());
                    if (idx >= 0) {
                      const next = [...prev];
                      next[idx] = { ...preset, id: prev[idx].id };
                      return next;
                    }
                    return [...prev, preset];
                  });
                }}
                onDeleteCustomThemePreset={(presetId) => {
                  setCustomThemePresets((prev) => prev.filter((p) => p.id !== presetId));
                }}
                discoverLayout={discoverLayout}
                onDiscoverLayoutChange={setDiscoverLayout}
                discoverWidgets={discoverWidgets}
                onDiscoverWidgetsChange={setDiscoverWidgets}
                squareCovers={squareCovers}
                onSquareCoversChange={setSquareCovers}
                crossfadeSeconds={crossfadeSeconds}
                onCrossfadeSecondsChange={setCrossfadeSeconds}
                crossfadeSkipAlbum={crossfadeSkipAlbum}
                onCrossfadeSkipAlbumChange={setCrossfadeSkipAlbum}
                audioPreset={audioPreset}
                preservePitch={preservePitch}
                onApplyAudioPreset={applyAudioPreset}
                onTogglePreservePitch={togglePreservePitch}
                equalizerEnabled={equalizerEnabled}
                onToggleEqualizer={() => setEqualizerEnabled((value) => !value)}
                equalizerPreset={equalizerPreset}
                equalizerGains={equalizerGains}
                onApplyEqualizerPreset={applyEqualizerPreset}
                onSetEqualizerBand={setEqualizerBand}
                tracksCount={libraryTrackCount}
                localTracksCount={tracks.filter((t) => t.source === "local").length}
                playlistsCount={savedPlaylists.length}
                coverflowBackground={coverflowBackground}
                onChooseCoverflowBackground={() => coverflowBackgroundInputRef.current?.click()}
                onClearCoverflowBackground={clearCoverflowBackground}
                onImportMusicClick={() => folderInputRef.current?.click()}
                onRescanLocalTags={rescanLocalTags}
                onFindMissingCovers={findMissingLocalCovers}
                geniusToken={geniusToken}
                onSaveGeniusToken={saveGeniusToken}
                spotifyClientId={spotifyClientId}
                spotifySession={spotifySession}
                spotifyPlaybackMode={spotifyPlaybackMode}
                onSpotifyPlaybackModeChange={setSpotifyPlaybackMode}
                onSaveSpotifyClientId={(id) => {
                  setSpotifyClientId(id);
                  saveSpotifyClientId(id);
                }}
                onConnectSpotify={handleConnectSpotify}
                onDisconnectSpotify={handleDisconnectSpotify}
                onImportSpotifyLiked={handleImportSpotifyLiked}
                onImportSpotifyPlaylists={handleImportSpotifyPlaylists}
                onImportSoundCloudLibrary={handleImportSoundCloudLibrary}
                onImportYouTubeLibrary={handleImportYouTubeLibrary}
                youtubeApiKey={youtubeApiKey}
                onSaveYouTubeApiKey={(key) => {
                  setYoutubeApiKey(key);
                  saveYouTubeApiKey(key);
                }}
                onOpenSearch={() => {
                  setBrowseSelection(null);
                  setPlayerMode("library");
                  setLibraryView("search");
                }}
                onOpenImportPlaylist={() => {
                  setBrowseSelection(null);
                  setPlayerMode("library");
                  setLibraryView("playlists");
                  promptImportPlaylist();
                }}
                onImportSpotifyFile={() => spotifyFileInputRef.current?.click()}
                onClearRecentListening={() => setListeningHistory([])}
                privateSession={privateSession}
                onPrivateSessionChange={setPrivateSession}
                saveSearchHistory={saveSearchHistory}
                onSaveSearchHistoryChange={setSaveSearchHistory}
                externalMetadataEnabled={externalMetadataEnabled}
                onExternalMetadataEnabledChange={setExternalMetadataEnabled}
                discordSettings={discordSettings}
                discordStatus={discordStatus}
                onDiscordSettingsChange={(patch) =>
                  setDiscordSettings((prev) => ({ ...prev, ...patch }))
                }
                onTestDiscord={testDiscordPresence}
                obsSettings={obsSettings}
                obsStatus={obsStatus}
                onObsSettingsChange={(patch) =>
                  setObsSettings((prev) => ({ ...prev, ...patch }))
                }
                onClearStreamingTracks={() => {
                  setModal({
                    kind: "confirm",
                    eyebrow: "LIBRARY CLEANUP",
                    title: "Remove all saved streaming songs?",
                    message:
                      "Removes saved SoundCloud, Spotify, and YouTube tracks from your library. Your local files stay untouched.",
                    confirmLabel: "Remove streams",
                    danger: true,
                    onConfirm: () => {
                      const localOnly = tracksRef.current.filter((t) => t.source === "local");
                      tracksRef.current = localOnly;
                      setTracks(localOnly);
                      saveStreamingTracks(localOnly);
                      const active = currentTrackRef.current !== null ? tracks[currentTrackRef.current] : null;
                      if (active && active.source !== "local") {
                        pauseAllExternalPlayers();
                        dspControllerRef.current?.stop();
                        setIsPlaying(false);
                        setCurrentTrack(null);
                      }
                      setEditableQueue(null);
                      setQueue(EMPTY_QUEUE);
                    },
                  });
                }}
                onResetAllSettings={() => {
                  setModal({
                    kind: "confirm",
                    eyebrow: "RESET PREFERENCES",
                    title: "Restore default settings?",
                    message: "Resets Audio Effects, 10-Band EQ, Crossfade, Startup View, and visual preferences.",
                    confirmLabel: "Reset defaults",
                    onConfirm: () => {
                      setStartupView("discover");
                      setSeekStepSeconds(5);
                      setShowCoverflowClock(true);
                      setReducedMotion(false);
                      setAccentTheme("silver");
                      setGlassIntensity("balanced");
                      setSpaceName("Your space");
                      setCompactRows(false);
                      setShowSplash(true);
                      setFontFamily("modern");
                      setCustomFont(null);
                      setSurfaceTheme("obsidian");
                      setCustomAccentColor("#ffffff");
                      setCustomSurfaceColor("#ffffff");
                      setGrayscaleMode(false);
                      setSquareCovers(false);
                      setPrivateSession(false);
                      setSaveSearchHistory(true);
                      setExternalMetadataEnabled(true);
                      setDiscordSettings((prev) => ({
                        ...DEFAULT_DISCORD_SETTINGS,
                        clientId: prev.clientId,
                      }));
                      setCrossfadeSeconds(0);
                      setCrossfadeSkipAlbum(true);
                      setEqualizerEnabled(true);
                      applyEqualizerPreset("Flat");
                      applyAudioPreset("Original");
                    },
                  });
                }}
              />
              </Suspense>
            )}

            {playerMode === "coverflow" && (
              <Suspense fallback={null}>
              <CoverFlowView
                tracks={tracks}
                activeTrack={activeTrack}
                shownTrack={shownTrack}
                resolvedArtist={shownTrack ? resolveTrackArtists(shownTrack, knownArtists)[0] : undefined}
                currentTrack={currentTrack}
                isPlaying={isPlaying}
                isShuffle={isShuffle}
                isFastQueueSwitch={isFastQueueSwitch}
                showClock={showCoverflowClock}
                allowExternalLookups={externalMetadataEnabled}
                geniusToken={geniusToken}
                coverflowBackground={coverflowBackground}
                coverflowBackgroundIsVideo={coverflowBackgroundIsVideo}
                coverflowBackgroundInputRef={coverflowBackgroundInputRef}
                coverflowOrder={coverflowOrder}
                coverflowTrackIndex={coverflowTrackIndex}
                playbackContext={playbackContext}
                onBackgroundChange={handleCoverflowBackgroundChange}
                onClearBackground={clearCoverflowBackground}
                onSelectCoverflowTrack={selectCoverflowTrack}
                onPreviousTrack={previousTrack}
                onNextTrack={nextTrack}
                onOpenCollection={openCollection}
                onOpenTrackMenu={handleStableTrackMenu}
              />
              </Suspense>
            )}

            {playerMode === "lyrics" && (
              <div
                className="lyrics-panel lyrics-split-panel"
                onContextMenu={(event) => {
                  if (currentTrack !== null) openTrackMenu(event, currentTrack);
                }}
              >
                {activeTrack?.artwork && (
                  <div
                    className="lyrics-artwork-backdrop"
                    style={{ backgroundImage: `url("${activeTrack.artwork}")` }}
                    aria-hidden="true"
                  />
                )}
                <div className="lyrics-atmosphere" />

                <div className="lyrics-left-col">
                  <div className="lyrics-artwork-wrap">
                    {activeTrack?.artwork ? (
                      <img className="lyrics-artwork" src={activeTrack.artwork} alt="" />
                    ) : (
                      <div className="lyrics-artwork lyrics-artwork-empty">✳</div>
                    )}
                  </div>
                  <div className="lyrics-split-meta">
                    <div className="lyrics-split-title-row">
                      <div>
                        <h2>{activeTrack?.title ?? "A quieter kind of listening."}</h2>
                        <p>{activeTrack?.artist ?? "Choose a track to begin."}</p>
                        {activeTrack?.album && (
                          <span className="lyrics-album-sub">{activeTrack.album}</span>
                        )}
                      </div>
                      {activeTrack && (
                        <button
                          type="button"
                          className={`lyrics-like-btn${isActiveLiked ? " is-liked" : ""}`}
                          onClick={() => {
                            const k = trackKey(activeTrack);
                            setLikedTrackKeys((current) =>
                              current.includes(k) ? current.filter((item) => item !== k) : [...current, k],
                            );
                          }}
                          aria-label={isActiveLiked ? "Unlike song" : "Like song"}
                        >
                          {isActiveLiked ? "♥" : "♡"}
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="lyrics-right-col">
                  <div className="lyrics-stage">
                    {lyricLines.length > 0 ? (
                      <LyricsLines
                        key={activeDeck}
                        lines={lyricLines}
                        audioRef={audioRef}
                        playbackClock={playbackClock}
                        offsetSeconds={activeTrack ? lyricOffsets[trackKey(activeTrack)] || 0 : 0}
                        onSeek={handleSeek}
                      />
                    ) : (
                      <div className="lyrics-empty-state">
                        <span className="lyrics-quote-mark">“</span>
                        <h3>
                          Let the words
                          <br />
                          take the space.
                        </h3>
                        <p>{lyricsStatus}</p>
                        {activeTrack?.lyricsLookup && activeTrack.lyricsLookup !== "searching" && (
                          <button className="lyrics-empty-button" onClick={retryLyrics}>
                            TRY AGAIN <span>↻</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <div className="lyrics-footer" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
                    <span>
                      {activeTrack?.lyricsSource
                        ? `${activeTrack.lyricsSource} · ${activeTrack.lyricsSynced ? "SYNCED LYRICS" : "PLAIN LYRICS"}`
                        : lyricsStatus}
                    </span>
                    {activeTrack?.lyricsSynced && (
                      <div style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                        <span style={{ opacity: 0.7, fontSize: "11px" }}>
                          Sync {(lyricOffsets[trackKey(activeTrack)] || 0) >= 0 ? "+" : ""}
                          {(lyricOffsets[trackKey(activeTrack)] || 0).toFixed(1)}s
                        </span>
                        <button
                          type="button"
                          className="is-subtle"
                          style={{ padding: "2px 8px", fontSize: "11px" }}
                          onClick={() => {
                            const k = trackKey(activeTrack);
                            setLyricOffsets((prev) => ({
                              ...prev,
                              [k]: Math.round(((prev[k] || 0) - 0.5) * 10) / 10,
                            }));
                          }}
                          title="Show lyrics 0.5s later (delay)"
                        >
                          -0.5s
                        </button>
                        <button
                          type="button"
                          className="is-subtle"
                          style={{ padding: "2px 8px", fontSize: "11px" }}
                          onClick={() => {
                            const k = trackKey(activeTrack);
                            setLyricOffsets((prev) => ({
                              ...prev,
                              [k]: Math.round(((prev[k] || 0) + 0.5) * 10) / 10,
                            }));
                          }}
                          title="Show lyrics 0.5s earlier (advance)"
                        >
                          +0.5s
                        </button>
                        {(lyricOffsets[trackKey(activeTrack)] || 0) !== 0 && (
                          <button
                            type="button"
                            className="is-subtle"
                            style={{ padding: "2px 8px", fontSize: "11px" }}
                            onClick={() => {
                              const k = trackKey(activeTrack);
                              setLyricOffsets((prev) => {
                                const next = { ...prev };
                                delete next[k];
                                return next;
                              });
                            }}
                          >
                            Reset
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {playerMode === "visualizer" && (
              <Suspense fallback={<div className="visualizer-loading">Loading visualizer…</div>}>
                <VisualizerStudio
                  analyserRef={audioGraphRef}
                  streamingSpectrumRef={streamingSpectrumRef}
                  artwork={activeTrack?.artwork}
                  title={activeTrack?.title}
                  artist={activeTrack?.artist}
                  isPlaying={isPlaying}
                  isShuffle={isShuffle}
                  repeatMode={repeatMode}
                  onTogglePlayback={togglePlayback}
                  onPreviousTrack={previousTrack}
                  onNextTrack={nextTrack}
                  onToggleShuffle={toggleShuffle}
                  onToggleRepeat={() =>
                    setRepeatMode((mode) => (mode === "off" ? "all" : mode === "all" ? "one" : "off"))
                  }
                  onOpenAudioEffects={openAudioEffects}
                  onContextMenu={(event) => {
                    if (currentTrack !== null) openTrackMenu(event, currentTrack);
                  }}
                />
              </Suspense>
            )}
          </div>
        </section>
      )}

      {trackMenu && tracks[trackMenu.index] && (
        <div
          role="menu"
          onMouseLeave={() => setTrackMenu(null)}
          style={{
            position: "fixed",
            left: trackMenu.x,
            top: trackMenu.y,
            zIndex: 10000,
            width: 220,
            padding: 8,
            borderRadius: 14,
            background: "rgba(24,24,27,.94)",
            border: "1px solid rgba(255,255,255,.13)",
            boxShadow: "0 18px 55px rgba(0,0,0,.48)",
            backdropFilter: "blur(24px)",
            color: "#f5f1eb",
          }}
        >
          <div
            style={{
              padding: "8px 10px 10px",
              fontSize: 11,
              letterSpacing: ".12em",
              opacity: 0.55,
              textTransform: "uppercase",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {tracks[trackMenu.index].title}
          </div>
          {[
            { label: "Play next", disabled: false, action: () => addTrackNext(trackMenu.index) },
            { label: "Add to queue", disabled: false, action: () => addTrackToQueue(trackMenu.index) },
            {
              label: likedTrackKeySet.has(trackKey(tracks[trackMenu.index])) ? "Unlike" : "Like",
              disabled: false,
              action: () => toggleTrackLike(trackMenu.index),
            },
            { label: "Add to playlist", disabled: false, action: () => addTrackToPlaylist(trackMenu.index) },
            { label: "Go to artist", disabled: false, action: () => goToTrackArtist(trackMenu.index) },
            {
              label: "Edit artist(s)",
              disabled: false,
              action: () => {
                const target = tracks[trackMenu.index];
                if (!target) return;
                setTrackMenu(null);
                setModal({
                  kind: "prompt",
                  eyebrow: "TRACK METADATA",
                  title: "Assign artist(s)",
                  message: "Separate multiple artists with commas (e.g. Sofaygo, Pasto Flocco).",
                  initialValue: target.artist,
                  placeholder: "Artist 1, Artist 2",
                  confirmLabel: "Save Artist(s)",
                  onConfirm: (value) => {
                    const nextArtist = value.trim();
                    if (!nextArtist) return;
                    const prevArtistNorm = normaliseCollectionName(target.artist);
                    const prevAlbumNorm = normaliseCollectionName(target.album);
                    patchTrackById(target.id, {
                      artist: nextArtist,
                      ...(prevAlbumNorm && prevAlbumNorm === prevArtistNorm ? { album: undefined } : {}),
                    });
                  },
                });
              },
            },
            {
              label: "View album",
              action: () => viewTrackAlbum(trackMenu.index),
              disabled: !tracks[trackMenu.index].album,
            },
          ].map((item) => (
            <button
              key={item.label}
              role="menuitem"
              disabled={item.disabled}
              onClick={item.action}
              style={{
                display: "block",
                width: "100%",
                textAlign: "left",
                border: 0,
                borderRadius: 8,
                padding: "10px 11px",
                color: "inherit",
                background: "transparent",
                cursor: item.disabled ? "default" : "pointer",
                opacity: item.disabled ? 0.35 : 0.9,
                fontSize: 13,
              }}
              onMouseEnter={(event) => {
                if (!item.disabled) event.currentTarget.style.background = "rgba(255,255,255,.09)";
              }}
              onMouseLeave={(event) => {
                event.currentTarget.style.background = "transparent";
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      <QueueDrawer
        isOpen={isQueueOpen}
        isEditing={isEditingQueue}
        activeTrack={activeTrack}
        currentTrack={currentTrack}
        tracks={tracks}
        playbackQueue={playbackQueue}
        queueScrollTop={queueScrollTop}
        onScrollTopChange={setQueueScrollTop}
        onClose={() => {
          setIsQueueOpen(false);
          setIsEditingQueue(false);
        }}
        onBeginEditing={beginQueueEditing}
        onEndEditing={() => setIsEditingQueue(false)}
        onClearQueue={clearUpcomingQueue}
        onMoveQueuedTrack={moveQueuedTrack}
        onRemoveQueuedTrack={removeQueuedTrack}
        onSelectQueuedTrack={(trackIndex, queuePosition) => {
          setIsFastQueueSwitch(true);
          if (editableQueue !== null) setEditableQueue((items) => (items ?? []).slice(queuePosition + 1));
          selectTrack(trackIndex);
          setIsQueueOpen(false);
        }}
        onOpenTrackMenu={openTrackMenu}
      />

      {isEffectsOpen && (
        <AudioEffectsPanel
          activeTrack={activeTrack}
          isDesktop={isTauriDesktopRuntime()}
          dspWebAudioActive={dspWebAudioActive}
          audioPreset={audioPreset}
          playbackSpeed={playbackSpeed}
          preservePitch={preservePitch}
          reverbAmount={reverbAmount}
          echoAmount={echoAmount}
          bassBoostAmount={bassBoostAmount}
          muffleAmount={muffleAmount}
          spatial8dAmount={spatial8dAmount}
          crossfadeSeconds={crossfadeSeconds}
          crossfadeSkipAlbum={crossfadeSkipAlbum}
          equalizerEnabled={equalizerEnabled}
          onClose={() => setIsEffectsOpen(false)}
          onApplyPreset={applyAudioPreset}
          onChangeSpeed={changePlaybackSpeed}
          onTogglePreservePitch={togglePreservePitch}
          onChangeReverb={changeReverb}
          onChangeEcho={changeEcho}
          onChangeBassBoost={changeBassBoost}
          onChangeMuffle={changeMuffle}
          onChangeSpatial8d={changeSpatial8d}
          onChangeCrossfadeSeconds={setCrossfadeSeconds}
          onChangeCrossfadeSkipAlbum={setCrossfadeSkipAlbum}
          onOpenEqualizer={() => {
            setIsEffectsOpen(false);
            setBrowseSelection(null);
            setPlayerMode("settings");
            window.setTimeout(() => {
              window.dispatchEvent(
                new CustomEvent("untitled-open-settings-tab", {
                  detail: { tab: "playback", scrollId: "settings-equalizer" },
                }),
              );
            }, 40);
          }}
        />
      )}

      <footer className="player-bar">
        <div className="now-playing">
          <div
            className="mini-art"
            style={{
              backgroundImage: activeTrack?.artwork ? `url(${activeTrack.artwork})` : undefined,
              backgroundSize: "cover",
              backgroundPosition: "center",
            }}
          />
          <div>
            <p className="now-title">{activeTrack?.title || "Nothing playing"}</p>
            {activeTrack ? (
              <div className="now-playing-sub">
                <span
                  className={`now-source-badge is-${activeTrack.source}`}
                  title={`Playing from ${sourceLabel(activeTrack.source)}`}
                  aria-label={sourceLabel(activeTrack.source)}
                >
                  <SourceLogo source={activeTrack.source} size={11} />
                </span>
                <button
                  type="button"
                  className="now-artist-btn"
                  onClick={() => {
                    const targetArtist = resolveTrackArtists(activeTrack, knownArtists)[0] || activeTrack.artist;
                    openCollection("artist", targetArtist);
                  }}
                  title="View artist page"
                >
                  {resolveTrackArtists(activeTrack, knownArtists)[0] || activeTrack.artist}
                </button>
              </div>
            ) : (
              <p className="now-artist">Choose a track to begin</p>
            )}
          </div>
          <button
            type="button"
            className={`heart-button${isActiveLiked ? " is-liked" : ""}`}
            disabled={currentTrack === null}
            aria-pressed={isActiveLiked}
            title={isActiveLiked ? "Remove from favourites" : "Add to favourites"}
            aria-label={isActiveLiked ? "Remove from favourites" : "Add to favourites"}
            onClick={() => {
              if (currentTrack !== null) toggleTrackLike(currentTrack);
            }}
          >
            {isActiveLiked ? "♥" : "♡"}
          </button>
        </div>

        <div className="player-controls">
          <div className="control-buttons">
            <button
              className={isShuffle ? "is-active" : undefined}
              onClick={toggleShuffle}
              title="Shuffle"
              style={{ color: isShuffle ? "#d4bfff" : undefined }}
            >
              <Icon name="shuffle" size={17} />
            </button>
            <button onClick={previousTrack} title="Previous">
              <Icon name="prev" size={17} />
            </button>
            <button className="main-play" onClick={togglePlayback} title={isPlaying ? "Pause" : "Play"}>
              <Icon name={isPlaying ? "pause" : "play"} size={19} />
            </button>
            <button onClick={nextTrack} title="Next">
              <Icon name="next" size={17} />
            </button>
            <button
              className={repeatMode !== "off" ? "is-active" : undefined}
              onClick={() => setRepeatMode((mode) => (mode === "off" ? "all" : mode === "all" ? "one" : "off"))}
              title={`Repeat: ${repeatMode}`}
              style={{ color: repeatMode !== "off" ? "var(--app-accent, #d4bfff)" : undefined }}
            >
              <Icon name="repeat" size={17} />
              {repeatMode === "one" ? <span className="repeat-one-mark">1</span> : null}
            </button>
          </div>
          <div className="progress-row">
            <Elapsed key={activeDeck} audioRef={audioRef} playbackClock={playbackClock} />
            <input
              ref={seekInputRef}
              className="progress-track"
              type="range"
              min="0"
              max={duration || 1}
              defaultValue={0}
              onInput={(event) => handleSeek(Number(event.currentTarget.value))}
              onPointerDown={() => {
                isSeekingRef.current = true;
              }}
              onPointerUp={finishSeeking}
              onPointerCancel={finishSeeking}
              onKeyDown={() => {
                isSeekingRef.current = true;
              }}
              onKeyUp={finishSeeking}
              onBlur={finishSeeking}
            />
            <span>{formatTime(duration)}</span>
          </div>
        </div>

        <div className="player-extras">
          <button
            className={`utility-control effects-trigger${isEffectsOpen ? " is-active" : ""}`}
            title="Audio effects"
            aria-label="Audio effects"
            onClick={openAudioEffects}
          >
            <span className="effects-wand-icon" aria-hidden="true">
              ✧
            </span>
          </button>
          <button title="Lyrics" onClick={() => setPlayerMode("lyrics")}>
            <Icon name="lyrics" size={17} />
          </button>
          <button
            className={isQueueOpen ? "queue-button-active" : ""}
            onClick={() => setIsQueueOpen((open) => !open)}
            title="Show playing queue"
            aria-label="Show playing queue"
          >
            <Icon name="queue" size={17} />
          </button>
          <button
            className={`utility-control mute-control${isMuted ? " is-active" : ""}`}
            onClick={toggleMute}
            title={isMuted ? "Unmute" : "Mute"}
            aria-label={isMuted ? "Unmute" : "Mute"}
          >
            <Icon name={isMuted || volume === 0 ? "mute" : volume < 0.45 ? "volume-low" : "volume"} size={18} />
          </button>
          <input
            className="volume-track"
            type="range"
            min="0"
            max="1"
            step="0.01"
            value={isMuted ? 0 : volume}
            style={{ "--vol-pct": `${Math.round((isMuted ? 0 : volume) * 100)}%` } as CSSProperties}
            aria-label="Volume"
            onChange={(event) => handleVolumeChange(Number(event.currentTarget.value))}
          />
          <button
            className={`utility-control fullscreen-control${isFullscreen ? " is-active" : ""}`}
            onClick={toggleFullscreen}
            title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          >
            <Icon name={isFullscreen ? "shrink" : "expand"} size={17} />
          </button>
        </div>
      </footer>

      <ModalDialog modal={modal} onClose={closeModal} />

      {showCreatorPasscodePrompt && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Creator studio access"
          onClick={() => setShowCreatorPasscodePrompt(false)}
        >
          <div className="modal-card" style={{ maxWidth: 380 }} onClick={(e) => e.stopPropagation()}>
            <p className="eyebrow">RESTRICTED ACCESS</p>
            <h2 style={{ margin: "4px 0 8px" }}>Creator Studio</h2>
            <p style={{ fontSize: 13, color: "var(--ui-muted)", marginBottom: 14 }}>
              Enter your studio passcode to open the Discord #reactions queue.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const expected = loadReactionStudioConfig().passcode.trim().toLowerCase() || "d2rjay";
                if (creatorPasscodeInput.trim().toLowerCase() === expected) {
                  setReactionStudioUnlocked(true);
                  setShowCreatorPasscodePrompt(false);
                  setPlayerMode("reactions");
                } else {
                  setCreatorPasscodeError("Incorrect passcode.");
                }
              }}
              style={{ display: "flex", flexDirection: "column", gap: 10 }}
            >
              <input
                type="password"
                autoFocus
                value={creatorPasscodeInput}
                onChange={(e) => {
                  setCreatorPasscodeInput(e.target.value);
                  setCreatorPasscodeError(null);
                }}
                placeholder="Passcode…"
                aria-label="Studio passcode"
              />
              {creatorPasscodeError && (
                <small style={{ color: "#fca5a5" }}>{creatorPasscodeError}</small>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 4 }}>
                <button
                  type="button"
                  className="settings-secondary-button"
                  onClick={() => setShowCreatorPasscodePrompt(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="settings-primary">
                  Unlock
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showWelcomeSetup && (
        <WelcomeModal
          spaceName={spaceName}
          onSpaceNameChange={setSpaceName}
          uiSkin={uiSkin}
          onUiSkinChange={setUiSkin}
          playerBarStyle={playerBarStyle}
          onPlayerBarStyleChange={setPlayerBarStyle}
          cornerRadius={cornerRadius}
          onCornerRadiusChange={setCornerRadius}
          themeTokens={themeTokens}
          onApplyThemePreset={(presetId) => {
            const found = THEME_PRESETS.find((p) => p.id === presetId);
            if (!found) return;
            setThemeTokens({ ...found.tokens });
            setCustomAccentColor(found.tokens.accent);
            setCustomSurfaceColor(found.tokens.glow);
            setAccentTheme("custom");
          }}
          accentTheme={accentTheme}
          onAccentThemeChange={(theme) => {
            setAccentTheme(theme);
            const accentMap: Record<string, string> = {
              amethyst: "#a78bfa",
              crimson: "#fb7185",
              cyan: "#38bdf8",
              emerald: "#34d399",
              gold: "#fbbf24",
              silver: "#f4f4f8",
            };
            if (theme !== "adaptive" && accentMap[theme]) {
              setThemeTokens((prev) => ({ ...prev, accent: accentMap[theme] }));
              setCustomAccentColor(accentMap[theme]);
            }
          }}
          customAccentColor={customAccentColor}
          onCustomAccentColorChange={(hex) => {
            setCustomAccentColor(hex);
            setAccentTheme("custom");
            setThemeTokens((prev) => ({ ...prev, accent: hex }));
          }}
          startupView={startupView}
          onStartupViewChange={setStartupView}
          showSplash={showSplash}
          onShowSplashChange={setShowSplash}
          tracksCount={libraryTrackCount}
          onImportMusicClick={() => folderInputRef.current?.click()}
          onImportSpotifyFile={() => spotifyFileInputRef.current?.click()}
          onOpenImportPlaylist={() => {
            setBrowseSelection(null);
            setPlayerMode("library");
            setLibraryView("playlists");
            promptImportPlaylist();
          }}
          onComplete={(openView) => {
            try {
              localStorage.setItem("untitled-onboarding-done", "true");
            } catch {
              /* ignore */
            }
            setShowWelcomeSetup(false);
            if (openView) {
              setPlayerMode("library");
              setLibraryView(openView);
            }
          }}
        />
      )}
    </main>
  );
}

export default App;
