import { useMemo } from "react";

function hexToHsl(hex: string): { h: number; s: number; l: number } {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  if (full.length !== 6) return { h: 285, s: 75, l: 60 };
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return { h: 285, s: 75, l: 60 };
  }
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l: l * 100 };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h * 60, s: s * 100, l: l * 100 };
}

export function getLogoThemeFilter(accentHex: string): string {
  const { h, s } = hexToHsl(accentHex);
  if (s < 14) {
    return "grayscale(1) contrast(1.12) brightness(1.08)";
  }
  // Base serenade-logo.jpg hue is violet/magenta (~285deg)
  const hueShift = Math.round(h - 285);
  const satScale = Math.max(0.85, Math.min(1.4, s / 72)).toFixed(2);
  return `hue-rotate(${hueShift}deg) saturate(${satScale})`;
}

export function SerenadeLogo({
  accentHex = "#a855f7",
  size = 30,
}: {
  accentHex?: string;
  size?: number;
}) {
  const filter = useMemo(() => getLogoThemeFilter(accentHex), [accentHex]);
  return (
    <img
      src="/serenade-logo.jpg"
      alt="Sere:nade"
      style={{
        width: size,
        height: size,
        borderRadius: "24%",
        objectFit: "cover",
        display: "block",
        filter,
        transition: "filter 240ms ease",
      }}
    />
  );
}
