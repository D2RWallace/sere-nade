import { useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import type { Track } from "../types/music";
import { Icon } from "./Icon";

export function QueueDrawer({
  isOpen,
  isEditing,
  activeTrack,
  currentTrack,
  tracks,
  playbackQueue,
  queueScrollTop,
  onScrollTopChange,
  onClose,
  onBeginEditing,
  onEndEditing,
  onClearQueue,
  onMoveQueuedTrack,
  onRemoveQueuedTrack,
  onSelectQueuedTrack,
  onOpenTrackMenu,
}: {
  isOpen: boolean;
  isEditing: boolean;
  activeTrack: Track | null;
  currentTrack: number | null;
  tracks: Track[];
  playbackQueue: number[];
  queueScrollTop: number;
  onScrollTopChange: (scrollTop: number) => void;
  onClose: () => void;
  onBeginEditing: () => void;
  onEndEditing: () => void;
  onClearQueue: () => void;
  onMoveQueuedTrack: (from: number, to: number) => void;
  onRemoveQueuedTrack: (position: number) => void;
  onSelectQueuedTrack: (trackIndex: number, queuePosition: number) => void;
  onOpenTrackMenu: (event: ReactMouseEvent<HTMLElement>, index: number) => void;
}) {
  const draggingQueuePositionRef = useRef<number | null>(null);
  const dragTargetPositionRef = useRef<number | null>(null);
  const lastReportedRowRef = useRef<number>(-1);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragTarget, setDragTarget] = useState<number | null>(null);
  const [localScrollTop, setLocalScrollTop] = useState(queueScrollTop);

  const effectiveScrollTop = localScrollTop;
  const queueRowHeight = 55;
  const queueStartIndex = Math.max(0, Math.floor(effectiveScrollTop / queueRowHeight) - 3);
  const queueVisibleTracks = playbackQueue.slice(queueStartIndex, queueStartIndex + 24);

  function finishDrag(target: HTMLElement, pointerId?: number) {
    const from = draggingQueuePositionRef.current;
    const to = dragTargetPositionRef.current;
    draggingQueuePositionRef.current = null;
    dragTargetPositionRef.current = null;
    setDragFrom(null);
    setDragTarget(null);
    target.classList.remove("is-dragging");
    target.closest<HTMLElement>(".queue-track-wrap")?.classList.remove("is-dragging");
    if (pointerId !== undefined && target.hasPointerCapture(pointerId)) {
      target.releasePointerCapture(pointerId);
    }
    if (from !== null && to !== null && from !== to) {
      onMoveQueuedTrack(from, to);
    }
  }

  return (
    <aside className={`coverflow-queue${isOpen ? " is-open" : ""}`} aria-hidden={!isOpen}>
      <div className="queue-panel-heading">
        <div>
          <span className="queue-eyebrow">UP NEXT</span>
          <h2>Playing queue</h2>
        </div>
        <div className="queue-heading-actions">
          {isEditing && (
            <button
              className="queue-edit-button"
              tabIndex={isOpen ? 0 : -1}
              onClick={onClearQueue}
              disabled={playbackQueue.length === 0}
              title="Remove all upcoming songs"
              style={{ opacity: playbackQueue.length === 0 ? 0.4 : 1 }}
            >
              CLEAR QUEUE
            </button>
          )}
          <button
            className="queue-edit-button"
            tabIndex={isOpen ? 0 : -1}
            onClick={() => (isEditing ? onEndEditing() : onBeginEditing())}
          >
            {isEditing ? "DONE" : "EDIT"}
          </button>
          <button className="queue-close" tabIndex={isOpen ? 0 : -1} onClick={onClose} aria-label="Close queue">
            ×
          </button>
        </div>
      </div>

      {activeTrack && (
        <div
          className="queue-current"
          onContextMenu={(event) => {
            if (currentTrack !== null) onOpenTrackMenu(event, currentTrack);
          }}
        >
          <div className="queue-art" style={{ backgroundImage: activeTrack.artwork ? `url(${activeTrack.artwork})` : undefined }} />
          <div className="queue-track-copy">
            <span className="queue-status">
              <i /> NOW PLAYING
            </span>
            <strong>{activeTrack.title}</strong>
            <small>{activeTrack.artist}</small>
          </div>
        </div>
      )}

      <div className="queue-list-heading">
        <span>{isEditing ? "EDIT UPCOMING" : "COMING NEXT"}</span>
        <span>{playbackQueue.length} TRACKS</span>
      </div>

      <div
        className="queue-scroll"
        onScroll={(event) => {
          const top = event.currentTarget.scrollTop;
          setLocalScrollTop(top);
          const row = Math.floor(top / queueRowHeight);
          if (row !== lastReportedRowRef.current) {
            lastReportedRowRef.current = row;
            onScrollTopChange(top);
          }
        }}
      >
        {playbackQueue.length === 0 ? (
          <p className="queue-empty">
            {activeTrack ? "You've reached the end of the queue." : "Choose a song to start listening."}
          </p>
        ) : (
          <>
            <div style={{ height: queueStartIndex * queueRowHeight }} />
            {queueVisibleTracks.map((trackIndex, visiblePosition) => {
              const queuePosition = queueStartIndex + visiblePosition;
              const queuedTrack = tracks[trackIndex];
              if (!queuedTrack) return null;
              const isDropTarget = dragTarget === queuePosition && dragFrom !== null && dragFrom !== queuePosition;
              return (
                <div
                  className={`queue-track-wrap${isEditing ? " is-editing" : ""}${isDropTarget ? " is-drag-over" : ""}`}
                  key={`${queuedTrack.id}-${trackIndex}`}
                  data-queue-position={queuePosition}
                  data-queue-key={`${queuedTrack.id}-${trackIndex}`}
                >
                  {isEditing && (
                    <span
                      className="queue-drag-handle"
                      title="Drag to reorder"
                      aria-label={`Drag ${queuedTrack.title} to reorder`}
                      onPointerDown={(event) => {
                        if (event.button !== 0) return;
                        event.preventDefault();
                        draggingQueuePositionRef.current = queuePosition;
                        dragTargetPositionRef.current = queuePosition;
                        setDragFrom(queuePosition);
                        setDragTarget(queuePosition);
                        event.currentTarget.setPointerCapture(event.pointerId);
                        event.currentTarget.classList.add("is-dragging");
                        event.currentTarget.closest<HTMLElement>(".queue-track-wrap")?.classList.add("is-dragging");
                      }}
                      onPointerMove={(event) => {
                        const from = draggingQueuePositionRef.current;
                        if (from === null || !isEditing) return;
                        event.preventDefault();

                        const destination = document
                          .elementFromPoint(event.clientX, event.clientY)
                          ?.closest<HTMLElement>(".queue-track-wrap[data-queue-position]");
                        if (destination) {
                          const rowPosition = Number(destination.dataset.queuePosition);
                          if (Number.isInteger(rowPosition) && rowPosition !== dragTargetPositionRef.current) {
                            dragTargetPositionRef.current = rowPosition;
                            setDragTarget(rowPosition);
                          }
                          const scroll = destination.closest<HTMLElement>(".queue-scroll");
                          if (scroll) {
                            const bounds = scroll.getBoundingClientRect();
                            const edge = 44;
                            if (event.clientY < bounds.top + edge) scroll.scrollTop -= 14;
                            else if (event.clientY > bounds.bottom - edge) scroll.scrollTop += 14;
                          }
                        }
                      }}
                      onPointerUp={(event) => finishDrag(event.currentTarget, event.pointerId)}
                      onPointerCancel={(event) => finishDrag(event.currentTarget, event.pointerId)}
                      onLostPointerCapture={(event) => finishDrag(event.currentTarget)}
                    >
                      <Icon name="grip" size={17} />
                    </span>
                  )}
                  <button
                    className="queue-track"
                    tabIndex={isOpen ? 0 : -1}
                    onContextMenu={(event) => onOpenTrackMenu(event, trackIndex)}
                    onClick={() => {
                      if (!isEditing) onSelectQueuedTrack(trackIndex, queuePosition);
                    }}
                  >
                    <div className="queue-art" style={{ backgroundImage: queuedTrack.artwork ? `url(${queuedTrack.artwork})` : undefined }} />
                    <div className="queue-track-copy">
                      <strong>{queuedTrack.title}</strong>
                      <small>{queuedTrack.artist}</small>
                    </div>
                    <span className="queue-track-number">{String(queuePosition + 1).padStart(2, "0")}</span>
                  </button>
                  {isEditing && (
                    <button
                      className="queue-remove-button"
                      onClick={() => onRemoveQueuedTrack(queuePosition)}
                      aria-label="Remove song from queue"
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}
            <div style={{ height: Math.max(0, (playbackQueue.length - queueStartIndex - queueVisibleTracks.length) * queueRowHeight) }} />
          </>
        )}
      </div>
    </aside>
  );
}
