import { invoke } from "@tauri-apps/api/core";

export type DspEffectsPayload = {
  speed: number;
  reverb: number;
  echo: number;
  bass: number;
  muffle: number;
  spatial: number;
  preservePitch: boolean;
  initialVolume?: number;
  eqEnabled: boolean;
  eqGains: number[];
};

export const DEFAULT_DSP_EFFECTS: DspEffectsPayload = {
  speed: 1,
  reverb: 0,
  echo: 0,
  bass: 0,
  muffle: 0,
  spatial: 0,
  preservePitch: false,
  eqEnabled: false,
  eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

export type DspWebviewState = {
  ready: boolean;
  currentTime: number;
  duration: number;
  paused: boolean;
  ended: boolean;
  playbackRate: number;
  webAudioActive: boolean;
  mediaCount: number;
  artwork?: string;
  title?: string;
  artist?: string;
  spectrum?: number[];
};

const activeDspLabels = new Set<string>();
let dspPlayerSeq = 0;

export function isTauriDesktopRuntime(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

export async function openPlatformAuthWindow(
  label: "untitled-auth-sc" | "untitled-auth-ytm" | "untitled-auth-sp",
  url: string,
  title: string,
): Promise<void> {
  if (isTauriDesktopRuntime()) {
    await invoke("open_auth_window", { label, url, title });
    return;
  }
  window.open(url, label, "width=540,height=740,menubar=no,toolbar=no,status=no");
}

export async function openDspWebview(params: {
  label: string;
  url: string;
  x: number;
  y: number;
  width: number;
  height: number;
  focus?: boolean;
  effects: DspEffectsPayload;
}): Promise<void> {
  if (!isTauriDesktopRuntime()) {
    throw new Error("DSP webviews are available in the Untitled desktop app.");
  }
  activeDspLabels.add(params.label);
  try {
    await invoke("open_dsp_webview", {
      label: params.label,
      url: params.url,
      x: params.x,
      y: params.y,
      width: params.width,
      height: params.height,
      focus: Boolean(params.focus),
      effects: params.effects,
    });
  } catch (error) {
    activeDspLabels.delete(params.label);
    throw error;
  }
}

export async function updateDspWebviewBounds(
  label: string,
  bounds: { x: number; y: number; width: number; height: number },
): Promise<void> {
  if (!isTauriDesktopRuntime() || !activeDspLabels.has(label)) return;
  await invoke("update_dsp_webview_bounds", {
    label,
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
  }).catch(() => undefined);
}

export async function closeDspWebview(label: string): Promise<void> {
  activeDspLabels.delete(label);
  if (!isTauriDesktopRuntime()) return;
  await invoke("close_dsp_webview", { label }).catch(() => undefined);
}

export async function applyDspEffectsToWebview(label: string, effects: DspEffectsPayload): Promise<void> {
  if (!isTauriDesktopRuntime() || !activeDspLabels.has(label)) return;
  await invoke("apply_dsp_webview_effects", { label, effects }).catch(() => undefined);
}

export function broadcastDspEffects(effects: DspEffectsPayload): void {
  if (!isTauriDesktopRuntime() || activeDspLabels.size === 0) return;
  activeDspLabels.forEach((label) => {
    void applyDspEffectsToWebview(label, effects);
  });
}

export async function controlDspWebview(
  label: string,
  command: "play" | "pause" | "seek" | "volume" | "mute",
  value?: number,
): Promise<void> {
  if (!isTauriDesktopRuntime() || !activeDspLabels.has(label)) return;
  await invoke("control_dsp_webview", { label, command, value: value ?? null }).catch(() => undefined);
}

export async function queryDspWebviewState(label: string): Promise<DspWebviewState | null> {
  if (!isTauriDesktopRuntime() || !activeDspLabels.has(label)) return null;
  try {
    const raw = await invoke<DspWebviewState | null>("query_dsp_webview_state", { label });
    return raw && typeof raw === "object" ? raw : null;
  } catch {
    return null;
  }
}

export type TauriDspPlayerCallbacks = {
  onDuration: (durationSec: number) => void;
  onMetadata?: (meta: { title?: string; artist?: string; artwork?: string }) => void;
  onPlayState: (isPlaying: boolean) => void;
  onEnded: () => void;
  onStatus?: (status: { webAudioActive: boolean }) => void;
  onSpectrum?: (bins: number[]) => void;
};

export class TauriDspMediaController {
  private currentLabel: string | null = null;
  private currentTimeSec = 0;
  private durationSec = 0;
  private active = false;
  private endedNotified = false;
  private lastPaused: boolean | null = null;
  private lastMetaKey = "";
  private desiredVolume = 0.8;
  private desiredMuted = false;
  private openedAt = 0;
  private pausedSince = 0;
  private hasPlayed = false;
  private pollingInFlight = false;
  private callbacks: TauriDspPlayerCallbacks;

  constructor(callbacks: TauriDspPlayerCallbacks) {
    this.callbacks = callbacks;
  }

  isActive(): boolean {
    return this.active;
  }

  async playStreamUrl(
    url: string,
    volume: number,
    muted: boolean,
    effects: DspEffectsPayload,
  ): Promise<void> {
    const previousLabel = this.currentLabel;
    dspPlayerSeq += 1;
    const nextLabel = `untitled-dsp-player-${dspPlayerSeq}`;

    this.currentLabel = nextLabel;
    this.active = true;
    this.endedNotified = false;
    this.lastPaused = null;
    this.lastMetaKey = "";
    this.currentTimeSec = 0;
    this.durationSec = 0;
    this.openedAt = Date.now();
    this.pausedSince = 0;
    this.hasPlayed = false;
    this.pollingInFlight = false;
    this.desiredVolume = Math.max(0, Math.min(1, volume));
    this.desiredMuted = muted;

    if (previousLabel) {
      void closeDspWebview(previousLabel);
    }

    await openDspWebview({
      label: nextLabel,
      url,
      x: -2400,
      y: -2400,
      width: 240,
      height: 135,
      focus: false,
      effects: { ...effects, initialVolume: this.desiredVolume },
    });
    if (this.currentLabel !== nextLabel) {
      void closeDspWebview(nextLabel);
      return;
    }
    void controlDspWebview(nextLabel, "volume", this.desiredVolume);
    void controlDspWebview(nextLabel, "mute", this.desiredMuted ? 1 : 0);
  }

  pause(): void {
    if (!this.active || !this.currentLabel) return;
    void controlDspWebview(this.currentLabel, "pause");
  }

  resume(): void {
    if (!this.active || !this.currentLabel) return;
    void controlDspWebview(this.currentLabel, "play");
  }

  seekTo(seconds: number): void {
    if (!this.active || !this.currentLabel) return;
    const clamped = Math.max(0, seconds);
    this.currentTimeSec = clamped;
    void controlDspWebview(this.currentLabel, "seek", clamped);
  }

  setVolume(volume: number, muted: boolean): void {
    this.desiredVolume = Math.max(0, Math.min(1, volume));
    const muteChanged = this.desiredMuted !== muted;
    this.desiredMuted = muted;
    if (!this.active || !this.currentLabel) return;
    void controlDspWebview(this.currentLabel, "volume", this.desiredVolume);
    if (muteChanged) {
      void controlDspWebview(this.currentLabel, "mute", this.desiredMuted ? 1 : 0);
    }
  }

  setEffects(effects: DspEffectsPayload): void {
    if (!this.active || !this.currentLabel) return;
    void applyDspEffectsToWebview(this.currentLabel, effects);
  }

  async pollState(): Promise<number> {
    if (!this.active || !this.currentLabel || this.pollingInFlight) return this.currentTimeSec;
    if (Date.now() - this.openedAt < 250) return this.currentTimeSec;

    const label = this.currentLabel;
    this.pollingInFlight = true;
    try {
      const state = await queryDspWebviewState(label);
      if (!state || this.currentLabel !== label) return this.currentTimeSec;

      if (Number.isFinite(state.duration) && state.duration > 0 && Math.abs(state.duration - this.durationSec) > 0.4) {
        this.durationSec = state.duration;
        this.callbacks.onDuration(state.duration);
      }
      if (Number.isFinite(state.currentTime) && state.currentTime >= 0) {
        this.currentTimeSec = state.currentTime;
      }
      this.callbacks.onStatus?.({ webAudioActive: Boolean(state.webAudioActive) });
      if (Array.isArray(state.spectrum) && state.spectrum.length > 0) {
        this.callbacks.onSpectrum?.(state.spectrum);
      }
      if (state.artwork || state.title || state.artist) {
        const metaKey = `${state.artwork || ""}|${state.title || ""}|${state.artist || ""}`;
        if (metaKey !== this.lastMetaKey) {
          this.lastMetaKey = metaKey;
          this.callbacks.onMetadata?.({
            artwork: state.artwork,
            title: state.title,
            artist: state.artist,
          });
        }
      }

      if (state.ready && !state.paused) {
        this.pausedSince = 0;
        this.hasPlayed = true;
        if (this.lastPaused !== false) {
          this.lastPaused = false;
          this.callbacks.onPlayState(true);
        }
      } else if (state.ready && state.paused && this.hasPlayed) {
        if (!this.pausedSince) this.pausedSince = Date.now();
        // Only treat a sustained pause (>2.4s) as paused so buffering or ad transitions never stall playback.
        if (Date.now() - this.pausedSince >= 2400 && this.lastPaused !== true) {
          this.lastPaused = true;
          this.callbacks.onPlayState(false);
        }
      }

      const validDurationEnd =
        this.durationSec > 10 && this.currentTimeSec >= Math.max(5, this.durationSec - 3.5);
      if (state.ended && !this.endedNotified && validDurationEnd) {
        this.endedNotified = true;
        this.callbacks.onEnded();
      }
      return this.currentTimeSec;
    } finally {
      this.pollingInFlight = false;
    }
  }

  getCurrentTime(): number {
    return this.currentTimeSec;
  }

  getDuration(): number {
    return this.durationSec;
  }

  detachForCrossfade(): string | null {
    const label = this.currentLabel;
    this.currentLabel = null;
    this.active = false;
    return label;
  }

  stop(): void {
    this.active = false;
    const label = this.currentLabel;
    this.currentLabel = null;
    if (label) {
      void closeDspWebview(label);
    }
  }

  destroy(): void {
    this.stop();
  }
}
