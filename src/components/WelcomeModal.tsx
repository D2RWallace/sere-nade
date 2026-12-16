import { useState } from "react";
import type { LibraryView } from "../types/music";
import { THEME_PRESETS, UI_SKINS } from "../theme/themeTokens";
import type { CornerRadiusStyle, PlayerBarStyle, ThemeColorTokens, UiSkinId } from "../theme/themeTokens";
import { Icon } from "./Icon";

export type AccentThemeId = "silver" | "amethyst" | "crimson" | "cyan" | "emerald" | "gold" | "adaptive" | "custom";
export type SurfaceThemeId = "obsidian" | "nebula" | "ocean" | "crimson" | "sunset" | "custom";

export const SURFACE_THEME_OPTIONS: Array<{
  id: SurfaceThemeId;
  label: string;
  preview: string;
}> = [
  { id: "obsidian", label: "Obsidian", preview: "linear-gradient(135deg, #070709, #27272f)" },
  { id: "nebula", label: "Nebula", preview: "linear-gradient(135deg, #0d0820, #3b1d7a)" },
  { id: "ocean", label: "Ocean", preview: "linear-gradient(135deg, #041020, #0369a1)" },
  { id: "crimson", label: "Crimson", preview: "linear-gradient(135deg, #12040a, #9f1239)" },
  { id: "sunset", label: "Sunset", preview: "linear-gradient(135deg, #160916, #b45309)" },
  { id: "custom", label: "Custom", preview: "linear-gradient(135deg, #12101c, var(--custom-surface-color, #ffffff))" },
];

export const ACCENT_SWATCH_OPTIONS: Array<{
  id: AccentThemeId;
  label: string;
  swatch: string;
}> = [
  { id: "silver", label: "Silver", swatch: "linear-gradient(135deg, #ffffff, #a1a1aa)" },
  { id: "adaptive", label: "Match Art", swatch: "conic-gradient(#a78bfa, #38bdf8, #34d399, #fbbf24, #fb7185, #a78bfa)" },
  { id: "amethyst", label: "Amethyst", swatch: "#a78bfa" },
  { id: "crimson", label: "Crimson", swatch: "#fb7185" },
  { id: "cyan", label: "Cyan", swatch: "#38bdf8" },
  { id: "emerald", label: "Emerald", swatch: "#34d399" },
  { id: "gold", label: "Gold", swatch: "#fbbf24" },
];

