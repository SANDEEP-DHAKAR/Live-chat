"use client";

import { useEffect, useState } from "react";
import {
  ArrowRight,
  Dices,
  Eye,
  EyeOff,
  Lock,
  ShieldCheck,
  Timer,
} from "lucide-react";
import {
  AVATAR_COLORS,
  generatePassphrase,
  generateRoomCode,
  isWebCryptoAvailable,
  normalizeRoomCode,
} from "@/lib/crypto";
import type { RoomTTLOption } from "@/lib/types";

const FRIENDLY_NAMES = [
  "Alex",
  "Sam",
  "Sky",
  "River",
  "Nova",
  "Sunny",
  "Rohan",
  "Maya",
  "Leo",
  "Zara",
];

function pickFriendlyName(): string {
  const base =
    FRIENDLY_NAMES[Math.floor(Math.random() * FRIENDLY_NAMES.length)];
  const num = Math.floor(10 + Math.random() * 89);
  return `${base}${num}`;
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
  const [alias, setAlias] = useState<string>("Alex24");
  const [color, setColor] = useState<string>(AVATAR_COLORS[0]);
  const [roomCode, setRoomCode] = useState<string>(initialRoomCode || "");
  const [passphrase, setPassphrase] = useState<string>(initialPassphrase || "");
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [defaultTtlSeconds, setDefaultTtlSeconds] =
    useState<RoomTTLOption>(300);
  const [cryptoOk, setCryptoOk] = useState(true);

  useEffect(() => {
    setCryptoOk(isWebCryptoAvailable());
    setAlias(pickFriendlyName());
    if (!initialRoomCode) {
      setRoomCode(generateRoomCode());
    }
    if (!initialPassphrase) {
      setPassphrase(generatePassphrase(10));
    }
  }, [initialRoomCode, initialPassphrase]);

  const handleModeSwitch = (nextMode: "create" | "join") => {
    setMode(nextMode);
    if (nextMode === "create") {
      if (!roomCode) setRoomCode(generateRoomCode());
      if (!passphrase) setPassphrase(generatePassphrase(10));
    } else if (!initialRoomCode && !initialPassphrase) {
      setRoomCode("");
      setPassphrase("");
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit({
      mode,
      alias: alias.trim() || "Guest",
      color,
      roomCode: normalizeRoomCode(roomCode),
      passphrase,
      zeroTraceMode: false,
      defaultTtlSeconds,
    });
  };

  return (
    <div className="min-h-screen bg-[#070b11] text-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md space-y-5">
        {/* Clean Brand Header */}
        <div className="text-center space-y-2">
          <div className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400 border border-emerald-500/25">
            <ShieldCheck className="h-6 w-6" />
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Kavach Live Chat
          </h1>
          <p className="text-sm text-slate-400">
            Simple, private chat. No email or phone number needed.
          </p>
        </div>

        {/* Main Card */}
        <div className="rounded-3xl border border-slate-800/90 bg-[#0f1623] p-6 shadow-2xl">
          {!cryptoOk && (
            <div className="mb-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
              Please open on <code className="font-mono">localhost</code> or
              HTTPS so private encryption works.
            </div>
          )}

          {/* Simple Tabs */}
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-[#080d14] p-1 mb-5 border border-slate-800">
            <button
              type="button"
              onClick={() => handleModeSwitch("create")}
              className={`rounded-xl py-2.5 text-sm font-semibold transition ${
                mode === "create"
                  ? "bg-emerald-500 text-slate-950"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Create Room
            </button>
            <button
              type="button"
              onClick={() => handleModeSwitch("join")}
              className={`rounded-xl py-2.5 text-sm font-semibold transition ${
                mode === "join"
                  ? "bg-emerald-500 text-slate-950"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Join Room
            </button>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Nickname */}
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Your Name
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                  maxLength={24}
                  required
                  placeholder="Enter a nickname"
                  className="flex-1 rounded-xl border border-slate-800 bg-[#080d14] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => {
                    setAlias(pickFriendlyName());
                    setColor(
                      AVATAR_COLORS[
                        Math.floor(Math.random() * AVATAR_COLORS.length)
                      ]
                    );
                  }}
                  title="Pick random name"
                  className="rounded-xl border border-slate-800 bg-[#080d14] px-3 text-slate-400 hover:text-emerald-400 transition"
                >
                  <Dices className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Room Code */}
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Room Code
              </label>
              <input
                type="text"
                value={roomCode}
                onChange={(e) => setRoomCode(normalizeRoomCode(e.target.value))}
                required
                placeholder="e.g. KVC-XXXX-XXXX"
                className="w-full rounded-xl border border-slate-800 bg-[#080d14] px-3.5 py-2.5 font-mono text-sm uppercase tracking-wider text-emerald-300 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
              />
            </div>

            {/* Secret PIN */}
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">
                Secret PIN / Password
              </label>
              <div className="relative">
                <input
                  type={showPassphrase ? "text" : "password"}
                  value={passphrase}
                  onChange={(e) => setPassphrase(e.target.value)}
                  required
                  minLength={4}
                  placeholder="Min 4 characters"
                  className="w-full rounded-xl border border-slate-800 bg-[#080d14] pl-3.5 pr-10 py-2.5 font-mono text-sm text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassphrase((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  aria-label="Show or hide PIN"
                >
                  {showPassphrase ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Simple Auto-Delete choice on Create */}
            {mode === "create" && (
              <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#080d14] px-3.5 py-2.5">
                <span className="flex items-center gap-2 text-xs text-slate-300">
                  <Timer className="h-4 w-4 text-emerald-400" />
                  Auto-delete messages
                </span>
                <select
                  value={defaultTtlSeconds}
                  onChange={(e) =>
                    setDefaultTtlSeconds(
                      Number(e.target.value) as RoomTTLOption
                    )
                  }
                  className="bg-transparent text-xs font-medium text-emerald-300 focus:outline-none cursor-pointer"
                >
                  <option value={30} className="bg-[#0f1623]">
                    30 sec
                  </option>
                  <option value={300} className="bg-[#0f1623]">
                    5 min
                  </option>
                  <option value={3600} className="bg-[#0f1623]">
                    1 hour
                  </option>
                  <option value={0} className="bg-[#0f1623]">
                    Off
                  </option>
                </select>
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
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-500 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {isSubmitting
                ? "Opening Chat..."
                : mode === "create"
                ? "Start Private Chat"
                : "Join Chat"}
              <ArrowRight className="h-4 w-4" />
            </button>
          </form>
        </div>

        {/* Simple reassurance footer */}
        <p className="flex items-center justify-center gap-1.5 text-xs text-slate-500">
          <Lock className="h-3.5 w-3.5 text-emerald-500/80" />
          Messages are locked on your device &amp; never saved on disk.
        </p>
      </div>
    </div>
  );
}
