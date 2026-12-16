import { useEffect, useState } from "react";
import type { CSSProperties, MouseEvent as ReactMouseEvent, RefObject } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isTauriDesktopRuntime } from "../providers/dspWebview";
import type { Track } from "../types/music";
import { primaryArtistName, sourceLabel } from "../types/music";
import { SourceLogo } from "./Icon";

const coverflowArtistPhotoCache = new Map<string, string | null>();

function formatAmbientClock(date: Date): string {
  const hours = date.getHours() % 12 || 12;
  const minutes = String(date.getMinutes()).padStart(2, "0");
  return `${hours}:${minutes}`;
}

export function CoverFlowView({
  tracks,
  activeTrack,
  shownTrack,
  resolvedArtist,
  currentTrack,
  isPlaying,
  isShuffle,
  isFastQueueSwitch,
  showClock = true,
  allowExternalLookups = true,
  geniusToken,
  coverflowBackground,
  coverflowBackgroundIsVideo = false,
  coverflowBackgroundInputRef,
  coverflowOrder,
  coverflowTrackIndex,
  playbackContext,
  onBackgroundChange,
  onClearBackground,
  onSelectCoverflowTrack,
  onPreviousTrack,
  onNextTrack,
  onOpenCollection,
  onOpenTrackMenu,
}: {
  tracks: Track[];
  activeTrack: Track | null;
  shownTrack?: Track;
  resolvedArtist?: string;
  currentTrack: number | null;
  isPlaying: boolean;
  isShuffle: boolean;
  isFastQueueSwitch: boolean;
  showClock?: boolean;
  allowExternalLookups?: boolean;
  geniusToken?: string;
  coverflowBackground: string | null;
  coverflowBackgroundIsVideo?: boolean;
  coverflowBackgroundInputRef: RefObject<HTMLInputElement | null>;
  coverflowOrder: number[];
  coverflowTrackIndex: number;
  playbackContext?: string;
  onBackgroundChange: (file: File | null) => void;
  onClearBackground: () => void;
  onSelectCoverflowTrack: (index: number, queueIndex: number) => void;
  onPreviousTrack: () => void;
  onNextTrack: () => void;
  onOpenCollection: (kind: "artist" | "album", value: string, artist?: string) => void;
  onOpenTrackMenu: (event: ReactMouseEvent<HTMLElement>, index: number) => void;
}) {
  const [clockLabel, setClockLabel] = useState(() => formatAmbientClock(new Date()));
  const stageArtist = resolvedArtist || primaryArtistName(shownTrack?.artist || activeTrack?.artist);
  const [artistBackdrop, setArtistBackdrop] = useState<string | null>(null);
  const [bgAdjustOpen, setBgAdjustOpen] = useState(false);
  const [bgDim, setBgDim] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("untitled-bg-dim"));
      return Number.isFinite(saved) ? Math.max(0, Math.min(0.85, saved)) : 0.35;
    } catch {
      return 0.35;
    }
  });
  const [bgBlur, setBgBlur] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem("untitled-bg-blur"));
      return Number.isFinite(saved) ? Math.max(0, Math.min(24, saved)) : 0;
    } catch {
      return 0;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem("untitled-bg-dim", String(bgDim));
      localStorage.setItem("untitled-bg-blur", String(bgBlur));
    } catch {
      /* ignore */
    }
  }, [bgDim, bgBlur]);

  useEffect(() => {
    const clean = stageArtist.trim();
    if (
      !allowExternalLookups ||
      coverflowBackground ||
      !isTauriDesktopRuntime() ||
      !clean ||
      clean === "Unknown artist" ||
      !/[\p{L}\p{N}]/u.test(clean)
    ) {
      setArtistBackdrop(null);
      return;
    }
    const cacheKey = `${clean.toLowerCase()}::${geniusToken || ""}`;
    if (coverflowArtistPhotoCache.has(cacheKey)) {
      setArtistBackdrop(coverflowArtistPhotoCache.get(cacheKey) ?? null);
      return;
    }
    let cancelled = false;
    void invoke<string | null>("find_artist_portrait", {
      artist: clean,
      geniusToken: geniusToken?.trim() || null,
    })
      .then((url) => {
        const valid = typeof url === "string" && /^https:\/\//i.test(url) ? url : null;
        if (!valid) {
          coverflowArtistPhotoCache.set(cacheKey, null);
          if (!cancelled) setArtistBackdrop(null);
          return;
        }
        const probe = new Image();
        probe.onload = () => {
          const highRes = probe.naturalWidth >= 420 ? valid : null;
          coverflowArtistPhotoCache.set(cacheKey, highRes);
          if (!cancelled) setArtistBackdrop(highRes);
        };
        probe.onerror = () => {
          coverflowArtistPhotoCache.set(cacheKey, null);
          if (!cancelled) setArtistBackdrop(null);
        };
        probe.src = valid;
      })
      .catch(() => {
        if (!cancelled) setArtistBackdrop(null);
      });
    return () => {
      cancelled = true;
    };
  }, [stageArtist, geniusToken, coverflowBackground, allowExternalLookups]);

  useEffect(() => {
    const syncClock = () => {
      const next = formatAmbientClock(new Date());
      setClockLabel((prev) => (prev === next ? prev : next));
    };
    syncClock();
    const timer = window.setInterval(syncClock, 1000);
    window.addEventListener("focus", syncClock);
    document.addEventListener("visibilitychange", syncClock);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", syncClock);
      document.removeEventListener("visibilitychange", syncClock);
    };
  }, []);

  const coverflowVisibleCount = Math.min(7, coverflowOrder.length);
  const coverflowStartOffset = -Math.floor(coverflowVisibleCount / 2);
  const coverflowOffsets = Array.from({ length: coverflowVisibleCount }, (_, index) => coverflowStartOffset + index);

  return (
    <div
      className={`coverflow-wrap${isFastQueueSwitch ? " queue-fast-switch" : ""}`}
      style={
        {
          "--custom-bg-dim": String(bgDim),
          "--custom-bg-blur": `${bgBlur}px`,
        } as CSSProperties
      }
    >
      <div className="coverflow-background-tools">
        <input
          ref={coverflowBackgroundInputRef}
          className="coverflow-background-input"
          type="file"
          accept="image/*,.gif,video/mp4,video/webm,.mp4,.webm,.mov"
          onChange={(event) => {
            onBackgroundChange(event.target.files?.[0] || null);
            event.target.value = "";
          }}
        />
        <button
          className="coverflow-background-button"
          onClick={() => coverflowBackgroundInputRef.current?.click()}
          title="Choose a custom image, GIF, or looping video background"
        >
          {coverflowBackground ? "CHANGE BACKGROUND" : "CUSTOM BACKGROUND"}
        </button>
        {coverflowBackground && (
          <>
            <button
              type="button"
              className={`coverflow-background-reset${bgAdjustOpen ? " is-active" : ""}`}
              onClick={() => setBgAdjustOpen((v) => !v)}
              title="Adjust background dim and blur"
            >
              ADJUST
            </button>
            <button
              className="coverflow-background-reset"
              onClick={() => {
                setBgAdjustOpen(false);
                onClearBackground();
              }}
              title="Return to the default album-art background"
            >
              RESET
            </button>
          </>
        )}
        {coverflowBackground && bgAdjustOpen && (
          <div className="coverflow-bg-adjust">
            <label>
              <span>Dim · {Math.round(bgDim * 100)}%</span>
              <input
                type="range"
                min={0}
                max={0.85}
                step={0.05}
                value={bgDim}
                onChange={(e) => setBgDim(Number(e.target.value))}
              />
            </label>
            <label>
              <span>Blur · {bgBlur}px</span>
              <input
                type="range"
                min={0}
                max={24}
                step={1}
                value={bgBlur}
                onChange={(e) => setBgBlur(Number(e.target.value))}
              />
            </label>
          </div>
        )}
      </div>
      {coverflowBackground && (
        <>
          {coverflowBackgroundIsVideo ? (
            <video
              key={coverflowBackground}
              className="coverflow-custom-background coverflow-custom-video"
              src={coverflowBackground}
              autoPlay
              loop
              muted
              playsInline
              preload="auto"
              onLoadedData={(e) => {
                void e.currentTarget.play().catch(() => undefined);
              }}
              aria-hidden="true"
            />
          ) : (
            <div
              className="coverflow-custom-background"
              style={{ backgroundImage: `url("${coverflowBackground}")` }}
              aria-hidden="true"
            />
          )}
          <div className="coverflow-custom-scrim" aria-hidden="true" />
        </>
      )}

      {tracks.length === 0 ? (
        <p className="mode-empty">Import your music from Library to see your album artwork here.</p>
      ) : (
        <>
          {artistBackdrop && !coverflowBackground && (
            <div
              className="coverflow-artist-stage"
              style={{ backgroundImage: `url("${artistBackdrop}")` }}
              aria-hidden="true"
            />
          )}
          <div
            className="coverflow-backdrop"
            style={{ backgroundImage: (shownTrack?.artwork || activeTrack?.artwork) ? `url(${shownTrack?.artwork || activeTrack?.artwork})` : undefined }}
          />
          <div className="coverflow-stage-glow" aria-hidden="true" />
          {showClock && (
            <div className="coverflow-ambient-clock" aria-hidden="true">
              {clockLabel}
            </div>
          )}
          <div
            className="coverflow-row"
            onMouseMove={(event) => {
              const bounds = event.currentTarget.getBoundingClientRect();
              const pointerX = (event.clientX - bounds.left) / bounds.width;
              const shift = (0.5 - pointerX) * 34;
              event.currentTarget.style.setProperty("--row-shift", `${shift}px`);
            }}
            onMouseLeave={(event) => {
              event.currentTarget.style.setProperty("--row-shift", "0px");
            }}
          >
            {coverflowOffsets.map((offset) => {
              const count = coverflowOrder.length;
              if (count === 0) return null;
              const queueIndex = (((coverflowTrackIndex + offset) % count) + count) % count;
              const index = coverflowOrder[queueIndex];
              const track = tracks[index];
              if (!track) return null;
              return (
                <button
                  key={`${track.id}-${index}`}
                  className={`cover-card position-${offset}`}
                  onClick={() => onSelectCoverflowTrack(index, queueIndex)}
                  onContextMenu={(event) => onOpenTrackMenu(event, index)}
                  aria-label={`Play ${track.title}`}
                  title={`${track.title} — ${track.artist}`}
                >
                  <div className="cover-card-media">
                    {track.artwork ? (
                      <img src={track.artwork} alt={`${track.title} album artwork`} />
                    ) : (
                      <span className="cover-fallback">✳</span>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
          {shownTrack && (
            <div className="coverflow-stage-title">
              <strong>{shownTrack.title}</strong>
            </div>
          )}
          <div className="coverflow-dots" role="tablist" aria-label="Carousel position">
            {coverflowOffsets.map((offset) => {
              const count = coverflowOrder.length;
              if (count === 0) return null;
              const queueIndex = (((coverflowTrackIndex + offset) % count) + count) % count;
              const index = coverflowOrder[queueIndex];
              const track = tracks[index];
              if (!track) return null;
              return (
                <button
                  key={`dot-${offset}`}
                  type="button"
                  className={offset === 0 ? "is-active" : undefined}
                  onClick={() => onSelectCoverflowTrack(index, queueIndex)}
                  aria-label={`Jump to ${track.title}`}
                  title={`${track.title} — ${track.artist}`}
                />
              );
            })}
          </div>
          <div className="coverflow-nav">
            <button onClick={onPreviousTrack} aria-label="Previous song">
              ‹
            </button>
            <span className="coverflow-position">
              {String(coverflowTrackIndex + 1).padStart(2, "0")} / {String(coverflowOrder.length).padStart(2, "0")}
            </span>
            <button onClick={onNextTrack} aria-label="Next song">
              ›
            </button>
          </div>
          <div
            className="coverflow-now"
            onContextMenu={(event) => {
              if (currentTrack !== null) onOpenTrackMenu(event, currentTrack);
              else if (shownTrack) onOpenTrackMenu(event, coverflowOrder[coverflowTrackIndex]);
            }}
          >
            <div className="coverflow-release-links">
              <button
                className="mode-track-artist"
                onClick={() => onOpenCollection("artist", resolvedArtist || primaryArtistName(shownTrack?.artist))}
              >
                {resolvedArtist || shownTrack?.artist}
              </button>
              {shownTrack?.album && (
                <button
                  className="mode-track-album"
                  onClick={() =>
                    onOpenCollection(
                      "album",
                      shownTrack.album || "",
                      resolvedArtist || primaryArtistName(shownTrack.artist),
                    )
                  }
                >
                  {shownTrack.album}
                </button>
              )}
            </div>
            <div className="coverflow-queue-note">
              <span className="coverflow-playing-dot" />
              {isPlaying ? "Now playing" : "Ready when you are"} ·{" "}
              {playbackContext || (isShuffle ? "Shuffled song queue" : "Library order")}
              {shownTrack && (
                <span
                  className={`track-source-pill source-${shownTrack.source}`}
                  style={{ marginLeft: 8, display: "inline-flex", alignItems: "center", gap: 4 }}
                >
                  <SourceLogo source={shownTrack.source} size={11} />
                  {sourceLabel(shownTrack.source)}
                </span>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
