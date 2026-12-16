import { invoke } from "@tauri-apps/api/core";
import { isTauriDesktopRuntime } from "./dspWebview";

export type DiscordChannelAttachment = {
  url: string;
  filename: string;
  contentType?: string | null;
};

export type DiscordChannelEmbed = {
  url?: string | null;
  title?: string | null;
};

export type DiscordChannelMessage = {
  id: string;
  authorName: string;
  authorAvatar?: string | null;
  content: string;
  timestamp: string;
  attachments: DiscordChannelAttachment[];
  embeds: DiscordChannelEmbed[];
};

export type ReactionMediaKind = "youtube" | "soundcloud" | "spotify" | "video" | "audio" | "link";

export type ReactionSourcePlatform = "discord" | "twitch" | "tiktok";

export type ReactionQueueItem = {
  key: string;
  messageId: string;
  sourceChat?: ReactionSourcePlatform;
  authorName: string;
  authorAvatar?: string | null;
  note: string;
  timestamp: string;
  url: string;
  title: string;
  kind: ReactionMediaKind;
  youtubeVideoId?: string;
};

export type ReactionStudioConfig = {
  channelId: string;
  botToken: string;
  passcode: string;
  autoPoll: boolean;
  autoPlayQueue: boolean;
  twitchChannel: string;
  twitchEnabled: boolean;
  tiktokHandle: string;
  tiktokEnabled: boolean;
};

const CONFIG_KEY = "untitled-d2rjay-reactions-config";
const DONE_KEY = "untitled-d2rjay-reactions-done";

export function loadReactionStudioConfig(): ReactionStudioConfig {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        channelId: typeof parsed?.channelId === "string" ? parsed.channelId : "",
        botToken: typeof parsed?.botToken === "string" ? parsed.botToken : "",
        passcode: typeof parsed?.passcode === "string" && parsed.passcode.trim() ? parsed.passcode : "d2rjay",
        autoPoll: typeof parsed?.autoPoll === "boolean" ? parsed.autoPoll : true,
        autoPlayQueue: typeof parsed?.autoPlayQueue === "boolean" ? parsed.autoPlayQueue : true,
        twitchChannel: typeof parsed?.twitchChannel === "string" ? parsed.twitchChannel : "",
        twitchEnabled: typeof parsed?.twitchEnabled === "boolean" ? parsed.twitchEnabled : false,
        tiktokHandle: typeof parsed?.tiktokHandle === "string" ? parsed.tiktokHandle : "",
        tiktokEnabled: typeof parsed?.tiktokEnabled === "boolean" ? parsed.tiktokEnabled : false,
      };
    }
  } catch {
    /* ignore */
  }
  return {
    channelId: "",
    botToken: "",
    passcode: "d2rjay",
    autoPoll: true,
    autoPlayQueue: true,
    twitchChannel: "",
    twitchEnabled: false,
    tiktokHandle: "",
    tiktokEnabled: false,
  };
}

export function saveReactionStudioConfig(config: ReactionStudioConfig): void {
  try {
    localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  } catch {
    /* ignore */
  }
}

export function loadReactedItemKeys(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(DONE_KEY) || "[]");
    return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export function saveReactedItemKeys(keys: string[]): void {
  try {
    localStorage.setItem(DONE_KEY, JSON.stringify(keys.slice(-500)));
  } catch {
    /* ignore */
  }
}

export function extractYouTubeVideoId(rawUrl: string): string | undefined {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (host === "youtu.be") {
      return u.pathname.replace(/^\/+/, "").split("/")[0] || undefined;
    }
    if (host.includes("youtube.com")) {
      const v = u.searchParams.get("v");
      if (v) return v;
      const parts = u.pathname.split("/").filter(Boolean);
      if (parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live") {
        return parts[1] || undefined;
      }
    }
  } catch {
    /* ignore */
  }
  return undefined;
}

function classifyUrl(url: string, contentType?: string | null): { kind: ReactionMediaKind; youtubeVideoId?: string } {
  const lower = url.toLowerCase();
  const ct = (contentType || "").toLowerCase();
  const ytId = extractYouTubeVideoId(url);
  if (ytId || lower.includes("youtube.com/") || lower.includes("youtu.be/")) {
    return { kind: "youtube", youtubeVideoId: ytId };
  }
  if (lower.includes("soundcloud.com/") || lower.includes("on.soundcloud.com/")) {
    return { kind: "soundcloud" };
  }
  if (lower.includes("open.spotify.com/")) {
    return { kind: "spotify" };
  }
  if (ct.startsWith("video/") || /\.(mp4|mov|webm|m4v|mkv)(\?|$)/i.test(lower)) {
    return { kind: "video" };
  }
  if (ct.startsWith("audio/") || /\.(mp3|wav|flac|m4a|ogg|aac|opus)(\?|$)/i.test(lower)) {
    return { kind: "audio" };
  }
  return { kind: "link" };
}

