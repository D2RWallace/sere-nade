import test from "node:test";
import assert from "node:assert/strict";
import {
  artworkKey,
  buildKnownArtistSet,
  dedupeIndexedTracks,
  extractArtistsFromTitle,
  extractEmbeddedPicture,
  extractTagText,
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
  splitArtists,
  trackFingerprint,
  trackKey,
} from "../src/types/music.ts";
import { parseLyrics } from "../src/lyrics/lyricsService.ts";
import { parseIso8601Duration } from "../src/providers/youtube.ts";

test("formatTime handles invalid, zero, and positive durations", () => {
  assert.equal(formatTime(NaN), "0:00");
  assert.equal(formatTime(-5), "0:00");
  assert.equal(formatTime(0), "0:00");
  assert.equal(formatTime(65), "1:05");
  assert.equal(formatTime(600.9), "10:00");
});

test("readTagNumber parses numbers and track/total strings", () => {
  assert.equal(readTagNumber(3), 3);
  assert.equal(readTagNumber(0), undefined);
  assert.equal(readTagNumber("04/12"), 4);
  assert.equal(readTagNumber("disc 2"), 2);
  assert.equal(readTagNumber("none"), undefined);
});

test("makeShuffleOrder preserves length, pinned first, and avoidFirst", () => {
  const pinned = makeShuffleOrder(6, 3);
  assert.equal(pinned.length, 6);
  assert.equal(pinned[0], 3);
  assert.deepEqual([...pinned].sort((a, b) => a - b), [0, 1, 2, 3, 4, 5]);

  for (let i = 0; i < 20; i += 1) {
    const cycled = makeShuffleOrder(5, undefined, 2);
    assert.notEqual(cycled[0], 2);
    assert.equal(cycled.length, 5);
  }
});

test("sortAlbumTracks orders by disc, track number, and natural filename", () => {
  const items = [
    { index: 0, track: { discNumber: 2, trackNumber: 1, fileName: "01-disc2.mp3" } },
    { index: 1, track: { discNumber: 1, trackNumber: 10, fileName: "10-ten.mp3" } },
    { index: 2, track: { discNumber: 1, trackNumber: 2, fileName: "02-two.mp3" } },
    { index: 3, track: { discNumber: 1, trackNumber: undefined, fileName: "track-12.mp3" } },
    { index: 4, track: { discNumber: 1, trackNumber: undefined, fileName: "track-2.mp3" } },
  ];
  const sorted = sortAlbumTracks(items);
  assert.deepEqual(
    sorted.map((item) => item.index),
    [2, 1, 4, 3, 0],
  );
});

test("parseLyrics handles synced LRC, multi-timestamps, and plain text", () => {
  const synced = parseLyrics("[00:12.50]First line\n[00:05.00][00:25.00]Repeated chorus");
  assert.equal(synced.synced, true);
  assert.deepEqual(synced.lines, [
    { time: 5, text: "Repeated chorus" },
    { time: 12.5, text: "First line" },
    { time: 25, text: "Repeated chorus" },
  ]);

  const plain = parseLyrics("Line one\n\nLine two");
  assert.equal(plain.synced, false);
  assert.deepEqual(plain.lines, [
    { time: -1, text: "Line one" },
    { time: -1, text: "Line two" },
  ]);
});

test("track helpers normalise keys, albums, and artwork metadata", () => {
  const a = { artist: "Artist", album: " Album ", title: "Song", fileName: "01.mp3" };
  const b = { artist: "artist", album: "album", title: "Other", fileName: "02.mp3" };
  assert.equal(sameAlbum(a, b), true);
  assert.equal(trackKey(a), "artist:: album ::song::01.mp3");
  assert.equal(normaliseCollectionName("  The   Artist  "), "the artist");
  assert.equal(imageMime("jpg"), "image/jpeg");
  assert.equal(imageMime("image/png"), "image/png");
  assert.equal(artworkKey([1, 2, 3, 4]), artworkKey([1, 2, 3, 4]));
  assert.equal(
    trackKey({ source: "spotify", externalId: "abc123", artist: "Artist", album: "Alb", title: "Song", fileName: "abc123.spotify" }),
    "spotify::abc123::artist",
  );
  assert.equal(sourceLabel("youtube"), "YT MUSIC");
});

