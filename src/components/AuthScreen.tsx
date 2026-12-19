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

function GoogleLogo() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

interface AuthScreenProps {
  targetProfile?: PublicUser | null;
  targetUsernameLabel?: string;
  googleEnabled: boolean;
  googleRedirectUri: string;
  isSubmitting: boolean;
  error: string | null;
  onClearError: () => void;
  onLogin: (username: string, password: string) => void;
  onSignup: (username: string, displayName: string, password: string) => void;
  onGuest: (displayName: string) => void;
}

export function AuthScreen({
  targetProfile,
  targetUsernameLabel,
  googleEnabled,
  googleRedirectUri,
  isSubmitting,
  error,
  onClearError,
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
  const [showGoogleTip, setShowGoogleTip] = useState(false);

  const handleModeChange = (next: "login" | "signup" | "guest") => {
    setMode(next);
    setShowGoogleTip(false);
    onClearError();
  };

  const handleGoogleClick = () => {
    onClearError();
    if (!googleEnabled) {
      setShowGoogleTip((v) => !v);
      return;
    }
    const nextPath =
      typeof window !== "undefined" ? window.location.pathname : "/";
    window.location.href = `/api/auth/google?next=${encodeURIComponent(
      nextPath
    )}`;
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === "login") {
      onLogin(username.trim(), password);
    } else if (mode === "signup") {
      onSignup(username.trim(), displayName.trim() || username.trim(), password);
    } else {
      onGuest(displayName.trim() || "Guest");
    }
  };

  return (
    <div className="min-h-screen bg-[#050507] text-zinc-100 relative overflow-hidden flex items-center justify-center p-4">
      {/* Ambient glow */}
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

          {/* Google Login / Signup Button */}
          <button
            type="button"
            onClick={handleGoogleClick}
            className="flex w-full items-center justify-center gap-2.5 rounded-2xl bg-white py-2.5 px-4 text-xs font-semibold text-zinc-900 shadow-md hover:bg-zinc-100 active:scale-[0.99] transition"
          >
            <GoogleLogo />
            <span>Continue with Google</span>
          </button>

          {showGoogleTip && !googleEnabled && (
            <div className="mt-2.5 rounded-2xl border border-amber-500/30 bg-amber-500/10 p-3 text-[11px] text-amber-200 space-y-1">
              <div className="font-semibold text-amber-100">
                Google OAuth setup needed:
              </div>
              <p className="text-amber-200/90">
                Add <code className="font-mono">GOOGLE_CLIENT_ID</code> and{" "}
                <code className="font-mono">GOOGLE_CLIENT_SECRET</code> to{" "}
                <code className="font-mono">.env.local</code> / Render env vars.
              </p>
              {googleRedirectUri && (
                <p className="break-all font-mono text-[10px] text-amber-100/90">
                  Redirect URI: {googleRedirectUri}
                </p>
              )}
            </div>
          )}

          <div className="my-4 flex items-center gap-3">
            <div className="h-px flex-1 bg-white/[0.08]" />
            <span className="text-[11px] font-semibold text-zinc-500">OR</span>
            <div className="h-px flex-1 bg-white/[0.08]" />
          </div>

          {/* Sleek Segmented Mode Switcher */}
          <div className="grid grid-cols-3 gap-1 rounded-2xl bg-white/[0.04] p-1 mb-4 border border-white/[0.06]">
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
                onClick={() => handleModeChange(id)}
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
                    mode === "signup"
                      ? e.target.value.toLowerCase().replace(/[^a-z0-9_.]/g, "")
                      : e.target.value
                  )
                }
                required
                minLength={3}
                maxLength={80}
                placeholder={
                  mode === "login"
                    ? "Username or email"
                    : "Username (e.g. sandeep_01)"
                }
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
              No phone needed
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
