import test from "node:test";
import assert from "node:assert/strict";
import { parseCsvRows, parseSpotifyImportFile } from "../src/providers/spotifyImport.ts";

test("parseCsvRows handles quoted fields with embedded commas and escaped quotes", () => {
  const rows = parseCsvRows(
    '\uFEFF"Track URI","Track Name","Artist Name(s)","Album Name","Duration (ms)"\n' +
      '"spotify:track:abc123","Love, ""Maybe""","Artist One, Artist Two","Late Nights",185000\n',
  );
  assert.equal(rows.length, 2);
  assert.equal(rows[1][1], 'Love, "Maybe"');
  assert.equal(rows[1][2], "Artist One, Artist Two");
});

test("parseSpotifyImportFile parses Exportify CSV into a full Spotify playlist", () => {
  const csv = [
    "Track URI,Track Name,Artist Name(s),Album Name,Duration (ms),Album Image URL",
    'spotify:track:4uLU6hMCjMI75M1A2tKUQC,"Never Gonna Give You Up",Rick Astley,Whenever You Need Somebody,213000,https://i.scdn.co/image/test1',
    'spotify:track:7GhIk7Il098yCjg4BQjzvb,"Together Forever",Rick Astley,Whenever You Need Somebody,205000,',
  ].join("\n");

  const result = parseSpotifyImportFile("my_283_playlist.csv", csv);
  assert.equal(result.likedTracks.length, 0);
  assert.equal(result.playlists.length, 1);
  assert.equal(result.playlists[0].name, "my 283 playlist");
  assert.equal(result.playlists[0].tracks.length, 2);
  assert.equal(result.playlists[0].tracks[0].id, "spotify:4uLU6hMCjMI75M1A2tKUQC");
  assert.equal(result.playlists[0].tracks[0].time, "3:33");
  assert.equal(result.playlists[0].tracks[0].artwork, "https://i.scdn.co/image/test1");
  assert.equal(result.playlists[0].tracks[1].artwork, undefined);
});

test("parseSpotifyImportFile parses Spotify YourLibrary.json and Playlist1.json exports", () => {
  const libraryJson = JSON.stringify({
    tracks: [
      { artist: "Daft Punk", album: "Discovery", track: "One More Time", uri: "spotify:track:0DiWol3AO6WpXZgp0goxAV" },
    ],
  });
  const libResult = parseSpotifyImportFile("YourLibrary.json", libraryJson);
  assert.equal(libResult.likedTracks.length, 1);
  assert.equal(libResult.likedTracks[0].title, "One More Time");
  assert.equal(libResult.likedTracks[0].id, "spotify:0DiWol3AO6WpXZgp0goxAV");

  const playlistJson = JSON.stringify({
    playlists: [
      {
        name: "Night Drive",
        items: [
          {
            track: {
              trackName: "Nightcall",
              artistName: "Kavinsky",
              albumName: "OutRun",
              trackUri: "spotify:track:0U0ldCRmgC4VvD37zJ0k0z",
            },
          },
        ],
      },
    ],
  });
  const plResult = parseSpotifyImportFile("Playlist1.json", playlistJson);
  assert.equal(plResult.playlists.length, 1);
  assert.equal(plResult.playlists[0].name, "Night Drive");
  assert.equal(plResult.playlists[0].tracks[0].artist, "Kavinsky");
});
