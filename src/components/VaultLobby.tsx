"use client";

import { useEffect, useState } from "react";
import { Dices, Eye, EyeOff, Lock, MessageCircleHeart } from "lucide-react";
import {
  AVATAR_COLORS,
  generatePassphrase,
  generateRoomCode,
  isWebCryptoAvailable,
  normalizeRoomCode,
} from "@/lib/crypto";
import type { RoomTTLOption } from "@/lib/types";

const FRIENDLY_NAMES = [
  "alex",
  "sam",
  "sky",
  "nova",
  "rohan",
  "maya",
  "leo",
  "zara",
  "arjun",
  "riya",
];

function pickFriendlyName(): string {
  const base =
    FRIENDLY_NAMES[Math.floor(Math.random() * FRIENDLY_NAMES.length)];
  const num = Math.floor(10 + Math.random() * 89);
  return `${base}_${num}`;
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
  const [alias, setAlias] = useState<string>("alex_24");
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
      alias: alias.trim() || "guest",
      color,
      roomCode: normalizeRoomCode(roomCode),
      passphrase,
      zeroTraceMode: false,
      defaultTtlSeconds,
    });
  };

  return (
    <div className="min-h-screen bg-black text-neutral-100 flex items-center justify-center p-4">
      <div className="w-full max-w-[360px] space-y-3">
        {/* Main Instagram-style Login Card */}
        <div className="rounded-xl border border-neutral-800 bg-black px-8 py-9">
          {/* Instagram-style Wordmark & Gradient Icon */}
          <div className="flex flex-col items-center mb-7">
            <div className="mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px]">
              <div className="flex h-full w-full items-center justify-center rounded-[14px] bg-black">
                <MessageCircleHeart className="h-7 w-7 text-white" />
              </div>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-white">
              Kavach
            </h1>
            <p className="mt-1 text-xs text-neutral-400">
              {mode === "create"
                ? "Create a private chat room"
                : "Join a private chat room"}
            </p>
          </div>

          {!cryptoOk && (
            <div className="mb-4 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2.5 text-xs text-rose-200 text-center">
              Open via localhost or HTTPS for encrypted messaging.
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-2.5">
            {/* Username / Nickname */}
            <div className="relative">
              <input
                type="text"
                value={alias}
                onChange={(e) => setAlias(e.target.value)}
                maxLength={24}
                required
                placeholder="Username or nickname"
                className="w-full rounded-md border border-neutral-800 bg-[#121212] pl-3 pr-9 py-2.5 text-xs text-white placeholder:text-neutral-500 focus:border-neutral-600 focus:outline-none"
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
                title="Random username"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-neutral-400 hover:text-white"
              >
                <Dices className="h-4 w-4" />
              </button>
            </div>

            {/* Room Code */}
            <input
              type="text"
              value={roomCode}
              onChange={(e) => setRoomCode(normalizeRoomCode(e.target.value))}
              required
              placeholder="Room code (e.g. KVC-XXXX-XXXX)"
              className="w-full rounded-md border border-neutral-800 bg-[#121212] px-3 py-2.5 font-mono text-xs uppercase tracking-wider text-white placeholder:text-neutral-500 focus:border-neutral-600 focus:outline-none"
            />

            {/* Secret PIN */}
            <div className="relative">
              <input
                type={showPassphrase ? "text" : "password"}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                required
                minLength={4}
                placeholder="Secret PIN"
                className="w-full rounded-md border border-neutral-800 bg-[#121212] pl-3 pr-14 py-2.5 text-xs text-white placeholder:text-neutral-500 focus:border-neutral-600 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassphrase((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-neutral-300 hover:text-white"
              >
                {showPassphrase ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>

            {mode === "create" && (
              <div className="flex items-center justify-between rounded-md border border-neutral-800 bg-[#121212] px-3 py-2 text-xs">
                <span className="text-neutral-400">Disappearing messages</span>
                <select
                  value={defaultTtlSeconds}
                  onChange={(e) =>
                    setDefaultTtlSeconds(
                      Number(e.target.value) as RoomTTLOption
                    )
                  }
                  className="bg-transparent font-medium text-[#0095f6] focus:outline-none cursor-pointer"
                >
                  <option value={30} className="bg-[#262626]">
                    30 sec
                  </option>
                  <option value={300} className="bg-[#262626]">
                    5 min
                  </option>
                  <option value={3600} className="bg-[#262626]">
                    1 hour
                  </option>
                  <option value={0} className="bg-[#262626]">
                    Off
                  </option>
                </select>
              </div>
            )}

            {error && (
              <p className="pt-1 text-center text-xs text-rose-400">{error}</p>
            )}

            <button
              type="submit"
              disabled={isSubmitting || !cryptoOk}
              className="mt-2 w-full rounded-lg bg-[#0095f6] py-2 text-sm font-semibold text-white transition hover:bg-[#1877f2] disabled:opacity-50"
            >
              {isSubmitting
                ? "Connecting..."
                : mode === "create"
                ? "Start Chat"
                : "Join Chat"}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3">
            <div className="h-px flex-1 bg-neutral-800" />
            <span className="text-[11px] font-semibold text-neutral-500">
              OR
            </span>
            <div className="h-px flex-1 bg-neutral-800" />
          </div>

          <p className="flex items-center justify-center gap-1.5 text-xs text-neutral-400">
            <Lock className="h-3.5 w-3.5 text-neutral-400" />
            End-to-end encrypted · No signup
          </p>
        </div>

        {/* Bottom Switch Card (classic Instagram style) */}
        <div className="rounded-xl border border-neutral-800 bg-black px-6 py-4 text-center text-xs text-neutral-300">
          {mode === "create" ? (
            <>
              Already have a room code?{" "}
              <button
                type="button"
                onClick={() => handleModeSwitch("join")}
                className="font-semibold text-[#0095f6] hover:underline"
              >
                Join chat
              </button>
            </>
          ) : (
            <>
              Want to start a new chat?{" "}
              <button
                type="button"
                onClick={() => handleModeSwitch("create")}
                className="font-semibold text-[#0095f6] hover:underline"
              >
                Create room
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
