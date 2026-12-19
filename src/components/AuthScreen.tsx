"use client";

import { useState } from "react";
import { Eye, EyeOff, Lock, MessageCircleHeart, Sparkles } from "lucide-react";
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
    <div className="min-h-screen bg-black text-neutral-100 flex items-center justify-center p-4">
      <div className="w-full max-w-[365px] space-y-3">
        {/* Invite Target Card when opened via /u/username */}
        {(targetProfile || targetUsernameLabel) && (
          <div className="rounded-xl border border-neutral-800 bg-[#0a0a0a] p-4 flex items-center gap-3">
            <div className="h-12 w-12 shrink-0 rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px]">
              <div
                className="flex h-full w-full items-center justify-center rounded-full text-sm font-bold text-white"
                style={{
                  backgroundColor: targetProfile?.avatarColor || "#121212",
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
              <p className="text-xs text-neutral-400">
                {targetProfile
                  ? `${targetProfile.online ? "Active now · " : ""}Private DM on Kavach`
                  : "Continue below to message safely"}
              </p>
            </div>
          </div>
        )}

        {/* Main Instagram-style Auth Card */}
        <div className="rounded-xl border border-neutral-800 bg-black px-8 py-8">
          <div className="flex flex-col items-center mb-6">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px]">
              <div className="flex h-full w-full items-center justify-center rounded-[14px] bg-black">
                <MessageCircleHeart className="h-7 w-7 text-white" />
              </div>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Kavach
            </h1>
            <p className="mt-1 text-xs text-neutral-400 text-center">
              Safe Instagram-style DMs, Lounge &amp; Match. No email or phone
              needed.
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-2.5">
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
                className="w-full rounded-md border border-neutral-800 bg-[#121212] px-3 py-2.5 text-xs text-white placeholder:text-neutral-500 focus:border-neutral-600 focus:outline-none"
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
                  mode === "guest" ? "Your nickname (e.g. Alex)" : "Display name (optional)"
                }
                className="w-full rounded-md border border-neutral-800 bg-[#121212] px-3 py-2.5 text-xs text-white placeholder:text-neutral-500 focus:border-neutral-600 focus:outline-none"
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
                  className="w-full rounded-md border border-neutral-800 bg-[#121212] pl-3 pr-10 py-2.5 text-xs text-white placeholder:text-neutral-500 focus:border-neutral-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white"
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
              <p className="pt-1 text-center text-xs text-rose-400">{error}</p>
            )}

            <button
              type="submit"
              disabled={isSubmitting}
              className="mt-2 w-full rounded-lg bg-[#0095f6] py-2.5 text-sm font-semibold text-white transition hover:bg-[#1877f2] disabled:opacity-50"
            >
              {isSubmitting
                ? "Please wait..."
                : mode === "login"
                ? "Log in"
                : mode === "signup"
                ? "Sign up"
                : "Continue as Guest"}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-neutral-800" />
            <span className="text-[11px] font-semibold text-neutral-500">
              OR
            </span>
            <div className="h-px flex-1 bg-neutral-800" />
          </div>

          {mode !== "guest" ? (
            <button
              type="button"
              onClick={() => setMode("guest")}
              className="flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-[#0095f6] hover:underline"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Try instantly without account (Guest)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setMode("signup")}
              className="flex w-full items-center justify-center gap-1.5 text-xs font-semibold text-[#0095f6] hover:underline"
            >
              Create permanent @username instead
            </button>
          )}

          <p className="mt-4 flex items-center justify-center gap-1.5 text-[11px] text-neutral-500">
            <Lock className="h-3 w-3" />
            Zero phone/email required · Safe Requests &amp; Vanish Mode
          </p>
        </div>

        {/* Switch Login / Signup card */}
        <div className="rounded-xl border border-neutral-800 bg-black px-6 py-4 text-center text-xs text-neutral-300">
          {mode === "login" ? (
            <>
              Don&apos;t have an account?{" "}
              <button
                type="button"
                onClick={() => setMode("signup")}
                className="font-semibold text-[#0095f6] hover:underline"
              >
                Sign up
              </button>
            </>
          ) : (
            <>
              Have an account?{" "}
              <button
                type="button"
                onClick={() => setMode("login")}
                className="font-semibold text-[#0095f6] hover:underline"
              >
                Log in
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
