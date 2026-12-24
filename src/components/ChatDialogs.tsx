"use client";

import { useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import { Download, X } from "lucide-react";
import { detectMediaType } from "@/lib/media";
import { inspectExternalLink } from "@/lib/safety";
import type { DmThreadSummary } from "@/lib/types";
import { Avatar } from "./Avatar";
import { Modal } from "./Modal";

const REPORT_REASONS = [
  "Harassment or bullying",
  "Spam or scam",
  "Unwanted sexual content",
  "Pretending to be someone else",
];

export function ReportDialog({
  name,
  onClose,
  onSubmit,
}: {
  name: string;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState(REPORT_REASONS[0]);
  return (
    <Modal title={`Report ${name}`} onClose={onClose}>
      <fieldset className="space-y-1">
        <legend className="mb-2 text-muted">
          This also blocks them, so they can&apos;t message or call you.
        </legend>
        {REPORT_REASONS.map((r) => (
          <label key={r} className="flex cursor-pointer items-center gap-3 py-2">
            <input
              type="radio"
              name="reason"
              checked={reason === r}
              onChange={() => setReason(r)}
              className="h-5 w-5 accent-accent"
            />
            {r}
          </label>
        ))}
      </fieldset>
      <button
        onClick={() => onSubmit(reason)}
        className="btn btn-danger mt-4 w-full"
      >
        Report and block
      </button>
    </Modal>
  );
}

export function LinkDialog({
  url,
  onClose,
}: {
  url: string;
  onClose: () => void;
}) {
  const { host, warnings } = inspectExternalLink(url);
  return (
    <Modal title={`Open ${host}?`} onClose={onClose}>
      <p className="max-h-32 overflow-y-auto break-all text-muted">{url}</p>
      {warnings.length > 0 && (
        <ul className="mt-3 space-y-1 font-medium text-danger">
          {warnings.map((w) => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer nofollow"
        onClick={onClose}
        className="btn btn-primary mt-5 w-full"
      >
        Open link
      </a>
    </Modal>
  );
}

/** Shows the picked file before it is sent. */
export function SendMediaDialog({
  file,
  onClose,
  onSend,
}: {
  file: File;
  onClose: () => void;
  onSend: (viewOnce: boolean) => void;
}) {
  const [viewOnce, setViewOnce] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [previewFailed, setPreviewFailed] = useState(false);

  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);

  const isVideo = detectMediaType(file)?.kind === "video";
  return (
    <Modal title={isVideo ? "Send video" : "Send photo"} onClose={onClose}>
      {previewFailed ? (
        <p className="rounded-xl bg-bubble p-6 text-center text-muted">
          {file.name}
        </p>
      ) : url && isVideo ? (
        <video
          src={url}
          controls
          playsInline
          onError={() => setPreviewFailed(true)}
          className="mx-auto max-h-[50dvh] rounded-xl bg-black"
        />
      ) : url ? (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={url}
          alt="Preview"
          onError={() => setPreviewFailed(true)}
          className="mx-auto max-h-[50dvh] rounded-xl"
        />
      ) : null}
      <label className="mt-4 flex cursor-pointer items-center justify-between gap-4">
        <span>
          <span className="block font-medium">View once</span>
          <span className="block text-sm text-muted">
            Deleted soon after they open it
          </span>
        </span>
        <input
          type="checkbox"
          checked={viewOnce}
          onChange={(e) => setViewOnce(e.target.checked)}
          className="h-5 w-5 accent-accent"
        />
      </label>
      <button
        onClick={() => onSend(viewOnce)}
        className="btn btn-primary mt-5 w-full"
      >
        Send
      </button>
    </Modal>
  );
}

export function MediaViewer({
  kind,
  url,
  viewOnce,
  onClose,
}: {
  kind: "image" | "video";
  url: string;
  viewOnce: boolean;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const button =
    "flex h-11 w-11 items-center justify-center rounded-full bg-white/15 hover:bg-white/25";
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={kind === "video" ? "Video" : "Photo"}
      onClick={onClose}
      className="fixed inset-0 z-40 flex flex-col bg-black text-white"
    >
      <div className="flex items-center justify-end gap-2 p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        {viewOnce ? (
          <p className="flex-1 pl-2">You can only open this once</p>
        ) : (
          <a
            href={url}
            download
            onClick={(e) => e.stopPropagation()}
            className={button}
            aria-label="Save"
          >
            <Download className="h-5 w-5" />
          </a>
        )}
        <button autoFocus className={button} aria-label="Close">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-3">
        {kind === "video" ? (
          <video
            src={url}
            controls
            autoPlay
            playsInline
            onClick={(e) => e.stopPropagation()}
            className="max-h-full max-w-full"
          />
        ) : (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={url}
            alt="Full size"
            onClick={(e) => e.stopPropagation()}
            className="max-h-full max-w-full object-contain"
          />
        )}
      </div>
    </div>
  );
}

export function ChatDetails({
  socket,
  thread,
  onClose,
  onBlock,
  onReport,
}: {
  socket: Socket;
  thread: DmThreadSummary;
  onClose: () => void;
  onBlock: () => void;
  onReport: () => void;
}) {
  const { peer } = thread;
  const [confirmBlock, setConfirmBlock] = useState(false);
  return (
    <Modal title="Chat details" onClose={onClose} side>
      <div className="flex flex-col items-center gap-1 pb-6 text-center">
        <Avatar user={peer} className="mb-2 h-24 w-24 text-3xl" />
        <p className="text-xl font-semibold">{peer.displayName}</p>
        <p className="text-muted">@{peer.username}</p>
        {peer.bio && <p className="mt-1">{peer.bio}</p>}
      </div>
      {thread.status === "accepted" && (
        <label className="flex cursor-pointer items-center justify-between gap-4 border-t border-line py-4">
          <span>
            <span className="block font-medium">Vanish mode</span>
            <span className="block text-sm text-muted">
              Messages sent while it&apos;s on are deleted for both of you when
              it&apos;s turned off
            </span>
          </span>
          <input
            type="checkbox"
            checked={thread.vanishMode}
            onChange={(e) =>
              socket.emit("dm:toggle-vanish", {
                threadId: thread.threadId,
                enabled: e.target.checked,
              })
            }
            className="h-5 w-5 shrink-0 accent-accent"
          />
        </label>
      )}
      <div className="space-y-2 border-t border-line pt-4">
        {confirmBlock ? (
          <>
            <p className="text-muted">
              {peer.displayName} won&apos;t be able to message or call you. You
              can unblock them in settings.
            </p>
            <button onClick={onBlock} className="btn btn-danger w-full">
              Block {peer.displayName}
            </button>
            <button
              onClick={() => setConfirmBlock(false)}
              className="btn btn-quiet w-full"
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            <button
              onClick={() => setConfirmBlock(true)}
              className="btn btn-quiet w-full text-danger"
            >
              Block
            </button>
            <button
              onClick={onReport}
              className="btn btn-quiet w-full text-danger"
            >
              Report
            </button>
          </>
        )}
      </div>
    </Modal>
  );
}
