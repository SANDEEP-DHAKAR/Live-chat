"use client";

import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Flag,
  Link2,
  Lock,
  ShieldAlert,
  Sparkles,
  UserCog,
  X,
} from "lucide-react";
import { inspectExternalLink } from "@/lib/safety";
import type { PublicUser } from "@/lib/types";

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4">
      <div className="animate-soft-pop w-full max-w-sm rounded-3xl bg-[#131319]/95 border border-white/10 overflow-hidden shadow-[0_24px_70px_rgba(0,0,0,0.8)]">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
          <span className="w-5" />
          <h3 className="text-sm font-semibold text-white tracking-tight">
            Your Private Chat Link
          </h3>
          <button
            onClick={onClose}
            className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white transition"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px] shadow-lg shadow-pink-500/15">
            <div className="flex h-full w-full items-center justify-center rounded-[14px] bg-[#131319]">
              <Link2 className="h-6 w-6 text-white" />
            </div>
          </div>

          <div>
            <p className="text-xs text-zinc-300 leading-relaxed">
              Add this link to your{" "}
              <span className="font-semibold text-white">
                Instagram Bio or Story
              </span>
              . New people land safely in your{" "}
              <span className="font-semibold text-white">Requests</span> tab
              first.
            </p>
            {isGuest && (
              <p className="mt-2 inline-flex items-center gap-1 rounded-full bg-amber-500/10 border border-amber-500/20 px-3 py-1 text-[11px] text-amber-300">
                <Sparkles className="h-3 w-3" />
                Sign up to keep this link permanently
              </p>
            )}
          </div>

          <div className="rounded-2xl bg-black/60 border border-white/[0.08] px-3.5 py-3 text-xs font-mono text-zinc-200 break-all">
            {personalUrl}
          </div>

          <button
            onClick={copyLink}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#0095f6] to-[#3b82f6] py-3 text-sm font-semibold text-white shadow-lg shadow-sky-500/20 hover:brightness-110 transition"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4" />
                Copied to Clipboard
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" />
                Copy Private Link
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ViewOnceModal({
  media,
  onClose,
}: {
  media: { kind: "image" | "video"; url: string } | null;
  onClose: () => void;
}) {
  if (!media) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 backdrop-blur-xl p-4 select-none"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="flex w-full max-w-lg items-center justify-between mb-4">
        <span className="inline-flex items-center gap-2 rounded-full bg-white/10 border border-white/10 px-3.5 py-1.5 text-xs font-medium text-white">
          <span className="flex h-4 w-4 items-center justify-center rounded-full border border-white/60 text-[9px] font-bold">
            1
          </span>
          View Once {media.kind === "video" ? "Video" : "Photo"}
        </span>
        <button
          onClick={onClose}
          className="rounded-full bg-white/10 p-2 text-white hover:bg-white/20 transition"
          aria-label="Close media"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      {media.kind === "video" ? (
        <video
          src={media.url}
          controls
          autoPlay
          playsInline
          controlsList="nodownload"
          className="max-h-[75vh] max-w-full rounded-3xl shadow-2xl border border-white/10 bg-black"
        />
      ) : (
        /* eslint-disable-next-line @next/next/no-img-element */
        <img
          src={media.url}
          alt="View once media"
          draggable={false}
          className="max-h-[75vh] max-w-full rounded-3xl object-contain pointer-events-none shadow-2xl border border-white/10"
        />
      )}
      <p className="mt-4 text-xs text-zinc-400">
        This {media.kind === "video" ? "video" : "photo"} vanishes permanently
        once closed.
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4">
      <div className="animate-soft-pop w-full max-w-sm rounded-3xl bg-[#131319]/95 border border-white/10 overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
          <span className="w-5" />
          <h3 className="text-sm font-semibold text-white">
            Report @{targetUsername}
          </h3>
          <button
            onClick={onClose}
            className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          <div className="flex items-center gap-2.5 rounded-2xl bg-rose-500/10 border border-rose-500/20 p-3 text-xs text-rose-200">
            <Flag className="h-4 w-4 text-rose-400 shrink-0" />
            <span>
              Reporting also blocks this person immediately so they cannot reach
              you again.
            </span>
          </div>

          <div className="space-y-1.5">
            {REASONS.map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setReason(r)}
                className={`w-full rounded-2xl px-4 py-3 text-left text-xs font-medium border transition ${
                  reason === r
                    ? "border-[#0095f6]/60 bg-[#0095f6]/15 text-white"
                    : "border-white/[0.06] bg-white/[0.03] text-zinc-300 hover:bg-white/[0.06]"
                }`}
              >
                {r}
              </button>
            ))}
          </div>

          <div className="flex gap-2.5 pt-2">
            <button
              onClick={onClose}
              className="flex-1 rounded-2xl bg-white/[0.08] py-2.5 text-xs font-semibold text-white hover:bg-white/[0.14] transition"
            >
              Cancel
            </button>
            <button
              onClick={() => onSubmit(reason)}
              className="flex-1 rounded-2xl bg-rose-600 py-2.5 text-xs font-semibold text-white hover:bg-rose-500 transition shadow-lg shadow-rose-600/20"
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
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#050507]/95 backdrop-blur-2xl p-6 text-center">
      <div className="animate-soft-pop w-full max-w-xs space-y-5">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-white/[0.05] border border-white/10 text-white shadow-xl">
          <Lock className="h-7 w-7" />
        </div>
        <div>
          <h2 className="text-lg font-bold text-white tracking-tight">
            Privacy Lock Active
          </h2>
          <p className="mt-1 text-xs text-zinc-400">
            Enter your 4-digit PIN to unlock messages
          </p>
        </div>

        <input
          type="password"
          inputMode="numeric"
          autoFocus
          value={pin}
          onChange={(e) => handleTry(e.target.value)}
          placeholder="••••"
          className={`w-44 mx-auto block rounded-2xl border bg-black/60 py-3.5 text-center font-mono text-2xl tracking-[0.5em] text-white focus:outline-none transition ${
            err
              ? "border-rose-500 ring-2 ring-rose-500/20"
              : "border-white/10 focus:border-[#0095f6]"
          }`}
        />

        {err && <p className="text-xs text-rose-400">Incorrect PIN.</p>}

        <button
          onClick={onPanicExit}
          className="text-xs text-zinc-500 hover:text-rose-400 transition"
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4">
      <div className="animate-soft-pop w-full max-w-xs rounded-3xl bg-[#131319]/95 border border-white/10 overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
          <span className="w-5" />
          <h3 className="text-sm font-semibold text-white">4-Digit App Lock</h3>
          <button
            onClick={onClose}
            className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[#0095f6]/15 text-[#0095f6]">
            <ShieldAlert className="h-6 w-6" />
          </div>
          <p className="text-xs text-zinc-300 leading-relaxed">
            Set a 4-digit PIN to lock your screen anytime you step away.
          </p>

          <input
            type="password"
            inputMode="numeric"
            maxLength={4}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 4))}
            placeholder="••••"
            className="w-full rounded-2xl border border-white/10 bg-black/60 py-3 text-center font-mono text-xl tracking-[0.45em] text-white focus:border-[#0095f6] focus:outline-none"
          />

          <div className="space-y-2">
            <button
              disabled={pin.length !== 4}
              onClick={() => {
                onSavePin(pin);
                setPin("");
                onClose();
              }}
              className="w-full rounded-2xl bg-[#0095f6] py-2.5 text-xs font-semibold text-white hover:bg-[#1877f2] disabled:opacity-40 transition"
            >
              Save PIN Lock
            </button>

            {hasExistingPin && (
              <button
                onClick={() => {
                  onRemovePin();
                  onClose();
                }}
                className="w-full rounded-2xl bg-white/[0.08] py-2.5 text-xs font-semibold text-rose-300 hover:bg-white/[0.14] transition"
              >
                Disable App Lock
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4">
      <div className="animate-soft-pop w-full max-w-sm rounded-3xl bg-[#131319]/95 border border-white/10 overflow-hidden shadow-2xl">
        <div className="p-6 text-center space-y-3">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <h3 className="text-base font-semibold text-white">
            External Link Check
          </h3>
          <p className="text-xs text-zinc-400">
            Only open links shared by people you trust.
          </p>

          <div className="rounded-2xl bg-black/60 border border-white/[0.08] p-3 text-left">
            <p className="font-mono text-xs text-zinc-200 break-all">
              {assessment.url}
            </p>
          </div>

          {assessment.warnings.length > 0 && (
            <ul className="rounded-2xl bg-rose-500/10 border border-rose-500/30 p-3 text-left text-xs text-rose-200 space-y-1">
              {assessment.warnings.map((w) => (
                <li key={w}>• {w}</li>
              ))}
            </ul>
          )}
        </div>

        <div className="grid grid-cols-2 border-t border-white/[0.07] text-sm">
          <button
            onClick={onClose}
            className="border-r border-white/[0.07] py-3.5 font-medium text-zinc-300 hover:bg-white/[0.04] transition"
          >
            Cancel
          </button>
          <a
            href={assessment.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            onClick={onClose}
            className="flex items-center justify-center gap-1.5 py-3.5 font-semibold text-[#0095f6] hover:bg-white/[0.04] transition"
          >
            Open
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </div>
    </div>
  );
}

export function MediaLightboxModal({
  url,
  onClose,
}: {
  url: string | null;
  onClose: () => void;
}) {
  if (!url) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/95 backdrop-blur-xl p-4"
      onClick={onClose}
    >
      <div
        className="flex w-full max-w-3xl items-center justify-end gap-2 mb-3"
        onClick={(e) => e.stopPropagation()}
      >
        <a
          href={url}
          download
          className="inline-flex items-center gap-1.5 rounded-full bg-white/10 border border-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20 transition"
        >
          <Download className="h-4 w-4" />
          Save
        </a>
        <button
          onClick={onClose}
          className="rounded-full bg-white/10 p-2 text-white hover:bg-white/20 transition"
          aria-label="Close lightbox"
        >
          <X className="h-5 w-5" />
        </button>
      </div>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt="Full preview"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[82vh] max-w-full rounded-2xl object-contain shadow-2xl"
      />
    </div>
  );
}

