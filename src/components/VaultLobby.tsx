"use client";

import { useEffect, useState } from "react";
import {
  Eye,
  EyeOff,
  Flame,
  KeyRound,
  Lock,
  RefreshCw,
  Shield,
  ShieldCheck,
  Sparkles,
  Timer,
  UserCheck,
} from "lucide-react";
import {
  AVATAR_COLORS,
  generatePassphrase,
  generateRoomCode,
  isWebCryptoAvailable,
  normalizeRoomCode,
} from "@/lib/crypto";
import type { RoomTTLOption } from "@/lib/types";

const ALIAS_ADJECTIVES = [
  "Silent",
  "Calm",
  "Emerald",
  "Velvet",
  "Hidden",
  "Lunar",
  "Swift",
  "Cobalt",
  "Gentle",
  "Amber",
];

const ALIAS_NOUNS = [
  "Fox",
  "Owl",
  "Wave",
  "Shield",
  "Falcon",
  "Cedar",
  "Horizon",
  "Comet",
  "Spark",
  "Lotus",
];

function randomAlias(): string {
  const adj =
    ALIAS_ADJECTIVES[Math.floor(Math.random() * ALIAS_ADJECTIVES.length)];
  const noun = ALIAS_NOUNS[Math.floor(Math.random() * ALIAS_NOUNS.length)];
  const num = Math.floor(10 + Math.random() * 89);
  return `${adj}${noun}${num}`;
}

export interface VaultJoinInput {
  mode: "create" | "join";
  alias: string;
  color: string;
  roomCode: string;
  passphrase: string;
  zeroTraceMode: boolean;
  defaultTtlSeconds: RoomTTLOption;
}

interface VaultLobbyProps {
  initialRoomCode?: string;
  initialPassphrase?: string;
  isSubmitting: boolean;
  error: string | null;
  onSubmit: (input: VaultJoinInput) => void;
}

