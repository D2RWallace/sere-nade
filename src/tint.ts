import { useEffect, useState } from "react";

// Used when nothing is playing or the song has no artwork.
export const FALLBACK_TINT = "hsl(30 52% 72%)";
const NEUTRAL_TINT = "hsl(220 8% 80%)";

function toHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
    else if (max === gn) h = (bn - rn) / d + 2;
    else h = (rn - gn) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}

// Averages the artwork (favouring the colourful pixels) and returns a light,
// readable version of that colour for buttons, highlights and the page wash.
function tintFromImage(img: HTMLImageElement): string | null {
  const size = 24;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, size, size);
  const { data } = ctx.getImageData(0, 0, size, size);

  let r = 0;
  let g = 0;
  let b = 0;
  let total = 0;
  for (let i = 0; i < data.length; i += 4) {
    const max = Math.max(data[i], data[i + 1], data[i + 2]);
    const min = Math.min(data[i], data[i + 1], data[i + 2]);
    const saturation = max === 0 ? 0 : (max - min) / max;
    const weight = 0.1 + saturation * saturation;
    r += data[i] * weight;
    g += data[i + 1] * weight;
    b += data[i + 2] * weight;
    total += weight;
  }
  if (total === 0) return null;

  const [h, s] = toHsl(r / total, g / total, b / total);
  if (s < 0.1) return NEUTRAL_TINT;
  const saturation = Math.min(0.85, Math.max(0.4, s));
  return `hsl(${Math.round(h)} ${Math.round(saturation * 100)}% 72%)`;
}

export function useArtworkTint(url?: string | null) {
  const [tint, setTint] = useState(FALLBACK_TINT);

  useEffect(() => {
    if (!url) {
      setTint(FALLBACK_TINT);
      return;
    }

    let cancelled = false;
    const img = new Image();
    img.decoding = "async";
    img.onload = () => {
      if (cancelled) return;
      try {
        const next = tintFromImage(img);
        if (next) setTint(next);
      } catch {
        /* keep the previous colour */
      }
    };
    img.src = url;

    return () => {
      cancelled = true;
    };
  }, [url]);

  return tint;
}
