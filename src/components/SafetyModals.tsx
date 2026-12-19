"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  ShieldCheck,
  Trash2,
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0f1623] p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">
                Invite Friends
              </h3>
              <p className="text-xs text-slate-400">
                Share the private link or code below
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-2.5 rounded-xl border border-slate-800 bg-[#080d14] p-4 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Room Code</span>
            <code className="font-mono font-semibold text-emerald-400">
              {roomCode}
            </code>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400 shrink-0">Secret PIN</span>
            <code className="font-mono text-xs text-slate-200 break-all text-right">
              {passphrase}
            </code>
          </div>
        </div>

        <div className="mt-5 flex flex-col gap-2.5">
          <button
            onClick={() => copyText(inviteUrl, "link")}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            {copiedType === "link" ? (
              <>
                <Check className="h-4 w-4" />
                Invite Link Copied!
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                Copy 1-Click Invite Link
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
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/70 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-slate-800"
          >
            {copiedType === "creds" ? (
              <>
                <Check className="h-4 w-4 text-emerald-400" />
                Code & PIN Copied!
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                Copy Code & PIN
              </>
            )}
          </button>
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0f1623] p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-white">
                Privacy Verification
              </h3>
              <p className="text-xs text-slate-400">Room {roomCode}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-sm text-slate-300 leading-relaxed mb-4">
          If your friend sees these exact same emojis, your chat is 100%
          end-to-end private.
        </p>

        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-5 text-center">
          <div className="text-3xl tracking-[0.22em] mb-2">
            {fingerprintEmojis}
          </div>
          <div className="font-mono text-xs tracking-widest text-emerald-300">
            {fingerprintHex}
          </div>
        </div>

        <button
          onClick={onClose}
          className="mt-5 w-full rounded-xl bg-slate-800 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-700"
        >
          Done
        </button>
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm rounded-2xl border border-slate-800 bg-[#0f1623] p-6 shadow-2xl">
        <div className="flex items-center gap-3 mb-3">
          <div
            className={`flex h-10 w-10 items-center justify-center rounded-xl ${
              assessment.isHighRisk
                ? "bg-rose-500/15 text-rose-400"
                : "bg-amber-500/15 text-amber-400"
            }`}
          >
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">
              Open External Link?
            </h3>
            <p className="text-xs text-slate-400">
              Make sure you trust this website before opening.
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#080d14] p-3 mb-4">
          <p className="font-mono text-xs text-slate-200 break-all">
            {assessment.url}
          </p>
        </div>

        {assessment.warnings.length > 0 && (
          <ul className="mb-4 space-y-1.5 rounded-xl border border-rose-500/25 bg-rose-500/10 p-3 text-xs text-rose-200">
            {assessment.warnings.map((w) => (
              <li key={w} className="flex items-start gap-2">
                <span className="mt-0.5 text-rose-400">•</span>
                <span>{w}</span>
              </li>
            ))}
          </ul>
        )}

        <div className="flex gap-2.5">
          <button
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-700"
          >
            Cancel
          </button>
          <a
            href={assessment.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            onClick={onClose}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-500 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400"
          >
            Open Link
            <ExternalLink className="h-4 w-4" />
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm rounded-2xl border border-rose-500/30 bg-[#0f1623] p-6 shadow-2xl">
        <div className="flex items-center gap-3 mb-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
            <Trash2 className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">
              Clear All Messages?
            </h3>
            <p className="text-xs text-slate-400">
              This will erase chat for everyone here.
            </p>
          </div>
        </div>
        <div className="mt-5 flex gap-2.5">
          <button
            onClick={onClose}
            className="flex-1 rounded-xl border border-slate-700 bg-slate-800 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-700"
          >
            Cancel
          </button>
          <button
            onClick={() => {
              onConfirm();
              onClose();
            }}
            className="flex-1 rounded-xl bg-rose-600 py-2.5 text-sm font-semibold text-white hover:bg-rose-500"
          >
            Clear All
          </button>
        </div>
      </div>
    </div>
  );
}
