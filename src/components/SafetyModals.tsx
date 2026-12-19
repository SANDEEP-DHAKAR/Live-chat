"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Flame,
  KeyRound,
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
      // Fallback ignored
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0d1420] p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <KeyRound className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                Invite Safely to Vault
              </h3>
              <p className="text-xs text-slate-400">
                The #key fragment stays in the browser and is never sent to the server.
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 rounded-xl border border-slate-800/80 bg-[#070b11] p-4 text-sm">
          <div className="flex items-center justify-between">
            <span className="text-slate-400">Vault Code</span>
            <code className="font-mono font-semibold text-emerald-400">
              {roomCode}
            </code>
          </div>
          <div className="flex items-center justify-between gap-4">
            <span className="text-slate-400 shrink-0">Passphrase</span>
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
                Private Invite Link Copied
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                Copy 1-Click Private Link
              </>
            )}
          </button>

          <button
            onClick={() =>
              copyText(
                `Vault Code: ${roomCode}\nPassphrase: ${passphrase}`,
                "creds"
              )
            }
            className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:bg-slate-800"
          >
            {copiedType === "creds" ? (
              <>
                <Check className="h-4 w-4 text-emerald-400" />
                Code & Passphrase Copied
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                Copy Code & Passphrase Separately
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0d1420] p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-slate-100">
                E2EE Safety Fingerprint
              </h3>
              <p className="text-xs text-slate-400">Vault {roomCode}</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-sm text-slate-300 leading-relaxed mb-4">
          Compare these symbols with the other person over a trusted channel. If
          they match identically, you share the exact same{" "}
          <span className="text-emerald-400 font-medium">AES-256-GCM</span>{" "}
          encryption key.
        </p>

        <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-5 text-center">
          <div className="text-3xl tracking-[0.25em] mb-2">
            {fingerprintEmojis}
          </div>
          <div className="font-mono text-sm tracking-widest text-emerald-300">
            {fingerprintHex}
          </div>
        </div>

        <button
          onClick={onClose}
          className="mt-5 w-full rounded-xl bg-slate-800 py-2.5 text-sm font-medium text-slate-200 hover:bg-slate-700"
        >
          Verified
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0d1420] p-6 shadow-2xl">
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
            <h3 className="text-base font-semibold text-slate-100">
              External Link Safety Check
            </h3>
            <p className="text-xs text-slate-400">
              Opening external sites reveals your IP address to that site.
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#070b11] p-3 mb-4">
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
            Cancel (Stay Safe)
          </button>
          <a
            href={assessment.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            onClick={onClose}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-amber-500 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400"
          >
            Open Anyway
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
      <div className="w-full max-w-sm rounded-2xl border border-rose-500/30 bg-[#0d1420] p-6 shadow-2xl">
        <div className="flex items-center gap-3 mb-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
            <Flame className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-slate-100">
              Wipe Entire Vault Chat?
            </h3>
            <p className="text-xs text-slate-400">
              This cannot be undone.
            </p>
          </div>
        </div>
        <p className="text-sm text-slate-300 mb-5">
          All messages will be immediately erased from server memory and from
          every participant&apos;s screen.
        </p>
        <div className="flex gap-2.5">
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
            Wipe Now
          </button>
        </div>
      </div>
    </div>
  );
}
