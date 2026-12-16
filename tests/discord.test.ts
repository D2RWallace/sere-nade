import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_DISCORD_SETTINGS,
  buildDiscordPresencePayload,
} from "../src/providers/discord.ts";
import type { Track } from "../src/types/music.ts";

const sampleStreamTrack: Track = {
  id: "sc-1",
  title: "Maybe",
  artist: "frifin",
  album: "Late Night",
  time: "2:00",
  durationSec: 120,
  artwork: "https://i1.sndcdn.com/artworks-test.jpg",
  url: "",
  externalUrl: "https://soundcloud.com/frifin/maybe",
  source: "soundcloud",
};

test("buildDiscordPresencePayload formats listening state, timestamps, and SoundCloud artwork", () => {
  const payload = buildDiscordPresencePayload({
    track: sampleStreamTrack,
    settings: { ...DEFAULT_DISCORD_SETTINGS, enabled: true, clientId: "123456789012345678" },
    isPlaying: true,
    currentTimeSec: 30,
    durationSec: 120,
    playbackRate: 0.75,
    audioPreset: "Slowed + Reverb",
    nowEpochSec: 1_700_000_000,
  });

  assert.equal(payload.activityType, 2);
  assert.equal(payload.details, "Maybe");
  assert.equal(payload.state, "frifin · SoundCloud · Slowed + Reverb");
  assert.equal(payload.largeImage, "https://i1.sndcdn.com/artworks-test.jpg");
  assert.equal(payload.largeText, "Late Night");
  // 30 / 0.75 = 40s elapsed; 120 / 0.75 = 160s total
  assert.equal(payload.startTimestamp, 1_700_000_000 - 40);
  assert.equal(payload.endTimestamp, 1_700_000_000 - 40 + 160);
});

test("buildDiscordPresencePayload hides local data URLs, timestamps when paused, and platform details when toggled off", () => {
  const localTrack: Track = {
    ...sampleStreamTrack,
    id: "local-1",
    source: "local",
    album: "Local Library",
    artwork: "data:image/png;base64,AAA",
  };

  const payload = buildDiscordPresencePayload({
    track: localTrack,
    settings: {
      ...DEFAULT_DISCORD_SETTINGS,
      enabled: true,
      clientId: "123456789012345678",
      showArtwork: true,
      showTimestamps: true,
      showSource: false,
    },
    isPlaying: false,
    currentTimeSec: 20,
    durationSec: 120,
    playbackRate: 1,
    audioPreset: "Original",
    nowEpochSec: 1_700_000_000,
  });

  assert.equal(payload.state, "Paused · frifin");
  assert.equal(payload.largeImage, null);
  assert.equal(payload.largeText, "Sere:nade");
  assert.equal(payload.smallText, "Sere:nade");
  assert.equal(payload.startTimestamp, null);
  assert.equal(payload.endTimestamp, null);
});
