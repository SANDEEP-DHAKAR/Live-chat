"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import type { PublicUser } from "@/lib/types";
import { Avatar } from "./Avatar";

type Mode = "signup" | "login" | "guest";

export interface AuthRequest {
  mode: Mode;
  fields: Record<string, string>;
  firstMessage: string;
}

function GoogleLogo() {
  return (
    <svg className="h-5 w-5" viewBox="0 0 24 24" aria-hidden="true">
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

export function PasswordField({
  value,
  onChange,
  isNew,
  label = "Password",
}: {
  value: string;
  onChange: (value: string) => void;
  isNew: boolean;
  label?: string;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium">{label}</span>
      <span className="relative block">
        <input
          type={visible ? "text" : "password"}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          required
          minLength={isNew ? 8 : undefined}
          autoComplete={isNew ? "new-password" : "current-password"}
          className="field pr-12"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={visible ? "Hide password" : "Show password"}
          className="absolute inset-y-0 right-0 flex w-12 items-center justify-center text-muted hover:text-ink"
        >
          {visible ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
        </button>
      </span>
      {isNew && (
        <span className="mt-1.5 block text-sm text-muted">
          At least 8 characters
        </span>
      )}
    </label>
  );
}

export const cleanUsername = (raw: string) =>
  raw.toLowerCase().replace(/[^a-z0-9_.]/g, "").slice(0, 24);

export function AuthScreen({
  targetUsername,
  target,
  submitting,
  error,
  onClearError,
  onSubmit,
  onGoogle,
}: {
  targetUsername?: string;
  target: PublicUser | null;
  submitting: boolean;
  error: string | null;
  onClearError: () => void;
  onSubmit: (request: AuthRequest) => void;
  onGoogle: (draft: string) => void;
}) {
  const [mode, setMode] = useState<Mode>(
    // An error here comes from an earlier sign-in, so they have an account
    target ? "guest" : error ? "login" : "signup"
  );
  const [message, setMessage] = useState("");
  const [name, setName] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [googleEnabled, setGoogleEnabled] = useState(false);

  useEffect(() => {
    fetch("/api/auth/providers")
      .then((r) => r.json())
      .then((d: { googleEnabled?: boolean }) =>
        setGoogleEnabled(Boolean(d.googleEnabled))
      )
      .catch(() => {});
  }, []);

  const changeMode = (next: Mode) => {
    setMode(next);
    onClearError();
  };

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const fields: Record<string, string> =
      mode === "guest"
        ? { displayName: name.trim() }
        : mode === "login"
        ? { username: username.trim(), password }
        : { username, displayName: name.trim() || username, password };
    onSubmit({ mode, fields, firstMessage: target ? message : "" });
  };

  const submitLabel = submitting
    ? "One moment…"
    : target && message.trim()
    ? "Send message"
    : mode === "login"
    ? "Log in"
    : mode === "signup"
    ? "Create account"
    : target
    ? "Open chat"
    : "Continue as guest";

  const link = (next: Mode, label: string) => (
    <button
      type="button"
      onClick={() => changeMode(next)}
      className="font-medium text-accent-text hover:underline"
    >
      {label}
    </button>
  );

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col justify-center px-6 py-10">
      {target ? (
        <div className="mb-7 flex items-center gap-4">
          <Avatar user={target} className="h-16 w-16 text-xl" />
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-semibold tracking-tight">
              {target.displayName}
            </h1>
            <p className="truncate text-muted">@{target.username}</p>
            {target.bio && <p className="mt-1 text-sm">{target.bio}</p>}
          </div>
        </div>
      ) : (
        <div className="mb-7">
          <h1 className="text-3xl font-semibold tracking-tight">Kavach</h1>
          <p className="mt-2 text-lg text-muted">
            {targetUsername
              ? `We couldn't find @${targetUsername}. You can still use Kavach to chat and call.`
              : "Private messages and calls. No phone number needed."}
          </p>
        </div>
      )}

      <form onSubmit={submit} className="space-y-4">
        {target && (
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">
              Your message
            </span>
            <textarea
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              required={mode === "guest"}
              autoFocus
              rows={3}
              maxLength={4000}
              className="field resize-none"
            />
          </label>
        )}

        {mode !== "guest" && (
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">
              {mode === "login" ? "Username or email" : "Username"}
            </span>
            <input
              value={username}
              onChange={(e) =>
                setUsername(
                  mode === "signup"
                    ? cleanUsername(e.target.value)
                    : e.target.value
                )
              }
              required
              minLength={3}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              className="field"
            />
          </label>
        )}

        {mode !== "login" && (
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">
              Your name
              {mode === "signup" && (
                <span className="font-normal text-muted"> (optional)</span>
              )}
            </span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required={mode === "guest"}
              maxLength={32}
              autoComplete="name"
              className="field"
            />
          </label>
        )}

        {mode !== "guest" && (
          <PasswordField
            value={password}
            onChange={setPassword}
            isNew={mode === "signup"}
          />
        )}

        {error && (
          <p role="alert" className="text-sm font-medium text-danger">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="btn btn-primary w-full"
        >
          {submitLabel}
        </button>
        {googleEnabled && (
          <button
            type="button"
            onClick={() => onGoogle(target ? message : "")}
            className="btn btn-quiet w-full"
          >
            <GoogleLogo />
            Continue with Google
          </button>
        )}
      </form>

      <div className="mt-6 space-y-2 text-[15px] text-muted">
        {mode === "login" ? (
          <p>New to Kavach? {link("signup", "Create an account")}</p>
        ) : (
          <p>Have an account? {link("login", "Log in")}</p>
        )}
        {mode === "guest" ? (
          <p>Want to keep your chats? {link("signup", "Create an account")}</p>
        ) : (
          <p>Just looking? {link("guest", "Continue as a guest")}</p>
        )}
        <p className="pt-2 text-sm">
          <a href="/privacy" className="hover:underline">
            Privacy policy
          </a>
        </p>
      </div>
    </main>
  );
}
