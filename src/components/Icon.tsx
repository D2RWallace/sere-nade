import type { TrackSource } from "../types/music";

export type IconName =
  | "home"
  | "songs"
  | "albums"
  | "artists"
  | "coverflow"
  | "lyrics"
  | "visualizer"
  | "search"
  | "plus"
  | "play"
  | "pause"
  | "shuffle"
  | "prev"
  | "next"
  | "repeat"
  | "queue"
  | "volume"
  | "volume-low"
  | "mute"
  | "expand"
  | "shrink"
  | "back"
  | "note"
  | "grip"
  | "settings"
  | "lock"
  | "refresh-cw"
  | "discord";

export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const outline = {
    viewBox: "0 0 24 24",
    width: size,
    height: size,
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
  };
  const solid = {
    viewBox: "0 0 24 24",
    width: size,
    height: size,
    fill: "currentColor",
    "aria-hidden": true,
  };

  switch (name) {
    case "home":
      return (
        <svg {...outline}>
          <path d="m3 10.5 9-7.5 9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />
        </svg>
      );
    case "songs":
      return (
        <svg {...outline}>
          <path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" />
        </svg>
      );
    case "albums":
      return (
        <svg {...outline}>
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="12" r="2.5" />
        </svg>
      );
    case "artists":
      return (
        <svg {...outline}>
          <circle cx="12" cy="8" r="4" />
          <path d="M4 21a8 8 0 0 1 16 0" />
        </svg>
      );
    case "coverflow":
      return (
        <svg {...outline}>
          <rect x="8" y="5" width="8" height="14" rx="1.5" />
          <path d="M4 8v8M20 8v8" />
        </svg>
      );
    case "lyrics":
      return (
        <svg {...outline}>
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM8 9h8M8 13h5" />
        </svg>
      );
    case "visualizer":
      return (
        <svg {...outline}>
          <path d="M4 10v4M8 6v12M12 3v18M16 8v8M20 11v2" />
        </svg>
      );
    case "search":
      return (
        <svg {...outline}>
          <circle cx="11" cy="11" r="7" />
          <path d="m21 21-4.3-4.3" />
        </svg>
      );
    case "plus":
      return (
        <svg {...outline}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case "play":
      return (
        <svg {...solid}>
          <path d="M7 4.5v15l13-7.5z" />
        </svg>
      );
    case "pause":
      return (
        <svg {...solid}>
          <path d="M6 4h4.5v16H6zM13.5 4H18v16h-4.5z" />
        </svg>
      );
    case "prev":
      return (
        <svg {...solid}>
          <path d="M6 5h2v14H6zM20 5v14L9.5 12z" />
        </svg>
      );
    case "next":
      return (
        <svg {...solid}>
          <path d="M16 5h2v14h-2zM4 5v14l10.5-7z" />
        </svg>
      );
    case "shuffle":
      return (
        <svg {...outline}>
          <path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5" />
        </svg>
      );
    case "repeat":
      return (
        <svg {...outline}>
          <path d="m17 2 4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3" />
        </svg>
      );
    case "queue":
      return (
        <svg {...outline}>
          <path d="M3 6h13M3 12h13M3 18h8M17 14.5l5 3-5 3z" />
        </svg>
      );
    case "volume":
      return (
        <svg {...outline}>
          <path d="M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
        </svg>
      );
    case "volume-low":
      return (
        <svg {...outline}>
          <path d="M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7" />
        </svg>
      );
    case "mute":
      return (
        <svg {...outline}>
          <path d="M11 5 6 9H2v6h4l5 4zM22 9l-6 6M16 9l6 6" />
        </svg>
      );
    case "expand":
      return (
        <svg {...outline}>
          <path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" />
        </svg>
      );
    case "shrink":
      return (
        <svg {...outline}>
          <path d="M8 3v3a2 2 0 0 1-2 2H3M21 8h-3a2 2 0 0 1-2-2V3M3 16h3a2 2 0 0 1 2 2v3M16 21v-3a2 2 0 0 1 2-2h3" />
        </svg>
      );
    case "back":
      return (
        <svg {...outline}>
          <path d="m15 18-6-6 6-6" />
        </svg>
      );
    case "grip":
      return (
        <svg {...outline}>
          <circle cx="8" cy="5" r="1" fill="currentColor" stroke="none" />
          <circle cx="16" cy="5" r="1" fill="currentColor" stroke="none" />
          <circle cx="8" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="16" cy="12" r="1" fill="currentColor" stroke="none" />
          <circle cx="8" cy="19" r="1" fill="currentColor" stroke="none" />
          <circle cx="16" cy="19" r="1" fill="currentColor" stroke="none" />
        </svg>
      );
    case "note":
      return (
        <svg {...outline}>
          <path d="M9 18V5l12-2v13" />
          <circle cx="6" cy="18" r="3" />
          <circle cx="18" cy="16" r="3" />
        </svg>
      );
    case "settings":
      return (
        <svg {...outline}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-1.7 2.94-.08-.02a1.7 1.7 0 0 0-1.8.52l-.05.07h-3.4l-.04-.08a1.7 1.7 0 0 0-1.55-1.02 1.7 1.7 0 0 0-.78.19l-.08.04-2.94-1.7.02-.08a1.7 1.7 0 0 0-.52-1.8l-.07-.05v-3.4l.08-.04a1.7 1.7 0 0 0 .83-2.33l-.04-.08 1.7-2.94.08.02a1.7 1.7 0 0 0 1.8-.52l.05-.07h3.4l.04.08a1.7 1.7 0 0 0 2.33.83l.08-.04 2.94 1.7-.02.08a1.7 1.7 0 0 0 .52 1.8l.07.05v3.4z" />
        </svg>
      );
    case "lock":
      return (
        <svg {...outline}>
          <rect x="4" y="10" width="16" height="11" rx="2" />
          <path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3" />
        </svg>
      );
    case "refresh-cw":
      return (
        <svg {...outline}>
          <path d="M20 7v5h-5M4 17v-5h5" />
          <path d="M5.6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.8 5a7 7 0 0 0 11.6-2" />
        </svg>
      );
    case "discord":
      return (
        <svg {...solid}>
          <path d="M20.3 4.4A16.5 16.5 0 0 0 16.2 3c-.2.3-.4.8-.5 1.1a15.2 15.2 0 0 0-7.4 0C8.2 3.8 8 3.3 7.8 3a16.5 16.5 0 0 0-4.1 1.4C1.1 8.4.4 12.2.8 16a16.7 16.7 0 0 0 5 2.5c.4-.5.8-1.1 1.1-1.7-.6-.2-1.2-.5-1.7-.9l.4-.3c3.3 1.5 6.9 1.5 10.2 0 .1.1.3.2.4.3-.5.4-1.1.7-1.7.9.3.6.7 1.2 1.1 1.7a16.6 16.6 0 0 0 5-2.5c.4-4.4-.7-8.2-2.3-11.6ZM8.7 13.7c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Zm6.6 0c-1 0-1.8-.9-1.8-2s.8-2 1.8-2 1.8.9 1.8 2-.8 2-1.8 2Z" />
        </svg>
      );
  }
}

