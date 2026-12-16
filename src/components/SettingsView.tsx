import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { EQUALIZER_FREQUENCIES, EQUALIZER_LABELS, EQ_PRESETS } from "../audio/effectsGraph";
import { isTauriDesktopRuntime, openPlatformAuthWindow } from "../providers/dspWebview";
import { checkForAppUpdate } from "../providers/updater";
import type { DiscordPresenceStatus, DiscordSettings } from "../providers/discord";
import type { ObsOverlaySettings, ObsOverlayStatus, ObsOverlayTheme } from "../providers/obs";
import { getSpotifyRedirectUri } from "../providers/spotify";
import packageJson from "../../package.json";

const APP_VERSION = packageJson.version;
import type { SpotifyPlaybackMode, SpotifySession } from "../providers/spotify";
import type { AudioPreset, LibraryView } from "../types/music";
import { Icon, SourceLogo } from "./Icon";
import { ACCENT_SWATCH_OPTIONS } from "./WelcomeModal";
import type { AccentThemeId } from "./WelcomeModal";
import {
  DEFAULT_DISCOVER_LAYOUT,
  THEME_PRESETS,
  UI_SKINS,
} from "../theme/themeTokens";
import type {
  CornerRadiusStyle,
  DiscoverHeroStyle,
  DiscoverLayoutConfig,
  DiscoverSectionId,
  DiscoverWidgetsConfig,
  PlayerBarStyle,
  ThemeColorTokens,
  ThemePreset,
  UiSkinId,
} from "../theme/themeTokens";

export type SettingsTab = "general" | "appearance" | "playback" | "connections" | "privacy" | "library";

const EFFECT_PRESETS: AudioPreset[] = [
  "Original",
  "Slowed",
  "Slowed + Reverb",
  "Nightcore",
  "Dreamy",
  "Echo",
  "Lo-Fi",
  "8D Club",
];

function SettingSwitch({
  checked,
  disabled,
  label,
  onToggle,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      className={`settings-toggle${checked ? " is-on" : ""}`}
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      style={disabled ? { opacity: 0.4, cursor: "default" } : undefined}
    >
      <span />
    </button>
  );
}

