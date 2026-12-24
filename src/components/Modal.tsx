"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { X } from "lucide-react";

/** A native modal dialog: focus trapping and Escape come from the browser. */
export function Modal({
  title,
  onClose,
  children,
  side = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Opens as a full-height panel on the right instead of a centered box. */
  side?: boolean;
}) {
  const ref = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
      className={`bg-raised p-0 text-ink shadow-2xl ${
        side
          ? "ml-auto mr-0 h-dvh max-h-none w-full max-w-sm sm:border-l sm:border-line"
          : "m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl"
      }`}
    >
      <div className="flex h-full flex-col">
        <header className="flex shrink-0 items-center justify-between py-2 pl-5 pr-2">
          <h2 className="text-lg font-semibold">{title}</h2>
          <button onClick={onClose} className="icon-btn" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-6 pt-1">
          {children}
        </div>
      </div>
    </dialog>
  );
}
