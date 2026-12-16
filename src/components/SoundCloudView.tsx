import { useEffect, useRef, useState } from "react";
import { Webview } from "@tauri-apps/api/webview";
import { LogicalPosition, LogicalSize } from "@tauri-apps/api/dpi";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  applyDspEffectsToWebview,
  closeDspWebview,
  DEFAULT_DSP_EFFECTS,
  isTauriDesktopRuntime,
  openDspWebview,
  updateDspWebviewBounds,
} from "../providers/dspWebview";
import type { DspEffectsPayload } from "../providers/dspWebview";
import { Icon } from "./Icon";

type BrowserService = "soundcloud" | "ytmusic";

const SERVICE_CONFIG: Record<BrowserService, { label: string; url: string }> = {
  soundcloud: { label: "SoundCloud", url: "https://soundcloud.com/" },
  ytmusic: { label: "YouTube Music", url: "https://music.youtube.com/" },
};

let scBrowserSequence = 0;

export function SoundCloudView({
  active,
  dspEffects = DEFAULT_DSP_EFFECTS,
  insetRightPx = 0,
}: {
  active: boolean;
  dspEffects?: DspEffectsPayload;
  insetRightPx?: number;
}) {
  const [service, setService] = useState<BrowserService>("soundcloud");
  const [browserKey, setBrowserKey] = useState(0);
  const [status, setStatus] = useState("Connecting to SoundCloud…");
  const hostRef = useRef<HTMLDivElement>(null);
  const activeLabelRef = useRef<string | null>(null);
  const latestDspRef = useRef(dspEffects);
  latestDspRef.current = dspEffects;
  const insetRef = useRef(insetRightPx);
  insetRef.current = insetRightPx;

  useEffect(() => {
    if (!active || !activeLabelRef.current) return;
    void applyDspEffectsToWebview(activeLabelRef.current, dspEffects);
  }, [active, dspEffects]);

  // Embedded webview positioned over hostRef with Chrome-extension-style DSP injection.
  useEffect(() => {
    if (!active) return;
    const host = hostRef.current;
    if (!host) return;

    let cancelled = false;
    let fallbackChild: Webview | null = null;
    let observer: ResizeObserver | null = null;
    let frame = 0;
    const target = SERVICE_CONFIG[service];
    scBrowserSequence += 1;
    const instanceLabel = `untitled-soundcloud-${scBrowserSequence}`;
    activeLabelRef.current = instanceLabel;

    const measureBounds = () => {
      const rect = host.getBoundingClientRect();
      const rawWidth = Math.max(0, Math.round(rect.width - insetRef.current));
      return {
        x: Math.round(rect.left),
        y: Math.round(rect.top),
        width: rect.width > 360 ? Math.max(320, rawWidth) : Math.round(rect.width),
        height: Math.round(rect.height),
      };
    };

    const syncBounds = async () => {
      if (cancelled) return;
      const bounds = measureBounds();
      if (bounds.width < 16 || bounds.height < 16) return;
      if (fallbackChild) {
        try {
          await fallbackChild.setPosition(new LogicalPosition(bounds.x, bounds.y));
          await fallbackChild.setSize(new LogicalSize(bounds.width, bounds.height));
        } catch {
          /* ignore */
        }
        return;
      }
      await updateDspWebviewBounds(instanceLabel, bounds);
    };

    const mountWebview = async () => {
      setStatus(`Loading ${target.label} with DSP audio effects…`);
      const initial = measureBounds();
      const x = initial.width >= 16 ? initial.x : 0;
      const y = initial.height >= 16 ? initial.y : 0;
      const width = initial.width >= 16 ? initial.width : 640;
      const height = initial.height >= 16 ? initial.height : 480;

      if (isTauriDesktopRuntime()) {
        try {
          await openDspWebview({
            label: instanceLabel,
            url: target.url,
            x,
            y,
            width,
            height,
            focus: false,
            effects: latestDspRef.current,
          });
          if (cancelled) {
            void closeDspWebview(instanceLabel);
            return;
          }
          setStatus(`${target.label} ready · Audio Effects & Slowed + Reverb active`);
          frame = window.requestAnimationFrame(() => void syncBounds());
          window.setTimeout(() => void syncBounds(), 120);
          return;
        } catch (error) {
          console.warn("Falling back to standard child webview:", error);
        }
      }

      try {
        const created = new Webview(getCurrentWindow(), `${instanceLabel}-fallback`, {
          url: target.url,
          x,
          y,
          width,
          height,
          focus: false,
        });
        fallbackChild = created;
        void created.once("tauri://created", () => {
          if (cancelled) {
            void created.close();
            return;
          }
          setStatus(`${target.label} ready`);
          frame = window.requestAnimationFrame(() => void syncBounds());
        });
        void created.once("tauri://error", () => {
          if (!cancelled) {
            setStatus(`Could not open ${target.label} inside the desktop frame.`);
          }
        });
      } catch {
        setStatus(`Embedded ${target.label} is available in the Untitled desktop window.`);
      }
    };

    void mountWebview();

    observer = new ResizeObserver(() => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => void syncBounds());
    });
    observer.observe(host);
    const onResize = () => void syncBounds();
    window.addEventListener("resize", onResize);

    return () => {
      cancelled = true;
      if (activeLabelRef.current === instanceLabel) {
        activeLabelRef.current = null;
      }
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", onResize);
      observer?.disconnect();
      if (fallbackChild) {
        const toClose = fallbackChild;
        fallbackChild = null;
        void toClose.close().catch(() => undefined);
      } else {
        void closeDspWebview(instanceLabel);
      }
    };
  }, [active, browserKey, service]);

  useEffect(() => {
    if (!active || !hostRef.current || !activeLabelRef.current) return;
    const rect = hostRef.current.getBoundingClientRect();
    if (rect.width < 16 || rect.height < 16) return;
    const rawWidth = Math.max(0, Math.round(rect.width - insetRightPx));
    void updateDspWebviewBounds(activeLabelRef.current, {
      x: Math.round(rect.left),
      y: Math.round(rect.top),
      width: rect.width > 360 ? Math.max(320, rawWidth) : Math.round(rect.width),
      height: Math.round(rect.height),
    });
  }, [active, insetRightPx]);

  const dspSummary = [
    dspEffects.speed !== 1 ? `${dspEffects.speed.toFixed(2)}× Pitch Speed` : null,
    dspEffects.reverb > 0 ? `Reverb ${dspEffects.reverb}%` : null,
    dspEffects.echo > 0 ? `Echo ${dspEffects.echo}%` : null,
    dspEffects.bass > 0 ? `Bass ${dspEffects.bass}%` : null,
    dspEffects.muffle > 0 ? `Lo-Fi ${dspEffects.muffle}%` : null,
    dspEffects.spatial > 0 ? `8D ${dspEffects.spatial}%` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <section className="soundcloud-view" aria-label="SoundCloud and YouTube Music DSP browser">
      <div className="soundcloud-toolbar">
        <div className="soundcloud-brand">
          <span className="soundcloud-badge">{service === "soundcloud" ? "SC" : "YT"}</span>
          <div>
            <strong>{SERVICE_CONFIG[service].label} Web Player</strong>
            <span>{dspSummary ? `${status} · ${dspSummary}` : status}</span>
          </div>
        </div>
        <div className="soundcloud-actions">
          <button
            type="button"
            className={service === "soundcloud" ? "is-active" : ""}
            onClick={() => setService("soundcloud")}
          >
            SoundCloud
          </button>
          <button
            type="button"
            className={service === "ytmusic" ? "is-active" : ""}
            onClick={() => setService("ytmusic")}
          >
            YouTube Music
          </button>
          <button type="button" onClick={() => setBrowserKey((k) => k + 1)} title="Reload web player">
            <Icon name="refresh-cw" size={14} /> Reload
          </button>
        </div>
      </div>
      <div className="soundcloud-host" ref={hostRef}>
        <div className="soundcloud-placeholder">
          <h2>Connecting to {SERVICE_CONFIG[service].label}…</h2>
          <p>Sign in and press Play — Untitled injects Audio Effects directly into this stream.</p>
        </div>
      </div>
    </section>
  );
}