export function SourceLogo({ source, size = 14 }: { source: TrackSource; size?: number }) {
  const props = {
    viewBox: "0 0 24 24",
    width: size,
    height: size,
    fill: "currentColor",
    "aria-hidden": true,
  };

  switch (source) {
    case "spotify":
      return (
        <svg {...props} fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round">
          <path d="M4.8 9.2c4.8-1.4 10.1-1.1 14.4 1.2" />
          <path d="M6.2 13.1c3.9-1.1 8.2-.8 11.6 1" />
          <path d="M7.6 16.9c2.9-.8 6.1-.6 8.7.8" />
        </svg>
      );
    case "youtube":
      return (
        <svg {...props}>
          <path d="M21.2 7.6a2.6 2.6 0 0 0-1.8-1.8C17.8 5.3 12 5.3 12 5.3s-5.8 0-7.4.5A2.6 2.6 0 0 0 2.8 7.6C2.3 9.2 2.3 12 2.3 12s0 2.8.5 4.4a2.6 2.6 0 0 0 1.8 1.8c1.6.5 7.4.5 7.4.5s5.8 0 7.4-.5a2.6 2.6 0 0 0 1.8-1.8c.5-1.6.5-4.4.5-4.4s0-2.8-.5-4.4ZM10 15V9l5.2 3-5.2 3Z" />
        </svg>
      );
    case "soundcloud":
      return (
        <svg {...props}>
          <path d="M11 8.4a4.9 4.9 0 0 1 9.1 2.1A3.4 3.4 0 0 1 19.6 17H11.2a.7.7 0 0 1-.7-.7V9.1c0-.4.2-.7.5-.7ZM2.2 13.5a.7.7 0 0 1 1.4 0v2.8a.7.7 0 0 1-1.4 0v-2.8Zm2.6-1.8a.7.7 0 0 1 1.4 0v4.6a.7.7 0 0 1-1.4 0v-4.6Zm2.6-1.1a.7.7 0 0 1 1.4 0v5.7a.7.7 0 0 1-1.4 0v-5.7Z" />
        </svg>
      );
    case "apple":
      return (
        <svg {...props}>
          <path d="M16.4 12.6c0-2.1 1.7-3.1 1.8-3.2-1-1.4-2.5-1.6-3-1.7-1.3-.1-2.5.8-3.1.8-.6 0-1.6-.8-2.7-.8-1.4 0-2.7.8-3.4 2-.1.2-1.4 2.5-.4 5.9.6 1.7 1.4 3.6 2.5 3.5 1-.1 1.4-.6 2.6-.6 1.2 0 1.6.6 2.7.6 1.1 0 1.9-1.7 2.4-3.4.8-1.2 1-2.3 1.1-2.4-.1-.1-2-.8-2-2.7ZM14.4 6.5c.6-.7 1-1.7.9-2.7-.9 0-1.9.6-2.5 1.3-.5.6-1 1.6-.9 2.6 1 .1 1.9-.5 2.5-1.2Z" />
        </svg>
      );
    case "local":
    default:
      return (
        <svg {...props} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M9 17.5V6.5l10-1.8v11" />
          <circle cx="6.5" cy="17.5" r="2.5" />
          <circle cx="16.5" cy="15.8" r="2.5" />
        </svg>
      );
  }
}
