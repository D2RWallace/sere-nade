export type UiSkinId = "glass" | "minimal" | "studio" | "bento";
export type PlayerBarStyle = "floating" | "docked";
export type CornerRadiusStyle = "sharp" | "rounded" | "pill";
export type DiscoverSectionId = "hero" | "quickAccess" | "recentAlbums";
export type DiscoverHeroStyle = "split" | "banner" | "compact";

export type ThemeColorTokens = {
  bg: string;
  surface: string;
  card: string;
  accent: string;
  text: string;
  muted: string;
  border: string;
  glow: string;
};

export type ThemePreset = {
  id: string;
  name: string;
  subtitle: string;
  tokens: ThemeColorTokens;
};

export type DiscoverLayoutConfig = {
  order: DiscoverSectionId[];
  hidden: DiscoverSectionId[];
  showRightRail: boolean;
  heroStyle: DiscoverHeroStyle;
};

export type DiscoverWidgetsConfig = {
  clockGreeting: boolean;
  clock24h: boolean;
  quickAudioFx: boolean;
  listeningStats: boolean;
};

export const DEFAULT_DISCOVER_WIDGETS: DiscoverWidgetsConfig = {
  clockGreeting: true,
  clock24h: false,
  quickAudioFx: true,
  listeningStats: false,
};

export const DEFAULT_DISCOVER_LAYOUT: DiscoverLayoutConfig = {
  order: ["hero", "quickAccess", "recentAlbums"],
  hidden: [],
  showRightRail: true,
  heroStyle: "split",
};

export const THEME_PRESETS: ThemePreset[] = [
  {
    id: "obsidian",
    name: "Obsidian",
    subtitle: "Clean neutral dark",
    tokens: {
      bg: "#0b0b0e",
      surface: "#121216",
      card: "#18181d",
      accent: "#f4f4f5",
      text: "#fafafa",
      muted: "#9ca3af",
      border: "#27272f",
      glow: "#52525b",
    },
  },
  {
    id: "apple-glass",
    name: "Apple Glass",
    subtitle: "Crisp frost & sky",
    tokens: {
      bg: "#090d14",
      surface: "#101722",
      card: "#162030",
      accent: "#38bdf8",
      text: "#f8fafc",
      muted: "#94a3b8",
      border: "#233248",
      glow: "#0ea5e9",
    },
  },
  {
    id: "midnight-studio",
    name: "Midnight Studio",
    subtitle: "Pro audio contrast",
    tokens: {
      bg: "#070709",
      surface: "#0f1014",
      card: "#15171d",
      accent: "#34d399",
      text: "#f3f4f6",
      muted: "#8b92a0",
      border: "#242731",
      glow: "#10b981",
    },
  },
  {
    id: "warm-amber",
    name: "Warm Vinyl",
    subtitle: "Analog amber glow",
    tokens: {
      bg: "#0f0b08",
      surface: "#18120d",
      card: "#211912",
      accent: "#f59e0b",
      text: "#fef3c7",
      muted: "#b8a68e",
      border: "#36281c",
      glow: "#d97706",
    },
  },
  {
    id: "crimson-velvet",
    name: "Crimson",
    subtitle: "Deep rose & slate",
    tokens: {
      bg: "#0e080b",
      surface: "#180e13",
      card: "#22141b",
      accent: "#fb7185",
      text: "#fff1f2",
      muted: "#b89aa3",
      border: "#38202b",
      glow: "#e11d48",
    },
  },
  {
    id: "nocturne-violet",
    name: "Nocturne",
    subtitle: "Classic violet haze",
    tokens: {
      bg: "#090714",
      surface: "#120d26",
      card: "#1a1336",
      accent: "#a78bfa",
      text: "#f5f3ff",
      muted: "#a99cc9",
      border: "#2e2357",
      glow: "#7c3aed",
    },
  },
  {
    id: "studio-daylight",
    name: "Studio Daylight",
    subtitle: "Crisp light mode",
    tokens: {
      bg: "#f4f5f7",
      surface: "#ffffff",
      card: "#ebedf2",
      accent: "#2563eb",
      text: "#111827",
      muted: "#4b5563",
      border: "#d1d5db",
      glow: "#93c5fd",
    },
  },
  {
    id: "paper-light",
    name: "Warm Paper",
    subtitle: "Soft cream contrast",
    tokens: {
      bg: "#f5f2eb",
      surface: "#fcfaf5",
      card: "#ebe6dc",
      accent: "#b45309",
      text: "#1c1917",
      muted: "#57534e",
      border: "#d6cfc2",
      glow: "#f59e0b",
    },
  },
];

export const DEFAULT_THEME_TOKENS: ThemeColorTokens = { ...THEME_PRESETS[0].tokens };

export const UI_SKINS: Array<{ id: UiSkinId; name: string; desc: string }> = [
  { id: "glass", name: "Glass", desc: "Frosted floating panels & soft glow" },
  { id: "minimal", name: "Minimal", desc: "Clean Apple-style flat surfaces & hairline borders" },
  { id: "studio", name: "Studio", desc: "Sharp pro-audio contrast & tight precision" },
  { id: "bento", name: "Bento", desc: "Modular rounded tiles & bold card separation" },
];

export function sanitizeHexColor(value: string | undefined, fallback: string): string {
  if (!value || typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return `#${trimmed[1]}${trimmed[1]}${trimmed[2]}${trimmed[2]}${trimmed[3]}${trimmed[3]}`;
  }
  return fallback;
}

export function sanitizeThemeTokens(
  raw: Partial<ThemeColorTokens> | null | undefined,
  fallback: ThemeColorTokens = DEFAULT_THEME_TOKENS,
): ThemeColorTokens {
  return {
    bg: sanitizeHexColor(raw?.bg, fallback.bg),
    surface: sanitizeHexColor(raw?.surface, fallback.surface),
    card: sanitizeHexColor(raw?.card, fallback.card),
    accent: sanitizeHexColor(raw?.accent, fallback.accent),
    text: sanitizeHexColor(raw?.text, fallback.text),
    muted: sanitizeHexColor(raw?.muted, fallback.muted),
    border: sanitizeHexColor(raw?.border, fallback.border),
    glow: sanitizeHexColor(raw?.glow, fallback.glow),
  };
}
