import { useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, RefObject } from "react";
import type { AudioEffectGraph } from "../audio/effectsGraph";
import type { VisualizerStyle } from "../types/music";
import { Icon } from "./Icon";
import { mountTrippyUnifiedScene } from "./visualizerScenes";
import type { TrippyAct, TrippyPaletteMode } from "./visualizerScenes";

const VISUALIZER_STYLES: VisualizerStyle[] = [
  "Trippy",
  "Spectrum Bars",
  "Waveform",
  "Music Universe",
  "Chrome Orbit",
  "Circular Pulse",
  "Album Visualizer",
  "Particle Flow",
  "Frequency Tunnel",
  "Liquid Motion",
];

function applyRemoteSpectrum(
  bins: Uint8Array,
  remote: number[] | undefined,
  t: number,
  sensitivity: number,
  wave?: Uint8Array,
): boolean {
  if (!remote || remote.length === 0) return false;
  let max = 0;
  for (let i = 0; i < remote.length; i += 1) {
    if (remote[i] > max) max = remote[i];
  }
  if (max <= 1) return false;

  const gain = Math.min(1.5, Math.max(0.5, sensitivity * 0.9));
  const lastIdx = remote.length - 1;
  for (let i = 0; i < bins.length; i += 1) {
    const ratio = i / Math.max(1, bins.length - 1);
    const pos = Math.pow(ratio, 0.78) * lastIdx;
    const lo = Math.floor(pos);
    const hi = Math.min(lastIdx, lo + 1);
    const frac = pos - lo;
    const interp = remote[lo] * (1 - frac) + remote[hi] * frac;
    bins[i] = Math.min(255, Math.max(0, Math.round(interp * gain)));
  }
  if (wave) {
    const bass = ((remote[0] || 0) + (remote[1] || 0) + (remote[2] || 0)) / (3 * 255);
    const mids = ((remote[4] || 0) + (remote[6] || 0) + (remote[8] || 0)) / (3 * 255);
    const amp = 16 + (bass * 54 + mids * 32) * gain;
    for (let i = 0; i < wave.length; i += 1) {
      const p = (i / wave.length) * Math.PI * 6;
      const harmonic = Math.sin(p * 2.1 - t * 6.5) * 0.35;
      wave[i] = Math.min(255, Math.max(0, Math.round(128 + (Math.sin(p + t * 8.2) + harmonic) * amp)));
    }
  }
  return true;
}