const PROFILE_COLORS = [
  "#3797f0",
  "#e1306c",
  "#833ab4",
  "#10b981",
  "#f59e0b",
  "#06b6d4",
];

export function EditProfileModal({
  open,
  user,
  onClose,
  onSave,
}: {
  open: boolean;
  user: PublicUser;
  onClose: () => void;
  onSave: (patch: {
    displayName: string;
    bio: string;
    avatarColor: string;
    newPassword?: string;
  }) => Promise<string | null>;
}) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [bio, setBio] = useState(user.bio || "");
  const [avatarColor, setAvatarColor] = useState(user.avatarColor);
  const [newPassword, setNewPassword] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDisplayName(user.displayName);
      setBio(user.bio || "");
      setAvatarColor(user.avatarColor);
      setNewPassword("");
      setError(null);
    }
  }, [open, user]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    const err = await onSave({
      displayName: displayName.trim() || user.username,
      bio: bio.trim(),
      avatarColor,
      ...(newPassword.trim() ? { newPassword: newPassword.trim() } : {}),
    });
    setSaving(false);
    if (err) {
      setError(err);
    } else {
      onClose();
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4">
      <div className="animate-soft-pop w-full max-w-sm rounded-3xl bg-[#131319]/95 border border-white/10 overflow-hidden shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.07] px-5 py-4">
          <span className="w-5" />
          <h3 className="text-sm font-semibold text-white">Edit Profile</h3>
          <button
            onClick={onClose}
            className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-3.5">
          <div className="flex items-center gap-3">
            <div
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-sm font-bold text-white"
              style={{ backgroundColor: avatarColor }}
            >
              {user.username.slice(0, 2).toUpperCase()}
            </div>
            <div>
              <div className="text-sm font-bold text-white">
                @{user.username}
              </div>
              <div className="mt-1 flex items-center gap-1.5">
                {PROFILE_COLORS.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setAvatarColor(c)}
                    className={`h-4 w-4 rounded-full transition ${
                      avatarColor === c
                        ? "ring-2 ring-white ring-offset-2 ring-offset-[#131319] scale-110"
                        : "opacity-70 hover:opacity-100"
                    }`}
                    style={{ backgroundColor: c }}
                    aria-label={`Color ${c}`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-zinc-400 mb-1">
              Display Name
            </label>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              maxLength={32}
              required
              className="w-full rounded-2xl border border-white/[0.08] bg-black/50 px-3.5 py-2.5 text-xs text-white focus:border-[#0095f6] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-zinc-400 mb-1">
              Bio
            </label>
            <input
              type="text"
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              maxLength={140}
              placeholder="Write a short bio..."
              className="w-full rounded-2xl border border-white/[0.08] bg-black/50 px-3.5 py-2.5 text-xs text-white focus:border-[#0095f6] focus:outline-none"
            />
          </div>

          {!user.isGuest && (
            <div>
              <label className="block text-[11px] font-medium text-zinc-400 mb-1">
                Set / Change Password (optional)
              </label>
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                minLength={4}
                placeholder="Min 4 chars (lets you log in with ID+pass)"
                className="w-full rounded-2xl border border-white/[0.08] bg-black/50 px-3.5 py-2.5 text-xs text-white placeholder:text-zinc-600 focus:border-[#0095f6] focus:outline-none"
              />
            </div>
          )}

          {error && <p className="text-xs text-rose-400">{error}</p>}

          <button
            type="submit"
            disabled={saving}
            className="flex w-full items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#0095f6] to-[#3b82f6] py-2.5 text-xs font-semibold text-white shadow-lg shadow-sky-500/20 hover:brightness-110 disabled:opacity-50"
          >
            <UserCog className="h-4 w-4" />
            {saving ? "Saving..." : "Save Profile"}
          </button>
        </form>
      </div>
    </div>
  );
}
