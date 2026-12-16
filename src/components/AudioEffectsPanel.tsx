import type { CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { AudioPreset, Track } from "../types/music";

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

type EffectKnobConfig = {
  id: string;
  label: string;
  value: number;
  onChange: (value: number) => void;
  wide?: boolean;
};

function sliderStyle(value: number, min: number, max: number): CSSProperties {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return { "--fx-pct": `${pct}%` } as CSSProperties;
}

export function AudioEffectsPanel({
  activeTrack,
  isDesktop,
  dspWebAudioActive,
  audioPreset,
  playbackSpeed,
  preservePitch,
  reverbAmount,
  echoAmount,
  bassBoostAmount,
  muffleAmount,
  spatial8dAmount,
  crossfadeSeconds,
  crossfadeSkipAlbum,
  equalizerEnabled,
  onClose,
  onApplyPreset,
  onChangeSpeed,
  onTogglePreservePitch,
  onChangeReverb,
  onChangeEcho,
  onChangeBassBoost,
  onChangeMuffle,
  onChangeSpatial8d,
  onChangeCrossfadeSeconds,
  onChangeCrossfadeSkipAlbum,
  onOpenEqualizer,
}: {
  activeTrack: Track | null;
  isDesktop: boolean;
  dspWebAudioActive: boolean | null;
  audioPreset: AudioPreset;
  playbackSpeed: number;
  preservePitch: boolean;
  reverbAmount: number;
  echoAmount: number;
  bassBoostAmount: number;
  muffleAmount: number;
  spatial8dAmount: number;
  crossfadeSeconds: number;
  crossfadeSkipAlbum: boolean;
  equalizerEnabled: boolean;
  onClose: () => void;
  onApplyPreset: (preset: AudioPreset) => void;
  onChangeSpeed: (value: number) => void;
  onTogglePreservePitch: (checked: boolean) => void;
  onChangeReverb: (value: number) => void;
  onChangeEcho: (value: number) => void;
  onChangeBassBoost: (value: number) => void;
  onChangeMuffle: (value: number) => void;
  onChangeSpatial8d: (value: number) => void;
  onChangeCrossfadeSeconds: (value: number) => void;
  onChangeCrossfadeSkipAlbum: (skip: boolean) => void;
  onOpenEqualizer: () => void;
}) {
  const pctDelta = Math.round((playbackSpeed - 1) * 100);
  const semitoneNum = 12 * Math.log2(playbackSpeed);
  const semitoneText = Math.abs(semitoneNum) < 0.05 ? "0 st" : `${semitoneNum > 0 ? "+" : ""}${semitoneNum.toFixed(1)} st`;

  const toneEffects: EffectKnobConfig[] = [
    { id: "audio-reverb", label: "Reverb", value: reverbAmount, onChange: onChangeReverb },
    { id: "audio-echo", label: "Echo", value: echoAmount, onChange: onChangeEcho },
    { id: "audio-bass", label: "Bass Boost", value: bassBoostAmount, onChange: onChangeBassBoost },
    { id: "audio-muffle", label: "Lo-Fi Filter", value: muffleAmount, onChange: onChangeMuffle },
    { id: "audio-spatial", label: "8D Spatial Orbit", value: spatial8dAmount, onChange: onChangeSpatial8d, wide: true },
  ];

  const isOriginal =
    audioPreset === "Original" &&
    Math.abs(playbackSpeed - 1) < 0.005 &&
    reverbAmount === 0 &&
    echoAmount === 0 &&
    bassBoostAmount === 0 &&
    muffleAmount === 0 &&
    spatial8dAmount === 0;

  let statusPill: { tone: "live" | "partial" | "muted"; label: string; title: string } | null = null;
  if (activeTrack && activeTrack.source !== "local") {
    if (activeTrack.source === "spotify") {
      statusPill = {
        tone: "muted",
        label: "Spotify DRM",
        title: "Spotify uses Widevine DRM encryption, so speed/pitch and Web Audio DSP cannot process Spotify playback.",
      };
    } else if (!isDesktop) {
      statusPill = {
        tone: "partial",
        label: "Browser Mode",
        title: "Open in Untitled Desktop for full SoundCloud & YouTube Music Reverb, Echo, and EQ DSP injection.",
      };
    } else if (dspWebAudioActive === false && activeTrack.source === "soundcloud") {
      statusPill = {
        tone: "partial",
        label: "Speed + Pitch Live",
        title: "Slowed/Nightcore speed & pitch are live; Reverb/EQ attach automatically on HLS streams.",
      };
    } else {
      statusPill = {
        tone: "live",
        label: "Stream DSP Live",
        title: "Real-time speed, pitch, Reverb, Echo, Bass, Lo-Fi, 8D, and EQ are running directly on this stream.",
      };
    }
  } else if (activeTrack?.source === "local") {
    statusPill = {
      tone: "live",
      label: "Engine Live",
      title: "Full Web Audio DSP engine active on local audio.",
    };
  }

  return createPortal(
    <section className="audio-effects-panel" aria-label="Audio Effects Studio">
      <div className="audio-effects-heading">
        <div className="audio-effects-title-block">
          <span className="audio-effects-kicker">AUDIO STUDIO</span>
          <div className="audio-effects-title-row">
            <h2>Audio Effects</h2>
            {statusPill && (
              <span className={`audio-fx-status is-${statusPill.tone}`} title={statusPill.title}>
                <i />
                {statusPill.label}
              </span>
            )}
          </div>
        </div>
        <button type="button" className="audio-effects-close" onClick={onClose} aria-label="Close audio effects">
          ×
        </button>
      </div>

      {statusPill?.tone === "muted" && (
        <div className="audio-effects-stream-note" role="status">
          {statusPill.title}
        </div>
      )}

      <div className="audio-effects-presets" role="group" aria-label="Effect presets">
        {EFFECT_PRESETS.map((preset) => (
          <button
            type="button"
            key={preset}
            className={audioPreset === preset ? "is-selected" : ""}
            onClick={() => onApplyPreset(preset)}
          >
            {preset}
          </button>
        ))}
      </div>

      <div className="audio-fx-card">
        <div className="audio-fx-card-head">
          <label htmlFor="audio-speed">Speed &amp; Pitch</label>
          <div className="audio-fx-speed-meta">
            <strong>
              {playbackSpeed.toFixed(2)}×{" "}
              <span>
                ({pctDelta >= 0 ? "+" : ""}
                {pctDelta}%{preservePitch ? " · Pitch locked" : ` · ${semitoneText}`})
              </span>
            </strong>
          </div>
        </div>
        <input
          id="audio-speed"
          className="audio-fx-range"
          type="range"
          min="0.5"
          max="1.5"
          step="0.01"
          value={playbackSpeed}
          style={sliderStyle(playbackSpeed, 0.5, 1.5)}
          onChange={(event) => onChangeSpeed(Number(event.target.value))}
          onDoubleClick={() => onChangeSpeed(1)}
        />
        <div className="audio-fx-speed-bar">
          <div className="audio-fx-quick-speeds">
            {[0.8, 0.85, 1, 1.2].map((speed) => (
              <button
                key={speed}
                type="button"
                className={Math.abs(playbackSpeed - speed) < 0.005 ? "is-active" : ""}
                onClick={() => onChangeSpeed(speed)}
              >
                {speed === 1 ? "1.0×" : `${speed}×`}
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`audio-fx-pill-toggle ${preservePitch ? "is-on" : ""}`}
            aria-pressed={preservePitch}
            onClick={() => onTogglePreservePitch(!preservePitch)}
          >
            Keep pitch
          </button>
        </div>
      </div>

      <div className="audio-fx-grid">
        {toneEffects.map((fx) => (
          <div className={`audio-fx-card ${fx.wide ? "is-wide" : ""}`} key={fx.id}>
            <div className="audio-fx-card-head">
              <label htmlFor={fx.id}>{fx.label}</label>
              <strong className={fx.value > 0 ? "is-lit" : ""}>{fx.value}%</strong>
            </div>
            <input
              id={fx.id}
              className="audio-fx-range"
              type="range"
              min="0"
              max="100"
              step="1"
              value={fx.value}
              style={sliderStyle(fx.value, 0, 100)}
              onChange={(event) => fx.onChange(Number(event.target.value))}
              onDoubleClick={() => fx.onChange(0)}
            />
          </div>
        ))}
      </div>

      <div className="audio-fx-card">
        <div className="audio-fx-card-head">
          <label htmlFor="audio-crossfade">Crossfade</label>
          <div className="audio-fx-speed-meta">
            <button
              type="button"
              className={`audio-fx-pill-toggle ${crossfadeSkipAlbum && crossfadeSeconds > 0 ? "is-on" : ""}`}
              aria-pressed={crossfadeSkipAlbum}
              disabled={crossfadeSeconds === 0}
              onClick={() => onChangeCrossfadeSkipAlbum(!crossfadeSkipAlbum)}
              title="Don't crossfade consecutive tracks from the same album"
            >
              Skip album
            </button>
            <strong className={crossfadeSeconds > 0 ? "is-lit" : ""}>
              {crossfadeSeconds === 0 ? "Off" : `${crossfadeSeconds}s`}
            </strong>
          </div>
        </div>
        <input
          id="audio-crossfade"
          className="audio-fx-range"
          type="range"
          min="0"
          max="12"
          step="1"
          value={crossfadeSeconds}
          style={sliderStyle(crossfadeSeconds, 0, 12)}
          onChange={(event) => onChangeCrossfadeSeconds(Number(event.target.value))}
          onDoubleClick={() => onChangeCrossfadeSeconds(0)}
        />
      </div>

      <div className="audio-effects-footer">
        <button
          type="button"
          className={`audio-effects-eq-btn ${equalizerEnabled ? "is-on" : ""}`}
          onClick={onOpenEqualizer}
        >
          <span className="audio-fx-eq-dot" />
          10-Band EQ ({equalizerEnabled ? "On" : "Off"}) ↗
        </button>
        <button
          type="button"
          className="audio-effects-reset-btn"
          disabled={isOriginal}
          onClick={() => onApplyPreset("Original")}
        >
          Reset
        </button>
      </div>
    </section>,
    document.fullscreenElement ?? document.body,
  );
}
