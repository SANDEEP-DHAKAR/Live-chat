"use client";

import { useState } from "react";
import {
  Eye,
  EyeOff,
  Lock,
  MessageCircleHeart,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { PublicUser } from "@/lib/types";

interface AuthScreenProps {
  targetProfile?: PublicUser | null;
  targetUsernameLabel?: string;
  isSubmitting: boolean;
  error: string | null;
  onLogin: (username: string, password: string) => void;
  onSignup: (username: string, displayName: string, password: string) => void;
  onGuest: (displayName: string) => void;
}

export function AuthScreen({
  targetProfile,
  targetUsernameLabel,
  isSubmitting,
  error,
  onLogin,
  onSignup,
  onGuest,
}: AuthScreenProps) {
  const [mode, setMode] = useState<"login" | "signup" | "guest">(
    targetProfile || targetUsernameLabel ? "guest" : "signup"
  );
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [showPass, setShowPass] = useState(false);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "login") {
      onLogin(username, password);
    } else if (mode === "signup") {
      onSignup(username, displayName || username, password);
    } else {
      onGuest(displayName || "Guest");
    }
  };

  return (
    <div className="min-h-screen bg-[#050507] text-zinc-100 relative overflow-hidden flex items-center justify-center p-4">
      {/* Subtle luxury ambient glow */}
      <div className="pointer-events-none absolute -top-36 left-1/3 h-80 w-80 rounded-full bg-fuchsia-600/[0.08] blur-[120px]" />
      <div className="pointer-events-none absolute -bottom-36 right-1/3 h-80 w-80 rounded-full bg-sky-500/[0.09] blur-[120px]" />

      <div className="relative z-10 w-full max-w-[390px] space-y-3.5 animate-soft-pop">
        {/* VIP Invite Card when opened via /u/username */}
        {(targetProfile || targetUsernameLabel) && (
          <div className="rounded-3xl border border-white/10 bg-[#101016]/90 backdrop-blur-xl p-4 flex items-center gap-3.5 shadow-xl">
            <div className="h-12 w-12 shrink-0 rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px]">
              <div
                className="flex h-full w-full items-center justify-center rounded-full text-sm font-bold text-white"
                style={{
                  backgroundColor: targetProfile?.avatarColor || "#16161f",
                }}
              >
                {(targetProfile?.username || targetUsernameLabel || "U")
                  .slice(0, 2)
                  .toUpperCase()}
              </div>
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">
                Message @{targetProfile?.username || targetUsernameLabel}
              </div>
              <p className="text-xs text-zinc-400">
                {targetProfile
                  ? `${targetProfile.online ? "Active now · " : ""}Private DM on Kavach`
                  : "Join below to message safely"}
              </p>
            </div>
          </div>
        )}

        {/* Main Frosted Glass Card */}
        <div className="rounded-3xl border border-white/[0.09] bg-[#0d0d12]/90 backdrop-blur-2xl px-7 py-8 shadow-[0_24px_80px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.06)]">
          <div className="flex flex-col items-center mb-6">
            <div className="mb-3.5 flex h-16 w-16 items-center justify-center rounded-2xl bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px] shadow-lg shadow-pink-500/20">
              <div className="flex h-full w-full items-center justify-center rounded-[14px] bg-[#09090d]">
                <MessageCircleHeart className="h-8 w-8 text-white" />
              </div>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Kavach
            </h1>
            <p className="mt-1 text-xs text-zinc-400 text-center">
              Private DMs, Safe Lounge &amp; Vanish Mode.
            </p>
          </div>

          {/* Sleek Segmented Mode Switcher */}
          <div className="grid grid-cols-3 gap-1 rounded-2xl bg-white/[0.04] p-1 mb-5 border border-white/[0.06]">
            {(
              [
                ["signup", "Sign up"],
                ["login", "Log in"],
                ["guest", "Guest"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setMode(id)}
                className={`rounded-xl py-2 text-xs font-semibold transition ${
                  mode === id
                    ? "bg-white text-black shadow-sm"
                    : "text-zinc-400 hover:text-white"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-3">
            {mode !== "guest" && (
              <input
                type="text"
                value={username}
                onChange={(e) =>
                  setUsername(
                    e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, "")
                  )
                }
                required
                minLength={3}
                maxLength={24}
                placeholder="Username (e.g. sandeep_01)"
                className="w-full rounded-2xl border border-white/[0.08] bg-black/50 px-4 py-3 text-xs text-white placeholder:text-zinc-500 focus:border-[#0095f6]/70 focus:ring-2 focus:ring-[#0095f6]/15 focus:outline-none transition"
              />
            )}

            {(mode === "signup" || mode === "guest") && (
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required={mode === "guest"}
                maxLength={32}
                placeholder={
                  mode === "guest"
                    ? "Choose a nickname (e.g. Alex)"
                    : "Display name (optional)"
                }
                className="w-full rounded-2xl border border-white/[0.08] bg-black/50 px-4 py-3 text-xs text-white placeholder:text-zinc-500 focus:border-[#0095f6]/70 focus:ring-2 focus:ring-[#0095f6]/15 focus:outline-none transition"
              />
            )}

            {mode !== "guest" && (
              <div className="relative">
                <input
                  type={showPass ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  minLength={4}
                  placeholder="Password"
                  className="w-full rounded-2xl border border-white/[0.08] bg-black/50 pl-4 pr-11 py-3 text-xs text-white placeholder:text-zinc-500 focus:border-[#0095f6]/70 focus:ring-2 focus:ring-[#0095f6]/15 focus:outline-none transition"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white transition"
                >
                  {showPass ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            )}

            {error && (
              <p className="rounded-xl bg-rose-500/10 border border-rose-500/20 py-2 px-3 text-center text-xs text-rose-300">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="mt-1 w-full rounded-2xl bg-gradient-to-r from-[#0095f6] to-[#3b82f6] py-3 text-sm font-semibold text-white shadow-lg shadow-sky-500/25 hover:brightness-110 active:scale-[0.99] transition disabled:opacity-50"
            >
              {isSubmitting
                ? "Connecting..."
                : mode === "login"
                ? "Log In"
                : mode === "signup"
                ? "Create Account"
                : "Enter as Guest"}
            </button>
          </form>

          <div className="mt-6 flex items-center justify-center gap-4 text-[11px] text-zinc-500">
            <span className="inline-flex items-center gap-1">
              <Lock className="h-3 w-3 text-zinc-400" />
              No phone/email
            </span>
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <ShieldCheck className="h-3 w-3 text-emerald-400" />
              Safe Requests
            </span>
            <span>·</span>
            <span className="inline-flex items-center gap-1">
              <Sparkles className="h-3 w-3 text-sky-400" />
              Vanish Mode
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}