function fillStreamingSpectrum(bins: Uint8Array, t: number, sensitivity: number, wave?: Uint8Array) {
  const drive = Math.min(1.35, 0.72 * sensitivity);
  const kickCycle = (t * 1.95) % 1;
  const kick = Math.pow(Math.max(0, 1 - kickCycle * 2.4), 2.2);
  const snareCycle = (t * 1.95 + 0.5) % 1;
  const snare = Math.pow(Math.max(0, 1 - snareCycle * 3.1), 2.5);
  for (let i = 0; i < bins.length; i += 1) {
    const ratio = i / Math.max(1, bins.length - 1);
    const bassWeight = Math.exp(-ratio * 7.5);
    const midWeight = Math.exp(-Math.pow((ratio - 0.24) * 5.2, 2));
    const highWeight = Math.exp(-Math.pow((ratio - 0.56) * 4.2, 2));
    const shimmer = 0.5 + 0.5 * Math.sin(t * (3.1 + ratio * 9.0) + i * 0.43);
    const level =
      (bassWeight * (0.28 + kick * 0.72) + midWeight * (0.22 + snare * 0.58) + highWeight * (0.14 + shimmer * 0.45)) *
      drive;
    bins[i] = Math.min(255, Math.max(0, Math.round(level * 220)));
  }
  if (wave) {
    for (let i = 0; i < wave.length; i += 1) {
      const p = (i / wave.length) * Math.PI * 6;
      const amp = 26 + kick * 34 + snare * 20;
      wave[i] = Math.min(255, Math.max(0, Math.round(128 + Math.sin(p + t * 8.5) * amp * drive)));
    }
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "").trim();
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean.padEnd(6, "0").slice(0, 6);
  const num = Number.parseInt(full, 16);
  if (!Number.isFinite(num)) return [180, 144, 255];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function mixRgb(a: [number, number, number], b: [number, number, number], t: number, alpha = 1): string {
  const k = Math.max(0, Math.min(1, t));
  const r = Math.round(a[0] + (b[0] - a[0]) * k);
  const g = Math.round(a[1] + (b[1] - a[1]) * k);
  const bl = Math.round(a[2] + (b[2] - a[2]) * k);
  return alpha >= 0.999 ? `rgb(${r},${g},${bl})` : `rgba(${r},${g},${bl},${alpha.toFixed(3)})`;
}

function drawSmoothClosedCurve(ctx: CanvasRenderingContext2D, pts: Array<{ x: number; y: number }>) {
  if (pts.length < 3) return;
  const n = pts.length;
  const startX = (pts[n - 1].x + pts[0].x) * 0.5;
  const startY = (pts[n - 1].y + pts[0].y) * 0.5;
  ctx.beginPath();
  ctx.moveTo(startX, startY);
  for (let i = 0; i < n; i += 1) {
    const p0 = pts[i];
    const p1 = pts[(i + 1) % n];
    ctx.quadraticCurveTo(p0.x, p0.y, (p0.x + p1.x) * 0.5, (p0.y + p1.y) * 0.5);
  }
  ctx.closePath();
}

export default function VisualizerStudio({
  analyserRef,
  streamingSpectrumRef,
  artwork,
  title,
  artist,
  onContextMenu,
  isPlaying,
  isShuffle,
  repeatMode,
  onTogglePlayback,
  onPreviousTrack,
  onNextTrack,
  onToggleShuffle,
  onToggleRepeat,
  onOpenAudioEffects,
}: {
  analyserRef: RefObject<AudioEffectGraph | null>;
  streamingSpectrumRef?: RefObject<number[]>;
  artwork?: string;
  title?: string;
  artist?: string;
  onContextMenu?: (event: ReactMouseEvent<HTMLDivElement>) => void;
  isPlaying: boolean;
  isShuffle: boolean;
  repeatMode: "off" | "all" | "one";
  onTogglePlayback: () => void;
  onPreviousTrack: () => void;
  onNextTrack: () => void;
  onToggleShuffle: () => void;
  onToggleRepeat: () => void;
  onOpenAudioEffects: () => void;
}) {
  const [style, setStyle] = useState<VisualizerStyle>(() => {
    try {
      const saved = localStorage.getItem("untitled-visualizer-style");
      if (saved === "Audio Tunnel") return "Trippy";
      if (saved === "Particle Dance") return "Spectrum Bars";
      return saved && VISUALIZER_STYLES.includes(saved as VisualizerStyle)
        ? (saved as VisualizerStyle)
        : "Spectrum Bars";
    } catch {
      return "Spectrum Bars";
    }
  });
  const [primary, setPrimary] = useState(() => {
    try {
      return localStorage.getItem("untitled-visualizer-primary") || "#b490ff";
    } catch {
      return "#b490ff";
    }
  });
  const [secondary, setSecondary] = useState(() => {
    try {
      return localStorage.getItem("untitled-visualizer-secondary") || "#38bdf8";
    } catch {
      return "#38bdf8";
    }
  });
  const [sensitivity, setSensitivity] = useState(() => {
    try {
      return Number(localStorage.getItem("untitled-visualizer-sensitivity") || 1.25);
    } catch {
      return 1.25;
    }
  });
  const [glow, setGlow] = useState(() => {
    try {
      return Number(localStorage.getItem("untitled-visualizer-glow") || 65);
    } catch {
      return 65;
    }
  });
  const [showArtwork, setShowArtwork] = useState(() => {
    try {
      return localStorage.getItem("untitled-visualizer-artwork") !== "off";
    } catch {
      return true;
    }
  });
  const [trippyPhase, setTrippyPhase] = useState<TrippyAct>(() => {
    try {
      const saved = localStorage.getItem("untitled-trippy-phase");
      if (saved === "silk" || saved === "universe" || saved === "chrome" || saved === "horizon") return saved;
      return "auto";
    } catch {
      return "auto";
    }
  });
  const [warpSpeed, setWarpSpeed] = useState(() => {
    try {
      const n = Number(localStorage.getItem("untitled-trippy-speed") || 1.1);
      return Number.isFinite(n) && n >= 0.5 && n <= 2.2 ? n : 1.1;
    } catch {
      return 1.1;
    }
  });
  const [showControls, setShowControls] = useState(false);
  const [isVisualizerFullscreen, setIsVisualizerFullscreen] = useState(false);
  const studioRef = useRef<HTMLDivElement>(null);
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const sensitivityRef = useRef(sensitivity);
  sensitivityRef.current = sensitivity;
  const glowRef = useRef(glow);
  glowRef.current = glow;
  const primaryRef = useRef(primary);
  primaryRef.current = primary;
  const secondaryRef = useRef(secondary);
  secondaryRef.current = secondary;
  const trippyPhaseRef = useRef<TrippyAct>(trippyPhase);
  trippyPhaseRef.current = trippyPhase;
  const warpSpeedRef = useRef(warpSpeed);
  warpSpeedRef.current = warpSpeed;
  const [distortion, setDistortion] = useState(() => {
    try {
      const n = Number(localStorage.getItem("untitled-trippy-distortion") ?? 0.45);
      return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 0.45;
    } catch {
      return 0.45;
    }
  });
  const [particleDensity, setParticleDensity] = useState(() => {
    try {
      const n = Number(localStorage.getItem("untitled-trippy-density") ?? 0.75);
      return Number.isFinite(n) && n >= 0.1 && n <= 1 ? n : 0.75;
    } catch {
      return 0.75;
    }
  });
  const [paletteMode, setPaletteMode] = useState<TrippyPaletteMode>(() => {
    try {
      const stored = localStorage.getItem("untitled-trippy-palette");
      if (stored === "odyssey" || stored === "album" || stored === "rainbow" || stored === "purple-cyan" || stored === "custom") {
        return stored;
      }
      return "odyssey";
    } catch {
      return "odyssey";
    }
  });
  const distortionRef = useRef(distortion);
  distortionRef.current = distortion;
  const particleDensityRef = useRef(particleDensity);
  particleDensityRef.current = particleDensity;
  const paletteModeRef = useRef<TrippyPaletteMode>(paletteMode);
  paletteModeRef.current = paletteMode;
  const [webglFailed, setWebglFailed] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const webglCanvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const syncFullscreen = () => setIsVisualizerFullscreen(document.fullscreenElement === studioRef.current);
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => document.removeEventListener("fullscreenchange", syncFullscreen);
  }, []);

  async function toggleVisualizerFullscreen() {
    const target = studioRef.current;
    if (!target) return;
    try {
      if (document.fullscreenElement === target) await document.exitFullscreen();
      else {
        if (document.fullscreenElement) await document.exitFullscreen();
        await target.requestFullscreen();
      }
    } catch (error) {
      console.warn("Visualizer fullscreen is unavailable:", error);
    }
  }

  useEffect(() => {
    try {
      localStorage.setItem("untitled-visualizer-style", style);
    } catch {
      /* ignore */
    }
  }, [style]);
  useEffect(() => {
    try {
      localStorage.setItem("untitled-visualizer-primary", primary);
      localStorage.setItem("untitled-visualizer-secondary", secondary);
    } catch {
      /* ignore */
    }
  }, [primary, secondary]);
  useEffect(() => {
    try {
      localStorage.setItem("untitled-visualizer-sensitivity", String(sensitivity));
      localStorage.setItem("untitled-visualizer-glow", String(glow));
      localStorage.setItem("untitled-visualizer-artwork", showArtwork ? "on" : "off");
      localStorage.setItem("untitled-trippy-phase", trippyPhase);
      localStorage.setItem("untitled-trippy-speed", String(warpSpeed));
      localStorage.setItem("untitled-trippy-distortion", String(distortion));
      localStorage.setItem("untitled-trippy-density", String(particleDensity));
      localStorage.setItem("untitled-trippy-palette", paletteMode);
    } catch {
      /* ignore */
    }
  }, [sensitivity, glow, showArtwork, trippyPhase, warpSpeed, distortion, particleDensity, paletteMode]);

  // Unified 4-Act 3D WebGL Engine for Trippy (Silk Wave + Music Universe + Chrome Orbit + Neon Horizon)
  useEffect(() => {
    if (style !== "Trippy" && style !== "Music Universe" && style !== "Chrome Orbit") return;
    const canvas = webglCanvasRef.current;
    if (!canvas) return;
    setWebglFailed(false);

    let smoothSubBass = 0;
    let smoothBass = 0;
    let smoothMids = 0;
    let smoothMelody = 0;
    let smoothTreble = 0;
    let avgBass = 0;
    let beatPulse = 0;
    let bins = new Uint8Array(128);

    const readAudio = (dt: number, elapsed: number) => {
      const analyser = analyserRef.current?.analyser;
      if (analyser && bins.length !== analyser.frequencyBinCount) {
        bins = new Uint8Array(analyser.frequencyBinCount);
      }
      if (analyser) analyser.getByteFrequencyData(bins);
      else bins.fill(0);

      let peak = 0;
      for (let i = 0; i < bins.length; i += 1) {
        if (bins[i] > peak) peak = bins[i];
      }
      if (peak <= 1 && isPlayingRef.current) {
        if (!applyRemoteSpectrum(bins, streamingSpectrumRef?.current, elapsed, sensitivityRef.current)) {
          fillStreamingSpectrum(bins, elapsed, sensitivityRef.current);
        }
      }

      const avgRange = (startFrac: number, endFrac: number) => {
        const s = Math.floor(bins.length * startFrac);
        const e = Math.max(s + 1, Math.floor(bins.length * endFrac));
        let sum = 0;
        for (let i = s; i < e; i += 1) sum += bins[i];
        return Math.min(1.8, (sum / ((e - s) * 255)) * sensitivityRef.current);
      };

      const rawSubBass = avgRange(0, 0.03);
      const rawBass = avgRange(0, 0.08);
      const rawMids = avgRange(0.08, 0.34);
      const rawMelody = avgRange(0.22, 0.48);
      const rawTreble = avgRange(0.34, 0.78);
      const subBassRate = rawSubBass > smoothSubBass ? 8.0 : 2.8;
      const bassRate = rawBass > smoothBass ? 7.5 : 2.6;
      const midRate = rawMids > smoothMids ? 7.0 : 3.0;
      const melodyRate = rawMelody > smoothMelody ? 6.5 : 2.8;
      const trebleRate = rawTreble > smoothTreble ? 8.0 : 3.4;
      smoothSubBass += (rawSubBass - smoothSubBass) * (1 - Math.exp(-dt * subBassRate));
      smoothBass += (rawBass - smoothBass) * (1 - Math.exp(-dt * bassRate));
      smoothMids += (rawMids - smoothMids) * (1 - Math.exp(-dt * midRate));
      smoothMelody += (rawMelody - smoothMelody) * (1 - Math.exp(-dt * melodyRate));
      smoothTreble += (rawTreble - smoothTreble) * (1 - Math.exp(-dt * trebleRate));
      avgBass += (smoothBass - avgBass) * (1 - Math.exp(-dt * 1.6));
      if (smoothBass > Math.max(0.26, avgBass * 1.28)) {
        beatPulse = Math.min(0.85, beatPulse + 0.28);
      }
      beatPulse *= Math.exp(-dt * 3.0);

      return {
        subBass: smoothSubBass,
        bass: smoothBass,
        mids: smoothMids,
        melody: smoothMelody,
        treble: smoothTreble,
        beat: beatPulse,
        sensitivity: sensitivityRef.current,
        glow: glowRef.current,
        warpSpeed: warpSpeedRef.current,
        distortion: distortionRef.current,
        particleDensity: particleDensityRef.current,
        paletteMode: paletteModeRef.current,
        phase: trippyPhaseRef.current,
        primaryHex: primaryRef.current,
        secondaryHex: secondaryRef.current,
        bins,
      };
    };

    const forcedAct =
      style === "Music Universe" ? "universe" : style === "Chrome Orbit" ? "chrome" : undefined;
    return mountTrippyUnifiedScene(canvas, readAudio, () => setWebglFailed(true), forcedAct);
  }, [style, analyserRef]);

  useEffect(() => {
    if (style === "Trippy" || style === "Music Universe" || style === "Chrome Orbit") return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;

    let frame = 0;
    let width = 0;
    let height = 0;
    let phase = 0;
    let lastTime = performance.now();
    let avgBass = 0;
    let beatPulse = 0;

    // 240 depth-projected particles for Constellation / Particle Flow
    const starParticles = Array.from({ length: 240 }, () => ({
      angle: Math.random() * Math.PI * 2,
      z: Math.random(),
      orbit: 0.14 + Math.random() * 0.44,
      speed: (Math.random() < 0.5 ? 1 : -1) * (0.18 + Math.random() * 0.55),
      size: 1.1 + Math.random() * 2.4,
      hueBias: Math.random(),
    }));

    // Offscreen glow sprite so particles render as luminous soft orbs instead of flat circles
    const orbSprite = document.createElement("canvas");
    orbSprite.width = 64;
    orbSprite.height = 64;
    const orbCtx = orbSprite.getContext("2d");
    if (orbCtx) {
      const g = orbCtx.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, "rgba(255,255,255,1)");
      g.addColorStop(0.28, "rgba(255,255,255,0.65)");
      g.addColorStop(0.65, "rgba(255,255,255,0.16)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      orbCtx.fillStyle = g;
      orbCtx.fillRect(0, 0, 64, 64);
    }

    const coverImage = artwork ? new Image() : null;
    if (coverImage) coverImage.src = artwork as string;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(canvas);

    let bins = new Uint8Array(128);
    let smoothBins = new Float32Array(128);
    let wave = new Uint8Array(1024);

    const draw = () => {
      frame = requestAnimationFrame(draw);
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastTime) * 0.001);
      lastTime = now;

      const liveSensitivity = sensitivityRef.current;
      const liveGlow = glowRef.current;
      const rgbA = hexToRgb(primaryRef.current);
      const rgbB = hexToRgb(secondaryRef.current);
      const rgbWhite: [number, number, number] = [248, 244, 255];

      const blend = (t: number, alpha = 1) => {
        const w = Math.max(0, Math.min(1, t));
        if (w < 0.72) return mixRgb(rgbA, rgbB, w / 0.72, alpha);
        return mixRgb(rgbB, rgbWhite, (w - 0.72) / 0.28, alpha);
      };

      const graph = analyserRef.current;
      const analyser = graph?.analyser;
      const binCount = analyser?.frequencyBinCount || 128;
      const waveCount = analyser?.fftSize || 1024;
      if (bins.length !== binCount) {
        bins = new Uint8Array(binCount);
        smoothBins = new Float32Array(binCount);
      }
      if (wave.length !== waveCount) wave = new Uint8Array(waveCount);
      if (analyser && graph?.context.state === "running") {
        analyser.getByteFrequencyData(bins);
        analyser.getByteTimeDomainData(wave);
      } else {
        bins.fill(0);
        wave.fill(128);
      }
      let peak2d = 0;
      for (let i = 0; i < bins.length; i += 1) {
        if (bins[i] > peak2d) peak2d = bins[i];
      }
      if (isPlayingRef.current && peak2d <= 1) {
        if (!applyRemoteSpectrum(bins, streamingSpectrumRef?.current, now * 0.001, liveSensitivity, wave)) {
          fillStreamingSpectrum(bins, now * 0.001, liveSensitivity, wave);
        }
      }

      for (let i = 0; i < bins.length; i += 1) {
        const target = bins[i] / 255;
        const rate = target > smoothBins[i] ? 0.36 : 0.14;
        smoothBins[i] += (target - smoothBins[i]) * rate;
      }

      const usableBins = Math.max(16, Math.floor(smoothBins.length * 0.45));
      const barAt = (i: number, count: number) => {
        const t = i / Math.max(1, count - 1);
        const startIdx = Math.floor(Math.pow(t, 1.45) * usableBins);
        const endIdx = Math.min(
          usableBins - 1,
          Math.max(startIdx, Math.floor(Math.pow((i + 1) / Math.max(1, count), 1.45) * usableBins)),
        );
        let peak = 0;
        for (let k = startIdx; k <= endIdx; k += 1) {
          if (smoothBins[k] > peak) peak = smoothBins[k];
        }
        const idle = !isPlayingRef.current ? 0.04 + 0.03 * (0.5 + 0.5 * Math.sin(phase * 1.4 + t * 5)) : 0;
        return Math.min(1.25, Math.max(0.03, peak * liveSensitivity, idle));
      };

      const bass = (barAt(1, 32) + barAt(2, 32) + barAt(3, 32)) / 3;
      const mids = (barAt(9, 32) + barAt(12, 32) + barAt(15, 32)) / 3;
      const treble = (barAt(21, 32) + barAt(25, 32) + barAt(28, 32)) / 3;
      avgBass = avgBass * 0.92 + bass * 0.08;
      if (bass > avgBass + 0.1 && bass > 0.22 && beatPulse < 0.45) {
        beatPulse = Math.min(1, 0.5 + (bass - avgBass) * 1.6);
      } else {
        beatPulse *= Math.pow(0.08, dt);
      }

      phase += dt * (isPlayingRef.current ? 1.15 + bass * 1.1 : 0.55);
      ctx.clearRect(0, 0, width, height);
      const cx = width / 2;
      const cy = height / 2;
      const minSide = Math.min(width, height);

      ctx.save();
      // Soft atmospheric stage bloom centered behind every visualizer
      const stageBloom = ctx.createRadialGradient(cx, cy, minSide * 0.04, cx, cy, minSide * 0.65);
      stageBloom.addColorStop(0, mixRgb(rgbA, rgbB, 0.35, 0.14 + bass * 0.14 + beatPulse * 0.08));
      stageBloom.addColorStop(0.55, mixRgb(rgbB, [16, 10, 38], 0.55, 0.07));
      stageBloom.addColorStop(1, "rgba(6, 4, 16, 0)");
      ctx.fillStyle = stageBloom;
      ctx.fillRect(0, 0, width, height);

      ctx.globalCompositeOperation = "lighter";
      ctx.shadowBlur = liveGlow * 0.36;
      ctx.shadowColor = primaryRef.current;

      if (style === "Spectrum Bars") {
        // Neon Horizon Stage: reflective cyber-glass floor, concentric stage rings, symmetric cyan-to-magenta bar curtain & twin glowing ribbons
        const horizonY = height * 0.76;
        const floorH = height - horizonY;
        const cyan: [number, number, number] = [56, 226, 255];
        const violet: [number, number, number] = [168, 85, 247];
        const magenta: [number, number, number] = [244, 114, 246];

        // 1. Perspective reflective floor grid & concentric glowing stage pedestal
        ctx.save();
        ctx.globalCompositeOperation = "source-over";
        const floorBg = ctx.createLinearGradient(0, horizonY, 0, height);
        floorBg.addColorStop(0, "rgba(28, 12, 68, 0.75)");
        floorBg.addColorStop(0.45, "rgba(10, 6, 30, 0.92)");
        floorBg.addColorStop(1, "rgba(4, 2, 14, 0.98)");
        ctx.fillStyle = floorBg;
        ctx.fillRect(0, horizonY, width, floorH);

        ctx.globalCompositeOperation = "lighter";
        ctx.shadowBlur = 0;

        // Perspective radial floor lines
        const gridCols = 22;
        for (let g = -gridCols; g <= gridCols; g += 1) {
          const topX = cx + g * (width * 0.036);
          const botX = cx + g * (width * 0.145);
          ctx.strokeStyle =
            g % 2 === 0
              ? `rgba(168, 85, 247, ${(0.18 + bass * 0.14).toFixed(3)})`
              : `rgba(56, 189, 248, ${(0.14 + treble * 0.12).toFixed(3)})`;
          ctx.lineWidth = g % 3 === 0 ? 1.3 : 0.8;
          ctx.beginPath();
          ctx.moveTo(topX, horizonY);
          ctx.lineTo(botX, height);
          ctx.stroke();
        }
        // Horizontal foreshortened grid lines
        for (let row = 1; row <= 8; row += 1) {
          const frac = Math.pow(row / 8, 1.85);
          const yLine = horizonY + frac * floorH;
          ctx.strokeStyle = `rgba(186, 152, 255, ${(0.14 + frac * 0.2).toFixed(3)})`;
          ctx.lineWidth = 0.7 + frac * 1.1;
          ctx.beginPath();
          ctx.moveTo(0, yLine);
          ctx.lineTo(width, yLine);
          ctx.stroke();
        }

        // Glowing circular stage pedestal
        const pedY = horizonY + floorH * 0.34;
        const pedRx = Math.min(width * 0.36, 460);
        const pedRy = Math.max(14, floorH * 0.22);
        for (let ring = 2; ring >= 0; ring -= 1) {
          const scale = 1 - ring * 0.14;
          ctx.beginPath();
          ctx.ellipse(cx, pedY, pedRx * scale, pedRy * scale, 0, 0, Math.PI * 2);
          if (ring === 0) {
            ctx.fillStyle = "rgba(8, 6, 26, 0.78)";
            ctx.fill();
          }
          ctx.strokeStyle =
            ring === 1
              ? `rgba(103, 232, 249, ${(0.5 + bass * 0.4).toFixed(3)})`
              : `rgba(196, 160, 255, ${(0.34 + mids * 0.35).toFixed(3)})`;
          ctx.lineWidth = ring === 1 ? 2.2 : 1.2;
          ctx.stroke();
        }
        ctx.restore();

        // 2. Towering symmetric 128-bar neon curtain + glossy floor reflections
        const count = 128;
        const barStep = width / count;
        const barW = Math.max(1.8, barStep * 0.56);
        const maxBarH = height * 0.54;

        ctx.shadowBlur = liveGlow * 0.32;
        ctx.shadowColor = "rgba(168, 85, 247, 0.75)";

        for (let i = 0; i < count; i += 1) {
          const u = i / (count - 1);
          const distFromCenter = Math.abs(u - 0.5) * 2;
          const centerSpire = Math.exp(-Math.pow(distFromCenter * 4.4, 2)) * (0.68 + bass * 0.55 + beatPulse * 0.28);
          const outerWings = Math.pow(distFromCenter, 1.55) * (0.62 + mids * 0.45);
          const valley = 0.16;
          const freqIdx = Math.floor(distFromCenter * (count * 0.48));
          const liveBin = barAt(freqIdx, Math.ceil(count * 0.5));
          const energy = Math.min(1.18, (valley + centerSpire + outerWings) * (0.55 + liveBin * 0.92));
          const h = Math.max(10, energy * maxBarH);
          const x = i * barStep + (barStep - barW) * 0.5;

          const barGrad = ctx.createLinearGradient(x, horizonY - h, x, horizonY);
          barGrad.addColorStop(0, mixRgb(cyan, rgbWhite, 0.45 + liveBin * 0.3, 0.96));
          barGrad.addColorStop(0.28, mixRgb(cyan, violet, 0.42, 0.92));
          barGrad.addColorStop(0.68, mixRgb(violet, magenta, 0.55, 0.85));
          barGrad.addColorStop(1, mixRgb(magenta, rgbWhite, 0.72, 0.95));

          ctx.fillStyle = barGrad;
          ctx.fillRect(x, horizonY - h, barW, h);

          // Mirror reflection onto glossy glass floor
          const reflH = Math.min(floorH * 0.72, h * 0.34);
          const reflGrad = ctx.createLinearGradient(x, horizonY + 2, x, horizonY + 2 + reflH);
          reflGrad.addColorStop(0, mixRgb(magenta, rgbWhite, 0.35, 0.34));
          reflGrad.addColorStop(0.45, mixRgb(violet, cyan, 0.35, 0.16));
          reflGrad.addColorStop(1, "rgba(16, 10, 42, 0)");
          ctx.fillStyle = reflGrad;
          ctx.fillRect(x, horizonY + 2, barW, reflH);
        }

        // Intense glowing horizon flare line
        const horizonGlow = ctx.createLinearGradient(0, horizonY - 26, 0, horizonY + 24);
        horizonGlow.addColorStop(0, "rgba(244, 114, 246, 0)");
        horizonGlow.addColorStop(0.5, `rgba(240, 210, 255, ${(0.48 + bass * 0.36).toFixed(3)})`);
        horizonGlow.addColorStop(1, "rgba(168, 85, 247, 0)");
        ctx.fillStyle = horizonGlow;
        ctx.fillRect(0, horizonY - 26, width, 50);

        // 3. Twin crisscrossing luminous white-violet energy wave ribbons in front of the bars
        for (let ribbon = 0; ribbon < 2; ribbon += 1) {
          ctx.beginPath();
          const steps = 110;
          for (let s = 0; s <= steps; s += 1) {
            const u = s / steps;
            const x = u * width;
            const waveIdx = Math.min(wave.length - 1, Math.floor(u * (wave.length - 1)));
            const wSample = ((wave[waveIdx] - 128) / 128) * (16 + bass * 38);
            const arch =
              ribbon === 0
                ? Math.sin(u * Math.PI * 1.85 + phase * 0.9) * height * 0.14
                : Math.cos(u * Math.PI * 1.9 - phase * 0.85) * height * 0.14;
            const y = horizonY - height * 0.13 + arch * (0.7 + mids * 0.5) + wSample * 0.55;
            if (s === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.shadowBlur = Math.max(12, liveGlow * 0.45);
          ctx.shadowColor = ribbon === 0 ? "#f0abfc" : "#67e8f9";
          ctx.strokeStyle = ribbon === 0 ? "rgba(244, 168, 255, 0.55)" : "rgba(125, 211, 252, 0.5)";
          ctx.lineWidth = 5.5;
          ctx.stroke();
          ctx.strokeStyle = "rgba(255, 255, 255, 0.94)";
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
      } else if (style === "Circular Pulse") {
        const base = minSide * 0.19;
        const count = 96;
        const pulse = 1 + bass * 0.14 + beatPulse * 0.06;
        const innerR = base * pulse;

        // Smooth closed outer harmonic halo ribbon
        const haloPts: Array<{ x: number; y: number }> = [];
        for (let i = 0; i < count; i += 1) {
          const a = (i / count) * Math.PI * 2 - Math.PI / 2 + phase * 0.12;
          const v = barAt(i, count);
          const r = innerR + 18 + v * minSide * 0.18 + Math.sin(a * 6 + phase * 2.2) * 5;
          haloPts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
        }
        drawSmoothClosedCurve(ctx, haloPts);
        const haloGrad = ctx.createRadialGradient(cx, cy, innerR * 0.6, cx, cy, innerR + minSide * 0.24);
        haloGrad.addColorStop(0, mixRgb(rgbA, rgbB, 0.2, 0.08));
        haloGrad.addColorStop(0.65, mixRgb(rgbA, rgbB, 0.6, 0.22 + beatPulse * 0.14));
        haloGrad.addColorStop(1, mixRgb(rgbB, rgbWhite, 0.5, 0.02));
        ctx.fillStyle = haloGrad;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = mixRgb(rgbB, rgbWhite, 0.55, 0.85);
        ctx.stroke();

        // Radial rounded bars
        ctx.lineCap = "round";
        for (let i = 0; i < count; i += 1) {
          const t = i / (count - 1);
          const a = (i / count) * Math.PI * 2 - Math.PI / 2;
          const v = barAt(i, count);
          const outer = innerR + 6 + v * minSide * 0.155;
          ctx.strokeStyle = blend(t, 0.5 + v * 0.5);
          ctx.lineWidth = 1.6 + v * 2.6;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * innerR, cy + Math.sin(a) * innerR);
          ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
          ctx.stroke();
        }

        // Core orbital rings
        ctx.lineWidth = 1.4;
        ctx.strokeStyle = mixRgb(rgbA, rgbWhite, 0.5, 0.65);
        ctx.beginPath();
        ctx.arc(cx, cy, innerR * 0.92, phase * 0.4, phase * 0.4 + Math.PI * 1.45);
        ctx.stroke();
        ctx.strokeStyle = mixRgb(rgbB, rgbWhite, 0.4, 0.45);
        ctx.beginPath();
        ctx.arc(cx, cy, innerR * (1.28 + beatPulse * 0.22), -phase * 0.3, -phase * 0.3 + Math.PI * 1.2);
        ctx.stroke();
      } else if (style === "Album Visualizer") {
        const bassScale = 1 + bass * 0.04 + beatPulse * 0.025;
        const coverSize = Math.min(minSide * 0.38, width * 0.28, height * 0.56) * bassScale;
        const coverX = cx - coverSize / 2;
        const coverY = cy - coverSize / 2;
        const ringRadius = coverSize * 0.66;
        const count = 128;

        // Ambient smooth outer wave behind the album ring
        const auraPts: Array<{ x: number; y: number }> = [];
        for (let i = 0; i < 64; i += 1) {
          const a = (i / 64) * Math.PI * 2 + phase * 0.16;
          const v = barAt(i, 64);
          const r = ringRadius + 14 + v * minSide * 0.14;
          auraPts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
        }
        drawSmoothClosedCurve(ctx, auraPts);
        ctx.strokeStyle = mixRgb(rgbA, rgbB, 0.5, 0.42 + beatPulse * 0.25);
        ctx.lineWidth = 1.8;
        ctx.stroke();

        // Smooth radial spectrum bars
        ctx.lineCap = "round";
        for (let i = 0; i < count; i += 1) {
          const t = i / (count - 1);
          const angle = (i / count) * Math.PI * 2 - Math.PI / 2;
          const value = barAt(i, count);
          const inner = ringRadius;
          const outer = inner + 4 + value * minSide * 0.115;
          ctx.strokeStyle = blend(t, 0.45 + value * 0.55);
          ctx.lineWidth = 1.6 + value * 2.2;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
          ctx.lineTo(cx + Math.cos(angle) * outer, cy + Math.sin(angle) * outer);
          ctx.stroke();
        }

        // Frosted glass album bezel
        ctx.save();
        ctx.globalCompositeOperation = "source-over";
        const pad = 11;
        ctx.shadowBlur = liveGlow * 0.65;
        ctx.shadowColor = primaryRef.current;
        ctx.fillStyle = "rgba(22, 16, 46, 0.78)";
        ctx.beginPath();
        ctx.roundRect(coverX - pad, coverY - pad, coverSize + pad * 2, coverSize + pad * 2, 22);
        ctx.fill();
        ctx.strokeStyle = "rgba(232, 220, 255, 0.36)";
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.shadowBlur = 0;

        ctx.beginPath();
        ctx.roundRect(coverX, coverY, coverSize, coverSize, 14);
        ctx.clip();
        if (coverImage && coverImage.complete && coverImage.naturalWidth > 0) {
          const imageRatio = coverImage.naturalWidth / coverImage.naturalHeight;
          let sx = 0;
          let sy = 0;
          let sw = coverImage.naturalWidth;
          let sh = coverImage.naturalHeight;
          if (imageRatio > 1) {
            sw = coverImage.naturalHeight;
            sx = (coverImage.naturalWidth - sw) / 2;
          } else {
            sh = coverImage.naturalWidth;
            sy = (coverImage.naturalHeight - sh) / 2;
          }
          ctx.drawImage(coverImage, sx, sy, sw, sh, coverX, coverY, coverSize, coverSize);
        } else {
          const fallback = ctx.createLinearGradient(coverX, coverY, coverX + coverSize, coverY + coverSize);
          fallback.addColorStop(0, primaryRef.current);
          fallback.addColorStop(1, secondaryRef.current);
          ctx.fillStyle = fallback;
          ctx.fillRect(coverX, coverY, coverSize, coverSize);
          ctx.fillStyle = "rgba(12,8,28,.65)";
          ctx.font = `700 ${Math.max(12, coverSize * 0.085)}px Manrope, sans-serif`;
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillText("SERE:NADE", cx, cy);
        }
        ctx.restore();
      } else if (style === "Waveform") {
        // Silk Wave: pure black void with 3D volumetric dotted/mesh violet & ice-blue ribbon waves
        ctx.save();
        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = "#020106";
        ctx.fillRect(0, 0, width, height);

        // Luminous white-cyan-violet central core glow
        ctx.globalCompositeOperation = "lighter";
        const coreBloom = ctx.createRadialGradient(cx, cy, 4, cx, cy, minSide * (0.38 + bass * 0.14));
        coreBloom.addColorStop(0, `rgba(224, 242, 255, ${(0.34 + beatPulse * 0.22).toFixed(3)})`);
        coreBloom.addColorStop(0.28, mixRgb(rgbB, rgbA, 0.48, 0.22 + bass * 0.14));
        coreBloom.addColorStop(0.65, mixRgb(rgbA, [120, 72, 240], 0.5, 0.08));
        coreBloom.addColorStop(1, "rgba(2, 1, 6, 0)");
        ctx.fillStyle = coreBloom;
        ctx.fillRect(0, 0, width, height);

        const pointsCount = 108;
        const sheets = 3;
        const threadsPerSheet = 11;
        const hasSignal = isPlayingRef.current || peak2d > 1;
        ctx.shadowBlur = 0;

        for (let s = 0; s < sheets; s += 1) {
          const sheetShift = (s - 1) * 0.72;
          const baseSign = s === 1 ? -1 : 1;
          const sheetPtsTop: Array<{ x: number; y: number }> = [];
          const sheetPtsBot: Array<{ x: number; y: number }> = [];

          for (let i = 0; i < pointsCount; i += 1) {
            const t = i / (pointsCount - 1);
            const x = t * width;
            const taper = Math.pow(Math.sin(t * Math.PI), 1.45);
            const centerFocus = 0.45 + 0.55 * Math.exp(-Math.pow((t - 0.5) * 3.1, 2));
            const waveIdx = Math.min(wave.length - 1, Math.floor(t * (wave.length - 1)));
            const liveSample = hasSignal ? (wave[waveIdx] - 128) / 128 : 0;
            const binVal = barAt(Math.floor(Math.abs(t - 0.5) * 48), 24);

            const carrier =
              Math.sin(t * Math.PI * (4.6 + s * 1.4) + phase * (1.35 + s * 0.28) + sheetShift) *
              (0.55 + binVal * 0.85);
            const overtone =
              Math.cos(t * Math.PI * (9.2 - s * 1.6) - phase * (1.9 + s * 0.2) + s * 1.7) *
              (0.28 + mids * 0.52);

            const amp =
              height *
              (0.27 - s * 0.032) *
              taper *
              centerFocus *
              (0.75 + liveSensitivity * 0.35 + bass * 0.28);

            const offsetY = (carrier * 0.68 + overtone * 0.32 + liveSample * 0.42) * amp * baseSign;
            const spread = (0.35 + Math.abs(carrier) * 0.7 + binVal * 0.55) * amp * 0.58;
            sheetPtsTop.push({ x, y: cy + offsetY - spread });
            sheetPtsBot.push({ x, y: cy + offsetY + spread });
          }

          for (let th = 0; th < threadsPerSheet; th += 1) {
            const frac = th / (threadsPerSheet - 1);
            const edgeFade = 1 - Math.abs(frac - 0.5) * 1.35;
            ctx.beginPath();
            for (let i = 0; i < pointsCount; i += 1) {
              const pTop = sheetPtsTop[i];
              const pBot = sheetPtsBot[i];
              const px = pTop.x;
              const py = pTop.y + (pBot.y - pTop.y) * frac;
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            const isCoreThread = Math.abs(frac - 0.5) < 0.12;
            const threadGrad = ctx.createLinearGradient(0, cy, width, cy);
            const alpha = (isCoreThread ? 0.62 : 0.16 + edgeFade * 0.22) * (s === 0 ? 1 : 0.72);
            threadGrad.addColorStop(0, mixRgb(rgbA, rgbB, 0.2, 0));
            threadGrad.addColorStop(0.22, mixRgb(rgbA, [186, 148, 255], 0.5, alpha));
            threadGrad.addColorStop(
              0.5,
              isCoreThread
                ? `rgba(236, 248, 255, ${Math.min(0.95, alpha * 1.5).toFixed(3)})`
                : mixRgb(rgbB, rgbWhite, 0.45, alpha * 1.2),
            );
            threadGrad.addColorStop(0.78, mixRgb(rgbA, [186, 148, 255], 0.5, alpha));
            threadGrad.addColorStop(1, mixRgb(rgbB, rgbA, 0.2, 0));
            ctx.strokeStyle = threadGrad;
            ctx.lineWidth = isCoreThread ? 1.7 : 0.85;
            ctx.stroke();
          }

          if (s < 2) {
            for (let i = 3; i < pointsCount - 3; i += 2) {
              const pTop = sheetPtsTop[i];
              const pBot = sheetPtsBot[i];
              const span = Math.abs(pBot.y - pTop.y);
              if (span < 8) continue;
              const t = i / (pointsCount - 1);
              const centerBoost = Math.exp(-Math.pow((t - 0.5) * 3.0, 2));
              ctx.strokeStyle = mixRgb(
                rgbA,
                rgbB,
                centerBoost * 0.7,
                (0.08 + centerBoost * 0.18 + treble * 0.12) * (s === 0 ? 1 : 0.7),
              );
              ctx.lineWidth = 0.7;
              ctx.setLineDash([1.6, 3.2]);
              ctx.beginPath();
              ctx.moveTo(pTop.x, pTop.y);
              ctx.lineTo(pBot.x, pBot.y);
              ctx.stroke();
            }
            ctx.setLineDash([]);
          }
        }

        // Blazing pure white-cyan central spine beam
        ctx.beginPath();
        for (let i = 0; i < pointsCount; i += 1) {
          const t = i / (pointsCount - 1);
          const taper = Math.pow(Math.sin(t * Math.PI), 1.6);
          const waveIdx = Math.min(wave.length - 1, Math.floor(t * (wave.length - 1)));
          const sample = hasSignal ? (wave[waveIdx] - 128) / 128 : Math.sin(t * 14 + phase * 1.4) * 0.08;
          const y = cy + sample * height * 0.11 * taper;
          if (i === 0) ctx.moveTo(t * width, y);
          else ctx.lineTo(t * width, y);
        }
        ctx.shadowBlur = Math.max(14, liveGlow * 0.45);
        ctx.shadowColor = "#93c5fd";
        ctx.strokeStyle = "rgba(235, 248, 255, 0.92)";
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.restore();
      } else if (style === "Particle Flow") {
        // Depth-projected swirling nebula & glowing constellation links
        const projected: Array<{ x: number; y: number; r: number; t: number; z: number }> = [];
        for (let i = 0; i < starParticles.length; i += 1) {
          const p = starParticles[i];
          const band = barAt(i % 24, 24);
          p.z -= dt * (0.14 + bass * 0.5 + beatPulse * 0.35);
          if (p.z <= 0.04) p.z += 0.96;
          p.angle += dt * p.speed * (0.25 + mids * 1.15);

          const depth = 1 / (0.22 + p.z * 1.25);
          const radial = minSide * p.orbit * depth * (0.55 + bass * 0.18);
          const x = cx + Math.cos(p.angle) * radial;
          const y = cy + Math.sin(p.angle) * radial * 0.72;
          const r = (p.size + band * 3.8 + beatPulse * 1.8) * depth * 0.9;
          projected.push({ x, y, r, t: p.hueBias, z: p.z });

          const orbSize = r * 4.2;
          ctx.globalAlpha = Math.min(0.95, (1 - p.z * 0.75) * (0.45 + band * 0.6));
          ctx.drawImage(orbSprite, x - orbSize / 2, y - orbSize / 2, orbSize, orbSize);
        }

        // Draw delicate constellation links between close luminous neighbors
        ctx.lineWidth = 0.8;
        const maxDistSq = Math.pow(minSide * 0.12, 2);
        for (let i = 0; i < Math.min(90, projected.length); i += 1) {
          const a = projected[i];
          for (let j = i + 1; j < Math.min(90, projected.length); j += 1) {
            const b = projected[j];
            const dx = a.x - b.x;
            const dy = a.y - b.y;
            const distSq = dx * dx + dy * dy;
            if (distSq < maxDistSq) {
              const fade = 1 - distSq / maxDistSq;
              ctx.strokeStyle = blend((a.t + b.t) * 0.5, fade * (0.14 + treble * 0.25));
              ctx.beginPath();
              ctx.moveTo(a.x, a.y);
              ctx.lineTo(b.x, b.y);
              ctx.stroke();
            }
          }
        }
        ctx.globalAlpha = 1;
      } else if (style === "Frequency Tunnel") {
        // Forward-flying 3D perspective frequency rings
        const ringCount = 22;
        const points = 72;
        const flyOffset = (phase * 0.42) % 1;
        for (let idx = 0; idx < ringCount; idx += 1) {
          const depth = (idx / ringCount + flyOffset) % 1; // 0 = far, 1 = near camera
          const perspective = Math.pow(depth, 2.05);
          const baseRadius = minSide * (0.04 + perspective * 0.62);
          const twist = (1 - depth) * 1.4 + phase * 0.25;
          const fade = Math.sin(depth * Math.PI); // smoothly fade in from center & out near lens
          const pts: Array<{ x: number; y: number }> = [];
          for (let p = 0; p < points; p += 1) {
            const a = (p / points) * Math.PI * 2 + twist;
            const v = barAt(p, points);
            const ripple =
              (v * minSide * 0.085 + Math.sin(a * 4 - phase * 2.2 + depth * 6) * 8) * (0.3 + perspective * 0.8);
            const rr = baseRadius + ripple * (1 + beatPulse * 0.25);
            pts.push({
              x: cx + Math.cos(a) * rr + Math.sin(phase * 0.8 + (1 - depth) * 2) * (1 - depth) * 26,
              y: cy + Math.sin(a) * rr + Math.cos(phase * 0.7 + (1 - depth) * 2) * (1 - depth) * 18,
            });
          }
          drawSmoothClosedCurve(ctx, pts);
          ctx.strokeStyle = blend(depth, fade * (0.28 + bass * 0.45 + treble * 0.25));
          ctx.lineWidth = 0.9 + perspective * 2.8;
          ctx.stroke();
        }
      } else if (style === "Liquid Motion") {
        // Layered flowing aurora silk ribbons
        const layers = 6;
        for (let layer = 0; layer < layers; layer += 1) {
          const tLayer = layer / (layers - 1);
          const yBase = height * (0.34 + tLayer * 0.34);
          const amp = height * (0.065 + tLayer * 0.018);
          const pts: Array<{ x: number; y: number }> = [];
          const steps = 64;
          for (let i = 0; i <= steps; i += 1) {
            const t = i / steps;
            const x = t * width;
            const v = barAt(i, steps + 1);
            const y =
              yBase +
              Math.sin(t * 7.2 + phase * (0.65 + layer * 0.14) + layer * 1.1) * amp * (0.5 + v * 1.35) +
              Math.cos(t * 14.5 - phase * 0.8 + layer * 0.7) * amp * (0.22 + mids * 0.35);
            pts.push({ x, y });
          }

          ctx.beginPath();
          ctx.moveTo(pts[0].x, pts[0].y);
          for (let i = 0; i < pts.length - 1; i += 1) {
            const xc = (pts[i].x + pts[i + 1].x) * 0.5;
            const yc = (pts[i].y + pts[i + 1].y) * 0.5;
            ctx.quadraticCurveTo(pts[i].x, pts[i].y, xc, yc);
          }
          ctx.lineTo(width, pts[pts.length - 1].y);

          // Glowing crest stroke right along the fluid wave
          const crestGrad = ctx.createLinearGradient(0, yBase, width, yBase);
          crestGrad.addColorStop(0, mixRgb(rgbA, rgbWhite, 0.2, 0.12));
          crestGrad.addColorStop(0.5, blend(tLayer, 0.42 + bass * 0.38));
          crestGrad.addColorStop(1, mixRgb(rgbB, rgbWhite, 0.3, 0.12));
          ctx.strokeStyle = crestGrad;
          ctx.lineWidth = 2.2 - tLayer * 0.6;
          ctx.stroke();

          // Soft translucent aurora fill beneath the wave crest
          ctx.lineTo(width, height);
          ctx.lineTo(0, height);
          ctx.closePath();
          const fillGrad = ctx.createLinearGradient(0, yBase - amp, 0, height);
          fillGrad.addColorStop(0, blend(tLayer, 0.14 + bass * 0.12));
          fillGrad.addColorStop(1, blend(tLayer, 0.01));
          ctx.fillStyle = fillGrad;
          ctx.fill();
        }
      }
      ctx.restore();
    };
    draw();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [style, analyserRef, artwork, webglFailed]);

  const isWebGLStyle = style === "Trippy" || style === "Music Universe" || style === "Chrome Orbit";

  return (
    <div
      ref={studioRef}
      className={`visualizer-studio${isVisualizerFullscreen ? " is-visualizer-fullscreen" : ""}${
        isWebGLStyle ? " is-trippy-mode" : ""
      }${isWebGLStyle && isVisualizerFullscreen ? " is-trippy-immersive" : ""}`}
      onContextMenu={onContextMenu}
    >
      {showArtwork && artwork && (
        <div className="visualizer-artwork-backdrop" style={{ backgroundImage: `url("${artwork}")` }} />
      )}
      <div
        className="visualizer-studio-top"
        style={{
          display: "flex",
          flex: "0 0 auto",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 14,
          flexWrap: "wrap",
          position: "relative",
          zIndex: 500,
        }}
      >
        <div className="visualizer-track-label">
          <span>NOW PLAYING</span>
          <strong>{title || "Your listening space"}</strong>
          <small>{artist || "Choose a track to begin"}</small>
        </div>
        <div className="visualizer-top-actions">
          {style === "Trippy" && (
            <div className="trippy-phase-pills" role="group" aria-label="Trippy 3D world">
              {(
                [
                  ["auto", "Space Tunnel"],
                  ["hyperspace", "Hyperspace"],
                  ["cosmic", "Cosmic Dream"],
                  ["fractal", "Fractal"],
                ] as Array<[TrippyAct, string]>
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  className={trippyPhase === id ? "is-active" : undefined}
                  onClick={() => setTrippyPhase(id)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <select
            className="visualizer-style-select"
            aria-label="Visualizer style"
            value={style}
            onChange={(event) => {
              setWebglFailed(false);
              setStyle(event.target.value as VisualizerStyle);
            }}
          >
            {VISUALIZER_STYLES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="visualizer-fullscreen-toggle"
            onClick={toggleVisualizerFullscreen}
            title={isVisualizerFullscreen ? "Exit visualizer fullscreen" : "Make visualizer fullscreen"}
            aria-label={isVisualizerFullscreen ? "Exit visualizer fullscreen" : "Make visualizer fullscreen"}
          >
            <Icon name={isVisualizerFullscreen ? "shrink" : "expand"} size={15} />
            <span>{isVisualizerFullscreen ? "EXIT FULL SCREEN" : "FULL SCREEN"}</span>
          </button>
          <button
            type="button"
            className="visualizer-control-toggle"
            aria-expanded={showControls}
            onClick={() => setShowControls((v) => !v)}
          >
            <Icon name="settings" size={14} />
            {showControls ? "CLOSE SETTINGS" : "CUSTOMIZE"}
          </button>
        </div>
      </div>

      <div
        className={`visualizer-canvas-wrap${
          style === "Album Visualizer" ? " is-album-visualizer" : isWebGLStyle ? " is-audio-tunnel is-trippy" : ""
        }`}
        style={{ flex: "1 1 0", minHeight: 0, width: "100%", position: "relative" }}
      >
        <canvas
          ref={canvasRef}
          aria-label={`${style} audio-reactive visualization`}
          style={{ display: isWebGLStyle ? "none" : "block", position: "relative", zIndex: 1, width: "100%", height: "100%" }}
        />
        <canvas
          ref={webglCanvasRef}
          aria-label={`${style} WebGL visualization`}
          style={{
            display: isWebGLStyle && !webglFailed ? "block" : "none",
            position: "absolute",
            inset: 0,
            zIndex: 2,
            width: "100%",
            height: "100%",
          }}
        />
        {isWebGLStyle && webglFailed && (
          <div className="visualizer-webgl-error" role="alert">
            The 3D WebGL renderer could not start. Open DevTools Console to see the WebGL error.
          </div>
        )}
      </div>

      {isWebGLStyle && isVisualizerFullscreen && (
        <div className="trippy-fullscreen-transport" aria-label="Playback controls">
          <button
            type="button"
            className={isShuffle ? "is-active" : ""}
            onClick={onToggleShuffle}
            title="Shuffle"
            aria-label="Shuffle"
          >
            <Icon name="shuffle" size={15} />
          </button>
          <button type="button" onClick={onPreviousTrack} title="Previous track" aria-label="Previous track">
            <Icon name="prev" size={17} />
          </button>
          <button
            type="button"
            className="trippy-transport-play"
            onClick={onTogglePlayback}
            title={isPlaying ? "Pause" : "Play"}
            aria-label={isPlaying ? "Pause" : "Play"}
          >
            <Icon name={isPlaying ? "pause" : "play"} size={19} />
          </button>
          <button type="button" onClick={onNextTrack} title="Next track" aria-label="Next track">
            <Icon name="next" size={17} />
          </button>
          <button
            type="button"
            className={repeatMode !== "off" ? "is-active" : ""}
            onClick={onToggleRepeat}
            title={`Repeat: ${repeatMode}`}
            aria-label={`Repeat: ${repeatMode}`}
          >
            <Icon name="repeat" size={15} />
            {repeatMode === "one" && <span className="repeat-one-mark">1</span>}
          </button>
          <button
            type="button"
            className="trippy-audio-effects-button"
            onClick={onOpenAudioEffects}
            title="Audio effects"
            aria-label="Open Audio Effects Studio"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 3l1.8 4.8L18.5 9.5l-4.7 1.7L12 16l-1.8-4.8L5.5 9.5l4.7-1.7L12 3z" />
              <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15z" />
            </svg>
          </button>
        </div>
      )}

      {isWebGLStyle && isVisualizerFullscreen && (
        <div className="trippy-now-playing" aria-label="Now playing">
          <div className="trippy-now-playing-art">{artwork ? <img src={artwork} alt="" /> : <Icon name="note" size={16} />}</div>
          <div className="trippy-now-playing-copy">
            <strong>{title || "Nothing playing"}</strong>
            <span>{artist || "Choose a track"}</span>
          </div>
        </div>
      )}

      {isWebGLStyle && (
        <div className="trippy-side-dock" role="group" aria-label="Quick visualizer worlds">
          {(
            [
              ["auto", "Space Tunnel", "home"],
              ["hyperspace", "Hyperspace", "visualizer"],
              ["cosmic", "Cosmic Dream", "albums"],
              ["fractal", "Fractal", "coverflow"],
            ] as const
          ).map(([id, label, iconName]) => (
            <button
              key={id}
              type="button"
              className={trippyPhase === id ? "is-active" : undefined}
              onClick={() => setTrippyPhase(id)}
              title={label}
              aria-label={label}
            >
              <Icon name={iconName} size={15} />
            </button>
          ))}
          <button
            type="button"
            className={showControls ? "is-active" : undefined}
            onClick={() => setShowControls((v) => !v)}
            title="Customize visualizer"
            aria-label="Customize visualizer"
          >
            <Icon name="settings" size={15} />
          </button>
        </div>
      )}

      {showControls && (
        <div className="visualizer-customizer" role="dialog" aria-label="Visualizer settings">
          <div className="visualizer-customizer-heading">
            <div>
              <span>VISUALIZER STUDIO</span>
              <strong>Personalize your sound</strong>
            </div>
            <label className="visualizer-artwork-toggle">
              <input type="checkbox" checked={showArtwork} onChange={(e) => setShowArtwork(e.target.checked)} /> Artwork
              background
            </label>
          </div>
          <section className="visualizer-mode-options" aria-label="Choose visualizer style">
            <span className="visualizer-mode-options-label">VISUALIZER STYLE</span>
            <div className="visualizer-mode-options-list">
              {VISUALIZER_STYLES.map((item) => (
                <button
                  type="button"
                  key={item}
                  className={style === item ? "active" : ""}
                  aria-pressed={style === item}
                  onClick={() => {
                    setWebglFailed(false);
                    setStyle(item);
                  }}
                >
                  {item}
                </button>
              ))}
            </div>
          </section>
          <div className="visualizer-control-grid">
            {style !== "Trippy" && (
              <>
                <label className="visualizer-color-control">
                  <span>Primary colour</span>
                  <input type="color" value={primary} onChange={(e) => setPrimary(e.target.value)} />
                </label>
                <label className="visualizer-color-control">
                  <span>Accent colour</span>
                  <input type="color" value={secondary} onChange={(e) => setSecondary(e.target.value)} />
                </label>
              </>
            )}
            {style === "Trippy" && (
              <div className="visualizer-trippy-controls">
                <span className="visualizer-mode-options-label">TRIPPY STUDIO</span>
                <small style={{ display: "block", opacity: 0.72, marginBottom: 8, fontSize: 11 }}>
                  Escape into your sound.
                </small>
                <div className="visualizer-mode-options-list">
                  {(
                    [
                      ["auto", "Space Tunnel (Unified)"],
                      ["hyperspace", "Hyperspace Tunnel"],
                      ["cosmic", "Cosmic Dream"],
                      ["fractal", "Fractal Dimension"],
                    ] as Array<[TrippyAct, string]>
                  ).map(([id, label]) => (
                    <button
                      type="button"
                      key={id}
                      className={trippyPhase === id ? "active" : ""}
                      onClick={() => setTrippyPhase(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                <label className="visualizer-range-control" style={{ marginTop: 10 }}>
                  <span>
                    Travel speed <b>{warpSpeed.toFixed(1)}×</b>
                  </span>
                  <input
                    type="range"
                    min="0.5"
                    max="2.2"
                    step="0.1"
                    value={warpSpeed}
                    onChange={(e) => setWarpSpeed(Number(e.target.value))}
                  />
                </label>
                <label className="visualizer-range-control">
                  <span>
                    Distortion <b>{Math.round(distortion * 100)}%</b>
                  </span>
                  <input
                    type="range"
                    min="0"
                    max="1"
                    step="0.05"
                    value={distortion}
                    onChange={(e) => setDistortion(Number(e.target.value))}
                  />
                </label>
                <label className="visualizer-range-control">
                  <span>
                    Particle density <b>{Math.round(particleDensity * 100)}%</b>
                  </span>
                  <input
                    type="range"
                    min="0.1"
                    max="1"
                    step="0.05"
                    value={particleDensity}
                    onChange={(e) => setParticleDensity(Number(e.target.value))}
                  />
                </label>
                <span className="visualizer-mode-options-label" style={{ marginTop: 10 }}>
                  COLOUR PALETTE
                </span>
                <div className="visualizer-mode-options-list">
                  {(
                    [
                      ["odyssey", "Cosmic Odyssey"],
                      ["album", "Album reactive"],
                      ["rainbow", "Psychedelic rainbow"],
                      ["purple-cyan", "Purple & cyan"],
                      ["custom", "Custom colours"],
                    ] as Array<[TrippyPaletteMode, string]>
                  ).map(([id, label]) => (
                    <button
                      type="button"
                      key={id}
                      className={paletteMode === id ? "active" : ""}
                      onClick={() => setPaletteMode(id)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <label className="visualizer-range-control">
              <span>
                Audio sensitivity <b>{sensitivity.toFixed(2)}Ã—</b>
              </span>
              <input
                type="range"
                min="0.5"
                max="2.5"
                step="0.05"
                value={sensitivity}
                onChange={(e) => setSensitivity(Number(e.target.value))}
              />
            </label>
            <label className="visualizer-range-control">
              <span>
                Glow intensity <b>{glow}%</b>
              </span>
              <input type="range" min="0" max="100" step="1" value={glow} onChange={(e) => setGlow(Number(e.target.value))} />
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