export function VaultLobby({
  initialRoomCode = "",
  initialPassphrase = "",
  isSubmitting,
  error,
  onSubmit,
}: VaultLobbyProps) {
  const hasInvite = Boolean(initialRoomCode || initialPassphrase);

  const [mode, setMode] = useState<"create" | "join">(
    hasInvite ? "join" : "create"
  );
  const [alias, setAlias] = useState<string>("CalmShield");
  const [color, setColor] = useState<string>(AVATAR_COLORS[0]);
  const [roomCode, setRoomCode] = useState<string>(
    initialRoomCode || ""
  );
  const [passphrase, setPassphrase] = useState<string>(
    initialPassphrase || ""
  );
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [zeroTraceMode, setZeroTraceMode] = useState(false);
  const [defaultTtlSeconds, setDefaultTtlSeconds] =
    useState<RoomTTLOption>(300);
  const [cryptoOk, setCryptoOk] = useState(true);

  useEffect(() => {
    setCryptoOk(isWebCryptoAvailable());
    setAlias(randomAlias());
    if (!initialRoomCode) {
      setRoomCode(generateRoomCode());
    }
    if (!initialPassphrase) {
      setPassphrase(generatePassphrase(14));
    }
  }, [initialRoomCode, initialPassphrase]);

  const handleModeSwitch = (nextMode: "create" | "join") => {
    setMode(nextMode);
    if (nextMode === "create") {
      if (!roomCode) setRoomCode(generateRoomCode());
      if (!passphrase) setPassphrase(generatePassphrase(14));
    } else if (!initialRoomCode && !initialPassphrase) {
      setRoomCode("");
      setPassphrase("");
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({
      mode,
      alias: alias.trim() || "Anon",
      color,
      roomCode: normalizeRoomCode(roomCode),
      passphrase,
      zeroTraceMode,
      defaultTtlSeconds,
    });
  };

  return (
    <div className="min-h-screen bg-[#070b11] text-slate-100 relative overflow-hidden flex items-center justify-center p-4 sm:p-6">
      {/* Subtle calming emerald/cyan ambient glow */}
      <div className="pointer-events-none absolute -top-40 left-1/4 h-96 w-96 rounded-full bg-emerald-500/10 blur-[120px]" />
      <div className="pointer-events-none absolute -bottom-40 right-1/4 h-96 w-96 rounded-full bg-cyan-500/10 blur-[120px]" />

      <div className="relative z-10 w-full max-w-5xl grid gap-8 lg:grid-cols-12 items-center">
        {/* Left column: Trust & Safety promises */}
        <div className="lg:col-span-5 space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-medium text-emerald-300">
            <ShieldCheck className="h-4 w-4" />
            End-to-End Encrypted · Zero Personal Data
          </div>

          <div>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-white">
              Kavach{" "}
              <span className="bg-gradient-to-r from-emerald-400 to-cyan-400 bg-clip-text text-transparent">
                SafeChat
              </span>
            </h1>
            <p className="mt-3 text-sm sm:text-base text-slate-400 leading-relaxed">
              A safe, private live messenger built for peace of mind. No email,
              no phone number, no message history saved on disk.
            </p>
          </div>

          <div className="grid gap-3">
            <div className="flex items-start gap-3 rounded-xl border border-slate-800/80 bg-[#0d1420]/70 p-3.5">
              <Lock className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  Real Browser AES-256-GCM E2EE
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Messages are encrypted inside your browser before leaving your
                  device. The server only relays unreadable ciphertext.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-slate-800/80 bg-[#0d1420]/70 p-3.5">
              <Timer className="h-5 w-5 text-cyan-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  Disappearing & Zero-Trace Modes
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Auto-destruct timers wipe messages automatically, or enable
                  Zero-Trace so nothing is buffered at all.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-slate-800/80 bg-[#0d1420]/70 p-3.5">
              <Shield className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <h3 className="text-sm font-semibold text-slate-100">
                  Blur Shield, Link Guard & Panic Exit
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Auto-blur when switching tabs, capture alerts, safe link
                  warnings, and instant Double-Esc panic exit.
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Right column: Create / Join Vault card */}
        <div className="lg:col-span-7">
          <div className="rounded-2xl border border-slate-800 bg-[#0d1420]/95 p-6 sm:p-8 shadow-2xl backdrop-blur">
            {!cryptoOk && (
              <div className="mb-5 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 text-xs text-rose-200">
                Web Crypto API is unavailable in this insecure context. Please
                open via <code className="font-mono">http://localhost:3000</code>{" "}
                or HTTPS to enable E2EE.
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#070b11] p-1 mb-6 border border-slate-800/80">
              <button
                type="button"
                onClick={() => handleModeSwitch("create")}
                className={`rounded-lg py-2 text-sm font-semibold transition ${
                  mode === "create"
                    ? "bg-emerald-500 text-slate-950 shadow"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Create Safe Vault
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch("join")}
                className={`rounded-lg py-2 text-sm font-semibold transition ${
                  mode === "join"
                    ? "bg-emerald-500 text-slate-950 shadow"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                Join Existing Vault
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Alias + Avatar Color */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Anonymous Display Alias
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <UserCheck className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                    <input
                      type="text"
                      value={alias}
                      onChange={(e) => setAlias(e.target.value)}
                      maxLength={24}
                      required
                      placeholder="e.g. SilentFox"
                      className="w-full rounded-xl border border-slate-800 bg-[#070b11] pl-9 pr-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500/60 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setAlias(randomAlias())}
                    title="Generate random alias"
                    className="rounded-xl border border-slate-800 bg-[#070b11] px-3 text-slate-400 hover:border-slate-700 hover:text-emerald-400 transition"
                  >
                    <RefreshCw className="h-4 w-4" />
                  </button>
                </div>

                <div className="mt-2.5 flex items-center gap-2">
                  <span className="text-[11px] text-slate-500 mr-1">Badge:</span>
                  {AVATAR_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setColor(c)}
                      className={`h-5 w-5 rounded-full transition ${
                        color === c
                          ? "ring-2 ring-white ring-offset-2 ring-offset-[#0d1420] scale-110"
                          : "opacity-70 hover:opacity-100"
                      }`}
                      style={{ backgroundColor: c }}
                      aria-label={`Select color ${c}`}
                    />
                  ))}
                </div>
              </div>

              {/* Vault Code */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Vault Code
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={roomCode}
                    onChange={(e) =>
                      setRoomCode(normalizeRoomCode(e.target.value))
                    }
                    required
                    placeholder="KVC-XXXX-XXXX"
                    className="flex-1 rounded-xl border border-slate-800 bg-[#070b11] px-3.5 py-2.5 font-mono text-sm uppercase tracking-wider text-emerald-300 placeholder:text-slate-600 focus:border-emerald-500/60 focus:outline-none"
                  />
                  {mode === "create" && (
                    <button
                      type="button"
                      onClick={() => setRoomCode(generateRoomCode())}
                      title="Generate new vault code"
                      className="rounded-xl border border-slate-800 bg-[#070b11] px-3 text-slate-400 hover:border-slate-700 hover:text-emerald-400 transition"
                    >
                      <Sparkles className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Passphrase / PIN */}
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1.5">
                  Secret Passphrase / PIN{" "}
                  <span className="text-slate-500 font-normal">
                    (Never leaves your device in plaintext)
                  </span>
                </label>
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <KeyRound className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
                    <input
                      type={showPassphrase ? "text" : "password"}
                      value={passphrase}
                      onChange={(e) => setPassphrase(e.target.value)}
                      required
                      minLength={4}
                      placeholder="Enter shared PIN or passphrase"
                      className="w-full rounded-xl border border-slate-800 bg-[#070b11] pl-9 pr-10 py-2.5 font-mono text-sm text-slate-100 placeholder:text-slate-600 focus:border-emerald-500/60 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassphrase((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                      aria-label="Toggle passphrase visibility"
                    >
                      {showPassphrase ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  {mode === "create" && (
                    <button
                      type="button"
                      onClick={() => {
                        setPassphrase(generatePassphrase(14));
                        setShowPassphrase(true);
                      }}
                      title="Generate strong passphrase"
                      className="rounded-xl border border-slate-800 bg-[#070b11] px-3 text-slate-400 hover:border-slate-700 hover:text-emerald-400 transition"
                    >
                      <RefreshCw className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>

              {/* Create-mode options */}
              {mode === "create" && (
                <div className="grid gap-3 sm:grid-cols-2 pt-1">
                  <div className="rounded-xl border border-slate-800 bg-[#070b11] p-3">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="text-xs font-medium text-slate-300 flex items-center gap-1.5">
                        <Timer className="h-3.5 w-3.5 text-cyan-400" />
                        Auto-Destruct
                      </span>
                    </div>
                    <select
                      value={defaultTtlSeconds}
                      onChange={(e) =>
                        setDefaultTtlSeconds(
                          Number(e.target.value) as RoomTTLOption
                        )
                      }
                      className="w-full rounded-lg border border-slate-800 bg-[#0d1420] px-2.5 py-1.5 text-xs text-slate-200 focus:border-emerald-500/60 focus:outline-none"
                    >
                      <option value={30}>30 seconds (Ultra private)</option>
                      <option value={300}>5 minutes (Recommended)</option>
                      <option value={3600}>1 hour</option>
                      <option value={0}>Off (Until vault closes)</option>
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => setZeroTraceMode((v) => !v)}
                    className={`rounded-xl border p-3 text-left transition ${
                      zeroTraceMode
                        ? "border-emerald-500/50 bg-emerald-500/10"
                        : "border-slate-800 bg-[#070b11] hover:border-slate-700"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-slate-200 flex items-center gap-1.5">
                        <Flame
                          className={`h-3.5 w-3.5 ${
                            zeroTraceMode ? "text-emerald-400" : "text-slate-500"
                          }`}
                        />
                        Zero-Trace Mode
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                          zeroTraceMode
                            ? "bg-emerald-500 text-slate-950"
                            : "bg-slate-800 text-slate-400"
                        }`}
                      >
                        {zeroTraceMode ? "ON" : "OFF"}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">
                      No server memory buffer. Live relay only.
                    </p>
                  </button>
                </div>
              )}

              {error && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                  {error}
                </div>
              )}

              <button
                type="submit"
                disabled={isSubmitting || !cryptoOk}
                className="w-full rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 py-3 text-sm font-semibold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {isSubmitting
                  ? "Deriving AES-256 Key & Connecting..."
                  : mode === "create"
                  ? "Create & Enter Encrypted Vault"
                  : "Decrypt & Join Vault"}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
