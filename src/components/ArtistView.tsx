import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { GeniusArtistBio } from "../types/music";

export function ArtistPortrait({
  artist,
  geniusToken,
  allowExternalLookups = true,
}: {
  artist: string;
  geniusToken?: string;
  allowExternalLookups?: boolean;
}) {
  const [portrait, setPortrait] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const searchedKeyRef = useRef<string | null>(null);
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const node = hostRef.current;
    if (!node || visible) return;
    if (!("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: "500px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    const cleanedArtist = artist.trim();
    const lookupKey = `${cleanedArtist}::${geniusToken || ""}`;
    if (
      !allowExternalLookups ||
      !visible ||
      !cleanedArtist ||
      !/[\p{L}\p{N}]/u.test(cleanedArtist) ||
      searchedKeyRef.current === lookupKey
    ) {
      return;
    }
    let cancelled = false;
    searchedKeyRef.current = lookupKey;

    const loadPortrait = async () => {
      try {
        const imageUrl = await invoke<string | null>("find_artist_portrait", {
          artist: artist.trim(),
          geniusToken: geniusToken?.trim() || null,
        });

        if (cancelled) return;
        if (typeof imageUrl === "string" && /^https:\/\//i.test(imageUrl)) {
          setPortrait(imageUrl);
        }
      } catch (error) {
        console.error(`[artist portrait UI] Rust lookup failed for "${artist}":`, error);
      }
    };

    void loadPortrait();
    return () => {
      cancelled = true;
    };
  }, [artist, geniusToken, visible, allowExternalLookups]);

  return (
    <div ref={hostRef} className="catalogue-artist-photo" data-artist={artist}>
      {portrait ? (
        <img
          src={portrait}
          alt={`${artist} portrait`}
          loading="eager"
          onError={() => setPortrait(null)}
        />
      ) : (
        <div className="catalogue-artist-monogram">
          {artist
            .split(/\s+/)
            .slice(0, 2)
            .map((part) => Array.from(part)[0] || "")
            .join("")
            .toUpperCase()}
        </div>
      )}
      <span className="catalogue-artist-photo-shade" />
    </div>
  );
}

export function ArtistBiography({
  artist,
  geniusToken,
  allowExternalLookups = true,
}: {
  artist: string;
  geniusToken?: string;
  allowExternalLookups?: boolean;
}) {
  const [bio, setBio] = useState<GeniusArtistBio | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [loading, setLoading] = useState(allowExternalLookups);

  useEffect(() => {
    if (!allowExternalLookups) {
      setBio(null);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setBio(null);
    setExpanded(false);
    setLoading(true);
    invoke<GeniusArtistBio | null>("find_artist_bio", {
      artist: artist.trim(),
      geniusToken: geniusToken?.trim() || null,
    })
      .then((result) => {
        if (!cancelled) setBio(result);
      })
      .catch((error) => console.warn(`Artist biography lookup failed for ${artist}:`, error))
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [artist, geniusToken, allowExternalLookups]);

  const description = bio?.description?.trim() || "";
  const names = (bio?.alternate_names || []).filter((name) => name && name.toLowerCase() !== artist.toLowerCase());
  const sourceLabel = bio?.source?.toUpperCase() || "GENIUS";

  if (loading) {
    return (
      <section className="artist-bio-card is-loading">
        <span className="eyebrow">ABOUT THE ARTIST</span>
        <span className="artist-bio-muted">Loading biography…</span>
      </section>
    );
  }
  if (!description && names.length === 0) return null;

  return (
    <section className="artist-bio-card">
      <div className="artist-bio-head">
        <p className="eyebrow">
          ABOUT · <span>{sourceLabel}</span>
          {names.length > 0 ? ` · AKA ${names.slice(0, 3).join(", ")}` : ""}
        </p>
        {description.length > 140 && (
          <button type="button" className="artist-bio-toggle" onClick={() => setExpanded((value) => !value)}>
            {expanded ? "Show less" : "Read more"}
          </button>
        )}
      </div>
      {description && (
        <p className={`artist-bio-description${expanded ? " is-expanded" : ""}`}>{description}</p>
      )}
    </section>
  );
}
