(() => {
  if (window.__untitledDspInstalled) return;
  window.__untitledDspInstalled = true;

  const EQ_BANDS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const initial = window.__UNTITLED_INITIAL_DSP__ || {};

  const dsp = {
    speed: typeof initial.speed === "number" ? initial.speed : 1,
    reverb: typeof initial.reverb === "number" ? initial.reverb : 0,
    echo: typeof initial.echo === "number" ? initial.echo : 0,
    bass: typeof initial.bass === "number" ? initial.bass : 0,
    muffle: typeof initial.muffle === "number" ? initial.muffle : 0,
    spatial: typeof initial.spatial === "number" ? initial.spatial : 0,
    preservePitch: Boolean(initial.preserve_pitch ?? initial.preservePitch ?? false),
    eqEnabled: Boolean(initial.eq_enabled ?? initial.eqEnabled ?? false),
    eqGains: Array.isArray(initial.eq_gains)
      ? initial.eq_gains.slice(0, EQ_BANDS.length)
      : Array.isArray(initial.eqGains)
        ? initial.eqGains.slice(0, EQ_BANDS.length)
        : new Array(EQ_BANDS.length).fill(0),
  };

  while (dsp.eqGains.length < EQ_BANDS.length) dsp.eqGains.push(0);

  const rawInitialVol =
    typeof initial.initialVolume === "number"
      ? initial.initialVolume
      : typeof initial.initial_volume === "number"
        ? initial.initial_volume
        : 1;
  let desiredVolume = Math.max(0, Math.min(1, rawInitialVol));
  let desiredMuted = false;
  let adBypassActive = false;
  let graph = null;
  let userPaused = false;
  const hookedMedia = new WeakSet();
  const mediaList = [];
  const connectedWebAudio = new WeakSet();

  function buildImpulse(ctx, seconds, decay) {
    const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
    const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch += 1) {
      const data = impulse.getChannelData(ch);
      for (let i = 0; i < length; i += 1) {
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
      }
    }
    return impulse;
  }

  function ensureGraph() {
    if (graph) {
      if (graph.context.state === "suspended") {
        graph.context.resume().catch(() => undefined);
      }
      return graph;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      const context = new Ctx();
      const input = context.createGain();

      const equalizer = EQ_BANDS.map((frequency) => {
        const filter = context.createBiquadFilter();
        filter.type = "peaking";
        filter.frequency.value = frequency;
        filter.Q.value = 1.15;
        filter.gain.value = 0;
        return filter;
      });
      for (let i = 0; i < equalizer.length - 1; i += 1) {
        equalizer[i].connect(equalizer[i + 1]);
      }

      const bassFilter = context.createBiquadFilter();
      bassFilter.type = "lowshelf";
      bassFilter.frequency.value = 140;
      bassFilter.gain.value = 0;

      const muffleFilter = context.createBiquadFilter();
      muffleFilter.type = "lowpass";
      muffleFilter.frequency.value = 20000;
      muffleFilter.Q.value = 0.7;

      const panner = context.createStereoPanner();
      const lfo = context.createOscillator();
      const lfoGain = context.createGain();
      lfo.type = "sine";
      lfo.frequency.value = 0.24;
      lfoGain.gain.value = 0;
      lfo.connect(lfoGain);
      lfoGain.connect(panner.pan);
      lfo.start();

      const dry = context.createGain();
      const wet = context.createGain();
      const echo = context.createGain();
      const convolver = context.createConvolver();
      convolver.buffer = buildImpulse(context, 2.35, 2.5);

      const delay = context.createDelay(1.0);
      delay.delayTime.value = 0.26;
      const delayFeedback = context.createGain();
      delayFeedback.gain.value = 0.38;

      const analyser = context.createAnalyser();
      analyser.fftSize = 128;
      analyser.smoothingTimeConstant = 0.72;

      dry.gain.value = 1;
      wet.gain.value = 0;
      echo.gain.value = 0;

      input.connect(equalizer[0]);
      equalizer[equalizer.length - 1].connect(bassFilter);
      bassFilter.connect(muffleFilter);
      muffleFilter.connect(panner);
      panner.connect(analyser);

      panner.connect(dry);
      dry.connect(context.destination);

      panner.connect(convolver);
      convolver.connect(wet);
      wet.connect(context.destination);

      panner.connect(delay);
      delay.connect(delayFeedback);
      delayFeedback.connect(delay);
      delay.connect(echo);
      echo.connect(context.destination);

      graph = {
        context,
        input,
        equalizer,
        bassFilter,
        muffleFilter,
        lfo,
        lfoGain,
        delayFeedback,
        dry,
        wet,
        echo,
        analyser,
        spectrumRaw: new Uint8Array(analyser.frequencyBinCount),
      };
      return graph;
    } catch {
      return null;
    }
  }

  function hasHeavyWebAudioFx() {
    const eqActive = dsp.eqEnabled && dsp.eqGains.some((g) => Math.abs(Number(g) || 0) > 0.05);
    return (
      dsp.reverb > 0 ||
      dsp.echo > 0 ||
      dsp.bass > 0 ||
      dsp.muffle > 0 ||
      dsp.spatial > 0 ||
      eqActive
    );
  }

  function canSafelyRouteWebAudio(el) {
    const src = el.currentSrc || el.src || "";
    if (!src) return false;
    if (src.startsWith("blob:") || src.startsWith("data:")) return true;
    if (el.crossOrigin && el.crossOrigin.toLowerCase() === "anonymous") return true;
    try {
      return new URL(src, window.location.href).origin === window.location.origin;
    } catch {
      return false;
    }
  }

  function maybeConnectWebAudio(el) {
    if (connectedWebAudio.has(el)) return true;
    if (!hasHeavyWebAudioFx()) return false;
    if (!canSafelyRouteWebAudio(el)) return false;

    const g = ensureGraph();
    if (!g) return false;
    try {
      const source = g.context.createMediaElementSource(el);
      source.connect(g.input);
      connectedWebAudio.add(el);
      syncGraphNodes();
      return true;
    } catch {
      return false;
    }
  }

  function applySpeedToElement(el) {
    const targetSpeed = Math.max(0.5, Math.min(2.0, Number(dsp.speed) || 1));
    const keepPitch = Boolean(dsp.preservePitch);
    try {
      if ("preservesPitch" in el) el.preservesPitch = keepPitch;
      if ("mozPreservesPitch" in el) el.mozPreservesPitch = keepPitch;
      if ("webkitPreservesPitch" in el) el.webkitPreservesPitch = keepPitch;
      if (Math.abs((el.playbackRate || 1) - targetSpeed) > 0.002) {
        el.playbackRate = targetSpeed;
      }
      el.defaultPlaybackRate = targetSpeed;
    } catch {
      /* ignore */
    }
  }

  function syncGraphNodes() {
    if (!graph) return;
    const now = graph.context.currentTime;
    if (adBypassActive) {
      graph.dry.gain.setTargetAtTime(0, now, 0.015);
      graph.wet.gain.setTargetAtTime(0, now, 0.015);
      graph.echo.gain.setTargetAtTime(0, now, 0.015);
      return;
    }
    const reverbNorm = Math.max(0, Math.min(1, dsp.reverb / 100));
    const echoNorm = Math.max(0, Math.min(1, dsp.echo / 100));
    const bassNorm = Math.max(0, Math.min(1, dsp.bass / 100));
    const muffleNorm = Math.max(0, Math.min(1, dsp.muffle / 100));
    const spatialNorm = Math.max(0, Math.min(1, dsp.spatial / 100));

    graph.wet.gain.setTargetAtTime(reverbNorm * 0.72, now, 0.04);
    graph.dry.gain.setTargetAtTime(1 - reverbNorm * 0.28, now, 0.04);
    graph.echo.gain.setTargetAtTime(echoNorm * 0.58, now, 0.04);
    graph.bassFilter.gain.setTargetAtTime(bassNorm * 12, now, 0.04);
    graph.muffleFilter.frequency.setTargetAtTime(
      20000 * Math.pow(480 / 20000, muffleNorm),
      now,
      0.04,
    );
    graph.lfoGain.gain.setTargetAtTime(spatialNorm * 0.9, now, 0.06);

    graph.equalizer.forEach((filter, idx) => {
      const gain = dsp.eqEnabled ? Number(dsp.eqGains[idx] || 0) : 0;
      filter.gain.setTargetAtTime(gain, now, 0.035);
    });
  }

  function isYouTubePage() {
    return window.location.hostname.includes("youtube.com");
  }

  function registerMedia(el) {
    if (!el || typeof el.tagName !== "string") return;
    const tag = el.tagName.toUpperCase();
    if (tag !== "AUDIO" && tag !== "VIDEO") return;
    if (isYouTubePage()) {
      // Ignore YouTube UI notification/voice-search <audio> clips (which caused repeating beeps)
      // and sidebar/hover preview <video> elements.
      if (tag !== "VIDEO") return;
      const isMainYtVideo =
        el.classList?.contains("html5-main-video") || Boolean(el.closest?.("#movie_player"));
      if (!isMainYtVideo && document.querySelector("video.html5-main-video, #movie_player video")) {
        return;
      }
    }
    if (hookedMedia.has(el)) return;

    hookedMedia.add(el);
    mediaList.push(el);
    try {
      el.volume = desiredVolume;
      el.muted = desiredMuted;
    } catch {
      /* ignore */
    }
    applySpeedToElement(el);
    maybeConnectWebAudio(el);

    const enforce = () => {
      applySpeedToElement(el);
      maybeConnectWebAudio(el);
    };

    el.addEventListener("loadedmetadata", enforce);
    el.addEventListener("loadstart", enforce);
    el.addEventListener("play", enforce);
    el.addEventListener("playing", enforce);
    el.addEventListener("ratechange", () => {
      if (adBypassActive) return;
      const targetSpeed = Math.max(0.5, Math.min(2.0, Number(dsp.speed) || 1));
      if (Math.abs((el.playbackRate || 1) - targetSpeed) > 0.002) {
        applySpeedToElement(el);
      }
    });
    el.addEventListener("volumechange", () => {
      if (adBypassActive) {
        if (!el.muted) el.muted = true;
        return;
      }
      if (Math.abs(el.volume - desiredVolume) > 0.01) {
        el.volume = desiredVolume;
      }
      if (el.muted !== desiredMuted) {
        el.muted = desiredMuted;
      }
    });
  }

  function scanDomMedia() {
    if (!document) return;
    document.querySelectorAll("audio, video").forEach(registerMedia);
  }

  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function (...args) {
    registerMedia(this);
    applySpeedToElement(this);
    maybeConnectWebAudio(this);
    return origPlay.apply(this, args);
  };

  const OrigAudio = window.Audio;
  if (!isYouTubePage() && typeof OrigAudio === "function") {
    const PatchedAudio = function (src) {
      const instance = new OrigAudio(src);
      registerMedia(instance);
      return instance;
    };
    PatchedAudio.prototype = OrigAudio.prototype;
    try {
      window.Audio = PatchedAudio;
    } catch {
      /* ignore */
    }
  }

  if (document.documentElement) {
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node instanceof Element) {
            if (node.tagName === "AUDIO" || node.tagName === "VIDEO") {
              registerMedia(node);
            } else {
              node.querySelectorAll?.("audio, video").forEach(registerMedia);
            }
          }
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  } else {
    window.addEventListener("DOMContentLoaded", scanDomMedia, { once: true });
  }

  function primaryMedia() {
    scanDomMedia();
    if (isYouTubePage()) {
      const mainVideo =
        document.querySelector("video.html5-main-video") ||
        document.querySelector("#movie_player video");
      if (mainVideo) {
        registerMedia(mainVideo);
        return mainVideo;
      }
    }
    let best = null;
    for (let i = mediaList.length - 1; i >= 0; i -= 1) {
      const el = mediaList[i];
      if (!el) continue;
      if (Number.isFinite(el.duration) && el.duration > 0 && el.duration < 5) continue;
      if (!best) best = el;
      if (!el.paused || (Number.isFinite(el.duration) && el.duration >= 5)) {
        return el;
      }
    }
    return best;
  }

  window.__untitledSetDsp = (next) => {
    if (!next || typeof next !== "object") return;
    if (typeof next.speed === "number") dsp.speed = next.speed;
    if (typeof next.reverb === "number") dsp.reverb = next.reverb;
    if (typeof next.echo === "number") dsp.echo = next.echo;
    if (typeof next.bass === "number") dsp.bass = next.bass;
    if (typeof next.muffle === "number") dsp.muffle = next.muffle;
    if (typeof next.spatial === "number") dsp.spatial = next.spatial;
    if (typeof next.preserve_pitch === "boolean") dsp.preservePitch = next.preserve_pitch;
    if (typeof next.preservePitch === "boolean") dsp.preservePitch = next.preservePitch;
    if (typeof next.eq_enabled === "boolean") dsp.eqEnabled = next.eq_enabled;
    if (typeof next.eqEnabled === "boolean") dsp.eqEnabled = next.eqEnabled;
    if (Array.isArray(next.eq_gains)) {
      dsp.eqGains = next.eq_gains.slice(0, EQ_BANDS.length);
    } else if (Array.isArray(next.eqGains)) {
      dsp.eqGains = next.eqGains.slice(0, EQ_BANDS.length);
    }
    while (dsp.eqGains.length < EQ_BANDS.length) dsp.eqGains.push(0);

    scanDomMedia();
    mediaList.forEach((el) => {
      applySpeedToElement(el);
      maybeConnectWebAudio(el);
    });
    syncGraphNodes();
  };

  window.__untitledMediaCmd = (cmd, value) => {
    scanDomMedia();
    const el = primaryMedia();
    if (cmd === "play") {
      userPaused = false;
      if (el) {
        el.play().catch(() => {
          document.querySelector(".playButton, .sc-button-play, .ytp-large-play-button, .ytp-play-button")?.click?.();
        });
      } else {
        document.querySelector(".playButton, .sc-button-play, .ytp-large-play-button, .ytp-play-button")?.click?.();
      }
      return;
    }
    if (cmd === "pause") {
      userPaused = true;
      mediaList.forEach((item) => {
        try {
          item.pause();
        } catch {
          /* ignore */
        }
      });
      return;
    }
    if (cmd === "seek" && el && typeof value === "number" && Number.isFinite(value)) {
      el.currentTime = Math.max(0, value);
      return;
    }
    if (cmd === "volume" && typeof value === "number" && Number.isFinite(value)) {
      desiredVolume = Math.max(0, Math.min(1, value));
      mediaList.forEach((item) => {
        item.volume = desiredVolume;
        if (desiredVolume > 0 && desiredMuted) desiredMuted = false;
        item.muted = desiredMuted;
      });
      return;
    }
    if (cmd === "mute") {
      desiredMuted = Boolean(value);
      mediaList.forEach((item) => {
        item.muted = desiredMuted;
      });
    }
  };

  window.__untitledShutdownDsp = () => {
    userPaused = true;
    desiredMuted = true;
    desiredVolume = 0;
    mediaList.forEach((item) => {
      try {
        item.muted = true;
        item.volume = 0;
        item.pause();
      } catch {
        /* ignore */
      }
    });
    if (graph) {
      try {
        const now = graph.context.currentTime;
        graph.dry.gain.setTargetAtTime(0, now, 0.005);
        graph.wet.gain.setTargetAtTime(0, now, 0.005);
        graph.echo.gain.setTargetAtTime(0, now, 0.005);
        graph.delayFeedback.gain.setTargetAtTime(0, now, 0.005);
        graph.lfoGain.gain.setTargetAtTime(0, now, 0.005);
        try {
          graph.lfo.stop();
        } catch {
          /* ignore */
        }
        void graph.context.close().catch(() => undefined);
      } catch {
        /* ignore */
      }
      graph = null;
    }
  };

  function extractSoundCloudArtworkUrl(raw) {
    if (!raw || typeof raw !== "string") return "";
    const match = raw.match(/https?:\/\/[^"')\s]+/i);
    if (!match) return "";
    let url = match[0].replace(/^http:\/\//i, "https://");
    if (!url.includes("/images/")) {
      url = url.replace(/-(?:large|t200x200|t300x300|crop)\./i, "-t500x500.");
    }
    return url;
  }

  function readEmbedMetadata() {
    let artwork = "";
    const artNodes = document.querySelectorAll(
      ".sc-artwork, .image__full, .sound__artwork span, [style*='sndcdn.com/artworks'], [style*='sndcdn.com/avatars']",
    );
    for (const node of artNodes) {
      const bg = (node instanceof HTMLElement ? node.style.backgroundImage : "") ||
        window.getComputedStyle?.(node)?.backgroundImage ||
        "";
      const candidate = extractSoundCloudArtworkUrl(bg);
      if (candidate && candidate.includes("sndcdn.com")) {
        artwork = candidate;
        break;
      }
    }
    if (!artwork) {
      const img = document.querySelector("img[src*='sndcdn.com'], img[src*='ytimg.com']");
      if (img && img.getAttribute("src")) {
        artwork = extractSoundCloudArtworkUrl(img.getAttribute("src"));
      }
    }
    if (!artwork) {
      const og = document.querySelector("meta[property='og:image']")?.getAttribute("content");
      if (og) artwork = extractSoundCloudArtworkUrl(og);
    }

    const titleEl = document.querySelector(".soundTitle__title span, .soundTitle__title, .title__h1");
    const artistEl = document.querySelector(".soundTitle__usernameText, .soundTitle__username");
    const title = titleEl?.textContent?.trim() || "";
    const artist = artistEl?.textContent?.trim() || "";
    return {
      artwork: artwork || undefined,
      title: title || undefined,
      artist: artist || undefined,
    };
  }

  function isYouTubeAdShowing() {
    const host = window.location.hostname;
    if (!host.includes("youtube.com")) return false;
    return Boolean(document.querySelector(".ad-showing, .ad-interrupting, .ytp-ad-player-overlay-instream-info"));
  }

  function trySkipYouTubeAd() {
    const skipBtn = document.querySelector(
      ".ytp-skip-ad-button, .ytp-ad-skip-button, .ytp-ad-skip-button-modern",
    );
    if (skipBtn && typeof skipBtn.click === "function") {
      skipBtn.click();
    }
  }

  window.__untitledReadState = () => {
    const meta = readEmbedMetadata();
    const el = primaryMedia();
    if (!el) {
      return {
        ready: false,
        currentTime: 0,
        duration: 0,
        paused: true,
        ended: false,
        playbackRate: dsp.speed,
        webAudioActive: false,
        mediaCount: 0,
        artwork: meta.artwork,
        title: meta.title,
        artist: meta.artist,
      };
    }
    const adShowing = isYouTubeAdShowing();
    if (adShowing) {
      if (!adBypassActive) {
        adBypassActive = true;
        syncGraphNodes();
      }
      el.muted = true;
      try {
        el.playbackRate = 2;
      } catch {
        /* ignore */
      }
      trySkipYouTubeAd();
      return {
        ready: false,
        currentTime: 0,
        duration: 0,
        paused: false,
        ended: false,
        playbackRate: dsp.speed,
        webAudioActive: connectedWebAudio.has(el),
        mediaCount: mediaList.length,
        artwork: meta.artwork,
        title: meta.title,
        artist: meta.artist,
      };
    }
    if (adBypassActive) {
      adBypassActive = false;
      el.muted = desiredMuted;
      el.volume = desiredVolume;
      syncGraphNodes();
    }
    applySpeedToElement(el);
    if (
      !userPaused &&
      el.paused &&
      !el.ended &&
      el.readyState >= 2 &&
      (!Number.isFinite(el.duration) || el.duration === 0 || el.duration >= 5)
    ) {
      el.play().catch(() => undefined);
    }
    if (Math.abs(el.volume - desiredVolume) > 0.01) el.volume = desiredVolume;
    if (el.muted !== desiredMuted) el.muted = desiredMuted;
    const dur = Number.isFinite(el.duration) ? el.duration : 0;
    const cur = Number.isFinite(el.currentTime) ? el.currentTime : 0;
    let spectrum;
    if (connectedWebAudio.has(el) && graph && graph.analyser && !el.paused) {
      try {
        graph.analyser.getByteFrequencyData(graph.spectrumRaw);
        const raw = graph.spectrumRaw;
        const bands = [];
        for (let b = 0; b < 16; b += 1) {
          const idx = Math.min(raw.length - 1, Math.floor(Math.pow(b / 15, 1.35) * (raw.length * 0.72)));
          bands.push(raw[idx] || 0);
        }
        spectrum = bands;
      } catch {
        /* ignore */
      }
    }
    return {
      ready: dur > 0 || !el.paused,
      currentTime: cur,
      duration: dur,
      paused: Boolean(el.paused),
      ended: Boolean(el.ended && dur > 10 && cur >= dur - 2.0),
      playbackRate: el.playbackRate,
      webAudioActive: connectedWebAudio.has(el),
      mediaCount: mediaList.length,
      artwork: meta.artwork,
      title: meta.title,
      artist: meta.artist,
      spectrum,
    };
  };

  if (
    window.location.hostname === "w.soundcloud.com" ||
    window.location.hostname.includes("youtube.com")
  ) {
    let attempts = 0;
    const kickTimer = window.setInterval(() => {
      attempts += 1;
      if (userPaused || attempts > 24) {
        window.clearInterval(kickTimer);
        return;
      }
      if (isYouTubeAdShowing()) {
        trySkipYouTubeAd();
      }
      scanDomMedia();
      const playing = mediaList.some((m) => m && !m.paused);
      if (playing && !isYouTubeAdShowing()) {
        window.clearInterval(kickTimer);
        return;
      }
      const el = primaryMedia();
      if (el && el.paused && !el.ended && (el.currentSrc || el.src)) {
        el.play().catch(() => undefined);
        return;
      }
      const btn = document.querySelector(
        ".playButton:not(.playing), .sc-button-play:not(.sc-button-selected), .ytp-large-play-button, .ytp-play-button",
      );
      if (btn && typeof btn.click === "function") {
        btn.click();
      }
    }, 350);
  }

  window.addEventListener("load", scanDomMedia);
})();