export function parseDiscordMessagesToReactionQueue(messages: DiscordChannelMessage[]): ReactionQueueItem[] {
  const items: ReactionQueueItem[] = [];
  const urlRegex = /https?:\/\/[^\s<>()]+/gi;

  for (const msg of messages) {
    const seenUrls = new Set<string>();
    const rawNote = msg.content.replace(urlRegex, "").trim();

    for (const att of msg.attachments) {
      const url = att.url?.trim();
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);
      const { kind, youtubeVideoId } = classifyUrl(url, att.contentType);
      items.push({
        key: `${msg.id}::${url}`,
        messageId: msg.id,
        authorName: msg.authorName,
        authorAvatar: msg.authorAvatar,
        note: rawNote || att.filename,
        timestamp: msg.timestamp,
        url,
        title: att.filename || "Attachment",
        kind,
        youtubeVideoId,
      });
    }

    const embedTitles = new Map<string, string>();
    const embedTitlesByYtId = new Map<string, string>();
    for (const emb of msg.embeds) {
      if (emb.url && emb.title) {
        embedTitles.set(emb.url, emb.title);
        const yt = extractYouTubeVideoId(emb.url);
        if (yt) embedTitlesByYtId.set(yt, emb.title);
      }
    }

    const foundUrls = msg.content.match(urlRegex) || [];
    for (const rawUrl of foundUrls) {
      const url = rawUrl.replace(/[.,!?;:]+$/, "");
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);
      const { kind, youtubeVideoId } = classifyUrl(url);
      if (kind === "link") continue;
      const resolvedTitle =
        embedTitles.get(url) ||
        (youtubeVideoId ? embedTitlesByYtId.get(youtubeVideoId) : undefined) ||
        url;
      items.push({
        key: `${msg.id}::${url}`,
        messageId: msg.id,
        authorName: msg.authorName,
        authorAvatar: msg.authorAvatar,
        note: rawNote,
        timestamp: msg.timestamp,
        url,
        title: resolvedTitle,
        kind,
        youtubeVideoId,
      });
    }
  }

  return items;
}

export async function fetchDiscordReactionMessages(
  botToken: string,
  channelId: string,
  limit = 50,
): Promise<DiscordChannelMessage[]> {
  if (!isTauriDesktopRuntime()) {
    throw new Error("Discord #reactions sync requires the Untitled desktop app.");
  }
  return invoke<DiscordChannelMessage[]>("fetch_discord_channel_messages", {
    botToken,
    channelId,
    limit,
  });
}

const MAX_ATTACHMENT_BLOB_CACHE = 25;
const attachmentBlobCache = new Map<string, string>();

export async function resolveDiscordAttachmentBlobUrl(url: string): Promise<string> {
  const cached = attachmentBlobCache.get(url);
  if (cached) {
    attachmentBlobCache.delete(url);
    attachmentBlobCache.set(url, cached);
    return cached;
  }
  if (!isTauriDesktopRuntime()) return url;
  const bytes = await invoke<number[]>("fetch_discord_media_bytes", { url });
  const lower = url.toLowerCase();
  const mime = lower.includes(".wav")
    ? "audio/wav"
    : lower.includes(".flac")
      ? "audio/flac"
      : lower.includes(".m4a")
        ? "audio/mp4"
        : lower.includes(".ogg")
          ? "audio/ogg"
          : "audio/mpeg";
  const blobUrl = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: mime }));
  if (attachmentBlobCache.size >= MAX_ATTACHMENT_BLOB_CACHE) {
    const oldest = attachmentBlobCache.entries().next().value;
    if (oldest) {
      attachmentBlobCache.delete(oldest[0]);
      URL.revokeObjectURL(oldest[1]);
    }
  }
  attachmentBlobCache.set(url, blobUrl);
  return blobUrl;
}

const CHAT_SR_PREFIX = /(?:^|\s)!(?:sr|songrequest|request)\s+(.+)$/i;
const CHAT_URL_PATTERN = /https?:\/\/[^\s<>()]+/i;

async function fetchQuickLinkTitle(url: string, kind: ReactionMediaKind): Promise<string> {
  try {
    const endpoint =
      kind === "youtube"
        ? `https://www.youtube.com/oembed?url=${encodeURIComponent(url)}&format=json`
        : kind === "soundcloud"
          ? `https://soundcloud.com/oembed?url=${encodeURIComponent(url)}&format=json`
          : null;
    if (!endpoint) return url;
    const ctrl = new AbortController();
    const t = window.setTimeout(() => ctrl.abort(), 2500);
    const resp = await fetch(endpoint, { signal: ctrl.signal });
    window.clearTimeout(t);
    if (!resp.ok) return url;
    const data = (await resp.json()) as { title?: string; author_name?: string };
    if (data?.title) {
      return data.author_name && !data.title.toLowerCase().includes(data.author_name.toLowerCase())
        ? `${data.author_name} - ${data.title}`
        : data.title;
    }
  } catch {
    /* fallback to URL */
  }
  return url;
}