export function WelcomeModal({
  spaceName,
  onSpaceNameChange,
  uiSkin,
  onUiSkinChange,
  playerBarStyle,
  onPlayerBarStyleChange,
  cornerRadius,
  onCornerRadiusChange,
  themeTokens,
  onApplyThemePreset,
  accentTheme,
  onAccentThemeChange,
  customAccentColor,
  onCustomAccentColorChange,
  startupView,
  onStartupViewChange,
  showSplash,
  onShowSplashChange,
  tracksCount,
  onImportMusicClick,
  onImportSpotifyFile,
  onOpenImportPlaylist,
  onComplete,
}: {
  spaceName: string;
  onSpaceNameChange: (name: string) => void;
  uiSkin: UiSkinId;
  onUiSkinChange: (skin: UiSkinId) => void;
  playerBarStyle: PlayerBarStyle;
  onPlayerBarStyleChange: (style: PlayerBarStyle) => void;
  cornerRadius: CornerRadiusStyle;
  onCornerRadiusChange: (radius: CornerRadiusStyle) => void;
  themeTokens: ThemeColorTokens;
  onApplyThemePreset: (presetId: string) => void;
  accentTheme: AccentThemeId;
  onAccentThemeChange: (accent: AccentThemeId) => void;
  customAccentColor: string;
  onCustomAccentColorChange: (hex: string) => void;
  startupView: LibraryView;
  onStartupViewChange: (view: LibraryView) => void;
  showSplash: boolean;
  onShowSplashChange: (show: boolean) => void;
  tracksCount: number;
  onImportMusicClick: () => void;
  onImportSpotifyFile: () => void;
  onOpenImportPlaylist: () => void;
  onComplete: (openView?: LibraryView) => void;
}) {
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const displaySpace = spaceName.trim() || "Your Space";

  return (
    <div className="modal-backdrop welcome-backdrop" role="dialog" aria-modal="true" aria-label="Welcome setup">
      <div className="modal-card welcome-modal-card">
        <div className="welcome-step-pills">
          {[0, 1, 2].map((idx) => (
            <button
              key={idx}
              type="button"
              className={`welcome-step-pill${step === idx ? " is-active" : step > idx ? " is-done" : ""}`}
              onClick={() => setStep(idx as 0 | 1 | 2)}
            >
              {idx + 1}. {idx === 0 ? "Your Space" : idx === 1 ? "Music" : "Launch"}
            </button>
          ))}
        </div>

        {step === 0 && (
          <div className="welcome-step-body">
            <div className="welcome-hero-head">
              <div>
                <p className="eyebrow">SERE:NADE · BY D2RWALLACE</p>
                <h2>Your music. Your world. Your escape.</h2>
                <p className="welcome-lead">
                  Escape into your sound — local library, SoundCloud, Spotify, and YouTube in one customizable space.
                </p>
              </div>
              <div className="welcome-live-chip">
                <span
                  className="welcome-live-dot"
                  style={{ background: accentTheme === "adaptive" ? "#38bdf8" : themeTokens.accent }}
                />
                <div>
                  <strong>{displaySpace}</strong>
                  <small>{uiSkin.toUpperCase()} SKIN</small>
                </div>
              </div>
            </div>

            <label className="welcome-field">
              <span>Space name</span>
              <input
                type="text"
                maxLength={28}
                value={spaceName}
                onChange={(e) => onSpaceNameChange(e.target.value)}
                placeholder="Your space"
              />
            </label>

            <div className="welcome-field">
              <span>UI Skin</span>
              <div className="skin-picker-grid" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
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

            <div className="welcome-field">
              <span>Theme preset</span>
              <div className="skin-picker-grid" style={{ gridTemplateColumns: "repeat(3, minmax(0, 1fr))" }}>
                {THEME_PRESETS.map((preset) => {
                  const isActive =
                    themeTokens.bg.toLowerCase() === preset.tokens.bg.toLowerCase() &&
                    themeTokens.card.toLowerCase() === preset.tokens.card.toLowerCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      className={`skin-picker-card${isActive ? " is-active" : ""}`}
                      onClick={() => onApplyThemePreset(preset.id)}
                    >
                      <div className="preset-dots-row">
                        {[preset.tokens.bg, preset.tokens.card, preset.tokens.accent].map((c, idx) => (
                          <span
                            key={idx}
                            style={{
                              width: 11,
                              height: 11,
                              borderRadius: 999,
                              background: c,
                              border: "1px solid rgba(255,255,255,0.22)",
                            }}
                          />
                        ))}
                      </div>
                      <strong>{preset.name}</strong>
                      <span>{preset.subtitle}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="welcome-field">
              <span>Accent highlight</span>
              <div className="accent-swatch-row">
                {ACCENT_SWATCH_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className={`accent-swatch-btn${accentTheme === opt.id ? " is-active" : ""}`}
                    onClick={() => onAccentThemeChange(opt.id)}
                    title={opt.label}
                  >
                    <span className="accent-swatch-dot" style={{ background: opt.swatch }} />
                    <small>{opt.label}</small>
                  </button>
                ))}
                <label className={`accent-swatch-btn${accentTheme === "custom" ? " is-active" : ""}`} title="Custom accent color">
                  <input
                    type="color"
                    value={customAccentColor}
                    onChange={(e) => onCustomAccentColorChange(e.target.value)}
                    className="accent-swatch-picker"
                  />
                  <small>Custom</small>
                </label>
              </div>
            </div>
          </div>
        )}

        {step === 1 && (
          <div className="welcome-step-body">
            <p className="eyebrow">STEP 2 · LIBRARY &amp; PLATFORMS</p>
            <h2>Bring your music in</h2>
            <p className="welcome-lead">
              {tracksCount > 0
                ? `You already have ${tracksCount.toLocaleString()} tracks loaded. Add more below or continue.`
                : "Import local files, bring over Spotify playlists with Exportify CSV, or search online."}
            </p>

            <div className="welcome-action-grid">
              <button type="button" className="welcome-action-card" onClick={onImportMusicClick}>
                <Icon name="songs" size={22} />
                <strong>Import Local Folder</strong>
                <small>MP3, FLAC, WAV, M4A with cover art &amp; Audio FX</small>
              </button>
              <button
                type="button"
                className="welcome-action-card"
                onClick={() => {
                  onComplete();
                  onImportSpotifyFile();
                }}
              >
                <Icon name="albums" size={22} />
                <strong>Import Spotify CSV</strong>
                <small>Load full playlists from Exportify CSV or JSON</small>
              </button>
              <button
                type="button"
                className="welcome-action-card"
                onClick={() => {
                  onComplete();
                  onOpenImportPlaylist();
                }}
              >
                <Icon name="plus" size={22} />
                <strong>Import Playlist Link</strong>
                <small>Paste a SoundCloud or YouTube playlist URL</small>
              </button>
              <button
                type="button"
                className="welcome-action-card"
                onClick={() => onComplete("search")}
              >
                <Icon name="search" size={22} />
                <strong>Search Platforms</strong>
                <small>Browse SoundCloud, Spotify, and YouTube Music</small>
              </button>
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="welcome-step-body">
            <p className="eyebrow">STEP 3 · LAYOUT &amp; LAUNCH</p>
            <h2>Finish your setup</h2>
            <p className="welcome-lead">
              Pick your player bar layout and startup screen. You can customize every color token and widget anytime in Settings.
            </p>

            <div className="welcome-field">
              <span>Player bar layout</span>
              <div className="settings-segmented" role="group" aria-label="Player bar layout">
                {(["floating", "docked"] as PlayerBarStyle[]).map((style) => (
                  <button
                    key={style}
                    type="button"
                    className={playerBarStyle === style ? "is-active" : ""}
                    onClick={() => onPlayerBarStyleChange(style)}
                  >
                    {style === "floating" ? "Floating Pill" : "Docked Bar"}
                  </button>
                ))}
              </div>
            </div>

            <div className="welcome-field">
              <span>Corner radius</span>
              <div className="settings-segmented" role="group" aria-label="Corner radius">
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

            <div className="welcome-field">
              <span>Startup screen</span>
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

            <label className="welcome-toggle-row">
              <div>
                <strong>Show launch splash screen</strong>
                <small>Animated intro when the app opens (click anywhere on it to skip).</small>
              </div>
              <input
                type="checkbox"
                checked={showSplash}
                onChange={(e) => onShowSplashChange(e.target.checked)}
              />
            </label>
          </div>
        )}

        <div className="welcome-footer">
          <button type="button" className="settings-secondary-button" onClick={() => onComplete()}>
            Skip setup
          </button>
          <div className="welcome-footer-right">
            {step > 0 && (
              <button
                type="button"
                className="settings-secondary-button"
                onClick={() => setStep((s) => (s > 0 ? ((s - 1) as 0 | 1 | 2) : s))}
              >
                Back
              </button>
            )}
            {step < 2 ? (
              <button
                type="button"
                className="settings-primary"
                onClick={() => setStep((s) => (s < 2 ? ((s + 1) as 0 | 1 | 2) : s))}
              >
                Continue →
              </button>
            ) : (
              <button type="button" className="settings-primary" onClick={() => onComplete()}>
                Enter {displaySpace} →
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
