(() => {
  if (window.__untitledSpScraperInstalled) return;
  window.__untitledSpScraperInstalled = true;

  const expectedHint =
    typeof window.__UNTITLED_SP_EXPECTED__ === "number" && window.__UNTITLED_SP_EXPECTED__ > 0
      ? window.__UNTITLED_SP_EXPECTED__
      : 0;

  let playlistName = "";
  let playlistArtwork = "";
  let expectedCount = expectedHint;
  let done = false;
  const tracksByKey = new Map();
  let seqOrder = 0;

  function parseClockToSec(text) {
    if (!text || typeof text !== "string") return 0;
    const match = text.trim().match(/^(\d+):(\d{2})(?::(\d{2}))?$/);
    if (!match) return 0;
    if (match[3]) {
      return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]);
    }
    return Number(match[1]) * 60 + Number(match[2]);
  }

  function idFromHrefOrUri(raw) {
    if (!raw || typeof raw !== "string") return "";
    const uriMatch = raw.match(/spotify:track:([a-zA-Z0-9]+)/);
    if (uriMatch) return uriMatch[1];
    const urlMatch = raw.match(/\/track\/([a-zA-Z0-9]+)/);
    if (urlMatch) return urlMatch[1];
    return "";
  }

  function upsertTrack(entry) {
    if (!entry || !entry.title) return;
    const id = entry.id || `row-${entry.order || seqOrder}`;
    const key = entry.id ? `id:${entry.id}` : `title:${entry.title.toLowerCase()}::${(entry.artist || "").toLowerCase()}`;
    const existing = tracksByKey.get(key);
    if (existing) {
      tracksByKey.set(key, {
        ...existing,
        id: existing.id || id,
        uri: existing.uri || entry.uri,
        externalUrl: existing.externalUrl || entry.externalUrl,
        title: existing.title || entry.title,
        artist: existing.artist && existing.artist !== "Spotify" ? existing.artist : entry.artist,
        album: existing.album || entry.album,
        artwork: entry.artwork || existing.artwork,
        durationSec: existing.durationSec || entry.durationSec,
        order: Math.min(existing.order, entry.order ?? existing.order),
      });
    } else {
      seqOrder += 1;
      tracksByKey.set(key, {
        id,
        uri: entry.uri || (entry.id ? `spotify:track:${entry.id}` : undefined),
        externalUrl: entry.externalUrl || (entry.id ? `https://open.spotify.com/track/${entry.id}` : undefined),
        title: entry.title,
        artist: entry.artist || "Spotify",
        album: entry.album || null,
        artwork: entry.artwork || null,
        durationSec: entry.durationSec || 0,
        order: typeof entry.order === "number" ? entry.order : seqOrder,
      });
    }
  }

  function pickBestImage(sources) {
    if (!Array.isArray(sources) || sources.length === 0) return "";
    let best = "";
    let bestW = -1;
    for (const src of sources) {
      const url = typeof src?.url === "string" ? src.url.trim() : "";
      const w = typeof src?.width === "number" ? src.width : 0;
      if (url && w >= bestW) {
        bestW = w;
        best = url;
      }
    }
    return best;
  }

  function inspectPathfinderJson(json, offsetHint) {
    try {
      const playlist = json?.data?.playlistV2 || json?.data?.playlist;
      if (!playlist) return;
      if (typeof playlist.name === "string" && playlist.name.trim()) {
        playlistName = playlist.name.trim();
      }
      const cover = pickBestImage(playlist?.images?.items?.[0]?.sources);
      if (cover) playlistArtwork = cover;

      const content = playlist.content;
      if (typeof content?.totalCount === "number" && content.totalCount > 0) {
        expectedCount = Math.max(expectedCount, content.totalCount);
      }
      const items = Array.isArray(content?.items) ? content.items : [];
      const baseOffset = typeof content?.pagingInfo?.offset === "number" ? content.pagingInfo.offset : offsetHint || 0;
      items.forEach((entry, idx) => {
        const trackData = entry?.itemV2?.data || entry?.item?.data || entry?.track;
        if (!trackData) return;
        const uri = typeof trackData.uri === "string" ? trackData.uri : "";
        const id = idFromHrefOrUri(uri);
        const title = typeof trackData.name === "string" ? trackData.name.trim() : "";
        if (!title || !id) return;
        const artistItems = Array.isArray(trackData?.artists?.items) ? trackData.artists.items : [];
        const artist = artistItems
          .map((a) => a?.profile?.name || a?.name)
          .filter(Boolean)
          .join(", ");
        const album = typeof trackData?.albumOfTrack?.name === "string" ? trackData.albumOfTrack.name.trim() : "";
        const artwork = pickBestImage(trackData?.albumOfTrack?.coverArt?.sources);
        const durMs = Number(trackData?.trackDuration?.totalMilliseconds || trackData?.duration?.totalMilliseconds || 0);
        upsertTrack({
          id,
          uri: uri || `spotify:track:${id}`,
          externalUrl: `https://open.spotify.com/track/${id}`,
          title,
          artist: artist || "Spotify",
          album: album || null,
          artwork: artwork || null,
          durationSec: durMs > 0 ? Math.round(durMs / 1000) : 0,
          order: baseOffset + idx + 1,
        });
      });
    } catch {
      /* ignore malformed response */
    }
  }

  const origFetch = window.fetch;
  if (typeof origFetch === "function") {
    window.fetch = function (...args) {
      const req = args[0];
      const reqUrl = typeof req === "string" ? req : req?.url || "";
      const promise = origFetch.apply(this, args);
      if (reqUrl.includes("pathfinder") || reqUrl.includes("playlist")) {
        promise
          .then((res) => {
            if (!res || !res.ok) return null;
            return res.clone().json().catch(() => null);
          })
          .then((json) => {
            if (json) inspectPathfinderJson(json, 0);
          })
          .catch(() => undefined);
      }
      return promise;
    };
  }

  function scanDom() {
    const h1 = document.querySelector('h1, [data-testid="entityTitle"] h1');
    if (h1?.textContent?.trim()) playlistName = playlistName || h1.textContent.trim();

    const headerImg = document.querySelector('[data-testid="playlist-image"] img, [data-testid="entity-image"] img');
    if (headerImg?.getAttribute("src")) playlistArtwork = playlistArtwork || headerImg.getAttribute("src");

    const rows = document.querySelectorAll('[data-testid="tracklist-row"]');
    rows.forEach((row) => {
      const link = row.querySelector('a[data-testid="internal-track-link"], a[href*="/track/"]');
      const href = link?.getAttribute("href") || "";
      const id = idFromHrefOrUri(href);
      const title =
        link?.querySelector('[data-encore-id="text"], div')?.textContent?.trim() ||
        link?.textContent?.trim() ||
        "";
      if (!title || !id) return;

      const artists = Array.from(row.querySelectorAll('a[href*="/artist/"]'))
        .map((a) => a.textContent?.trim())
        .filter(Boolean)
        .join(", ");
      const albumLink = row.querySelector('a[href*="/album/"]');
      const album = albumLink?.textContent?.trim() || "";
      const img = row.querySelector("img");
      const artwork = img?.getAttribute("src") || "";

      let durationSec = 0;
      const texts = row.querySelectorAll('[data-encore-id="text"], div[aria-colindex]');
      for (const node of texts) {
        const parsed = parseClockToSec(node.textContent || "");
        if (parsed > 0) durationSec = parsed;
      }

      const wrapperRow = row.closest('[role="row"]');
      const rowIdxAttr = wrapperRow?.getAttribute("aria-rowindex") || row.getAttribute("aria-rowindex");
      const orderNum = rowIdxAttr ? Math.max(1, Number(rowIdxAttr) - 1) : undefined;

      upsertTrack({
        id,
        uri: `spotify:track:${id}`,
        externalUrl: `https://open.spotify.com/track/${id}`,
        title,
        artist: artists || "Spotify",
        album: album || null,
        artwork: artwork || null,
        durationSec,
        order: Number.isFinite(orderNum) ? orderNum : undefined,
      });
    });
  }

  function findScrollContainer() {
    const tracklist =
      document.querySelector('[data-testid="playlist-tracklist"]') ||
      document.querySelector('[data-testid="tracklist-row"]')?.parentElement;
    let node = tracklist;
    while (node && node !== document.body) {
      const style = window.getComputedStyle(node);
      if (
        (style.overflowY === "auto" || style.overflowY === "scroll" || node.scrollHeight > node.clientHeight + 40) &&
        node.clientHeight > 120
      ) {
        return node;
      }
      node = node.parentElement;
    }
    return document.scrollingElement || document.documentElement;
  }

  let stableTicks = 0;
  let lastCount = 0;
  let lastScrollTop = -1;
  let totalTicks = 0;

  const timer = window.setInterval(() => {
    totalTicks += 1;
    const cookieBtn = document.querySelector("#onetrust-accept-btn-handler");
    if (cookieBtn && typeof cookieBtn.click === "function") {
      cookieBtn.click();
    }

    scanDom();

    const target = expectedCount > 0 ? expectedCount : 0;
    if (target > 0 && tracksByKey.size >= target) {
      done = true;
      window.clearInterval(timer);
      return;
    }

    const scroller = findScrollContainer();
    if (scroller && tracksByKey.size > 0) {
      const step = Math.max(360, Math.floor((scroller.clientHeight || 600) * 0.65));
      const nextTop = Math.min(scroller.scrollHeight, scroller.scrollTop + step);
      scroller.scrollTop = nextTop;

      const atBottom = scroller.scrollTop + (scroller.clientHeight || 600) >= scroller.scrollHeight - 16;
      if (tracksByKey.size === lastCount && (atBottom || scroller.scrollTop === lastScrollTop)) {
        stableTicks += 1;
      } else {
        stableTicks = 0;
      }
      lastCount = tracksByKey.size;
      lastScrollTop = scroller.scrollTop;

      if (stableTicks >= 12 && tracksByKey.size > 0) {
        done = true;
        window.clearInterval(timer);
        return;
      }
    }

    if (totalTicks >= 180) {
      done = true;
      window.clearInterval(timer);
    }
  }, 150);

  window.__untitledSpotifyScrapeState = () => {
    scanDom();
    const list = Array.from(tracksByKey.values()).sort((a, b) => a.order - b.order);
    return {
      done,
      name: playlistName || "Spotify Playlist",
      artwork: playlistArtwork || null,
      expectedCount: expectedCount || null,
      tracks: list,
    };
  };
})();
