import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  fetchDiscordReactionMessages,
  loadReactedItemKeys,
  loadReactionStudioConfig,
  parseDiscordMessagesToReactionQueue,
  pollTikTokChatMessages,
  resolveChatSongRequest,
  saveReactedItemKeys,
  saveReactionStudioConfig,
  startTikTokChatListener,
  stopTikTokChatListener,
} from "../providers/discordReactions";
import type { ReactionQueueItem, ReactionStudioConfig } from "../providers/discordReactions";

export function ReactionQueueView({
  activeTrackId,
  activeTrackExternalUrl,
  isPlaying,
  onTogglePlayback,
  onPlayExternalUrl,
  onAttachYouTubeSlot,
  onLockStudio,
}: {
  activeTrackId?: string;
  activeTrackExternalUrl?: string;
  isPlaying: boolean;
  onTogglePlayback: () => void;
  onPlayExternalUrl: (url: string, title?: string, artist?: string) => void;
  onAttachYouTubeSlot: (el: HTMLElement | null) => void;
  onLockStudio: () => void;
}) {
  const [config, setConfig] = useState<ReactionStudioConfig>(() => loadReactionStudioConfig());
  const [showSetup, setShowSetup] = useState<boolean>(
    () => (!config.channelId || !config.botToken) && !config.twitchChannel && !config.tiktokHandle,
  );
  const [discordItems, setDiscordItems] = useState<ReactionQueueItem[]>([]);
  const [chatItems, setChatItems] = useState<ReactionQueueItem[]>([]);
  const [twitchStatus, setTwitchStatus] = useState<"off" | "connecting" | "live" | "error">("off");
  const [tiktokStatus, setTiktokStatus] = useState<"off" | "connecting" | "live" | "error">("off");
  const [sectionTab, setSectionTab] = useState<"requests" | "reactions">("requests");
  const [chatSourceFilter, setChatSourceFilter] = useState<"all" | "twitch" | "tiktok">("all");
  const [reactedKeys, setReactedKeys] = useState<string[]>(() => loadReactedItemKeys());
  const [filter, setFilter] = useState<"pending" | "reacted" | "all">("pending");
  const [activeItem, setActiveItem] = useState<ReactionQueueItem | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const videoSlotRef = useRef<HTMLDivElement>(null);
  const autoPlayRef = useRef(config.autoPlayQueue);
  autoPlayRef.current = config.autoPlayQueue;
  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;
  const activeItemRef = useRef(activeItem);
  activeItemRef.current = activeItem;

  useEffect(() => {
    if (activeItem) {
      stageRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, [activeItem]);

  useEffect(() => {
    if (activeItem?.kind === "youtube" && videoSlotRef.current) {
      onAttachYouTubeSlot(videoSlotRef.current);
      return () => onAttachYouTubeSlot(null);
    }
    onAttachYouTubeSlot(null);
    return undefined;
  }, [activeItem, onAttachYouTubeSlot]);

  const reactedSet = useMemo(() => new Set(reactedKeys), [reactedKeys]);

  const updateConfig = (patch: Partial<ReactionStudioConfig>) => {
    setConfig((prev) => {
      const next = { ...prev, ...patch };
      saveReactionStudioConfig(next);
      return next;
    });
  };

  const syncChannel = useCallback(async () => {
    if (!config.botToken.trim() || !config.channelId.trim()) {
      setShowSetup(true);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const raw = await fetchDiscordReactionMessages(config.botToken, config.channelId, 60);
      const parsed = parseDiscordMessagesToReactionQueue(raw).map((it) => ({
        ...it,
        sourceChat: "discord" as const,
      }));
      setDiscordItems(parsed);
      setLastSyncedAt(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load #reactions channel.");
    } finally {
      setLoading(false);
    }
  }, [config.botToken, config.channelId]);

  const items = useMemo(() => [...chatItems, ...discordItems], [chatItems, discordItems]);

  // Twitch IRC anonymous read-only chat listener (!sr / !songrequest / !request / links)
  useEffect(() => {
    const channel = config.twitchChannel.trim().replace(/^#/, "").toLowerCase();
    if (!config.twitchEnabled || !channel) {
      setTwitchStatus("off");
      return;
    }
    let cancelled = false;
    setTwitchStatus("connecting");
    const ws = new WebSocket("wss://irc-ws.chat.twitch.tv:443");
    ws.onopen = () => {
      if (cancelled) return;
      const nick = `justinfan${Math.floor(10000 + Math.random() * 89999)}`;
      ws.send("CAP REQ :twitch.tv/tags");
      ws.send("PASS SCHMOOPIIE");
      ws.send(`NICK ${nick}`);
      ws.send(`JOIN #${channel}`);
      setTwitchStatus("live");
    };
    ws.onmessage = (event) => {
      if (cancelled || typeof event.data !== "string") return;
      const lines = event.data.split(/\r?\n/);
      for (const line of lines) {
        if (!line) continue;
        if (line.startsWith("PING")) {
          ws.send(line.replace("PING", "PONG"));
          continue;
        }
        const privIdx = line.indexOf(" PRIVMSG #");
        if (privIdx === -1) continue;
        const msgStart = line.indexOf(" :", privIdx);
        if (msgStart === -1) continue;
        const text = line.slice(msgStart + 2).trim();
        const displayMatch = line.match(/display-name=([^;\s]+)/);
        const userMatch = line.match(/:([^!@\s]+)!/);
        const author = (displayMatch?.[1] || userMatch?.[1] || "Twitch Viewer").trim();
        void resolveChatSongRequest("twitch", author, text).then((reqItem) => {
          if (!reqItem || cancelled) return;
          setChatItems((prev) => (prev.some((x) => x.key === reqItem.key) ? prev : [reqItem, ...prev]));
          if (autoPlayRef.current && !isPlayingRef.current && !activeItemRef.current) {
            if (reqItem.kind === "video") {
              setActiveItem(reqItem);
            } else {
              setActiveItem(null);
              onPlayExternalUrl(reqItem.url, reqItem.title, reqItem.authorName);
            }
          }
        });
      }
    };
    ws.onerror = () => {
      if (!cancelled) setTwitchStatus("error");
    };
    ws.onclose = () => {
      if (!cancelled) setTwitchStatus((s) => (s === "error" ? "error" : "off"));
    };
    return () => {
      cancelled = true;
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    };
  }, [config.twitchEnabled, config.twitchChannel]);

  // TikTok Live chat listener via hidden desktop WebView DOM observer
  useEffect(() => {
    const handle = config.tiktokHandle.trim().replace(/^@/, "");
    if (!config.tiktokEnabled || !handle) {
      setTiktokStatus("off");
      void stopTikTokChatListener();
      return;
    }
    let cancelled = false;
    setTiktokStatus("connecting");
    void startTikTokChatListener(handle)
      .then(() => {
        if (!cancelled) setTiktokStatus("live");
      })
      .catch(() => {
        if (!cancelled) setTiktokStatus("error");
      });

    const pollId = window.setInterval(() => {
      void pollTikTokChatMessages().then((msgs) => {
        if (cancelled || !Array.isArray(msgs)) return;
        for (const m of msgs) {
          if (!m?.text) continue;
          void resolveChatSongRequest("tiktok", m.author || "TikTok Viewer", m.text, m.id, m.timestamp).then(
            (reqItem) => {
              if (!reqItem || cancelled) return;
              setChatItems((prev) => (prev.some((x) => x.key === reqItem.key) ? prev : [reqItem, ...prev]));
              if (autoPlayRef.current && !isPlayingRef.current && !activeItemRef.current) {
                if (reqItem.kind === "video") {
                  setActiveItem(reqItem);
                } else {
                  setActiveItem(null);
                  onPlayExternalUrl(reqItem.url, reqItem.title, reqItem.authorName);
                }
              }
            },
          );
        }
      });
    }, 1600);

    return () => {
      cancelled = true;
      window.clearInterval(pollId);
      void stopTikTokChatListener();
    };
  }, [config.tiktokEnabled, config.tiktokHandle]);

  useEffect(() => {
    if (config.botToken.trim() && config.channelId.trim()) {
      void syncChannel();
    }
  }, [syncChannel]);

  useEffect(() => {
    if (!config.autoPoll || !config.botToken.trim() || !config.channelId.trim()) return;
    const timer = window.setInterval(() => {
      void syncChannel();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [config.autoPoll, config.botToken, config.channelId, syncChannel]);

  const toggleReacted = (key: string) => {
    setReactedKeys((prev) => {
      const next = prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key];
      saveReactedItemKeys(next);
      return next;
    });
  };

  const sectionItems = useMemo(
    () => (sectionTab === "requests" ? chatItems : discordItems),
    [sectionTab, chatItems, discordItems],
  );

  const visibleItems = useMemo(() => {
    return sectionItems.filter((item) => {
      if (sectionTab === "requests" && chatSourceFilter !== "all" && item.sourceChat !== chatSourceFilter) {
        return false;
      }
      if (filter === "pending") return !reactedSet.has(item.key);
      if (filter === "reacted") return reactedSet.has(item.key);
      return true;
    });
  }, [sectionItems, sectionTab, chatSourceFilter, filter, reactedSet]);

  const chatPendingCount = useMemo(
    () => chatItems.filter((item) => !reactedSet.has(item.key)).length,
    [chatItems, reactedSet],
  );
  const discordPendingCount = useMemo(
    () => discordItems.filter((item) => !reactedSet.has(item.key)).length,
    [discordItems, reactedSet],
  );
  const pendingCount = sectionTab === "requests" ? chatPendingCount : discordPendingCount;

  const handleWatchOrPlay = (item: ReactionQueueItem) => {
    if (item.kind === "video") {
      setActiveItem(item);
      return;
    }
    setActiveItem(null);
    onPlayExternalUrl(item.url, item.title, item.authorName);
  };

  const nextPendingItem = useMemo(
    () =>
      sectionItems.find(
        (item) =>
          !reactedSet.has(item.key) &&
          (sectionTab !== "requests" || chatSourceFilter === "all" || item.sourceChat === chatSourceFilter),
      ) || null,
    [sectionItems, sectionTab, chatSourceFilter, reactedSet],
  );

  const handlePlayNext = () => {
    if (!nextPendingItem) return;
    handleWatchOrPlay(nextPendingItem);
  };

  return (
    <section className="reaction-studio-page">
      <div className="reaction-bg-logo" aria-hidden="true">
        <img src="/d2r-bg.jpg" alt="" />
      </div>
      <div className="reaction-studio-head">
        <div>
          <span className="settings-kicker">HIDDEN CREATOR STUDIO · D2RJAY</span>
          <h1>D2rjay Song &amp; Reaction Queue</h1>
          <p>
            Discord #reactions + live <code>!sr</code> requests from Twitch &amp; TikTok.
            {lastSyncedAt ? ` Synced ${lastSyncedAt}.` : ""}
          </p>
        </div>
        <div className="reaction-head-actions">
          <button
            type="button"
            className={`settings-secondary-button${config.twitchEnabled ? " is-active" : ""}`}
            onClick={() => {
              if (!config.twitchChannel.trim()) {
                setShowSetup(true);
                return;
              }
              updateConfig({ twitchEnabled: !config.twitchEnabled });
            }}
          >
            {config.twitchEnabled
              ? twitchStatus === "live"
                ? "Twitch: Live"
                : twitchStatus === "connecting"
                  ? "Twitch: Connecting…"
                  : "Twitch: Error"
              : "Twitch: Off"}
          </button>
          <button
            type="button"
            className={`settings-secondary-button${config.tiktokEnabled ? " is-active" : ""}`}
            onClick={() => {
              if (!config.tiktokHandle.trim()) {
                setShowSetup(true);
                return;
              }
              updateConfig({ tiktokEnabled: !config.tiktokEnabled });
            }}
          >
            {config.tiktokEnabled
              ? tiktokStatus === "live"
                ? "TikTok: Live"
                : tiktokStatus === "connecting"
                  ? "TikTok: Connecting…"
                  : "TikTok: Error"
              : "TikTok: Off"}
          </button>
          <button
            type="button"
            className={`settings-secondary-button${config.autoPlayQueue ? " is-active" : ""}`}
            onClick={() => updateConfig({ autoPlayQueue: !config.autoPlayQueue })}
            title="Automatically start playing incoming Twitch/TikTok requests when idle"
          >
            {config.autoPlayQueue ? "Auto-Play: On" : "Auto-Play: Off"}
          </button>
          <button
            type="button"
            className="settings-secondary-button"
            onClick={() => void syncChannel()}
            disabled={loading}
          >
            {loading ? "Syncing…" : "Sync Discord"}
          </button>
          <button
            type="button"
            className="settings-secondary-button"
            onClick={() => setShowSetup((v) => !v)}
          >
            {showSetup ? "Hide Setup" : "Setup"}
          </button>
          <button type="button" className="settings-secondary-button" onClick={onLockStudio}>
            Lock
          </button>
        </div>
      </div>

      {showSetup && (
        <div className="settings-card reaction-setup-card">
          <div className="settings-card-heading">
            <div>
              <span className="settings-kicker">STREAM &amp; CHAT CONNECTIONS</span>
              <h2>D2rjay Studio Setup</h2>
              <p>
                Connect Discord #reactions (Bot Token + Channel ID) and enter Twitch / TikTok handles for live <code>!sr</code> song requests.
              </p>
            </div>
          </div>

          <div className="reaction-setup-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
            <label>
              <span>Discord Channel ID (#reactions)</span>
              <input
                type="text"
                value={config.channelId}
                onChange={(e) => updateConfig({ channelId: e.target.value })}
                placeholder="e.g. 1234567890123456789"
              />
            </label>
            <label>
              <span>Discord Bot Token</span>
              <input
                type="password"
                value={config.botToken}
                onChange={(e) => updateConfig({ botToken: e.target.value })}
                placeholder="Bot token (saved locally)"
              />
            </label>
            <label>
              <span>Twitch Channel (for !sr)</span>
              <input
                type="text"
                value={config.twitchChannel}
                onChange={(e) => updateConfig({ twitchChannel: e.target.value })}
                placeholder="e.g. d2rjay"
              />
            </label>
            <label>
              <span>TikTok @username (Live !sr)</span>
              <input
                type="text"
                value={config.tiktokHandle}
                onChange={(e) => updateConfig({ tiktokHandle: e.target.value })}
                placeholder="e.g. @d2rjay"
              />
            </label>
            <label>
              <span>Studio Passcode</span>
              <input
                type="text"
                value={config.passcode}
                onChange={(e) => updateConfig({ passcode: e.target.value })}
                placeholder="d2rjay"
              />
            </label>
          </div>

          <div className="reaction-setup-actions">
            <button type="button" className="settings-primary" onClick={() => void syncChannel()}>
              Connect &amp; Load #reactions
            </button>
            <button
              type="button"
              className={`settings-secondary-button${config.autoPoll ? " is-active" : ""}`}
              onClick={() => updateConfig({ autoPoll: !config.autoPoll })}
            >
              {config.autoPoll ? "Discord Auto-Sync: On" : "Discord Auto-Sync: Off"}
            </button>
          </div>
        </div>
      )}

      {error && <div className="reaction-error-banner">{error}</div>}

      {activeItem && (
        <div ref={stageRef} className="settings-card reaction-stage-card" style={{ scrollMarginTop: 12 }}>
          <div className="reaction-stage-head">
            <div>
              <span className="settings-kicker">NOW REACTING · {activeItem.authorName.toUpperCase()}</span>
              <strong>{activeItem.title}</strong>
              {activeItem.note && <small>{activeItem.note}</small>}
            </div>
            <div className="reaction-stage-actions">
              <button
                type="button"
                className="settings-secondary-button"
                onClick={() => {
                  const item = activeItem;
                  setActiveItem(null);
                  if (item.kind !== "youtube") {
                    onPlayExternalUrl(item.url, item.title, item.authorName);
                  }
                }}
              >
                {activeItem.kind === "youtube" ? "Audio Only" : "Send to Audio Player"}
              </button>
              <button
                type="button"
                className="settings-secondary-button"
                onClick={() => void openUrl(activeItem.url)}
                title="If YouTube blocks embedding, open directly in browser"
              >
                Open in Browser ↗
              </button>
              <button
                type="button"
                className="settings-secondary-button"
                onClick={() => {
                  toggleReacted(activeItem.key);
                  setActiveItem(null);
                }}
              >
                {reactedSet.has(activeItem.key) ? "Unmark Reacted" : "✓ Mark Reacted & Close"}
              </button>
              <button
                type="button"
                className="settings-secondary-button"
                onClick={() => setActiveItem(null)}
              >
                Close Video
              </button>
            </div>
          </div>

          {activeItem.kind === "youtube" ? (
            <div ref={videoSlotRef} className="reaction-video-frame" />
          ) : (
            <div className="reaction-video-frame">
              <video src={activeItem.url} controls autoPlay playsInline />
            </div>
          )}
        </div>
      )}

      <div className="reaction-filter-row" style={{ marginBottom: 12 }}>
        <div className="settings-segmented">
          <button
            type="button"
            className={sectionTab === "requests" ? "is-active" : ""}
            onClick={() => setSectionTab("requests")}
          >
            Live Song Requests ({chatPendingCount})
          </button>
          <button
            type="button"
            className={sectionTab === "reactions" ? "is-active" : ""}
            onClick={() => setSectionTab("reactions")}
          >
            Discord #reactions ({discordPendingCount})
          </button>
        </div>
      </div>

      <div className="reaction-filter-row">
        <div className="settings-segmented">
          <button
            type="button"
            className={filter === "pending" ? "is-active" : ""}
            onClick={() => setFilter("pending")}
          >
            Pending ({pendingCount})
          </button>
          <button
            type="button"
            className={filter === "reacted" ? "is-active" : ""}
            onClick={() => setFilter("reacted")}
          >
            {sectionTab === "requests" ? "Played" : "Reacted"} ({sectionItems.length - pendingCount})
          </button>
          <button
            type="button"
            className={filter === "all" ? "is-active" : ""}
            onClick={() => setFilter("all")}
          >
            All ({sectionItems.length})
          </button>
        </div>
        {sectionTab === "requests" && (
          <div className="settings-segmented">
            {(
              [
                ["all", "All Chat"],
                ["twitch", "Twitch"],
                ["tiktok", "TikTok"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={chatSourceFilter === id ? "is-active" : ""}
                onClick={() => setChatSourceFilter(id)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: "auto", flexWrap: "wrap" }}>
          {nextPendingItem && (
            <button
              type="button"
              className="settings-primary"
              onClick={handlePlayNext}
            >
              ▶ Play Next
            </button>
          )}
          {sectionTab === "requests" && chatItems.length > 0 && (
            <button
              type="button"
              className="settings-secondary-button"
              onClick={() => setChatItems([])}
            >
              Clear Chat ({chatItems.length})
            </button>
          )}
        </div>
      </div>

      <div className="reaction-queue-list">
        {visibleItems.length === 0 ? (
          <div className="settings-card reaction-empty">
            <strong>
              {items.length === 0
                ? "No submissions loaded yet."
                : filter === "pending"
                  ? "All caught up — zero pending reactions!"
                  : "Nothing in this filter yet."}
            </strong>
            <small>
              Send YouTube, SoundCloud, Spotify links, or audio/video files in your #reactions Discord channel and hit Refresh.
            </small>
          </div>
        ) : (
          visibleItems.map((item) => {
            const isReacted = reactedSet.has(item.key);
            const isCurrent =
              activeTrackId === `reaction:${item.url}` ||
              (item.youtubeVideoId && activeTrackId === `youtube:${item.youtubeVideoId}`) ||
              (activeTrackExternalUrl && activeTrackExternalUrl === item.url);
            return (
              <div key={item.key} className={`reaction-item-card${isReacted ? " is-reacted" : ""}${isCurrent ? " is-playing" : ""}`}>
                <div className="reaction-item-author">
                  {item.authorAvatar ? (
                    <img src={item.authorAvatar} alt={item.authorName} />
                  ) : (
                    <span>{item.authorName.slice(0, 1).toUpperCase()}</span>
                  )}
                </div>
                <div className="reaction-item-body">
                  <div className="reaction-item-meta">
                    <strong>{item.authorName}</strong>
                    <span className="track-source-pill">
                      {(item.sourceChat || "discord").toUpperCase()}
                    </span>
                    <span className={`track-source-pill source-${item.kind === "youtube" || item.kind === "soundcloud" || item.kind === "spotify" ? item.kind : "local"}`}>
                      {item.kind.toUpperCase()}
                    </span>
                    {isCurrent && (
                      <span className="reaction-playing-pill">
                        {isPlaying ? "● PLAYING" : "PAUSED"}
                      </span>
                    )}
                    <small>{item.timestamp ? new Date(item.timestamp).toLocaleString() : ""}</small>
                  </div>
                  <div className="reaction-item-title">{item.title}</div>
                  {item.note && item.note !== item.title && <p className="reaction-item-note">{item.note}</p>}
                </div>
                <div className="reaction-item-actions">
                  <button
                    type="button"
                    className="settings-primary"
                    onClick={() => {
                      if (isCurrent) {
                        onTogglePlayback();
                      } else {
                        handleWatchOrPlay(item);
                      }
                    }}
                  >
                    {isCurrent ? (isPlaying ? "Ⅱ Pause" : "▶ Resume") : item.kind === "video" ? "▶ Watch" : "▶ Play"}
                  </button>
                  {(item.kind === "youtube" || item.kind === "video") && (
                    <button
                      type="button"
                      className="settings-secondary-button"
                      onClick={() => {
                        if (item.kind === "youtube") {
                          onPlayExternalUrl(item.url, item.title, item.authorName);
                        }
                        setActiveItem(item);
                      }}
                      title="Watch video synced with player bar"
                    >
                      Video
                    </button>
                  )}
                  <button
                    type="button"
                    className="settings-secondary-button"
                    onClick={() => void openUrl(item.url)}
                    title="Open original link"
                  >
                    ↗
                  </button>
                  <button
                    type="button"
                    className="settings-secondary-button"
                    onClick={() => toggleReacted(item.key)}
                  >
                    {isReacted ? "Undo" : "✓ Done"}
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
