import { memo, useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, RefObject } from "react";
import { formatTime, sourceLabel } from "../types/music";
import type { LyricLine, PlaybackClock, Track } from "../types/music";

// Follows the active playback clock so only time-subscribed components re-render.
export function usePlaybackTime(
  audioRef: RefObject<HTMLAudioElement | null>,
  playbackClock?: PlaybackClock,
): number {
  const [time, setTime] = useState(0);

  useEffect(() => {
    const updateFromAudio = () => {
      const audio = audioRef.current;
      if (playbackClock) setTime(playbackClock.getTime());
      else if (audio) setTime(audio.currentTime);
    };
    updateFromAudio();

    const unsubClock = playbackClock?.subscribe((nextTime) => setTime(nextTime));
    const audio = audioRef.current;
    if (!audio) return unsubClock;

    audio.addEventListener("timeupdate", updateFromAudio);
    audio.addEventListener("loadedmetadata", updateFromAudio);
    audio.addEventListener("seeked", updateFromAudio);
    return () => {
      unsubClock?.();
      audio.removeEventListener("timeupdate", updateFromAudio);
      audio.removeEventListener("loadedmetadata", updateFromAudio);
      audio.removeEventListener("seeked", updateFromAudio);
    };
  }, [audioRef, playbackClock]);

  return time;
}

export function Elapsed({
  audioRef,
  playbackClock,
}: {
  audioRef: RefObject<HTMLAudioElement | null>;
  playbackClock?: PlaybackClock;
}) {
  const time = usePlaybackTime(audioRef, playbackClock);
  return <span>{formatTime(time)}</span>;
}

export function LyricsLines({
  lines,
  audioRef,
  playbackClock,
  offsetSeconds = 0,
  onSeek,
}: {
  lines: LyricLine[];
  audioRef: RefObject<HTMLAudioElement | null>;
  playbackClock?: PlaybackClock;
  offsetSeconds?: number;
  onSeek?: (seconds: number) => void;
}) {
  const time = usePlaybackTime(audioRef, playbackClock);
  const effectiveTime = time + offsetSeconds;
  const isTimed = lines.some((line) => line.time >= 0);
  const activeLineRef = useRef<HTMLButtonElement | null>(null);

  let active = -1;
  if (isTimed) {
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].time >= 0 && lines[i].time <= effectiveTime) active = i;
    }
  }

  useEffect(() => {
    if (!isTimed || active < 0) return;
    activeLineRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [isTimed, active]);

  if (!isTimed) {
    return (
      <div className="lyrics-lines is-plain lyrics-scroll">
        {lines.map((line, index) => (
          <div key={index} className="lyrics-line">
            {line.text || "♪"}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="lyrics-lines is-synced lyrics-scroll">
      {lines.map((line, index) => {
        const isActive = index === active;
        const isNear = active >= 0 && Math.abs(index - active) <= 1 && !isActive;
        const isPast = index < active;
        return (
          <button
            key={`${line.time}-${index}`}
            ref={isActive ? activeLineRef : undefined}
            type="button"
            className={`lyrics-line is-clickable${isActive ? " is-active" : ""}${isNear ? " is-near" : ""}${isPast ? " is-past" : ""}`}
            onClick={() => {
              if (line.time >= 0) onSeek?.(Math.max(0, line.time - offsetSeconds));
            }}
            title={line.time >= 0 ? `Jump to ${formatTime(line.time)}` : undefined}
          >
            {line.text || "♪"}
          </button>
        );
      })}
    </div>
  );
}

export type TrackRowProps = {
  track: Track;
  index: number;
  isCurrent: boolean;
  isPlayingHere: boolean;
  isLiked?: boolean;
  onSelect: (index: number) => void;
  displayNumber?: string;
  onContextMenu: (event: ReactMouseEvent<HTMLElement>, index: number) => void;
  selected?: boolean;
  metaBadge?: string;
  onLibrarySelect?: (index: number, event: ReactMouseEvent<HTMLButtonElement>) => void;
};

export const TrackRow = memo(function TrackRow({
  track,
  index,
  isCurrent,
  isPlayingHere,
  isLiked = false,
  onSelect,
  displayNumber,
  onContextMenu,
  selected = false,
  metaBadge,
  onLibrarySelect,
}: TrackRowProps) {
  return (
    <button
      className={`track-row${isCurrent ? " is-current" : ""}${isPlayingHere ? " is-playing" : ""}${selected ? " library-track-selected" : ""}`}
      aria-pressed={selected}
      onClick={(event) => (onLibrarySelect ? onLibrarySelect(index, event) : onSelect(index))}
      onContextMenu={(event) => onContextMenu(event, index)}
      style={{
        width: "100%",
        textAlign: "left",
        borderTop: "none",
        borderLeft: "none",
        borderRight: "none",
      }}
    >
      {displayNumber !== undefined && (
        <span className="track-number">
          {isPlayingHere ? "▶" : displayNumber}
        </span>
      )}
      <div className={`track-art track-art-${(index % 4) + 1}`}>
        {track.artwork ? (
          <img
            src={track.artwork}
            alt=""
            loading="lazy"
            decoding="async"
            className="track-art-img"
          />
        ) : null}
      </div>
      <div className="track-info">
        <span className="track-title">
          {track.title}
          {track.source !== "local" && (
            <span className={`track-source-pill source-${track.source}`}>{sourceLabel(track.source)}</span>
          )}
        </span>
        <span className="track-artist">{track.artist}</span>
      </div>
      <span className="track-album">
        {metaBadge || track.album || (track.source === "local" ? "LOCAL FILE" : sourceLabel(track.source))}
      </span>
      <span className="track-duration">
        {isLiked ? "♥ " : ""}
        {track.time}
      </span>
      <span
        role="button"
        tabIndex={0}
        className="track-more"
        aria-label={`Options for ${track.title}`}
        title="Track options"
        onClick={(event) => {
          event.stopPropagation();
          onContextMenu(event, index);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") {
            event.preventDefault();
            event.stopPropagation();
          }
        }}
      >
        ···
      </span>
    </button>
  );
});
