import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type AppModalState =
  | {
      kind: "prompt";
      eyebrow?: string;
      title: string;
      message?: string;
      placeholder?: string;
      initialValue?: string;
      confirmLabel?: string;
      suggestions?: string[];
      onConfirm: (value: string) => void;
    }
  | {
      kind: "confirm";
      eyebrow?: string;
      title: string;
      message: string;
      confirmLabel?: string;
      danger?: boolean;
      onConfirm: () => void;
    }
  | {
      kind: "alert";
      eyebrow?: string;
      title: string;
      message: string;
    };

export function ModalDialog({
  modal,
  onClose,
}: {
  modal: AppModalState | null;
  onClose: () => void;
}) {
  const [inputValue, setInputValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!modal) return;
    if (modal.kind === "prompt") {
      setInputValue(modal.initialValue ?? "");
      requestAnimationFrame(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      });
    }
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [modal, onClose]);

  if (!modal) return null;

  return createPortal(
    <div
      className="app-modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="app-modal" role="dialog" aria-modal="true" aria-labelledby="app-modal-title">
        {modal.eyebrow && <p className="app-modal-eyebrow">{modal.eyebrow}</p>}
        <h2 id="app-modal-title">{modal.title}</h2>
        {modal.message && <p className="app-modal-message">{modal.message}</p>}

        {modal.kind === "prompt" && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const clean = inputValue.trim();
              if (!clean) return;
              onClose();
              modal.onConfirm(clean);
            }}
          >
            {modal.suggestions && modal.suggestions.length > 0 && (
              <div className="app-modal-chips" aria-label="Existing playlists">
                {modal.suggestions.map((item) => (
                  <button
                    key={item}
                    type="button"
                    className={`app-modal-chip${inputValue.trim().toLowerCase() === item.toLowerCase() ? " is-selected" : ""}`}
                    onClick={() => setInputValue(item)}
                  >
                    {item}
                  </button>
                ))}
              </div>
            )}
            <input
              ref={inputRef}
              className="app-modal-input"
              value={inputValue}
              placeholder={modal.placeholder || "Enter a name…"}
              onChange={(event) => setInputValue(event.target.value)}
            />
            <div className="app-modal-actions">
              <button type="button" className="app-modal-secondary" onClick={onClose}>
                Cancel
              </button>
              <button type="submit" className="app-modal-primary" disabled={!inputValue.trim()}>
                {modal.confirmLabel || "Save"}
              </button>
            </div>
          </form>
        )}

        {modal.kind === "confirm" && (
          <div className="app-modal-actions">
            <button type="button" className="app-modal-secondary" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className={`app-modal-primary${modal.danger ? " is-danger" : ""}`}
              onClick={() => {
                onClose();
                modal.onConfirm();
              }}
            >
              {modal.confirmLabel || "Confirm"}
            </button>
          </div>
        )}

        {modal.kind === "alert" && (
          <div className="app-modal-actions">
            <button type="button" className="app-modal-primary" onClick={onClose}>
              OK
            </button>
          </div>
        )}
      </div>
    </div>,
    document.fullscreenElement ?? document.body,
  );
}