test("parseExternalTrackUrl parses YouTube, Spotify, and SoundCloud links", () => {
  assert.deepEqual(parseExternalTrackUrl("https://music.youtube.com/watch?v=dQw4w9WgXcQ&si=123"), {
    source: "youtube",
    id: "dQw4w9WgXcQ",
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  });
  assert.deepEqual(parseExternalTrackUrl("https://youtu.be/abcDEF123"), {
    source: "youtube",
    id: "abcDEF123",
    url: "https://www.youtube.com/watch?v=abcDEF123",
  });
  assert.deepEqual(parseExternalTrackUrl("https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=xyz"), {
    source: "spotify",
    id: "4uLU6hMCjMI75M1A2tKUQC",
    url: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
  });
  assert.deepEqual(parseExternalTrackUrl("spotify:track:4uLU6hMCjMI75M1A2tKUQC"), {
    source: "spotify",
    id: "4uLU6hMCjMI75M1A2tKUQC",
    url: "https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC",
  });
  assert.deepEqual(parseExternalTrackUrl("https://soundcloud.com/artist-name/track-slug?in=set"), {
    source: "soundcloud",
    id: "artist-name/track-slug",
    url: "https://soundcloud.com/artist-name/track-slug",
  });
  assert.equal(parseExternalTrackUrl("not a url"), null);
});

test("parseIso8601Duration converts YouTube durations to seconds", () => {
  assert.equal(parseIso8601Duration("PT3M42S"), 222);
  assert.equal(parseIso8601Duration("PT1H2M3S"), 3723);
  assert.equal(parseIso8601Duration("PT45S"), 45);
  assert.equal(parseIso8601Duration("invalid"), 0);
});

test("trackFingerprint and dedupeIndexedTracks collapse cross-platform duplicates while keeping remixes", () => {
  const local = {
    key: "local::nightcall",
    track: { title: "Nightcall", artist: "Kavinsky", source: "local" as const, artwork: "a" },
  };
  const ytOfficial = {
    key: "yt::nightcall",
    track: {
      title: "Kavinsky - Nightcall (Official Audio)",
      artist: "Kavinsky - Topic",
      source: "youtube" as const,
      artwork: "b",
    },
  };
  const scRemix = {
    key: "sc::nightcall-slowed",
    track: {
      title: "Nightcall (Slowed + Reverb)",
      artist: "Kavinsky",
      source: "soundcloud" as const,
      artwork: "c",
    },
  };
  assert.equal(trackFingerprint(local.track), trackFingerprint(ytOfficial.track));
  assert.notEqual(trackFingerprint(local.track), trackFingerprint(scRemix.track));

  assert.equal(
    trackFingerprint({ title: "9ine Blocc/PIT STOP", artist: "Pasto Flocco" }),
    trackFingerprint({ title: "9ine Blocc/PIT STOP (Prod. PoWR Trav)", artist: "Pasto Flocco" }),
  );
  assert.equal(
    trackFingerprint({ title: "10,000 HOURS", artist: "Pasto Flocco" }),
    trackFingerprint({ title: "10,000 HOURS ( p. Judah )", artist: "Pasto Flocco" }),
  );
  assert.equal(
    trackFingerprint({ title: "10 Freaky Girls (with 21 Savage)", artist: "Metro Boomin, 21 Savage" }),
    trackFingerprint({ title: "10 Freaky Girls", artist: "Metro Boomin" }),
  );

  const result = dedupeIndexedTracks([ytOfficial, local, scRemix]);
  assert.equal(result.hiddenCount, 1);
  assert.deepEqual(
    result.rows.map((r) => r.key),
    ["local::nightcall", "sc::nightcall-slowed"],
  );
});

test("guessLocalTrackFromPath parses Artist - Title filenames without using root folder as artist", () => {
  assert.deepEqual(guessLocalTrackFromPath("Music/Favorites/Pasto Flocco - 10,000 HOURS.mp3", "Pasto Flocco - 10,000 HOURS.mp3"), {
    title: "10,000 HOURS",
    artist: "Pasto Flocco",
    album: "Favorites",
    trackNumber: undefined,
  });
  assert.deepEqual(guessLocalTrackFromPath("Music/Downloads/24 Hours.mp3", "24 Hours.mp3"), {
    title: "24 Hours",
    artist: "Unknown artist",
    album: "Downloads",
    trackNumber: undefined,
  });
  assert.deepEqual(guessLocalTrackFromPath("Library/Kavinsky/OutRun/01 - Nightcall.mp3", "01 - Nightcall.mp3"), {
    title: "Nightcall",
    artist: "Kavinsky",
    album: "OutRun",
    trackNumber: 1,
  });
});

test("imageMime detects PNG/WebP/JPEG magic bytes when format metadata is empty", () => {
  assert.equal(imageMime(undefined, [0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0, 0, 0]), "image/png");
  assert.equal(imageMime("", [0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0]), "image/jpeg");
  assert.equal(extractTagText({ data: "  Metro Boomin  " }), "Metro Boomin");
  assert.equal(extractEmbeddedPicture({ APIC: { data: [1, 2, 3], format: "png" } })?.format, "png");
});

