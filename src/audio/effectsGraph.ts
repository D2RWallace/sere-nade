import type { AudioPreset } from "../types/music";

export type AudioEffectGraph = {
  context: AudioContext;
  sources: MediaElementAudioSourceNode[];
  dry: GainNode;
  convolver: ConvolverNode;
  wet: GainNode;
  delay: DelayNode;
  feedback: GainNode;
  echo: GainNode;
  bassFilter: BiquadFilterNode;
  muffleFilter: BiquadFilterNode;
  panner: StereoPannerNode;
  lfo: OscillatorNode;
  lfoGain: GainNode;
  output: GainNode;
  analyser: AnalyserNode;
  equalizer: BiquadFilterNode[];
};

export const EQUALIZER_FREQUENCIES = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
export const EQUALIZER_LABELS = ["31 Hz", "62 Hz", "125 Hz", "250 Hz", "500 Hz", "1 kHz", "2 kHz", "4 kHz", "8 kHz", "16 kHz"];

// [speed, reverb%, echo%, bassBoost%, muffle%, spatial8d%]
export type AudioPresetParams = {
  speed: number;
  reverb: number;
  echo: number;
  bass: number;
  muffle: number;
  spatial: number;
};

export const AUDIO_PRESET_VALUES: Record<AudioPreset, AudioPresetParams> = {
  Original: { speed: 1, reverb: 0, echo: 0, bass: 0, muffle: 0, spatial: 0 },
  Slowed: { speed: 0.78, reverb: 0, echo: 0, bass: 15, muffle: 0, spatial: 0 },
  "Slowed + Reverb": { speed: 0.78, reverb: 58, echo: 0, bass: 20, muffle: 8, spatial: 0 },
  Nightcore: { speed: 1.22, reverb: 0, echo: 0, bass: 10, muffle: 0, spatial: 0 },
  Dreamy: { speed: 0.96, reverb: 78, echo: 14, bass: 12, muffle: 22, spatial: 35 },
  Echo: { speed: 1, reverb: 12, echo: 72, bass: 0, muffle: 0, spatial: 0 },
  "Lo-Fi": { speed: 0.92, reverb: 34, echo: 18, bass: 32, muffle: 62, spatial: 0 },
  "8D Club": { speed: 1, reverb: 44, echo: 10, bass: 42, muffle: 14, spatial: 85 },
};

export const EQ_PRESETS: Record<string, number[]> = {
  Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  "Bass Boost": [6, 5, 4, 2, 0, 0, 0, 0, 1, 2],
  "Treble Boost": [0, 0, 0, 0, 0, 1, 2, 4, 5, 6],
  Vocal: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1],
  Rock: [5, 3, -1, -2, 1, 3, 5, 4, 5, 4],
  Electronic: [5, 4, 1, 0, -2, 2, 1, 3, 4, 5],
};

export function makeReverbImpulse(context: AudioContext, seconds = 2.8, decay = 2.4): AudioBuffer {
  const length = Math.floor(context.sampleRate * seconds);
  const impulse = context.createBuffer(2, length, context.sampleRate);
  for (let channel = 0; channel < 2; channel += 1) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < length; i += 1) {
      const fade = Math.pow(1 - i / length, decay);
      data[i] = (Math.random() * 2 - 1) * fade;
    }
  }
  return impulse;
}

export function setNaturalPitchSpeed(audio: HTMLAudioElement, speed: number, preservePitch = false): void {
  // Disable browser pitch correction by default so slowing down lowers pitch and speeding up raises it.
  const pitchControl = audio as HTMLAudioElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  pitchControl.preservesPitch = preservePitch;
  pitchControl.mozPreservesPitch = preservePitch;
  pitchControl.webkitPreservesPitch = preservePitch;
  audio.playbackRate = speed;
}

export function createAudioEffectsGraph(
  decks: HTMLAudioElement[],
  equalizerEnabled: boolean,
  equalizerGains: number[],
): AudioEffectGraph | null {
  const AudioContextClass =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextClass) return null;

  const context = new AudioContextClass();
  const sources = decks.map((deck) => context.createMediaElementSource(deck));
  const dry = context.createGain();
  const convolver = context.createConvolver();
  const wet = context.createGain();
  const delay = context.createDelay(1.5);
  const feedback = context.createGain();
  const echo = context.createGain();
  const bassFilter = context.createBiquadFilter();
  const muffleFilter = context.createBiquadFilter();
  const panner = context.createStereoPanner();
  const lfo = context.createOscillator();
  const lfoGain = context.createGain();
  const output = context.createGain();
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  analyser.smoothingTimeConstant = 0.82;

  bassFilter.type = "lowshelf";
  bassFilter.frequency.value = 85;
  bassFilter.gain.value = 0;

  muffleFilter.type = "lowpass";
  muffleFilter.frequency.value = 20000;
  muffleFilter.Q.value = 0.85;

  lfo.type = "sine";
  lfo.frequency.value = 0.22;
  lfoGain.gain.value = 0;
  lfo.connect(lfoGain);
  lfoGain.connect(panner.pan);
  lfo.start();

  const equalizer = EQUALIZER_FREQUENCIES.map((frequency, index) => {
    const filter = context.createBiquadFilter();
    filter.type = index === 0 ? "lowshelf" : index === 9 ? "highshelf" : "peaking";
    filter.frequency.value = frequency;
    filter.Q.value = 1.15;
    filter.gain.value = equalizerEnabled ? equalizerGains[index] || 0 : 0;
    return filter;
  });

  convolver.buffer = makeReverbImpulse(context);
  delay.delayTime.value = 0.34;
  feedback.gain.value = 0.28;

  sources.forEach((source) => source.connect(equalizer[0]));
  let chain: AudioNode = equalizer[0];
  equalizer.slice(1).forEach((filter) => {
    chain.connect(filter);
    chain = filter;
  });

  chain.connect(bassFilter);
  bassFilter.connect(muffleFilter);
  muffleFilter.connect(panner);
  panner.connect(analyser);

  analyser.connect(dry);
  dry.connect(output);

  panner.connect(convolver);
  convolver.connect(wet);
  wet.connect(output);

  panner.connect(delay);
  delay.connect(echo);
  delay.connect(feedback);
  feedback.connect(delay);
  echo.connect(output);

  output.connect(context.destination);

  return {
    context,
    sources,
    dry,
    convolver,
    wet,
    delay,
    feedback,
    echo,
    bassFilter,
    muffleFilter,
    panner,
    lfo,
    lfoGain,
    output,
    analyser,
    equalizer,
  };
}