export function SettingsView({
  initialTab = "general",
  startupView,
  onStartupViewChange,
  seekStepSeconds,
  onSeekStepSecondsChange,
  showCoverflowClock,
  onShowCoverflowClockChange,
  reducedMotion,
  onReducedMotionChange,
  accentTheme,
  onAccentThemeChange,
  customAccentColor,
  onCustomAccentColorChange,
  glassIntensity,
  onGlassIntensityChange,
  spaceName,
  onSpaceNameChange,
  compactRows,
  onCompactRowsChange,
  showSplash,
  onShowSplashChange,
  fontFamily,
  onFontFamilyChange,
  customFontName,
  onImportCustomFont,
  onClearCustomFont,
  onOpenWelcomeSetup,
  grayscaleMode,
  onGrayscaleModeChange,
  uiSkin,
  onUiSkinChange,
  playerBarStyle,
  onPlayerBarStyleChange,
  cornerRadius,
  onCornerRadiusChange,
  artworkGlowEnabled,
  onArtworkGlowEnabledChange,
  themeTokens,
  customThemePresets,
  onThemeTokensChange,
  onApplyThemePreset,
  onSaveCustomThemePreset,
  onDeleteCustomThemePreset,
  discoverLayout,
  onDiscoverLayoutChange,
  discoverWidgets,
  onDiscoverWidgetsChange,
  squareCovers,
  onSquareCoversChange,
  crossfadeSeconds,
  onCrossfadeSecondsChange,
  crossfadeSkipAlbum,
  onCrossfadeSkipAlbumChange,
  audioPreset,
  preservePitch,
  onApplyAudioPreset,
  onTogglePreservePitch,
  equalizerEnabled,
  onToggleEqualizer,
  equalizerPreset,
  equalizerGains,
  onApplyEqualizerPreset,
  onSetEqualizerBand,
  tracksCount,
  localTracksCount,
  playlistsCount,
  coverflowBackground,
  onChooseCoverflowBackground,
  onClearCoverflowBackground,
  onImportMusicClick,
  onRescanLocalTags,
  onFindMissingCovers,
  geniusToken,
  onSaveGeniusToken,
  spotifyClientId,
  spotifySession,
  spotifyPlaybackMode,
  onSpotifyPlaybackModeChange,
  onSaveSpotifyClientId,
  onConnectSpotify,
  onDisconnectSpotify,
  onImportSpotifyLiked,
  onImportSpotifyPlaylists,
  onImportSoundCloudLibrary,
  onImportYouTubeLibrary,
  youtubeApiKey,
  onSaveYouTubeApiKey,
  onOpenSearch,
  onImportSpotifyFile,
  onClearRecentListening,
  onClearStreamingTracks,
  onResetAllSettings,
  privateSession,
  onPrivateSessionChange,
  saveSearchHistory,
  onSaveSearchHistoryChange,
  externalMetadataEnabled,
  onExternalMetadataEnabledChange,
  discordSettings,
  discordStatus,
  onDiscordSettingsChange,
  onTestDiscord,
  obsSettings,
  obsStatus,
  onObsSettingsChange,
}: {
  initialTab?: SettingsTab;
  startupView: LibraryView;
  onStartupViewChange: (view: LibraryView) => void;
  seekStepSeconds: number;
  onSeekStepSecondsChange: (seconds: number) => void;
  showCoverflowClock: boolean;
  onShowCoverflowClockChange: (show: boolean) => void;
  reducedMotion: boolean;
  onReducedMotionChange: (reduced: boolean) => void;
  accentTheme: AccentThemeId;
  onAccentThemeChange: (theme: AccentThemeId) => void;
  customAccentColor: string;
  onCustomAccentColorChange: (hex: string) => void;
  glassIntensity: "subtle" | "balanced" | "deep";
  onGlassIntensityChange: (intensity: "subtle" | "balanced" | "deep") => void;
  spaceName: string;
  onSpaceNameChange: (name: string) => void;
  compactRows: boolean;
  onCompactRowsChange: (enabled: boolean) => void;
  showSplash: boolean;
  onShowSplashChange: (enabled: boolean) => void;
  fontFamily: "modern" | "geometric" | "editorial" | "mono" | "system" | "custom";
  onFontFamilyChange: (
    font: "modern" | "geometric" | "editorial" | "mono" | "system" | "custom",
  ) => void;
  customFontName: string | null;
  onImportCustomFont: (name: string, dataUrl: string) => void;
  onClearCustomFont: () => void;
  onOpenWelcomeSetup?: () => void;
  grayscaleMode: boolean;
  onGrayscaleModeChange: (enabled: boolean) => void;
  uiSkin: UiSkinId;
  onUiSkinChange: (skin: UiSkinId) => void;
  playerBarStyle: PlayerBarStyle;
  onPlayerBarStyleChange: (style: PlayerBarStyle) => void;
  cornerRadius: CornerRadiusStyle;
  onCornerRadiusChange: (radius: CornerRadiusStyle) => void;
  artworkGlowEnabled: boolean;
  onArtworkGlowEnabledChange: (enabled: boolean) => void;
  themeTokens: ThemeColorTokens;
  customThemePresets: ThemePreset[];
  onThemeTokensChange: (tokens: ThemeColorTokens) => void;
  onApplyThemePreset: (presetId: string) => void;
  onSaveCustomThemePreset: (name: string) => void;
  onDeleteCustomThemePreset: (presetId: string) => void;
  discoverLayout: DiscoverLayoutConfig;
  onDiscoverLayoutChange: (layout: DiscoverLayoutConfig) => void;
  discoverWidgets: DiscoverWidgetsConfig;
  onDiscoverWidgetsChange: (widgets: DiscoverWidgetsConfig) => void;
  squareCovers: boolean;
  onSquareCoversChange: (enabled: boolean) => void;
  crossfadeSeconds: number;
  onCrossfadeSecondsChange: (seconds: number) => void;
  crossfadeSkipAlbum: boolean;
  onCrossfadeSkipAlbumChange: (skip: boolean) => void;
  audioPreset: AudioPreset;
  preservePitch: boolean;
  onApplyAudioPreset: (preset: AudioPreset) => void;
  onTogglePreservePitch: (checked: boolean) => void;
  equalizerEnabled: boolean;
  onToggleEqualizer: () => void;
  equalizerPreset: string;
  equalizerGains: number[];
  onApplyEqualizerPreset: (name: string) => void;
  onSetEqualizerBand: (index: number, value: number) => void;
  tracksCount: number;
  localTracksCount: number;
  playlistsCount: number;
  coverflowBackground: string | null;
  onChooseCoverflowBackground: () => void;
  onClearCoverflowBackground: () => void;
  onImportMusicClick: () => void;
  onRescanLocalTags: () => Promise<{ scanned: number; updatedCovers: number; totalLocal: number }>;
  onFindMissingCovers: () => Promise<number>;
  geniusToken: string;
  onSaveGeniusToken: (token: string) => void;
  spotifyClientId: string;
  spotifySession: SpotifySession | null;
  spotifyPlaybackMode: SpotifyPlaybackMode;
  onSpotifyPlaybackModeChange: (mode: SpotifyPlaybackMode) => void;
  onSaveSpotifyClientId: (clientId: string) => void;
  onConnectSpotify: (clientId: string) => void;
  onDisconnectSpotify: () => void;
  onImportSpotifyLiked: () => Promise<void>;
  onImportSpotifyPlaylists: () => Promise<void>;
  onImportSoundCloudLibrary: (username?: string) => Promise<void>;
  onImportYouTubeLibrary: () => Promise<void>;
  youtubeApiKey: string;
  onSaveYouTubeApiKey: (apiKey: string) => void;
  onOpenSearch: () => void;
  onOpenImportPlaylist: () => void;
  onImportSpotifyFile: () => void;
  onClearRecentListening: () => void;
  onClearStreamingTracks: () => void;
  onResetAllSettings: () => void;
  privateSession: boolean;
  onPrivateSessionChange: (enabled: boolean) => void;
  saveSearchHistory: boolean;
  onSaveSearchHistoryChange: (enabled: boolean) => void;
  externalMetadataEnabled: boolean;
  onExternalMetadataEnabledChange: (enabled: boolean) => void;
  discordSettings: DiscordSettings;
  discordStatus: DiscordPresenceStatus;
  onDiscordSettingsChange: (patch: Partial<DiscordSettings>) => void;
  onTestDiscord: (clientIdOverride?: string) => Promise<DiscordPresenceStatus>;
  obsSettings: ObsOverlaySettings;
  obsStatus: ObsOverlayStatus;
  onObsSettingsChange: (patch: Partial<ObsOverlaySettings>) => void;
}) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [appearanceSection, setAppearanceSection] = useState<"theme" | "layout" | "widgets" | "style">("theme");
  const [customPresetName, setCustomPresetName] = useState("");
  const [tokenDraft, setTokenDraft] = useState(geniusToken);
  const [tokenSavedNotice, setTokenSavedNotice] = useState(false);
  const [spotifyClientDraft, setSpotifyClientDraft] = useState(spotifyClientId);
  const [copiedRedirect, setCopiedRedirect] = useState(false);
  const [youtubeKeyDraft, setYoutubeKeyDraft] = useState(youtubeApiKey);
  const [youtubeSavedNotice, setYoutubeSavedNotice] = useState(false);
  const [discordClientDraft, setDiscordClientDraft] = useState(discordSettings.clientId);
  const [discordTesting, setDiscordTesting] = useState(false);
  const [discordSavedNotice, setDiscordSavedNotice] = useState(false);
  const [copiedObsUrl, setCopiedObsUrl] = useState(false);
  const [obsPortDraft, setObsPortDraft] = useState(String(obsSettings.port));
  const customFontInputRef = useRef<HTMLInputElement>(null);
  const [privacyClearNote, setPrivacyClearNote] = useState(false);
  const [manageHistoryOpen, setManageHistoryOpen] = useState(false);
  const [savedSearchQueries, setSavedSearchQueries] = useState<string[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("untitled-recent-search-queries") || "[]");
      return Array.isArray(raw) ? raw.filter((q): q is string => typeof q === "string" && Boolean(q.trim())) : [];
    } catch {
      return [];
    }
  });
  const [savedSearchTracks, setSavedSearchTracks] = useState<Array<{ id: string; title: string; artist: string }>>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("untitled-recent-search-tracks") || "[]");
      return Array.isArray(raw)
        ? raw
            .filter((t) => t && typeof t.id === "string" && typeof t.title === "string")
            .map((t) => ({ id: String(t.id), title: String(t.title), artist: String(t.artist || "Unknown artist") }))
        : [];
    } catch {
      return [];
    }
  });
  const [spotifyBusy, setSpotifyBusy] = useState<"liked" | "playlists" | null>(null);
  const [scUsernameDraft, setScUsernameDraft] = useState("");
  const [scImportBusy, setScImportBusy] = useState(false);
  const [ytImportBusy, setYtImportBusy] = useState(false);
  const [updateStatusText, setUpdateStatusText] = useState<string | null>(null);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [rescanBusy, setRescanBusy] = useState(false);
  const [rescanNote, setRescanNote] = useState<string | null>(null);
  const [coverBusy, setCoverBusy] = useState(false);
  const [coverNote, setCoverNote] = useState<string | null>(null);
  const [searchClearNote, setSearchClearNote] = useState(false);
  const [historyClearNote, setHistoryClearNote] = useState(false);

  const [hideDuplicates, setHideDuplicates] = useState<boolean>(() => {
    try {
      return localStorage.getItem("untitled-hide-duplicates") !== "false";
    } catch {
      return true;
    }
  });

  const [soundCloudSignedIn, setSoundCloudSignedIn] = useState(false);
  const [youtubeSignedIn, setYoutubeSignedIn] = useState(false);

  function refreshPlatformAuthStatus() {
    if (!isTauriDesktopRuntime()) return;
    void invoke<{ soundcloud: boolean; youtube: boolean }>("get_platform_auth_status")
      .then((res) => {
        if (res && typeof res === "object") {
          setSoundCloudSignedIn(Boolean(res.soundcloud));
          setYoutubeSignedIn(Boolean(res.youtube));
        }
      })
      .catch(() => undefined);
  }

  useEffect(() => {
    refreshPlatformAuthStatus();
    const onFocus = () => refreshPlatformAuthStatus();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);

  useEffect(() => {
    setDiscordClientDraft(discordSettings.clientId);
  }, [discordSettings.clientId]);

  useEffect(() => {
    const onSwitchTab = (event: Event) => {
      const detail = (event as CustomEvent<{ tab?: SettingsTab; scrollId?: string }>).detail;
      if (detail?.tab) setActiveTab(detail.tab);
      if (detail?.scrollId) {
        window.setTimeout(() => {
          document.getElementById(detail.scrollId!)?.scrollIntoView({ behavior: "smooth", block: "start" });
        }, 70);
      }
    };
    window.addEventListener("untitled-open-settings-tab", onSwitchTab);
    return () => window.removeEventListener("untitled-open-settings-tab", onSwitchTab);
  }, []);

  const redirectUri = getSpotifyRedirectUri();
  const streamingCount = Math.max(0, tracksCount - localTracksCount);
  const connectedCount =
    (spotifySession || isTauriDesktopRuntime() ? 1 : 0) +
    (youtubeApiKey || youtubeSignedIn ? 1 : 0) +
    (soundCloudSignedIn || isTauriDesktopRuntime() ? 1 : 0) +
    (localTracksCount > 0 ? 1 : 0);

  function openSignInWindow(
    url: string,
    label: "untitled-auth-sc" | "untitled-auth-ytm",
    title: string,
  ) {
    void openPlatformAuthWindow(label, url, title).catch((error) => {
      console.warn("Could not open sign-in window:", error);
    });
  }

  function toggleHideDuplicates() {
    const next = !hideDuplicates;
    setHideDuplicates(next);
    try {
      localStorage.setItem("untitled-hide-duplicates", String(next));
      window.dispatchEvent(new Event("untitled-settings-sync"));
    } catch {
      /* ignore */
    }
  }

  function handleClearSearchHistory() {
    try {
      localStorage.removeItem("untitled-recent-search-queries");
      localStorage.removeItem("untitled-recent-search-tracks");
      window.dispatchEvent(new Event("untitled-search-history-sync"));
    } catch {
      /* ignore */
    }
    setSavedSearchQueries([]);
    setSavedSearchTracks([]);
    setSearchClearNote(true);
    window.setTimeout(() => setSearchClearNote(false), 2200);
  }

  function handleRemoveSearchQuery(queryText: string) {
    const next = savedSearchQueries.filter((q) => q !== queryText);
    setSavedSearchQueries(next);
    try {
      localStorage.setItem("untitled-recent-search-queries", JSON.stringify(next));
      window.dispatchEvent(new Event("untitled-search-history-sync"));
    } catch {
      /* ignore */
    }
  }

  function handleRemoveSearchTrack(trackId: string) {
    const next = savedSearchTracks.filter((t) => t.id !== trackId);
    setSavedSearchTracks(next);
    try {
      const raw = JSON.parse(localStorage.getItem("untitled-recent-search-tracks") || "[]");
      if (Array.isArray(raw)) {
        localStorage.setItem(
          "untitled-recent-search-tracks",
          JSON.stringify(raw.filter((item) => item?.id !== trackId)),
        );
      }
      window.dispatchEvent(new Event("untitled-search-history-sync"));
    } catch {
      /* ignore */
    }
  }

  function handleOpenExternalUrl(url: string) {
    if (isTauriDesktopRuntime()) {
      void openUrl(url).catch(() => window.open(url, "_blank", "noopener,noreferrer"));
    } else {
      window.open(url, "_blank", "noopener,noreferrer");
    }
  }

  return (
    <section className="settings-page settings-studio-layout">
      <aside className="settings-rail">
        <div className="settings-rail-head">
          <p className="eyebrow">PREFERENCES</p>
          <h1>Settings</h1>
        </div>

        <nav className="settings-rail-nav" role="tablist" aria-label="Settings categories">
          {(
            [
              ["general", "General"],
              ["appearance", "Appearance"],
              ["playback", "Audio & Playback"],
              ["connections", `Connections (${connectedCount}/4)`],
              ["privacy", "Privacy"],
              ["library", "Library & Data"],
            ] as Array<[SettingsTab, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              className={activeTab === id ? "is-active" : ""}
              onClick={() => setActiveTab(id)}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="settings-rail-foot">
          <strong>Sere:nade v{APP_VERSION}</strong>
          <span>By D2RWallace · Your music. Your world. Your escape.</span>
        </div>
      </aside>

      <div className="settings-main">

      {activeTab === "appearance" && (
        <div className="settings-tab-stack">
          <div className="settings-subtabs" role="tablist" aria-label="Appearance sections">
            {(
              [
                ["theme", "Theme & Colors"],
                ["layout", "Skins & Layout"],
                ["widgets", "Widgets"],
                ["style", "Effects & Typography"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={appearanceSection === id}
                className={appearanceSection === id ? "is-active" : ""}
                onClick={() => setAppearanceSection(id)}
              >
                {label}
              </button>
            ))}
          </div>

          {(appearanceSection === "theme" || appearanceSection === "layout") && (
          <section className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">{appearanceSection === "theme" ? "COLOR STUDIO" : "SKIN & CHROME"}</span>
                <h2>{appearanceSection === "theme" ? "Theme & Color Tokens" : "UI Skin & Chrome"}</h2>
                <p>
                  {appearanceSection === "theme"
                    ? "Pick a preset, save your own, or dial in individual colors."
                    : "Choose your interface skin, player bar style, and corner roundness."}
                </p>
              </div>
            </div>

            {appearanceSection === "theme" && (
            <div className="settings-row is-stacked">
              <div>
                <strong>Accent highlight</strong>
                <small>Tints active buttons, toggles, progress bar, and glowing highlights.</small>
              </div>
              <div className="accent-swatch-row">
                {ACCENT_SWATCH_OPTIONS.map((opt) => {
                  const isActive = accentTheme === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={`accent-swatch-btn${isActive ? " is-active" : ""}`}
                      onClick={() => onAccentThemeChange(opt.id)}
                      title={opt.label}
                    >
                      <span className="accent-swatch-dot" style={{ background: opt.swatch }}>
                        {isActive && <span className="accent-swatch-check">✓</span>}
                      </span>
                      <small>{opt.label}</small>
                    </button>
                  );
                })}
                <label className={`accent-swatch-btn${accentTheme === "custom" ? " is-active" : ""}`} title="Custom accent color">
                  <input
                    type="color"
                    value={customAccentColor}
                    onChange={(event) => onCustomAccentColorChange(event.target.value)}
                    aria-label="Custom accent color"
                    className="accent-swatch-picker"
                  />
                  <small>Custom</small>
                </label>
              </div>
            </div>
            )}

            {appearanceSection === "layout" && (
            <>
            <div className="settings-row is-stacked">
              <div>
                <strong>UI Skin</strong>
                <small>Switch the entire interface look and feel across sidebars, cards, and player chrome.</small>
              </div>
              <div className="skin-picker-grid">
                {UI_SKINS.map((skin) => (
                  <button
                    key={skin.id}
                    type="button"
                    className={`skin-picker-card${uiSkin === skin.id ? " is-active" : ""}`}
                    onClick={() => onUiSkinChange(skin.id)}
                  >
                    <strong>{skin.name}</strong>
                    <span>{skin.desc}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-row">
              <div>
                <strong>Player bar layout</strong>
                <small>Choose a floating glass pill or a full-width docked bar.</small>
              </div>
              <div className="settings-segmented">
                {(["floating", "docked"] as PlayerBarStyle[]).map((style) => (
                  <button
                    key={style}
                    type="button"
                    className={playerBarStyle === style ? "is-active" : ""}
                    onClick={() => onPlayerBarStyleChange(style)}
                  >
                    {style === "floating" ? "Floating" : "Docked"}
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-row">
              <div>
                <strong>Corner radius</strong>
                <small>Adjust card and control roundness across the entire app.</small>
              </div>
              <div className="settings-segmented">
                {(["sharp", "rounded", "pill"] as CornerRadiusStyle[]).map((r) => (
                  <button
                    key={r}
                    type="button"
                    className={cornerRadius === r ? "is-active" : ""}
                    onClick={() => onCornerRadiusChange(r)}
                  >
                    {r[0].toUpperCase() + r.slice(1)}
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-row">
              <div>
                <strong>Reactive artwork glow</strong>
                <small>Subtle ambient color bleed behind the app from the current song cover.</small>
              </div>
              <SettingSwitch
                checked={artworkGlowEnabled}
                label="Toggle reactive artwork glow"
                onToggle={() => onArtworkGlowEnabledChange(!artworkGlowEnabled)}
              />
            </div>
            </>
            )}

            {appearanceSection === "theme" && (
            <div className="settings-row is-stacked">
              <div>
                <strong>Theme presets &amp; full color tokens</strong>
                <small>Pick a preset, or customize the color tokens below and save your own preset.</small>
              </div>
              <div className="skin-picker-grid">
                {[...THEME_PRESETS, ...customThemePresets].map((preset) => {
                  const isCustom = customThemePresets.some((p) => p.id === preset.id);
                  const isActive =
                    themeTokens.bg.toLowerCase() === preset.tokens.bg.toLowerCase() &&
                    themeTokens.card.toLowerCase() === preset.tokens.card.toLowerCase() &&
                    themeTokens.accent.toLowerCase() === preset.tokens.accent.toLowerCase();
                  return (
                    <div
                      key={preset.id}
                      className={`skin-picker-card${isActive ? " is-active" : ""}`}
                      style={{ position: "relative" }}
                      role="button"
                      tabIndex={0}
                      onClick={() => onApplyThemePreset(preset.id)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          onApplyThemePreset(preset.id);
                        }
                      }}
                    >
                      {isCustom && (
                        <button
                          type="button"
                          className="preset-delete-btn"
                          title={`Delete ${preset.name}`}
                          aria-label={`Delete ${preset.name}`}
                          onClick={(event) => {
                            event.stopPropagation();
                            onDeleteCustomThemePreset(preset.id);
                          }}
                        >
                          ×
                        </button>
                      )}
                      <div className="preset-dots-row">
                        {[preset.tokens.bg, preset.tokens.card, preset.tokens.accent, preset.tokens.glow].map((c, idx) => (
                          <span
                            key={idx}
                            style={{
                              width: 11,
                              height: 11,
                              borderRadius: 999,
                              background: c,
                              border: "1px solid rgba(255,255,255,0.24)",
                              flexShrink: 0,
                            }}
                          />
                        ))}
                      </div>
                      <strong>{preset.name}</strong>
                      <span>{preset.subtitle}</span>
                    </div>
                  );
                })}
              </div>
              <div className="preset-save-bar">
                <input
                  type="text"
                  maxLength={24}
                  value={customPresetName}
                  onChange={(event) => setCustomPresetName(event.target.value)}
                  placeholder="Name your preset (e.g. Midnight Gold)…"
                  aria-label="New theme preset name"
                />
                <button
                  type="button"
                  className="settings-secondary-button"
                  onClick={() => {
                    onSaveCustomThemePreset(customPresetName);
                    setCustomPresetName("");
                  }}
                >
                  + Save Preset
                </button>
              </div>
              <div className="token-editor-grid">
                {(
                  [
                    ["bg", "Background"],
                    ["surface", "Sidebar / Surface"],
                    ["card", "Cards"],
                    ["accent", "Accent"],
                    ["text", "Primary Text"],
                    ["muted", "Muted Text"],
                    ["border", "Borders"],
                    ["glow", "Ambient Glow"],
                  ] as Array<[keyof ThemeColorTokens, string]>
                ).map(([tokenKey, label]) => (
                  <label key={tokenKey} className="token-swatch-item">
                    <input
                      type="color"
                      value={themeTokens[tokenKey]}
                      onChange={(event) =>
                        onThemeTokensChange({
                          ...themeTokens,
                          [tokenKey]: event.target.value,
                        })
                      }
                      aria-label={`${label} color`}
                    />
                    <span className="token-swatch-meta">
                      <strong>{label}</strong>
                      <code>{themeTokens[tokenKey]}</code>
                    </span>
                  </label>
                ))}
              </div>
            </div>
            )}

            {appearanceSection === "layout" && (
            <div className="settings-row is-stacked">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <div>
                  <strong>Home / Discover layout</strong>
                  <small>Reorder sections, toggle visibility, or hide the right rail.</small>
                </div>
                <button
                  type="button"
                  className="settings-secondary-button"
                  onClick={() => onDiscoverLayoutChange(DEFAULT_DISCOVER_LAYOUT)}
                >
                  Reset Layout
                </button>
              </div>
              <div className="settings-row" style={{ padding: "8px 0", border: "none" }}>
                <div>
                  <strong>Hero card style</strong>
                  <small>Switch between Split, Banner, or Compact Now Playing hero.</small>
                </div>
                <div className="settings-segmented">
                  {(["split", "banner", "compact"] as DiscoverHeroStyle[]).map((style) => (
                    <button
                      key={style}
                      type="button"
                      className={discoverLayout.heroStyle === style ? "is-active" : ""}
                      onClick={() => onDiscoverLayoutChange({ ...discoverLayout, heroStyle: style })}
                    >
                      {style[0].toUpperCase() + style.slice(1)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="settings-row" style={{ padding: "8px 0", border: "none" }}>
                <div>
                  <strong>Show right rail</strong>
                  <small>Display Recently Played and Featured spotlight on the right side of Discover.</small>
                </div>
                <SettingSwitch
                  checked={discoverLayout.showRightRail}
                  label="Show Discover right rail"
                  onToggle={() =>
                    onDiscoverLayoutChange({
                      ...discoverLayout,
                      showRightRail: !discoverLayout.showRightRail,
                    })
                  }
                />
              </div>
              <div className="discover-layout-list">
                {discoverLayout.order.map((sectionId, index) => {
                  const isHidden = discoverLayout.hidden.includes(sectionId);
                  const label =
                    sectionId === "hero"
                      ? "Now Playing Hero"
                      : sectionId === "quickAccess"
                        ? "Quick Access Stats & Shortcuts"
                        : "Jump Back In, Albums & Artists";
                  const move = (delta: -1 | 1) => {
                    const nextOrder = [...discoverLayout.order] as DiscoverSectionId[];
                    const target = index + delta;
                    if (target < 0 || target >= nextOrder.length) return;
                    [nextOrder[index], nextOrder[target]] = [nextOrder[target], nextOrder[index]];
                    onDiscoverLayoutChange({ ...discoverLayout, order: nextOrder });
                  };
                  const toggleHide = () => {
                    const nextHidden = isHidden
                      ? discoverLayout.hidden.filter((id) => id !== sectionId)
                      : [...discoverLayout.hidden, sectionId];
                    onDiscoverLayoutChange({ ...discoverLayout, hidden: nextHidden });
                  };
                  return (
                    <div key={sectionId} className="discover-layout-row">
                      <span style={{ opacity: isHidden ? 0.45 : 1, fontWeight: 600, fontSize: 13 }}>
                        {label}
                      </span>
                      <div className="discover-layout-actions">
                        <button type="button" disabled={index === 0} onClick={() => move(-1)}>
                          ↑
                        </button>
                        <button
                          type="button"
                          disabled={index === discoverLayout.order.length - 1}
                          onClick={() => move(1)}
                        >
                          ↓
                        </button>
                        <button type="button" onClick={toggleHide}>
                          {isHidden ? "Show" : "Hide"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            )}
          </section>
          )}

          {appearanceSection === "widgets" && (
          <section className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">HOME WIDGETS</span>
                <h2>Discover Widgets</h2>
                <p>Choose which live widgets appear at the top of your Discover home page.</p>
              </div>
            </div>

            <div className="settings-row">
              <div>
                <strong>Clock &amp; Greeting</strong>
                <small>Displays live local time, date, and a personalized greeting for your space.</small>
              </div>
              <SettingSwitch
                checked={discoverWidgets.clockGreeting}
                label="Toggle Clock & Greeting widget"
                onToggle={() =>
                  onDiscoverWidgetsChange({
                    ...discoverWidgets,
                    clockGreeting: !discoverWidgets.clockGreeting,
                  })
                }
              />
            </div>

            {discoverWidgets.clockGreeting && (
              <div className="settings-row">
                <div>
                  <strong>24-hour clock format</strong>
                  <small>Switch between 12-hour AM/PM and 24-hour military time.</small>
                </div>
                <SettingSwitch
                  checked={discoverWidgets.clock24h}
                  label="Toggle 24-hour clock"
                  onToggle={() =>
                    onDiscoverWidgetsChange({
                      ...discoverWidgets,
                      clock24h: !discoverWidgets.clock24h,
                    })
                  }
                />
              </div>
            )}

            <div className="settings-row">
              <div>
                <strong>Quick Audio FX Strip</strong>
                <small>One-click Slowed + Reverb, Nightcore, Dreamy, and Lo-Fi preset switcher on Discover.</small>
              </div>
              <SettingSwitch
                checked={discoverWidgets.quickAudioFx}
                label="Toggle Quick Audio FX widget"
                onToggle={() =>
                  onDiscoverWidgetsChange({
                    ...discoverWidgets,
                    quickAudioFx: !discoverWidgets.quickAudioFx,
                  })
                }
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Listening Stats Card</strong>
                <small>Shows total songs, favourites, and playlists in a compact stats tile.</small>
              </div>
              <SettingSwitch
                checked={discoverWidgets.listeningStats}
                label="Toggle Listening Stats widget"
                onToggle={() =>
                  onDiscoverWidgetsChange({
                    ...discoverWidgets,
                    listeningStats: !discoverWidgets.listeningStats,
                  })
                }
              />
            </div>
          </section>
          )}

          {appearanceSection === "style" && (
          <section className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">STYLE &amp; TYPOGRAPHY</span>
                <h2>Effects &amp; Typography</h2>
              </div>
            </div>
            <div className="settings-row">
              <div>
                <strong>Grayscale mode</strong>
                <small>Remove all interface colors for a pure monochrome studio look.</small>
              </div>
              <SettingSwitch
                checked={grayscaleMode}
                label="Grayscale mode"
                onToggle={() => onGrayscaleModeChange(!grayscaleMode)}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Square covers</strong>
                <small>Use sharp 6px album and avatar corners instead of rounded cards.</small>
              </div>
              <SettingSwitch
                checked={squareCovers}
                label="Square covers"
                onToggle={() => onSquareCoversChange(!squareCovers)}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Glass frost intensity</strong>
                <small>Adjust backdrop blur depth across the sidebar, cards, and player bar.</small>
              </div>
              <div className="settings-segmented" role="group" aria-label="Glass frost intensity">
                {(
                  [
                    ["subtle", "Subtle"],
                    ["balanced", "Balanced"],
                    ["deep", "Deep Frost"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={glassIntensity === id ? "is-active" : ""}
                    onClick={() => onGlassIntensityChange(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-row">
              <div>
                <strong>Typography &amp; custom font</strong>
                <small>
                  {customFontName
                    ? `Imported font: ${customFontName}`
                    : "Pick a built-in font or import your own .ttf, .otf, .woff, or .woff2 file."}
                </small>
              </div>
              <div className="settings-row-actions" style={{ flexWrap: "wrap", justifyContent: "flex-end" }}>
                <input
                  ref={customFontInputRef}
                  type="file"
                  accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2"
                  style={{ display: "none" }}
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (!file || file.size > 4 * 1024 * 1024) return;
                    const reader = new FileReader();
                    reader.onload = () => {
                      const result = typeof reader.result === "string" ? reader.result : "";
                      if (result) {
                        onImportCustomFont(file.name.replace(/\.[^.]+$/, ""), result);
                      }
                    };
                    reader.readAsDataURL(file);
                  }}
                />
                <div className="settings-segmented" role="group" aria-label="Typography">
                  {(
                    [
                      ["modern", "Modern"],
                      ["geometric", "Geometric"],
                      ["editorial", "Serif"],
                      ["mono", "Mono"],
                      ["system", "System"],
                      ...(customFontName ? ([["custom", "Imported"]] as const) : []),
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      className={fontFamily === id ? "is-active" : ""}
                      onClick={() => onFontFamilyChange(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className="settings-secondary-button"
                  onClick={() => customFontInputRef.current?.click()}
                >
                  Import font
                </button>
                {customFontName && (
                  <button
                    type="button"
                    className="settings-secondary-button"
                    onClick={onClearCustomFont}
                  >
                    Remove
                  </button>
                )}
              </div>
            </div>
          </section>
          )}
        </div>
      )}

      {activeTab === "general" && (
        <div className="settings-tab-stack">
          <section className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">EXPERIENCE</span>
                <h2>Startup &amp; Space</h2>
              </div>
              {onOpenWelcomeSetup && (
                <button type="button" className="settings-secondary-button" onClick={onOpenWelcomeSetup}>
                  Welcome setup
                </button>
              )}
            </div>

            <div className="settings-row">
              <div>
                <strong>Space name</strong>
                <small>Shown in the sidebar profile and header breadcrumb.</small>
              </div>
              <input
                type="text"
                maxLength={28}
                value={spaceName}
                onChange={(event) => onSpaceNameChange(event.target.value)}
                placeholder="Your space"
                aria-label="Space name"
                style={{ width: 200 }}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>App updates (v{APP_VERSION})</strong>
                <small>
                  {updateStatusText || "Check GitHub Releases for a newer version of Sere:nade."}
                </small>
              </div>
              <button
                type="button"
                className="settings-secondary-button"
                disabled={updateChecking}
                onClick={() => {
                  setUpdateChecking(true);
                  setUpdateStatusText("Checking for updates…");
                  void checkForAppUpdate()
                    .then(async (res) => {
                      if (res.status === "up-to-date") {
                        setUpdateStatusText("You're on the latest version.");
                      } else if (res.status === "available") {
                        setUpdateStatusText(`Downloading & installing v${res.version}…`);
                        await res.install();
                      } else {
                        setUpdateStatusText(res.reason);
                      }
                    })
                    .finally(() => setUpdateChecking(false));
                }}
              >
                {updateChecking ? "Checking…" : "Check for updates"}
              </button>
            </div>

            <div className="settings-row">
              <div>
                <strong>Startup screen</strong>
                <small>Choose which page opens automatically when Sere:nade launches.</small>
              </div>
              <div className="settings-segmented" role="group" aria-label="Startup screen">
                {(
                  [
                    ["discover", "Discover"],
                    ["library", "Library"],
                    ["playlists", "Playlists"],
                    ["search", "Search"],
                  ] as Array<[LibraryView, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={startupView === id ? "is-active" : ""}
                    onClick={() => onStartupViewChange(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-row">
              <div>
                <strong>Splash screen on launch</strong>
                <small>Show the animated launch intro when opening the app.</small>
              </div>
              <SettingSwitch
                checked={showSplash}
                label="Splash screen on launch"
                onToggle={() => onShowSplashChange(!showSplash)}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Show clock in Cover Flow</strong>
                <small>Display the translucent ambient clock above your Cover Flow carousel.</small>
              </div>
              <SettingSwitch
                checked={showCoverflowClock}
                label="Show clock in Cover Flow"
                onToggle={() => onShowCoverflowClockChange(!showCoverflowClock)}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Compact track rows</strong>
                <small>Tighten track row spacing so more songs fit on screen at once.</small>
              </div>
              <SettingSwitch
                checked={compactRows}
                label="Compact track rows"
                onToggle={() => onCompactRowsChange(!compactRows)}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Performance mode (reduced blur)</strong>
                <small>Simplify heavy glass backdrop blurs and card animations on lower-power devices.</small>
              </div>
              <SettingSwitch
                checked={reducedMotion}
                label="Performance mode"
                onToggle={() => onReducedMotionChange(!reducedMotion)}
              />
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">NAVIGATION</span>
                <h2>Keyboard Shortcuts</h2>
                <p>Control playback cleanly from anywhere outside text inputs.</p>
              </div>
            </div>
            <div className="settings-shortcuts-grid">
              <div className="settings-shortcut-item">
                <span>Play / Pause</span>
                <kbd>Space</kbd>
              </div>
              <div className="settings-shortcut-item">
                <span>Seek Backward / Forward</span>
                <kbd>← / →</kbd>
              </div>
              <div className="settings-shortcut-item">
                <span>Previous / Next Track</span>
                <kbd>Shift + ← / →</kbd>
              </div>
              <div className="settings-shortcut-item">
                <span>Volume Up / Down</span>
                <kbd>↑ / ↓</kbd>
              </div>
              <div className="settings-shortcut-item">
                <span>Mute / Unmute</span>
                <kbd>M</kbd>
              </div>
              <div className="settings-shortcut-item">
                <span>Open Unified Search</span>
                <kbd>Ctrl / ⌘ + K</kbd>
              </div>
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">ABOUT APPLICATION</span>
                <h2>Sere:nade</h2>
                <p>Unified desktop music player with real-time DSP across local and streaming sources.</p>
              </div>
            </div>
            <div className="settings-about-grid">
              <div className="settings-about-line">
                <span>Version</span>
                <strong>v{APP_VERSION} Desktop</strong>
              </div>
              <div className="settings-about-line">
                <span>Library Index</span>
                <strong>{tracksCount.toLocaleString()} tracks · {playlistsCount} playlists</strong>
              </div>
              <div className="settings-about-line">
                <span>Active Engine</span>
                <strong>Web Audio DSP + Tauri WebView Bridge</strong>
              </div>
            </div>
            <div className="settings-danger-row">
              <div>
                <strong>Reset preferences</strong>
                <small>Restore default EQ, audio effects, crossfade, startup view, and display toggles.</small>
              </div>
              <button type="button" className="settings-secondary-button" onClick={onResetAllSettings}>
                Reset defaults
              </button>
            </div>
          </section>
        </div>
      )}

      {activeTab === "playback" && (
        <div className="settings-tab-stack">
          <section className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">TRANSITIONS &amp; CONTROLS</span>
                <h2>Playback Behavior</h2>
              </div>
            </div>

            <div className="settings-row">
              <div>
                <strong>Crossfade duration</strong>
                <small>
                  Blend seamlessly between songs across Local, SoundCloud, YouTube, and Spotify queues.
                </small>
              </div>
              <strong className="settings-value-pill">
                {crossfadeSeconds === 0 ? "Off" : `${crossfadeSeconds}s`}
              </strong>
            </div>

            <div className="settings-slider-wrap">
              <input
                aria-label="Crossfade duration"
                className="audio-fx-range"
                type="range"
                min="0"
                max="12"
                step="1"
                value={crossfadeSeconds}
                style={{ "--fx-pct": `${(crossfadeSeconds / 12) * 100}%` } as CSSProperties}
                onChange={(event) => onCrossfadeSecondsChange(Number(event.target.value))}
              />
              <div className="audio-effect-range-labels">
                <span>Off</span>
                <span>6s</span>
                <span>12s</span>
              </div>
            </div>

            <div className="settings-row">
              <div>
                <strong>Gapless within same album</strong>
                <small>Skip crossfading between consecutive songs from the same album.</small>
              </div>
              <SettingSwitch
                checked={crossfadeSkipAlbum}
                disabled={crossfadeSeconds === 0}
                label="Skip album crossfade"
                onToggle={() => onCrossfadeSkipAlbumChange(!crossfadeSkipAlbum)}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Keyboard seek jump</strong>
                <small>How many seconds the Left and Right arrow keys skip when scrubbing.</small>
              </div>
              <div className="settings-segmented" role="group" aria-label="Seek step interval">
                {[5, 10, 15, 30].map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    className={seekStepSeconds === sec ? "is-active" : ""}
                    onClick={() => onSeekStepSecondsChange(sec)}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">REAL-TIME DSP</span>
                <h2>Audio Effects Preset</h2>
                <p>Apply studio presets or preserve original pitch when slowing down or speeding up tracks.</p>
              </div>
            </div>

            <div className="settings-preset-chips">
              {EFFECT_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={audioPreset === preset ? "is-active" : ""}
                  onClick={() => onApplyAudioPreset(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>

            <div className="settings-row" style={{ marginTop: 14 }}>
              <div>
                <strong>Preserve original pitch</strong>
                <small>Keep vocal key locked when adjusting playback speed (disable for authentic Slowed).</small>
              </div>
              <SettingSwitch
                checked={preservePitch}
                label="Preserve original pitch"
                onToggle={() => onTogglePreservePitch(!preservePitch)}
              />
            </div>
          </section>

          <section id="settings-equalizer" className="settings-card equalizer-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">10-BAND GRAPHIC EQ</span>
                <h2>Equalizer</h2>
                <p>Shape frequency response across local audio and supported streaming sessions.</p>
              </div>
              <SettingSwitch
                checked={equalizerEnabled}
                label="Enable 10-band equalizer"
                onToggle={onToggleEqualizer}
              />
            </div>
            <div className="eq-preset-row">
              {Object.keys(EQ_PRESETS).map((preset) => (
                <button
                  key={preset}
                  className={equalizerPreset === preset ? "selected" : ""}
                  onClick={() => onApplyEqualizerPreset(preset)}
                >
                  {preset}
                </button>
              ))}
            </div>
            <div className={`eq-bands${equalizerEnabled ? "" : " is-disabled"}`}>
              {EQUALIZER_FREQUENCIES.map((frequency, index) => (
                <label className="eq-band" key={frequency}>
                  <strong>
                    {equalizerGains[index] > 0 ? "+" : ""}
                    {equalizerGains[index].toFixed(0)} dB
                  </strong>
                  <input
                    type="range"
                    min="-12"
                    max="12"
                    step="1"
                    value={equalizerGains[index]}
                    disabled={!equalizerEnabled}
                    aria-label={`${EQUALIZER_LABELS[index]} equalizer gain`}
                    onChange={(event) => onSetEqualizerBand(index, Number(event.target.value))}
                  />
                  <span>{EQUALIZER_LABELS[index]}</span>
                </label>
              ))}
            </div>
            <div className="eq-footer">
              <span>{equalizerEnabled ? "EQUALIZER ACTIVE" : "EQUALIZER BYPASSED"}</span>
              <button type="button" onClick={() => onApplyEqualizerPreset("Flat")}>
                Reset to flat
              </button>
            </div>
          </section>
        </div>
      )}

      {activeTab === "connections" && (
        <div className="settings-tab-stack">
          <section id="settings-platforms" className="settings-card platform-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">UNIFIED STREAMING</span>
                <h2>Platform Connections</h2>
                <p>
                  Link Spotify, YouTube Music, SoundCloud, and your local folders into one unified library and DSP
                  player.
                </p>
              </div>
            </div>

            <div className="platform-grid platform-grid-four">
              {/* SPOTIFY */}
              <article className="platform-tile">
                <div className="platform-tile-head">
                  <div className="platform-brand spotify-brand">
                    <SourceLogo source="spotify" size={18} />
                  </div>
                  <span className="platform-status-badge is-connected">
                    {spotifySession ? `API · ${spotifySession.displayName || "SPOTIFY"}` : "READY · NO LOGIN"}
                  </span>
                </div>
                <div className="platform-copy">
                  <strong>Spotify</strong>
                  <small>
                    Search Spotify tracks, paste public playlist links, or export full playlists with Exportify and
                    import the CSV / JSON file — no login required.
                  </small>
                </div>

                <div className="platform-action-row">
                  <button
                    type="button"
                    onClick={onImportSpotifyFile}
                    title="Import full playlists or Liked Songs from Exportify CSV or Spotify JSON"
                  >
                    Import CSV / JSON
                  </button>
                  <button
                    type="button"
                    className="is-subtle"
                    onClick={() => handleOpenExternalUrl("https://exportify.net")}
                    title="Open Exportify in your browser to download any Spotify playlist as CSV"
                  >
                    Exportify ↗
                  </button>
                  <button type="button" className="is-subtle" onClick={onOpenSearch}>
                    Open Search ↗
                  </button>
                </div>

                {spotifySession && (
                  <div className="platform-mode-toggle">
                    <span>Playback engine:</span>
                    <div className="settings-segmented compact" role="group" aria-label="Spotify playback engine">
                      <button
                        type="button"
                        className={spotifyPlaybackMode === "dsp-match" ? "is-active" : ""}
                        onClick={() => onSpotifyPlaybackModeChange("dsp-match")}
                      >
                        Audio FX Match
                      </button>
                      <button
                        type="button"
                        className={spotifyPlaybackMode === "sdk" ? "is-active" : ""}
                        onClick={() => onSpotifyPlaybackModeChange("sdk")}
                      >
                        Spotify SDK
                      </button>
                    </div>
                  </div>
                )}

                <details className="platform-advanced-details">
                  <summary>
                    {spotifySession ? "Developer API Sync (Connected)" : "Advanced: Developer API Client ID (Optional)"}
                  </summary>
                  {!spotifySession ? (
                    <div className="platform-config-stack">
                      <div className="platform-redirect-row">
                        <code title={redirectUri}>{redirectUri}</code>
                        <button
                          type="button"
                          className="is-subtle"
                          onClick={() => {
                            void navigator.clipboard?.writeText(redirectUri).catch(() => undefined);
                            setCopiedRedirect(true);
                            window.setTimeout(() => setCopiedRedirect(false), 1800);
                          }}
                        >
                          {copiedRedirect ? "Copied" : "Copy URI"}
                        </button>
                      </div>
                      <input
                        type="text"
                        value={spotifyClientDraft}
                        onChange={(event) => {
                          setSpotifyClientDraft(event.target.value);
                          onSaveSpotifyClientId(event.target.value);
                        }}
                        placeholder="Optional Spotify App Client ID"
                        aria-label="Spotify Client ID"
                      />
                      <div className="platform-action-row">
                        <button
                          type="button"
                          disabled={!spotifyClientDraft.trim()}
                          onClick={() => onConnectSpotify(spotifyClientDraft)}
                        >
                          Connect API OAuth
                        </button>
                        <button
                          type="button"
                          className="is-subtle"
                          onClick={() => handleOpenExternalUrl("https://developer.spotify.com/dashboard")}
                          title="Open Spotify Developer Dashboard to create an optional Client ID"
                        >
                          Spotify API ↗
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="platform-action-row">
                      <button
                        type="button"
                        disabled={spotifyBusy !== null}
                        onClick={() => {
                          setSpotifyBusy("liked");
                          void onImportSpotifyLiked().finally(() => setSpotifyBusy(null));
                        }}
                      >
                        {spotifyBusy === "liked" ? "Importing…" : "Import Liked"}
                      </button>
                      <button
                        type="button"
                        disabled={spotifyBusy !== null}
                        onClick={() => {
                          setSpotifyBusy("playlists");
                          void onImportSpotifyPlaylists().finally(() => setSpotifyBusy(null));
                        }}
                      >
                        {spotifyBusy === "playlists" ? "Importing…" : "Import Playlists"}
                      </button>
                      <button type="button" className="is-subtle" onClick={onDisconnectSpotify}>
                        Disconnect API
                      </button>
                    </div>
                  )}
                </details>
              </article>

              {/* YOUTUBE MUSIC */}
              <article className="platform-tile">
                <div className="platform-tile-head">
                  <div className="platform-brand youtube-brand">
                    <SourceLogo source="youtube" size={18} />
                  </div>
                  <span className={`platform-status-badge${youtubeApiKey || youtubeSignedIn ? " is-connected" : ""}`}>
                    {youtubeApiKey && youtubeSignedIn
                      ? "API + SIGNED IN"
                      : youtubeApiKey
                        ? "API SEARCH READY"
                        : youtubeSignedIn
                          ? "SIGNED IN"
                          : "LINK READY"}
                  </span>
                </div>
                <div className="platform-copy">
                  <strong>YouTube Music</strong>
                  <small>
                    Search tracks or paste any YouTube / YouTube Music song or playlist link in Search — works out of
                    the box. Sign in and click Import Likes &amp; Playlists to sync your account, or add an optional
                    YouTube Data API v3 key for faster API search.
                  </small>
                </div>
                <form
                  className="platform-config-stack"
                  onSubmit={(event) => {
                    event.preventDefault();
                    onSaveYouTubeApiKey(youtubeKeyDraft);
                    setYoutubeSavedNotice(true);
                    window.setTimeout(() => setYoutubeSavedNotice(false), 2000);
                  }}
                >
                  <input
                    type="password"
                    value={youtubeKeyDraft}
                    onChange={(event) => setYoutubeKeyDraft(event.target.value)}
                    placeholder="Optional YouTube Data API v3 key"
                    aria-label="YouTube Data API v3 key"
                  />
                  <div className="platform-action-row">
                    <button type="submit">{youtubeSavedNotice ? "Saved" : "Save API key"}</button>
                    <button
                      type="button"
                      className="is-subtle"
                      onClick={() =>
                        handleOpenExternalUrl("https://console.cloud.google.com/apis/library/youtube.googleapis.com")
                      }
                      title="Open Google Cloud Console to enable YouTube Data API v3 and create an API key"
                    >
                      YouTube API ↗
                    </button>
                    <button
                      type="button"
                      className="is-subtle"
                      onClick={() =>
                        openSignInWindow("https://music.youtube.com/", "untitled-auth-ytm", "YouTube Music Sign In")
                      }
                    >
                      {youtubeSignedIn ? "Account window" : "Sign in"}
                    </button>
                    <button
                      type="button"
                      className="is-subtle"
                      disabled={ytImportBusy}
                      onClick={() => {
                        setYtImportBusy(true);
                        void onImportYouTubeLibrary().finally(() => setYtImportBusy(false));
                      }}
                    >
                      {ytImportBusy ? "Importing…" : "Import Likes & Playlists"}
                    </button>
                    {youtubeApiKey && (
                      <button
                        type="button"
                        className="is-subtle"
                        onClick={() => {
                          setYoutubeKeyDraft("");
                          onSaveYouTubeApiKey("");
                        }}
                      >
                        Clear Key
                      </button>
                    )}
                  </div>
                </form>
              </article>

              {/* SOUNDCLOUD */}
              <article className="platform-tile">
                <div className="platform-tile-head">
                  <div className="platform-brand soundcloud-brand">
                    <SourceLogo source="soundcloud" size={18} />
                  </div>
                  <span className="platform-status-badge is-connected">
                    {soundCloudSignedIn ? "SIGNED IN" : "READY"}
                  </span>
                </div>
                <div className="platform-copy">
                  <strong>SoundCloud</strong>
                  <small>
                    Streams &amp; Audio FX work out of the box — search tracks or paste any SoundCloud link with no login
                    or API key needed. To import your library, enter your username (or sign in for private playlists
                    &amp; Go+) and click Import Likes &amp; Playlists.
                  </small>
                </div>
                <div className="platform-config-stack">
                  <input
                    type="text"
                    value={scUsernameDraft}
                    onChange={(event) => setScUsernameDraft(event.target.value)}
                    placeholder={
                      soundCloudSignedIn
                        ? "Username (leave blank for signed-in account)"
                        : "SoundCloud username (or sign in below)"
                    }
                    aria-label="SoundCloud username"
                  />
                  <div className="platform-action-row">
                    <button
                      type="button"
                      disabled={scImportBusy}
                      onClick={() => {
                        setScImportBusy(true);
                        void onImportSoundCloudLibrary(scUsernameDraft).finally(() => setScImportBusy(false));
                      }}
                    >
                      {scImportBusy ? "Importing…" : "Import Likes & Playlists"}
                    </button>
                    <button
                      type="button"
                      className="is-subtle"
                      onClick={() =>
                        openSignInWindow("https://soundcloud.com/signin", "untitled-auth-sc", "SoundCloud Sign In")
                      }
                    >
                      {soundCloudSignedIn ? "Manage Sign-In" : "Connect SoundCloud"}
                    </button>
                    <button
                      type="button"
                      className="is-subtle"
                      onClick={() => handleOpenExternalUrl("https://developers.soundcloud.com/")}
                      title="Open SoundCloud for Developers portal"
                    >
                      SoundCloud API ↗
                    </button>
                    <button type="button" className="is-subtle" onClick={onOpenSearch}>
                      Open Search ↗
                    </button>
                  </div>
                </div>
              </article>

              {/* APPLE MUSIC */}
              <article className="platform-tile">
                <div className="platform-tile-head">
                  <div className="platform-brand apple-brand">
                    <SourceLogo source="apple" size={18} />
                  </div>
                  <span className="platform-status-badge is-connected">READY · CATALOG</span>
                </div>
                <div className="platform-copy">
                  <strong>Apple Music</strong>
                  <small>
                    Search the Apple Music catalog or paste any public song, album, or playlist link in Search to import
                    tracks — no login required. Tracks stream via YouTube audio matching with full Audio FX support.
                  </small>
                </div>
                <div className="platform-action-row">
                  <button
                    type="button"
                    onClick={() => void openUrl("https://music.apple.com/")}
                  >
                    Open Web Player
                  </button>
                  <button type="button" className="is-subtle" onClick={onOpenSearch}>
                    Open Search ↗
                  </button>
                </div>
              </article>

              {/* LOCAL MUSIC */}
              <article className="platform-tile">
                <div className="platform-tile-head">
                  <div className="platform-brand local-brand">
                    <SourceLogo source="local" size={18} />
                  </div>
                  <span className={`platform-status-badge${localTracksCount > 0 ? " is-connected" : ""}`}>
                    {localTracksCount > 0 ? `${localTracksCount} FILES` : "NO FOLDER"}
                  </span>
                </div>
                <div className="platform-copy">
                  <strong>Local Music</strong>
                  <small>
                    Click Import Folder to load MP3, FLAC, WAV, M4A, or OGG files from your PC with embedded cover art,
                    10-band EQ, Slowed + Reverb, Lo-Fi, 8D Spatial, Crossfade, and live FFT Visualizer.
                  </small>
                </div>
                <div className="platform-action-row">
                  <button type="button" onClick={onImportMusicClick}>
                    {localTracksCount > 0 ? "Update Folder" : "Import Folder"}
                  </button>
                  {localTracksCount > 0 && (
                    <>
                      <button
                        type="button"
                        className="is-subtle"
                        disabled={rescanBusy}
                        onClick={() => {
                          setRescanBusy(true);
                          setRescanNote(null);
                          void onRescanLocalTags()
                            .then((res) => {
                              if (res.scanned === 0 && res.totalLocal > 0) {
                                setRescanNote("Click Update Folder");
                              } else if (res.updatedCovers > 0) {
                                setRescanNote(`Updated ${res.updatedCovers} covers`);
                              } else {
                                setRescanNote(`Scanned ${res.scanned} files`);
                              }
                            })
                            .catch(() => setRescanNote("Click Update Folder"))
                            .finally(() => setRescanBusy(false));
                        }}
                      >
                        {rescanBusy ? "Scanning…" : rescanNote || "↻ Rescan Tags"}
                      </button>
                      <button
                        type="button"
                        className="is-subtle"
                        disabled={coverBusy}
                        onClick={() => {
                          setCoverBusy(true);
                          setCoverNote(null);
                          void onFindMissingCovers()
                            .then((found) => setCoverNote(found > 0 ? `Found ${found} covers` : "No missing covers"))
                            .finally(() => setCoverBusy(false));
                        }}
                      >
                        {coverBusy ? "Searching…" : coverNote || "Find Covers"}
                      </button>
                    </>
                  )}
                </div>
              </article>
            </div>
          </section>

          <section id="settings-metadata" className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">ARTIST ENRICHMENT</span>
                <h2>Portraits &amp; Biographies</h2>
                <p>
                  Wikipedia portraits &amp; summaries run automatically. Add an optional Genius API token for richer
                  biographies and artist aliases.
                </p>
              </div>
            </div>
            <form
              className="settings-token-row"
              onSubmit={(event) => {
                event.preventDefault();
                onSaveGeniusToken(tokenDraft.trim());
                setTokenSavedNotice(true);
                window.setTimeout(() => setTokenSavedNotice(false), 2000);
              }}
            >
              <input
                type="password"
                value={tokenDraft}
                onChange={(event) => setTokenDraft(event.target.value)}
                placeholder="Optional Genius API access token"
                aria-label="Genius API access token"
              />
              <button type="submit" className="settings-primary">
                {tokenSavedNotice ? "Saved" : "Save token"}
              </button>
              {geniusToken && (
                <button
                  type="button"
                  className="settings-secondary-button"
                  onClick={() => {
                    setTokenDraft("");
                    onSaveGeniusToken("");
                  }}
                >
                  Clear
                </button>
              )}
            </form>
          </section>

          <section className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">TWITCH &amp; OBS STREAMING</span>
                <h2>OBS Now Playing Overlay</h2>
                <p>
                  Run a local transparent Browser Source overlay for OBS Studio and Twitch streams showing your live track.
                </p>
              </div>
              <span className={`settings-status-pill${obsStatus.running ? " is-connected" : ""}`}>
                {obsStatus.running ? `Live · :${obsStatus.port}` : "Off"}
              </span>
            </div>

            <div className="settings-list">
              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>Enable OBS Browser Source server</strong>
                  <small>Serves a transparent live widget at {obsStatus.url}</small>
                </div>
                <SettingSwitch
                  checked={obsSettings.enabled}
                  label="Enable OBS Browser Source server"
                  onToggle={() => onObsSettingsChange({ enabled: !obsSettings.enabled })}
                />
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>Browser Source URL</strong>
                  <small>In OBS: Sources → + → Browser → paste this URL (recommended 460 × 120).</small>
                </div>
                <div className="settings-row-actions">
                  <button
                    type="button"
                    className="settings-secondary-button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(obsStatus.url);
                      setCopiedObsUrl(true);
                      window.setTimeout(() => setCopiedObsUrl(false), 1800);
                    }}
                  >
                    {copiedObsUrl ? "Copied ✓" : "Copy URL"}
                  </button>
                  {obsStatus.running && (
                    <button
                      type="button"
                      className="settings-secondary-button"
                      onClick={() => handleOpenExternalUrl(obsStatus.url)}
                    >
                      Preview ↗
                    </button>
                  )}
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>Overlay theme</strong>
                  <small>Choose how the floating Now Playing card renders on stream.</small>
                </div>
                <select
                  className="settings-select"
                  value={obsSettings.theme}
                  aria-label="OBS overlay theme"
                  onChange={(event) => onObsSettingsChange({ theme: event.target.value as ObsOverlayTheme })}
                >
                  <option value="glass">Frosted Glass</option>
                  <option value="minimal">Minimal Dark</option>
                  <option value="neon">Neon Glow</option>
                </select>
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>Local port</strong>
                  <small>Default 48273. Change only if another app uses this port.</small>
                </div>
                <div className="settings-row-actions">
                  <input
                    type="number"
                    min={1024}
                    max={65535}
                    value={obsPortDraft}
                    onChange={(event) => setObsPortDraft(event.target.value)}
                    style={{ width: 96 }}
                    aria-label="OBS overlay port"
                  />
                  <button
                    type="button"
                    className="settings-secondary-button"
                    onClick={() => {
                      const nextPort = Number(obsPortDraft);
                      if (Number.isFinite(nextPort) && nextPort >= 1024 && nextPort <= 65535) {
                        onObsSettingsChange({ port: Math.round(nextPort) });
                      }
                    }}
                  >
                    Apply
                  </button>
                </div>
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>Show cover artwork</strong>
                  <small>Display album art inside the OBS overlay card.</small>
                </div>
                <SettingSwitch
                  checked={obsSettings.showArtwork}
                  label="Show cover artwork in OBS"
                  onToggle={() => onObsSettingsChange({ showArtwork: !obsSettings.showArtwork })}
                />
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>Show platform badge</strong>
                  <small>Show Local, SoundCloud, Spotify, or YouTube label above the track title.</small>
                </div>
                <SettingSwitch
                  checked={obsSettings.showSource}
                  label="Show platform badge in OBS"
                  onToggle={() => onObsSettingsChange({ showSource: !obsSettings.showSource })}
                />
              </div>

              <div className="settings-row">
                <div className="settings-row-copy">
                  <strong>Hide overlay when paused</strong>
                  <small>Fade out the OBS widget automatically when music is paused.</small>
                </div>
                <SettingSwitch
                  checked={obsSettings.hideWhenPaused}
                  label="Hide OBS overlay when paused"
                  onToggle={() => onObsSettingsChange({ hideWhenPaused: !obsSettings.hideWhenPaused })}
                />
              </div>
            </div>

            {obsStatus.error && (
              <p className="settings-status-line" style={{ color: "#fca5a5" }}>
                {obsStatus.error}
              </p>
            )}
          </section>
        </div>
      )}

      {activeTab === "privacy" && (
        <div className="settings-tab-stack">
          <section className="settings-card">
            <div className="settings-card-heading">
              <div className="settings-heading-with-badge">
                <div className="platform-brand discord-brand">
                  <Icon name="discord" size={18} />
                </div>
                <div>
                  <span className="settings-kicker">DISCORD INTEGRATION</span>
                  <h2>Discord Rich Presence</h2>
                  <p>
                    Broadcast what you&apos;re listening to on Discord across Local, SoundCloud, YouTube, and Spotify.
                  </p>
                </div>
              </div>
              <span
                className={`platform-status-badge${
                  discordStatus.connected ? " is-connected" : privateSession ? " is-private" : ""
                }`}
              >
                {privateSession
                  ? "PRIVATE MODE"
                  : discordStatus.connected
                    ? "CONNECTED"
                    : discordSettings.enabled
                      ? discordSettings.clientId.trim()
                        ? "STANDBY"
                        : "SETUP NEEDED"
                      : "OFF"}
              </span>
            </div>

            <div className="settings-row">
              <div>
                <strong>Share listening activity on Discord</strong>
                <small>
                  Uses Discord&apos;s local desktop IPC directly — no Discord login or account token required.
                </small>
              </div>
              <SettingSwitch
                checked={discordSettings.enabled}
                label="Share listening activity on Discord"
                onToggle={() => onDiscordSettingsChange({ enabled: !discordSettings.enabled })}
              />
            </div>

            <div className="settings-discord-box">
              <p className={`settings-status-line${discordStatus.connected ? " is-ok" : ""}`} style={{ marginTop: 0 }}>
                Status: {discordStatus.status}
              </p>
              <details className="platform-api-details">
                <summary>Advanced · Custom Discord Application ID</summary>
                <div className="platform-config-stack" style={{ marginTop: 10 }}>
                  <small>
                    Sere:nade comes pre-configured with Discord Rich Presence. Only change this if you want to use your
                    own Discord Application ID.
                  </small>
                  <form
                    className="settings-token-row"
                    onSubmit={(event) => {
                      event.preventDefault();
                      const cleanId = discordClientDraft.trim();
                      onDiscordSettingsChange({
                        clientId: cleanId,
                        enabled: cleanId ? true : discordSettings.enabled,
                      });
                      setDiscordSavedNotice(true);
                      window.setTimeout(() => setDiscordSavedNotice(false), 1800);
                    }}
                  >
                    <input
                      type="text"
                      inputMode="numeric"
                      value={discordClientDraft}
                      onChange={(event) => setDiscordClientDraft(event.target.value)}
                      placeholder="Paste 18–20 digit Application ID"
                      aria-label="Discord Application ID"
                    />
                    <button type="submit" className="settings-primary">
                      {discordSavedNotice ? "Saved ✓" : "Save"}
                    </button>
                    <button
                      type="button"
                      className="settings-secondary-button"
                      disabled={discordTesting}
                      onClick={() => {
                        const cleanId = discordClientDraft.trim();
                        if (cleanId && cleanId !== discordSettings.clientId) {
                          onDiscordSettingsChange({ clientId: cleanId, enabled: true });
                        }
                        setDiscordTesting(true);
                        void onTestDiscord(cleanId).finally(() => setDiscordTesting(false));
                      }}
                    >
                      {discordTesting ? "Testing…" : "Test"}
                    </button>
                    <button
                      type="button"
                      className="settings-secondary-button"
                      onClick={() => handleOpenExternalUrl("https://discord.com/developers/applications")}
                    >
                      Discord Portal ↗
                    </button>
                  </form>
                </div>
              </details>
            </div>

            <div className="settings-row">
              <div>
                <strong>Show track artwork</strong>
                <small>Display streaming track cover art on your Discord profile (local files stay private).</small>
              </div>
              <SettingSwitch
                checked={discordSettings.showArtwork}
                disabled={!discordSettings.enabled}
                label="Show track artwork on Discord"
                onToggle={() => onDiscordSettingsChange({ showArtwork: !discordSettings.showArtwork })}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Show elapsed &amp; remaining time</strong>
                <small>Live progress bar synced to playback speed, including Slowed + Reverb timing.</small>
              </div>
              <SettingSwitch
                checked={discordSettings.showTimestamps}
                disabled={!discordSettings.enabled}
                label="Show song progress timer on Discord"
                onToggle={() => onDiscordSettingsChange({ showTimestamps: !discordSettings.showTimestamps })}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Show platform &amp; Audio FX preset</strong>
                <small>Include SoundCloud, YouTube, Spotify, or Local plus active effects like Slowed + Reverb.</small>
              </div>
              <SettingSwitch
                checked={discordSettings.showSource}
                disabled={!discordSettings.enabled}
                label="Show platform and audio preset on Discord"
                onToggle={() => onDiscordSettingsChange({ showSource: !discordSettings.showSource })}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Hide status when paused</strong>
                <small>Clear your Discord status immediately whenever playback is paused.</small>
              </div>
              <SettingSwitch
                checked={discordSettings.hideWhenPaused}
                disabled={!discordSettings.enabled}
                label="Hide Discord status when paused"
                onToggle={() => onDiscordSettingsChange({ hideWhenPaused: !discordSettings.hideWhenPaused })}
              />
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">LISTENING &amp; METADATA</span>
                <h2>Activity &amp; Data Privacy</h2>
                <p>Control what Sere:nade saves locally or looks up online while you browse and listen.</p>
              </div>
            </div>

            <div className="settings-row">
              <div>
                <strong>Private session (pause listening history)</strong>
                <small>
                  Stops adding songs to Recently Played and automatically pauses Discord Rich Presence until turned off.
                </small>
              </div>
              <SettingSwitch
                checked={privateSession}
                label="Private session"
                onToggle={() => onPrivateSessionChange(!privateSession)}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Save search history &amp; track previews</strong>
                <small>Remember recent search terms and played results inside the Recently Searched shelf.</small>
              </div>
              <SettingSwitch
                checked={saveSearchHistory}
                label="Save search history"
                onToggle={() => onSaveSearchHistoryChange(!saveSearchHistory)}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Automatic artist photos, bios &amp; missing cover lookups</strong>
                <small>
                  Query Wikipedia, Genius, MusicBrainz, and iTunes automatically for missing covers and artist info.
                </small>
              </div>
              <SettingSwitch
                checked={externalMetadataEnabled}
                label="Automatic external metadata lookups"
                onToggle={() => onExternalMetadataEnabledChange(!externalMetadataEnabled)}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Manage search history</strong>
                <small>
                  {savedSearchQueries.length + savedSearchTracks.length === 0
                    ? "No recent searches or track previews stored."
                    : `${savedSearchQueries.length} saved queries · ${savedSearchTracks.length} track previews — remove items individually.`}
                </small>
              </div>
              <button
                type="button"
                className="settings-secondary-button"
                disabled={savedSearchQueries.length + savedSearchTracks.length === 0}
                onClick={() => setManageHistoryOpen((open) => !open)}
              >
                {manageHistoryOpen ? "Hide list" : `Manage (${savedSearchQueries.length + savedSearchTracks.length})`}
              </button>
            </div>

            {manageHistoryOpen && (savedSearchQueries.length > 0 || savedSearchTracks.length > 0) && (
              <div className="settings-history-manager">
                {savedSearchQueries.length > 0 && (
                  <div className="settings-history-chips">
                    {savedSearchQueries.map((q) => (
                      <span key={q} className="recent-query-pill">
                        <span className="recent-query-label">{q}</span>
                        <button
                          type="button"
                          className="recent-query-remove"
                          aria-label={`Remove ${q} from search history`}
                          onClick={() => handleRemoveSearchQuery(q)}
                        >
                          ×
                        </button>
                      </span>
                    ))}
                  </div>
                )}
                {savedSearchTracks.length > 0 && (
                  <div className="settings-history-tracks">
                    {savedSearchTracks.map((t) => (
                      <div key={t.id} className="settings-history-track-row">
                        <span>
                          <strong>{t.title}</strong> · <small>{t.artist}</small>
                        </span>
                        <button
                          type="button"
                          className="recent-query-remove"
                          aria-label={`Remove ${t.title} from search history`}
                          onClick={() => handleRemoveSearchTrack(t.id)}
                        >
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="settings-danger-row">
              <div>
                <strong>Wipe activity trails</strong>
                <small>Immediately clear both your Recently Played list and Recently Searched queries/previews.</small>
              </div>
              <button
                type="button"
                className="settings-secondary-button"
                onClick={() => {
                  onClearRecentListening();
                  handleClearSearchHistory();
                  setPrivacyClearNote(true);
                  window.setTimeout(() => setPrivacyClearNote(false), 2200);
                }}
              >
                {privacyClearNote ? "Activity wiped ✓" : "Clear all activity"}
              </button>
            </div>
          </section>
        </div>
      )}

      {activeTab === "library" && (
        <div className="settings-tab-stack">
          <section className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">COLLECTION RULES</span>
                <h2>Library Organization</h2>
              </div>
            </div>

            <div className="settings-row">
              <div>
                <strong>Hide duplicate songs across platforms</strong>
                <small>Collapse matching tracks from different sources or SoundCloud uploaders (keeps Local copies).</small>
              </div>
              <SettingSwitch
                checked={hideDuplicates}
                label="Hide duplicate songs"
                onToggle={toggleHideDuplicates}
              />
            </div>

            <div className="settings-row">
              <div>
                <strong>Cover Flow wallpaper</strong>
                <small>
                  {coverflowBackground
                    ? "Using a custom image behind Cover Flow."
                    : "Automatically matches the current track's artist portrait and artwork tint."}
                </small>
              </div>
              <div className="settings-inline-actions">
                <button type="button" className="settings-secondary-button" onClick={onChooseCoverflowBackground}>
                  {coverflowBackground ? "Change image" : "Upload wallpaper"}
                </button>
                {coverflowBackground && (
                  <button type="button" className="settings-secondary-button" onClick={onClearCoverflowBackground}>
                    Use artwork
                  </button>
                )}
              </div>
            </div>
          </section>

          <section className="settings-card">
            <div className="settings-card-heading">
              <div>
                <span className="settings-kicker">STORAGE &amp; CACHE</span>
                <h2>Library Overview &amp; Cleanup</h2>
              </div>
            </div>

            <div className="settings-stats-grid">
              <div className="settings-stat-box">
                <strong>{localTracksCount.toLocaleString()}</strong>
                <span>Local files</span>
              </div>
              <div className="settings-stat-box">
                <strong>{streamingCount.toLocaleString()}</strong>
                <span>Saved streams</span>
              </div>
              <div className="settings-stat-box">
                <strong>{playlistsCount}</strong>
                <span>Playlists</span>
              </div>
            </div>

            <div className="settings-row">
              <div>
                <strong>Clear search history</strong>
                <small>Remove your recent search queries and previewed tracks in Recently Searched.</small>
              </div>
              <button type="button" className="settings-secondary-button" onClick={handleClearSearchHistory}>
                {searchClearNote ? "Cleared ✓" : "Clear search history"}
              </button>
            </div>

            <div className="settings-row">
              <div>
                <strong>Clear listening history</strong>
                <small>Reset the Recently Played list without deleting any tracks or favourites.</small>
              </div>
              <button
                type="button"
                className="settings-secondary-button"
                onClick={() => {
                  onClearRecentListening();
                  setHistoryClearNote(true);
                  window.setTimeout(() => setHistoryClearNote(false), 2200);
                }}
              >
                {historyClearNote ? "Cleared ✓" : "Clear recent plays"}
              </button>
            </div>

            <div className="settings-danger-row">
              <div>
                <strong>Remove all saved streaming tracks</strong>
                <small>Clears saved SoundCloud, Spotify, and YouTube songs from your library (local files stay).</small>
              </div>
              <button
                type="button"
                className="settings-secondary-button is-danger"
                disabled={streamingCount === 0}
                onClick={onClearStreamingTracks}
              >
                Clear streams ({streamingCount})
              </button>
            </div>
          </section>
        </div>
      )}
      </div>
    </section>
  );
}
