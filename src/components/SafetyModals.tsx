"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Flag,
  Link2,
  Lock,
  ShieldAlert,
  X,
} from "lucide-react";
import { inspectExternalLink } from "@/lib/safety";

export function ShareLinkModal({
  open,
  onClose,
  username,
  isGuest,
}: {
  open: boolean;
  onClose: () => void;
  username: string;
  isGuest: boolean;
}) {
  const [copied, setCopied] = useState(false);
  if (!open) return null;

  const personalUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/u/${encodeURIComponent(username)}`
      : `/u/${username}`;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(personalUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-[#262626] border border-neutral-800 overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-neutral-700/70 px-4 py-3.5">
          <span className="w-5" />
          <h3 className="text-sm font-semibold text-white">
            Your Private Chat Link
          </h3>
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px]">
            <div className="flex h-full w-full items-center justify-center rounded-full bg-[#262626]">
              <Link2 className="h-5 w-5 text-white" />
            </div>
          </div>

          <div>
            <p className="text-xs text-neutral-300 leading-relaxed">
              Share this link in your{" "}
              <span className="font-semibold text-white">
                Instagram Bio / Story
              </span>{" "}
              or WhatsApp. Anyone who taps it lands in your{" "}
              <span className="font-semibold text-white">Message Requests</span>{" "}
              safely.
            </p>
            {isGuest && (
              <p className="mt-2 text-[11px] text-amber-400">
                Tip: Sign up with a permanent username so your link stays yours
                forever.
              </p>
            )}
          </div>

          <div className="rounded-xl bg-[#121212] border border-neutral-800 px-3 py-2.5 text-xs font-mono text-neutral-200 break-all">
            {personalUrl}
          </div>

          <button
            onClick={copyLink}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#0095f6] py-2.5 text-sm font-semibold text-white hover:bg-[#1877f2] transition"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4" />
                Link Copied!
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                Copy Link
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ViewOnceModal({
  imageUrl,
  onClose,
}: {
  imageUrl: string | null;
  onClose: () => void;
}) {
  if (!imageUrl) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 p-4 select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="flex w-full max-w-lg items-center justify-between mb-3">
        <span className="rounded-full bg-[#262626] px-3 py-1 text-xs font-medium text-neutral-200">
          View Once Photo
        </span>
        <button
          onClick={onClose}
          className="rounded-full bg-[#262626] p-2 text-white hover:bg-neutral-700"
          aria-label="Close photo"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={imageUrl}
        alt="View once media"
        draggable={false}
        className="max-h-[75vh] max-w-full rounded-2xl object-contain pointer-events-none"
      />
      <p className="mt-3 text-xs text-neutral-400">
        This photo disappears as soon as you close it.
      </p>
    </div>
  );
}

export function ReportModal({
  targetUsername,
  onClose,
  onSubmit,
}: {
  targetUsername: string | null;
  onClose: () => void;
  onSubmit: (reason: string) => void;
}) {
  const [reason, setReason] = useState("Harassment or bullying");
  if (!targetUsername) return null;

  const REASONS = [
    "Harassment or bullying",
    "Spam or scam links",
    "Unwanted explicit content",
    "Impersonation or fake account",
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-sm rounded-2xl bg-[#262626] border border-neutral-800 overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-neutral-700/70 px-4 py-3.5">
          <span className="w-5" />
          <h3 className="text-sm font-semibold text-white">
            Report @{targetUsername}
          </h3>
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <div className="flex items-center gap-2 text-xs text-neutral-300">
            <Flag className="h-4 w-4 text-rose-400 shrink-0" />
            <span>
              Reporting also blocks this person immediately so they cannot
              contact you again.
            </span>
          </div>

          <div className="space-y-1.5">
            {REASONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setReason(r)}
                className={`w-full rounded-xl px-3.5 py-2.5 text-left text-xs font-medium border transition ${
                  reason === r
                    ? "border-[#0095f6] bg-[#0095f6]/15 text-white"
                    : "border-neutral-800 bg-[#121212] text-neutral-300 hover:border-neutral-700"
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <div className="flex gap-2 pt-2">
            <button
              onClick={onClose}
              className="flex-1 rounded-xl bg-[#363636] py-2.5 text-xs font-semibold text-white hover:bg-neutral-600"
            >
              Cancel
            </button>
            <button
              onClick={() => onSubmit(reason)}
              className="flex-1 rounded-xl bg-rose-600 py-2.5 text-xs font-semibold text-white hover:bg-rose-500"
            >
              Report &amp; Block
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export function PinLockOverlay({
  locked,
  expectedPin,
  onUnlock,
  onPanicExit,
}: {
  locked: boolean;
  expectedPin: string;
  onUnlock: () => void;
  onPanicExit: () => void;
}) {
  const [pin, setPin] = useState("");
  const [err, setErr] = useState(false);

  if (!locked) return null;

  const handleTry = (val: string) => {
    const clean = val.replace(/\D/g, "").slice(0, 4);
    setPin(clean);
    setErr(false);
    if (clean.length === 4) {
      if (clean === expectedPin) {
        setPin("");
        onUnlock();
      } else {
        setErr(true);
        setTimeout(() => setPin(""), 400);
      }
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black p-6 text-center">
      <div className="w-full max-w-xs space-y-5">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#121212] border border-neutral-800 text-white">
          <Lock className="h-6 w-6" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-white">Chat Locked</h2>
          <p className="mt-1 text-xs text-neutral-400">
            Enter your 4-digit privacy PIN
          </p>
        </div>

        <input
          type="password"
          inputMode="numeric"
          autoFocus
          value={pin}
          onChange={(e) => handleTry(e.target.value)}
          placeholder="••••"
          className={`w-40 mx-auto block rounded-xl border bg-[#121212] py-3 text-center font-mono text-2xl tracking-[0.5em] text-white focus:outline-none ${
            err ? "border-rose-500" : "border-neutral-800 focus:border-[#0095f6]"
          }`}
        />

        {err && <p className="text-xs text-rose-400">Wrong PIN. Try again.</p>}

        <button
          onClick={onPanicExit}
          className="text-xs text-neutral-500 hover:text-rose-400 transition"
        >
          Quick Exit
        </button>
      </div>
    </div>
  );
}

export function PinSetupModal({
  open,
  hasExistingPin,
  onClose,
  onSavePin,
  onRemovePin,
}: {
  open: boolean;
  hasExistingPin: boolean;
  onClose: () => void;
  onSavePin: (pin: string) => void;
  onRemovePin: () => void;
}) {
  const [pin, setPin] = useState("");
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-xs rounded-2xl bg-[#262626] border border-neutral-800 overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-neutral-700/70 px-4 py-3.5">
          <span className="w-5" />
          <h3 className="text-sm font-semibold text-white">4-Digit App Lock</h3>
          <button
            onClick={onClose}
            className="text-neutral-400 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-center">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[#0095f6]/15 text-[#0095f6]">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <p className="text-xs text-neutral-300">
            Lock your messages with a 4-digit PIN when stepping away.
          </p>

          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            placeholder="Enter 4 digits"
            className="w-full rounded-xl border border-neutral-700 bg-[#121212] py-2.5 text-center font-mono text-lg tracking-[0.4em] text-white focus:border-[#0095f6] focus:outline-none"
          />

          <div className="space-y-2">
            <button
              disabled={pin.length !== 4}
              onClick={() => {
                onSavePin(pin);
                setPin("");
                onClose();
              }}
              className="w-full rounded-xl bg-[#0095f6] py-2.5 text-xs font-semibold text-white hover:bg-[#1877f2] disabled:opacity-40"
            >
              Save 4-Digit Lock
            </button>

            {hasExistingPin && (
              <button
                onClick={() => {
                  onRemovePin();
                  onClose();
                }}
                className="w-full rounded-xl bg-neutral-700 py-2.5 text-xs font-semibold text-rose-300 hover:bg-neutral-600"
              >
                Turn Off App Lock
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function LinkGuardModal({
  url,
  onClose,
}: {
  url: string | null;
  onClose: () => void;
}) {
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
            Leaving Kavach Chat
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
