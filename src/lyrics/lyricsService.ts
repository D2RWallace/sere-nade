import type { LyricLine, Track } from "../types/music";

export function parseLyrics(text: string): { lines: LyricLine[]; synced: boolean } {
  const lines: LyricLine[] = [];
  const timestamp = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  for (const rawLine of text.replace(/\r/g, "").split("\n")) {
    const matches = [...rawLine.matchAll(timestamp)];
    const lyricText = rawLine.replace(timestamp, "").trim();
    if (matches.length) {
      for (const match of matches) {
        const fraction = match[3] ? Number(`0.${match[3]}`) : 0;
        lines.push({ time: Number(match[1]) * 60 + Number(match[2]) + fraction, text: lyricText });
      }
    } else if (lyricText) {
      lines.push({ time: -1, text: lyricText });
    }
  }
  lines.sort((a, b) => a.time - b.time);
  return { lines, synced: lines.length > 0 && lines.some((line) => line.time >= 0) };
}

export async function fetchOnlineLyrics(
  title: string,
  artist: string,
  trackDuration: number,
  onStatus?: (note: string) => void,
): Promise<Partial<Track>> {
  const headers = { Accept: "application/json" };
  const durationIsKnown = Number.isFinite(trackDuration) && trackDuration > 0;

  // LRC Mux checks several public lyrics providers and ranks the result by sync quality.
  let muxResult: any = null;
  try {
    const muxParams = new URLSearchParams({
      title,
      artist,
      format: "json",
      level: "word",
    });
    if (durationIsKnown) muxParams.set("duration", String(Math.round(trackDuration)));
    const muxResponse = await fetch(`https://api.lrcmux.dev/get?${muxParams.toString()}`, {
      headers,
      signal: AbortSignal.timeout(15000),
    });
    if (muxResponse.ok) muxResult = await muxResponse.json();
  } catch (error) {
    console.warn("LRC Mux lookup failed; trying LRCLIB next:", error);
  }

  if (muxResult && Array.isArray(muxResult.lines) && muxResult.lines.length > 0) {
    const muxLines: LyricLine[] = muxResult.lines
      .filter((line: any) => typeof line?.text === "string" && line.text.trim())
      .map((line: any) => ({
        // LRC Mux timestamps are milliseconds; negative time marks plain text.
        time: Number.isFinite(Number(line.start)) ? Number(line.start) / 1000 : -1,
        text: line.text.trim(),
      }))
      .sort((a: LyricLine, b: LyricLine) => a.time - b.time);

    if (muxLines.length > 0) {
      const synced = muxLines.some((line) => line.time >= 0);
      const provider = muxResult.meta?.source?.name || "LRC MUX";
      return {
        lyrics: muxLines,
        lyricsSynced: synced,
        lyricsSource: `LRC MUX · ${String(provider).toUpperCase()}`,
        lyricsLookup: "done",
        lyricsNote: undefined,
      };
    }
  }

  // Fall back to LRCLIB (exact match first, then search).
  onStatus?.("Checking LRCLIB…");
  const params = new URLSearchParams({
    track_name: title,
    artist_name: artist,
  });
  if (durationIsKnown) params.set("duration", String(Math.round(trackDuration)));

  const exactResponse = await fetch(`https://lrclib.net/api/get?${params.toString()}`, { headers });
  const exactResult: any = exactResponse.ok ? await exactResponse.json() : null;
  let candidates: any[] = exactResult ? [exactResult] : [];
  if (!exactResult?.syncedLyrics) {
    const searchParams = new URLSearchParams({ track_name: title, artist_name: artist });
    const searchResponse = await fetch(`https://lrclib.net/api/search?${searchParams.toString()}`, { headers });
    if (searchResponse.ok) {
      const searchResults: any[] = await searchResponse.json();
      candidates = [...candidates, ...searchResults];
    }
  }

  const usable = candidates.filter((item) => item && (item.syncedLyrics || item.plainLyrics || item.instrumental));
  const durationDifference = (item: any) =>
    durationIsKnown && Number.isFinite(Number(item.duration))
      ? Math.abs(Number(item.duration) - trackDuration)
      : 999999;

  usable.sort((a, b) => {
    const aTimed = Boolean(a.syncedLyrics);
    const bTimed = Boolean(b.syncedLyrics);
    if (aTimed !== bTimed) return aTimed ? -1 : 1;
    return durationDifference(a) - durationDifference(b);
  });

  const result = usable[0] ?? null;
  const text = result?.syncedLyrics || result?.plainLyrics || "";

  if (text) {
    const parsed = parseLyrics(text);
    if (parsed.lines.length) {
      return {
        lyrics: parsed.lines,
        lyricsSynced: Boolean(result.syncedLyrics) && parsed.synced,
        lyricsSource: "LRCLIB · ONLINE",
        lyricsLookup: "done",
        lyricsNote: undefined,
      };
    }
    return { lyricsLookup: "done", lyricsNote: "A match was found, but it contained no readable lyrics." };
  }
  if (result?.instrumental) {
    return { lyricsLookup: "done", lyricsNote: "This track is listed as instrumental." };
  }
  return { lyricsLookup: "done", lyricsNote: "No lyrics found for this song." };
}