test("splitArtists deduplicates slash, comma, semicolon, and featured credits without breaking band names", () => {
  assert.deepEqual(splitArtists("Drake/21 Savage"), ["Drake", "21 Savage"]);
  assert.deepEqual(splitArtists("Drake, Lil Durk"), ["Drake", "Lil Durk"]);
  assert.deepEqual(splitArtists("2Pac/Roger/Dr. Dre"), ["2Pac", "Roger", "Dr. Dre"]);
  assert.deepEqual(splitArtists("Alicia Keys/Drake"), ["Alicia Keys", "Drake"]);
  assert.deepEqual(splitArtists("Future (feat. Drake, 21 Savage)"), ["Future", "Drake", "21 Savage"]);
  assert.deepEqual(splitArtists("Juice WRLD - Topic"), ["Juice WRLD"]);
  assert.deepEqual(splitArtists("Tyler, The Creator"), ["Tyler, The Creator"]);
  assert.deepEqual(splitArtists("Tyler, The Creator/Kali Uchis"), ["Tyler, The Creator", "Kali Uchis"]);
  assert.deepEqual(splitArtists("Drake, The Weeknd"), ["Drake", "The Weeknd"]);
  assert.deepEqual(splitArtists("Angus & Julia Stone"), ["Angus & Julia Stone"]);
  assert.deepEqual(splitArtists("AC/DC"), ["AC/DC"]);
  assert.equal(primaryArtistName("Drake/21 Savage"), "Drake");
  assert.equal(primaryArtistName("2Pac/Snoop Dogg"), "2Pac");
});

test("resolveTrackArtists groups SoundCloud re-uploads and remixes under the original artist", () => {
  const known = buildKnownArtistSet([
    { source: "local", artist: "Pasto Flocco", title: "2x Times" },
    { source: "local", artist: "Yhapojj", title: "Yelda" },
    { source: "soundcloud", artist: "Adele", title: "Hello - Acoustic" },
  ]);

  assert.deepEqual(
    resolveTrackArtists(
      {
        source: "soundcloud",
        artist: "~ Slump Audios Radio ~",
        title: "Pasto Flocco - Mikebeez (bloomcrzy) [slump audios exclusive]",
      },
      known,
    ),
    ["Pasto Flocco"],
  );
  assert.deepEqual(
    resolveTrackArtists(
      {
        source: "soundcloud",
        artist: "~ Slump Audios Radio ~",
        title: "cosantana - working like granny [slump audios exclusive]",
      },
      known,
    ),
    ["cosantana"],
  );
  assert.deepEqual(
    resolveTrackArtists(
      {
        source: "soundcloud",
        artist: "frifin",
        title: "(UNRELEASED) Pasto Flocco - Maybe",
      },
      known,
    ),
    ["Pasto Flocco"],
  );
  assert.deepEqual(
    resolveTrackArtists(
      {
        source: "soundcloud",
        artist: "DJ BANNED ~",
        title: "Laway + Yhapojj - Let Me Down (Prod. beats)",
      },
      known,
    ),
    ["Laway", "Yhapojj"],
  );
  assert.deepEqual(
    resolveTrackArtists(
      {
        source: "soundcloud",
        artist: "Adele",
        title: "Hello - Acoustic",
      },
      known,
    ),
    ["Adele"],
  );
  assert.equal(extractArtistsFromTitle("01 - Track One"), null);
});

test("normalizeTrackForLibrary and dedupeIndexedTracks collapse SoundCloud re-uploads under the right artist", () => {
  const known = buildKnownArtistSet([{ source: "local", artist: "Pasto Flocco", title: "2x Times" }]);
  const local = {
    key: "local::maybe",
    track: { title: "Maybe", artist: "Pasto Flocco", source: "local" as const, artwork: "a" },
  };
  const reuploadA = {
    key: "sc::frifin-maybe",
    track: {
      id: "soundcloud:frifin/maybe",
      source: "soundcloud" as const,
      title: "(UNRELEASED) Pasto Flocco - Maybe",
      artist: "frifin",
      time: "1:45",
      fileName: "maybe.sc",
      url: "",
      artwork: "b",
    },
  };
  const reuploadB = {
    key: "sc::slump-maybe",
    track: {
      id: "soundcloud:slump/maybe",
      source: "soundcloud" as const,
      title: "Pasto Flocco - Maybe [slump audios exclusive]",
      artist: "~ Slump Audios Radio ~",
      time: "1:45",
      fileName: "maybe2.sc",
      url: "",
      artwork: "c",
    },
  };

  assert.equal(trackFingerprint(local.track, known), trackFingerprint(reuploadA.track, known));
  assert.equal(trackFingerprint(reuploadA.track, known), trackFingerprint(reuploadB.track, known));

  const normalized = normalizeTrackForLibrary(reuploadA.track, known);
  assert.equal(normalized.artist, "Pasto Flocco");
  assert.equal(normalized.title, "Maybe");

  const deduped = dedupeIndexedTracks([reuploadA, reuploadB, local], undefined, known);
  assert.equal(deduped.hiddenCount, 2);
  assert.deepEqual(
    deduped.rows.map((r) => r.key),
    ["local::maybe"],
  );
});
