"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  ShieldCheck,
  X,
} from "lucide-react";
import { inspectExternalLink } from "@/lib/safety";

interface InviteModalProps {
  open: boolean;
  onClose: () => void;
  roomCode: string;
  passphrase: string;
}

export function InviteModal({
  open,
  onClose,
  roomCode,
  passphrase,
}: InviteModalProps) {
  const [copiedType, setCopiedType] = useState<"link" | "creds" | null>(null);

  if (!open) return null;

  const inviteUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/?room=${encodeURIComponent(
          roomCode
        )}#key=${encodeURIComponent(passphrase)}`
      : "";

  const copyText = async (text: string, type: "link" | "creds") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      setTimeout(() => setCopiedType(null), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-[#262626] border border-neutral-800 overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-neutral-700/70 px-4 py-3.5">
          <span className="w-6" />
          <h3 className="text-sm font-semibold text-white">Invite to Chat</h3>
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="space-y-2.5 rounded-xl bg-[#121212] border border-neutral-800 p-3.5 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-neutral-400 text-xs">Room Code</span>
              <code className="font-mono text-xs font-semibold text-white">
                {roomCode}
              </code>
            </div>
            <div className="flex items-center justify-between gap-4">
              <span className="text-neutral-400 text-xs shrink-0">
                Secret PIN
              </span>
              <code className="font-mono text-xs text-neutral-200 break-all text-right">
                {passphrase}
              </code>
            </div>
          </div>

          <div className="space-y-2">
            <button
              onClick={() => copyText(inviteUrl, "link")}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0095f6] py-2.5 text-sm font-semibold text-white hover:bg-[#1877f2] transition"
            >
              {copiedType === "link" ? (
                <>
                  <Check className="h-4 w-4" />
                  Link Copied
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  Copy Invite Link
                </>
              )}
            </button>

            <button
              onClick={() =>
                copyText(
                  `Room Code: ${roomCode}\nSecret PIN: ${passphrase}`,
                  "creds"
                )
              }
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#363636] py-2.5 text-sm font-semibold text-white hover:bg-neutral-600 transition"
            >
              {copiedType === "creds" ? (
                <>
                  <Check className="h-4 w-4" />
                  Code &amp; PIN Copied
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  Copy Code &amp; PIN
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface FingerprintModalProps {
  open: boolean;
  onClose: () => void;
  fingerprintEmojis: string;
  fingerprintHex: string;
  roomCode: string;
}

export function FingerprintModal({
  open,
  onClose,
  fingerprintEmojis,
  fingerprintHex,
  roomCode,
}: FingerprintModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-[#262626] border border-neutral-800 overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-neutral-700/70 px-4 py-3.5">
          <span className="w-6" />
          <h3 className="text-sm font-semibold text-white">
            End-to-End Encryption
          </h3>
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 text-center space-y-4">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#0095f6]/15 text-[#0095f6]">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <p className="text-xs text-neutral-300 leading-relaxed">
            If everyone in <span className="font-semibold text-white">{roomCode}</span>{" "}
            sees these exact emojis, your messages are 100% private.
          </p>

          <div className="rounded-xl bg-[#121212] border border-neutral-800 p-4">
            <div className="text-3xl tracking-[0.22em] mb-1.5">
              {fingerprintEmojis}
            </div>
            <div className="font-mono text-xs tracking-widest text-neutral-400">
              {fingerprintHex}
            </div>
          </div>

          <button
            onClick={onClose}
            className="w-full rounded-xl bg-[#0095f6] py-2.5 text-sm font-semibold text-white hover:bg-[#1877f2]"
          >
            OK
          </button>
        </div>
      </div>
    </div>
  );
}

interface LinkGuardModalProps {
  url: string | null;
  onClose: () => void;
}

export function LinkGuardModal({ url, onClose }: LinkGuardModalProps) {
  if (!url) return null;
  const assessment = inspectExternalLink(url);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-[#262626] border border-neutral-800 overflow-hidden shadow-2xl">
        <div className="p-5 text-center space-y-3">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-amber-500/15 text-amber-400">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h3 className="text-base font-semibold text-white">
            Leaving Safe Chat
          </h3>
          <p className="text-xs text-neutral-400">
            Only open links from people you trust.
          </p>

          <div className="rounded-xl bg-[#121212] border border-neutral-800 p-3 text-left">
            <p className="font-mono text-xs text-neutral-200 break-all">
              {assessment.url}
            </p>
          </div>

          {assessment.warnings.length > 0 && (
            <ul className="rounded-xl bg-rose-500/10 border border-rose-500/30 p-3 text-left text-xs text-rose-200 space-y-1">
              {assessment.warnings.map((w) => (
                <li key={w}>• {w}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid grid-cols-2 border-t border-neutral-700/70 text-sm">
          <button
            onClick={onClose}
            className="border-r border-neutral-700/70 py-3 font-medium text-neutral-300 hover:bg-neutral-700/40"
          >
            Cancel
          </button>
          <a
            href={assessment.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            onClick={onClose}
            className="flex items-center justify-center gap-1.5 py-3 font-semibold text-[#0095f6] hover:bg-neutral-700/40"
          >
            Open
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}

interface NukeConfirmModalProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function NukeConfirmModal({
  open,
  onClose,
  onConfirm,
}: NukeConfirmModalProps) {
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-xs rounded-2xl bg-[#262626] border border-neutral-800 overflow-hidden shadow-2xl text-center">
        <div className="p-6 space-y-2">
          <h3 className="text-base font-semibold text-white">
            Unsend all messages?
          </h3>
          <p className="text-xs text-neutral-400">
            Everyone in this chat will lose all current messages immediately.
          </p>
        </div>

        <div className="flex flex-col border-t border-neutral-700/70 text-sm">
          <button
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className="border-b border-neutral-700/70 py-3 font-semibold text-rose-500 hover:bg-neutral-700/40"
          >
            Clear All
          </button>
          <button
            onClick={onClose}
            className="py-3 font-medium text-neutral-200 hover:bg-neutral-700/40"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
}