export async function resolveChatSongRequest(
  platform: "twitch" | "tiktok",
  author: string,
  text: string,
  id?: string,
  timestamp?: string,
): Promise<ReactionQueueItem | null> {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const srMatch = trimmed.match(CHAT_SR_PREFIX);
  const urlMatch = trimmed.match(CHAT_URL_PATTERN);
  const requestBody = srMatch ? srMatch[1].trim() : urlMatch ? urlMatch[0] : "";
  if (!requestBody) return null;

  const msgId = id || `${platform}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const ts = timestamp || new Date().toISOString();

  const bodyUrlMatch = requestBody.match(CHAT_URL_PATTERN);
  if (bodyUrlMatch) {
    const cleanUrl = bodyUrlMatch[0].replace(/[.,!?;:]+$/, "");
    const { kind, youtubeVideoId } = classifyUrl(cleanUrl);
    if (kind === "link") return null;
    const resolvedTitle = await fetchQuickLinkTitle(cleanUrl, kind);
    const cleanNote = trimmed.replace(CHAT_SR_PREFIX, "$1").replace(bodyUrlMatch[0], "").trim();
    return {
      key: `${platform}::${msgId}::${cleanUrl}`,
      messageId: msgId,
      sourceChat: platform,
      authorName: author || (platform === "twitch" ? "Twitch Chatter" : "TikTok Viewer"),
      note: cleanNote,
      timestamp: ts,
      url: cleanUrl,
      title: resolvedTitle,
      kind,
      youtubeVideoId,
    };
  }

  // Song title/artist request via !sr <query> -> split Artist - Title or Title by Artist when present
  if (!isTauriDesktopRuntime()) return null;
  let parsedArtist = "";
  let parsedTitle = requestBody;
  const dashIdx = requestBody.indexOf(" - ");
  if (dashIdx > 0 && dashIdx < requestBody.length - 3) {
    parsedArtist = requestBody.slice(0, dashIdx).trim();
    parsedTitle = requestBody.slice(dashIdx + 3).trim();
  } else {
    const byMatch = requestBody.match(/^(.+?)\s+by\s+(.+)$/i);
    if (byMatch) {
      parsedTitle = byMatch[1].trim();
      parsedArtist = byMatch[2].trim();
    }
  }

  try {
    const match = await invoke<{
      provider?: "youtube" | "soundcloud";
      externalId?: string;
      url?: string;
      matchedTitle?: string;
    } | null>("resolve_dsp_audio_stream", {
      artist: parsedArtist,
      title: parsedTitle,
      durationSec: null,
    });
    if (match?.url) {
      const resolvedUrl =
        match.provider === "soundcloud" && match.externalId?.startsWith("http")
          ? match.externalId
          : match.url;
      const { kind, youtubeVideoId } = classifyUrl(resolvedUrl);
      return {
        key: `${platform}::${msgId}::${resolvedUrl}`,
        messageId: msgId,
        sourceChat: platform,
        authorName: author || (platform === "twitch" ? "Twitch Chatter" : "TikTok Viewer"),
        note: `Requested: ${requestBody}`,
        timestamp: ts,
        url: resolvedUrl,
        title: match.matchedTitle || (parsedArtist ? `${parsedArtist} - ${parsedTitle}` : parsedTitle),
        kind: kind === "link" ? "youtube" : kind,
        youtubeVideoId: youtubeVideoId || (match.provider === "youtube" ? match.externalId : undefined),
      };
    }

    // Fallback to direct SoundCloud catalog search for underground / unreleased tracks
    const scResults = await invoke<
      Array<{ title?: string; artist?: string; permalinkUrl?: string }>
    >("search_soundcloud_tracks", {
      query: requestBody,
      limit: 3,
    });
    const firstSc = scResults?.find((item) => item?.permalinkUrl && item?.title);
    if (firstSc?.permalinkUrl) {
      return {
        key: `${platform}::${msgId}::${firstSc.permalinkUrl}`,
        messageId: msgId,
        sourceChat: platform,
        authorName: author || (platform === "twitch" ? "Twitch Chatter" : "TikTok Viewer"),
        note: `Requested: ${requestBody}`,
        timestamp: ts,
        url: firstSc.permalinkUrl,
        title: firstSc.artist ? `${firstSc.artist} - ${firstSc.title}` : String(firstSc.title),
        kind: "soundcloud",
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function startTikTokChatListener(handle: string): Promise<void> {
  if (!isTauriDesktopRuntime()) {
    throw new Error("TikTok Live chat requires the Untitled desktop app.");
  }
  await invoke("start_tiktok_chat_listener", { handle });
}

export async function pollTikTokChatMessages(): Promise<
  Array<{ id?: string; author?: string; text?: string; timestamp?: string }>
> {
  if (!isTauriDesktopRuntime()) return [];
  return invoke("poll_tiktok_chat_messages");
}

export async function stopTikTokChatListener(): Promise<void> {
  if (!isTauriDesktopRuntime()) return;
  await invoke("stop_tiktok_chat_listener");
}
