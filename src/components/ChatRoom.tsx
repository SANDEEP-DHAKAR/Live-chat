"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import {
  AlertOctagon,
  Ban,
  CornerUpLeft,
  Eye,
  EyeOff,
  Fingerprint,
  Flame,
  Lock,
  LogOut,
  Menu,
  Send,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Smile,
  Timer,
  Trash2,
  Unlock,
  UserPlus,
  UserX,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import {
  decryptPayload,
  encryptPayload,
  type DerivedVaultCredentials,
} from "@/lib/crypto";
import {
  filterHarassmentText,
  playGentleChime,
  splitTextWithLinks,
} from "@/lib/safety";
import type {
  ClientMessage,
  RoomStateMeta,
  RoomTTLOption,
  SecurityEventNotice,
  ServerEncryptedMessage,
} from "@/lib/types";
import {
  FingerprintModal,
  InviteModal,
  LinkGuardModal,
  NukeConfirmModal,
} from "./SafetyModals";

const QUICK_REACTIONS = ["👍", "❤️", "😂", "🛡️", "🔥"];

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return `${min}m ${sec.toString().padStart(2, "0")}s`;
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${hr}h ${remMin}m`;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

interface ChatRoomProps {
  socket: Socket;
  credentials: DerivedVaultCredentials;
  passphrase: string;
  userId: string;
  alias: string;
  hostToken: string | null;
  initialRoomMeta: RoomStateMeta;
  initialMessages: ServerEncryptedMessage[];
  onLeave: (reason?: string) => void;
}

export function ChatRoom({
  socket,
  credentials,
  passphrase,
  userId,
  alias,
  hostToken,
  initialRoomMeta,
  initialMessages,
  onLeave,
}: ChatRoomProps) {
  const [roomMeta, setRoomMeta] = useState<RoomStateMeta>(initialRoomMeta);
  const [messages, setMessages] = useState<ClientMessage[]>([]);
  const [notices, setNotices] = useState<SecurityEventNotice[]>([
    {
      id: "welcome-e2ee",
      text: "Vault active. Messages are encrypted end-to-end with AES-256-GCM in your browser.",
      createdAt: Date.now(),
      severity: "info",
    },
  ]);

  const [draft, setDraft] = useState("");
  const [selectedTtl, setSelectedTtl] = useState<"default" | RoomTTLOption>(
    "default"
  );
  const [replyTarget, setReplyTarget] = useState<{
    id: string;
    senderAlias: string;
    snippet: string;
  } | null>(null);
  const [openReactionFor, setOpenReactionFor] = useState<string | null>(null);

  // Privacy & Safety toggles
  const [manualBlur, setManualBlur] = useState(false);
  const [autoFocusBlur, setAutoFocusBlur] = useState(false);
  const [autoBlurOnSwitch, setAutoBlurOnSwitch] = useState(true);
  const [copyGuard, setCopyGuard] = useState(true);
  const [safeFilter, setSafeFilter] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [blockedUsers, setBlockedUsers] = useState<string[]>([]);

  // Typing indicators
  const [typingMap, setTypingMap] = useState<Record<string, string>>({});
  const typingTimeoutsRef = useRef<Record<string, ReturnType<typeof setTimeout>>>(
    {}
  );
  const selfTypingRef = useRef(false);
  const selfTypingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  // Modals & UI drawers
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [fingerprintOpen, setFingerprintOpen] = useState(false);
  const [nukeOpen, setNukeOpen] = useState(false);
  const [pendingExternalUrl, setPendingExternalUrl] = useState<string | null>(
    null
  );

  // Live clock for disappearing message countdowns
  const [now, setNow] = useState<number>(() => Date.now());
  const lastEscRef = useRef<number>(0);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  const isHost = Boolean(hostToken && roomMeta.hostId === userId);
  const isShieldBlurred = manualBlur || autoFocusBlur;

  const decryptServerMessage = useCallback(
    async (msg: ServerEncryptedMessage): Promise<ClientMessage> => {
      try {
        const content = await decryptPayload(
          credentials.encryptionKey,
          msg.payload
        );
        return {
          id: msg.id,
          senderId: msg.senderId,
          senderAlias: msg.senderAlias,
          senderColor: msg.senderColor,
          createdAt: msg.createdAt,
          expiresAt: msg.expiresAt,
          ttlSeconds: msg.ttlSeconds,
          content,
          reactions: msg.reactions || {},
        };
      } catch {
        return {
          id: msg.id,
          senderId: msg.senderId,
          senderAlias: msg.senderAlias,
          senderColor: msg.senderColor,
          createdAt: msg.createdAt,
          expiresAt: msg.expiresAt,
          ttlSeconds: msg.ttlSeconds,
          content: null,
          decryptionError: true,
          reactions: msg.reactions || {},
        };
      }
    },
    [credentials.encryptionKey]
  );

  // Decrypt initial buffered messages
  useEffect(() => {
    let active = true;
    (async () => {
      const decrypted = await Promise.all(
        initialMessages.map((m) => decryptServerMessage(m))
      );
      if (active) {
        setMessages(decrypted);
      }
    })();
    return () => {
      active = false;
    };
  }, [initialMessages, decryptServerMessage]);

  // Panic exit helper
  const triggerPanicExit = useCallback(() => {
    try {
      setMessages([]);
      setDraft("");
      socket.emit("room:leave");
      socket.disconnect();
    } catch {
      // Ignore cleanup errors
    }
    window.location.replace("https://www.wikipedia.org");
  }, [socket]);

  // Tick every second for live disappearing countdown + local prune
  useEffect(() => {
    const interval = setInterval(() => {
      const current = Date.now();
      setNow(current);
      setMessages((prev) =>
        prev.filter((m) => m.expiresAt === null || m.expiresAt > current)
      );
    }, 1000);
    return () => clearInterval(interval);
  }, []);

  // Auto-scroll on new messages
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, notices.length]);

  // Privacy Shield: Auto-blur on window blur/visibility + shortcuts + PrintScreen alert
  useEffect(() => {
    const handleVisibility = () => {
      if (autoBlurOnSwitch && document.hidden) {
        setAutoFocusBlur(true);
      }
    };
    const handleWindowBlur = () => {
      if (autoBlurOnSwitch) {
        setAutoFocusBlur(true);
      }
    };
    const handleWindowFocus = () => {
      setAutoFocusBlur(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      // Double-Esc Panic Exit
      if (e.key === "Escape") {
        const current = Date.now();
        if (current - lastEscRef.current < 900) {
          e.preventDefault();
          triggerPanicExit();
          return;
        }
        lastEscRef.current = current;
      }

      // Ctrl+Shift+X manual blur shield toggle
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "x") {
        e.preventDefault();
        setManualBlur((v) => !v);
      }

      // Block Ctrl+P / Cmd+P print shortcut
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setManualBlur(true);
        socket.emit("privacy:capture-alert", {
          reason: "attempted to print/export the chat",
        });
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.key === "PrintScreen") {
        setManualBlur(true);
        socket.emit("privacy:capture-alert", {
          reason: "pressed PrintScreen",
        });
      }
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("blur", handleWindowBlur);
    window.addEventListener("focus", handleWindowFocus);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("blur", handleWindowBlur);
      window.removeEventListener("focus", handleWindowFocus);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
    };
  }, [autoBlurOnSwitch, socket, triggerPanicExit]);

  // Socket.io event bindings
  useEffect(() => {
    const onNewMessage = async (raw: ServerEncryptedMessage) => {
      const dec = await decryptServerMessage(raw);
      setMessages((prev) => {
        if (prev.some((m) => m.id === dec.id)) return prev;
        return [...prev, dec];
      });
      if (
        raw.senderId !== userId &&
        soundEnabled &&
        !blockedUsers.includes(raw.senderId)
      ) {
        playGentleChime();
      }
    };

    const onExpired = (data: { messageIds: string[] }) => {
      const expiredSet = new Set(data.messageIds);
      setMessages((prev) => prev.filter((m) => !expiredSet.has(m.id)));
    };

    const onReactionUpdate = (data: {
      messageId: string;
      emoji: string;
      userId: string;
    }) => {
      setMessages((prev) =>
        prev.map((m) => {
          if (m.id !== data.messageId) return m;
          const nextReactions = { ...m.reactions };
          const list = nextReactions[data.emoji] || [];
          if (list.includes(data.userId)) {
            const filtered = list.filter((id) => id !== data.userId);
            if (filtered.length === 0) delete nextReactions[data.emoji];
            else nextReactions[data.emoji] = filtered;
          } else {
            nextReactions[data.emoji] = [...list, data.userId];
          }
          return { ...m, reactions: nextReactions };
        })
      );
    };

    const onMessageDeleted = (data: { messageId: string }) => {
      setMessages((prev) => prev.filter((m) => m.id !== data.messageId));
    };

    const onRoomMeta = (meta: RoomStateMeta) => {
      setRoomMeta(meta);
    };

    const onRoomNotice = (notice: SecurityEventNotice) => {
      setNotices((prev) => [...prev.slice(-24), notice]);
    };

    const onRoomNuked = () => {
      setMessages([]);
    };

    const onRoomKicked = (data: { reason?: string }) => {
      onLeave(data?.reason || "You were removed from the vault.");
    };

    const onTypingState = (data: {
      userId: string;
      alias: string;
      isTyping: boolean;
    }) => {
      if (data.userId === userId) return;
      if (typingTimeoutsRef.current[data.userId]) {
        clearTimeout(typingTimeoutsRef.current[data.userId]);
      }

      if (data.isTyping) {
        setTypingMap((prev) => ({ ...prev, [data.userId]: data.alias }));
        typingTimeoutsRef.current[data.userId] = setTimeout(() => {
          setTypingMap((prev) => {
            const copy = { ...prev };
            delete copy[data.userId];
            return copy;
          });
        }, 3500);
      } else {
        setTypingMap((prev) => {
          const copy = { ...prev };
          delete copy[data.userId];
          return copy;
        });
      }
    };

    socket.on("message:new", onNewMessage);
    socket.on("messages:expired", onExpired);
    socket.on("message:reaction-update", onReactionUpdate);
    socket.on("message:deleted", onMessageDeleted);
    socket.on("room:meta", onRoomMeta);
    socket.on("room:notice", onRoomNotice);
    socket.on("room:nuked", onRoomNuked);
    socket.on("room:kicked", onRoomKicked);
    socket.on("typing:state", onTypingState);

    return () => {
      socket.off("message:new", onNewMessage);
      socket.off("messages:expired", onExpired);
      socket.off("message:reaction-update", onReactionUpdate);
      socket.off("message:deleted", onMessageDeleted);
      socket.off("room:meta", onRoomMeta);
      socket.off("room:notice", onRoomNotice);
      socket.off("room:nuked", onRoomNuked);
      socket.off("room:kicked", onRoomKicked);
      socket.off("typing:state", onTypingState);
    };
  }, [
    socket,
    decryptServerMessage,
    userId,
    soundEnabled,
    blockedUsers,
    onLeave,
  ]);

  const emitTyping = (typing: boolean) => {
    if (selfTypingRef.current !== typing) {
      selfTypingRef.current = typing;
      socket.emit("typing:update", { isTyping: typing });
    }
  };

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (val.trim().length > 0) {
      emitTyping(true);
      if (selfTypingStopTimerRef.current) {
        clearTimeout(selfTypingStopTimerRef.current);
      }
      selfTypingStopTimerRef.current = setTimeout(() => {
        emitTyping(false);
      }, 2000);
    } else {
      emitTyping(false);
    }
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const cleanText = draft.trim();
    if (!cleanText) return;

    emitTyping(false);
    if (selfTypingStopTimerRef.current) {
      clearTimeout(selfTypingStopTimerRef.current);
    }

    const payload = await encryptPayload(credentials.encryptionKey, {
      type: "text",
      text: cleanText,
      ...(replyTarget ? { replyTo: replyTarget } : {}),
    });

    const ttlToUse =
      selectedTtl === "default" ? roomMeta.defaultTtlSeconds : selectedTtl;

    socket.emit(
      "message:send",
      { payload, ttlSeconds: ttlToUse },
      (res: { ok?: boolean; error?: string }) => {
        if (!res?.ok && res?.error) {
          setNotices((prev) => [
            ...prev,
            {
              id: `err-${Date.now()}`,
              text: res.error || "Failed to send message.",
              createdAt: Date.now(),
              severity: "warning",
            },
          ]);
        }
      }
    );

    setDraft("");
    setReplyTarget(null);
  };

  const toggleBlockUser = (targetId: string) => {
    setBlockedUsers((prev) =>
      prev.includes(targetId)
        ? prev.filter((id) => id !== targetId)
        : [...prev, targetId]
    );
  };

  const updateHostSettings = (patch: {
    isLocked?: boolean;
    zeroTraceMode?: boolean;
    defaultTtlSeconds?: RoomTTLOption;
  }) => {
    if (!hostToken) return;
    socket.emit("room:update-settings", {
      hostToken,
      ...patch,
    });
  };

  // Merge timeline of visible messages and notices chronologically
  const timeline = useMemo(() => {
    const visibleMessages = messages
      .filter((m) => !blockedUsers.includes(m.senderId))
      .map((m) => ({ kind: "message" as const, ts: m.createdAt, item: m }));

    const noticeItems = notices.map((n) => ({
      kind: "notice" as const,
      ts: n.createdAt,
      item: n,
    }));

    return [...visibleMessages, ...noticeItems].sort((a, b) => a.ts - b.ts);
  }, [messages, notices, blockedUsers]);

  const typingNames = Object.values(typingMap);

  const SidebarContent = (
    <div className="flex h-full flex-col bg-[#0a1019] text-slate-200">
      <div className="border-b border-slate-800/80 p-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-emerald-400" />
            <span className="font-semibold text-sm text-white">
              Vault Controls
            </span>
          </div>
          <button
            onClick={() => setMobileSidebarOpen(false)}
            className="lg:hidden rounded-lg p-1 text-slate-400 hover:bg-slate-800"
            aria-label="Close sidebar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="mt-2 flex items-center justify-between rounded-lg bg-[#070b11] px-3 py-2 border border-slate-800/80">
          <span className="text-xs text-slate-400">Your Alias</span>
          <span className="text-xs font-semibold text-emerald-300">{alias}</span>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4 space-y-6">
        {/* Participants */}
        <div>
          <div className="flex items-center justify-between mb-2.5">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              In Vault ({roomMeta.participants.length})
            </h4>
            <button
              onClick={() => setInviteOpen(true)}
              className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:text-emerald-300"
            >
              <UserPlus className="h-3.5 w-3.5" />
              Invite
            </button>
          </div>
          <ul className="space-y-1.5">
            {roomMeta.participants.map((p) => {
              const isSelf = p.id === userId;
              const isBlocked = blockedUsers.includes(p.id);
              return (
                <li
                  key={p.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800/60 bg-[#0d1420]/70 px-3 py-2"
                >
                  <div
                    className={`flex items-center gap-2.5 min-w-0 ${
                      isShieldBlurred ? "blur-sm" : ""
                    }`}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: p.color }}
                    />
                    <span className="truncate text-xs font-medium text-slate-200">
                      {p.alias}
                      {isSelf && (
                        <span className="ml-1.5 text-[10px] text-slate-400">
                          (You)
                        </span>
                      )}
                    </span>
                    {p.isHost && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-400">
                        Host
                      </span>
                    )}
                  </div>

                  {!isSelf && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => toggleBlockUser(p.id)}
                        title={
                          isBlocked ? "Unblock user" : "Block & hide messages"
                        }
                        className={`rounded-lg p-1.5 text-xs transition ${
                          isBlocked
                            ? "bg-rose-500/20 text-rose-300"
                            : "text-slate-400 hover:bg-slate-800 hover:text-rose-300"
                        }`}
                      >
                        <Ban className="h-3.5 w-3.5" />
                      </button>
                      {isHost && (
                        <button
                          onClick={() =>
                            socket.emit("room:kick", {
                              hostToken,
                              targetUserId: p.id,
                            })
                          }
                          title="Remove user from vault"
                          className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300 transition"
                        >
                          <UserX className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>

        {/* Personal Safety Shield */}
        <div className="space-y-2">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
            Personal Privacy Shield
          </h4>

          <button
            onClick={() => setAutoBlurOnSwitch((v) => !v)}
            className="flex w-full items-center justify-between rounded-xl border border-slate-800/80 bg-[#0d1420]/70 px-3 py-2.5 text-left text-xs hover:border-slate-700"
          >
            <div>
              <div className="font-medium text-slate-200">
                Auto-Blur on Tab Switch
              </div>
              <div className="text-[11px] text-slate-500">
                Hides chat if window loses focus
              </div>
            </div>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                autoBlurOnSwitch
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              {autoBlurOnSwitch ? "ON" : "OFF"}
            </span>
          </button>

          <button
            onClick={() => setCopyGuard((v) => !v)}
            className="flex w-full items-center justify-between rounded-xl border border-slate-800/80 bg-[#0d1420]/70 px-3 py-2.5 text-left text-xs hover:border-slate-700"
          >
            <div>
              <div className="font-medium text-slate-200">
                Anti-Copy & Right-Click Lock
              </div>
              <div className="text-[11px] text-slate-500">
                Prevents casual text selection
              </div>
            </div>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                copyGuard
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              {copyGuard ? "ON" : "OFF"}
            </span>
          </button>

          <button
            onClick={() => setSafeFilter((v) => !v)}
            className="flex w-full items-center justify-between rounded-xl border border-slate-800/80 bg-[#0d1420]/70 px-3 py-2.5 text-left text-xs hover:border-slate-700"
          >
            <div>
              <div className="font-medium text-slate-200">
                Safe Language Filter
              </div>
              <div className="text-[11px] text-slate-500">
                Masks abusive words locally
              </div>
            </div>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                safeFilter
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              {safeFilter ? "ON" : "OFF"}
            </span>
          </button>

          <button
            onClick={() => setSoundEnabled((v) => !v)}
            className="flex w-full items-center justify-between rounded-xl border border-slate-800/80 bg-[#0d1420]/70 px-3 py-2.5 text-left text-xs hover:border-slate-700"
          >
            <span className="flex items-center gap-2 font-medium text-slate-200">
              {soundEnabled ? (
                <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <VolumeX className="h-3.5 w-3.5 text-slate-500" />
              )}
              Gentle Sound Chime
            </span>
            <span
              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                soundEnabled
                  ? "bg-emerald-500/20 text-emerald-300"
                  : "bg-slate-800 text-slate-400"
              }`}
            >
              {soundEnabled ? "ON" : "OFF"}
            </span>
          </button>
        </div>

        {/* Host Vault Controls */}
        {isHost && (
          <div className="space-y-2 border-t border-slate-800/80 pt-4">
            <h4 className="text-xs font-semibold uppercase tracking-wider text-emerald-400">
              Host Security Controls
            </h4>

            <button
              onClick={() =>
                updateHostSettings({ isLocked: !roomMeta.isLocked })
              }
              className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-[#0d1420] px-3 py-2.5 text-xs hover:border-slate-700"
            >
              <span className="flex items-center gap-2 font-medium text-slate-200">
                {roomMeta.isLocked ? (
                  <Lock className="h-3.5 w-3.5 text-amber-400" />
                ) : (
                  <Unlock className="h-3.5 w-3.5 text-emerald-400" />
                )}
                {roomMeta.isLocked ? "Vault Locked" : "Lock Vault"}
              </span>
              <span className="text-[11px] text-slate-400">
                {roomMeta.isLocked ? "No new joiners" : "Open"}
              </span>
            </button>

            <button
              onClick={() =>
                updateHostSettings({ zeroTraceMode: !roomMeta.zeroTraceMode })
              }
              className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-[#0d1420] px-3 py-2.5 text-xs hover:border-slate-700"
            >
              <span className="flex items-center gap-2 font-medium text-slate-200">
                <Flame
                  className={`h-3.5 w-3.5 ${
                    roomMeta.zeroTraceMode
                      ? "text-emerald-400"
                      : "text-slate-500"
                  }`}
                />
                Zero-Trace Mode
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                  roomMeta.zeroTraceMode
                    ? "bg-emerald-500/20 text-emerald-300"
                    : "bg-slate-800 text-slate-400"
                }`}
              >
                {roomMeta.zeroTraceMode ? "ON" : "OFF"}
              </span>
            </button>

            <div className="rounded-xl border border-slate-800 bg-[#0d1420] p-2.5">
              <label className="block text-[11px] text-slate-400 mb-1">
                Default Disappear Timer
              </label>
              <select
                value={roomMeta.defaultTtlSeconds}
                onChange={(e) =>
                  updateHostSettings({
                    defaultTtlSeconds: Number(e.target.value) as RoomTTLOption,
                  })
                }
                className="w-full rounded-lg border border-slate-800 bg-[#070b11] px-2 py-1.5 text-xs text-slate-200 focus:outline-none"
              >
                <option value={30}>30 seconds</option>
                <option value={300}>5 minutes</option>
                <option value={3600}>1 hour</option>
                <option value={0}>Off</option>
              </select>
            </div>

            <button
              onClick={() => setNukeOpen(true)}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 py-2.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20 transition"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Wipe All Chat Messages
            </button>
          </div>
        )}
      </div>

      {/* Bottom shortcuts guide + Leave */}
      <div className="border-t border-slate-800/80 p-3 space-y-2">
        <div className="rounded-lg bg-[#070b11] px-3 py-2 text-[11px] text-slate-400 space-y-0.5">
          <div>
            <kbd className="font-mono text-slate-200">Ctrl+Shift+X</kbd> Toggle
            Blur Shield
          </div>
          <div>
            <kbd className="font-mono text-slate-200">Esc × 2</kbd> Instant
            Panic Exit
          </div>
        </div>
        <button
          onClick={() => {
            socket.emit("room:leave");
            onLeave();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900 py-2 text-xs font-medium text-slate-300 hover:bg-slate-800"
        >
          <LogOut className="h-3.5 w-3.5" />
          Leave Vault Safely
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen bg-[#070b11] text-slate-100 overflow-hidden">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-80 shrink-0 border-r border-slate-800/80">
        {SidebarContent}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileSidebarOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/70 backdrop-blur-sm"
            onClick={() => setMobileSidebarOpen(false)}
          />
          <aside className="relative z-50 w-80 max-w-[85vw] h-full border-r border-slate-800">
            {SidebarContent}
          </aside>
        </div>
      )}

      {/* Main Chat Area */}
      <div className="flex flex-1 flex-col min-w-0 relative">
        {/* Top Security Bar */}
        <header className="flex items-center justify-between gap-3 border-b border-slate-800/80 bg-[#0a1019]/90 px-4 py-3 backdrop-blur">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileSidebarOpen(true)}
              className="lg:hidden rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
              aria-label="Open vault controls"
            >
              <Menu className="h-5 w-5" />
            </button>

            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-bold text-white truncate">
                  {roomMeta.roomCode}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 border border-emerald-500/25">
                  <Lock className="h-3 w-3" />
                  E2EE
                </span>
                {roomMeta.zeroTraceMode && (
                  <span className="hidden sm:inline-flex items-center gap-1 rounded-full bg-cyan-500/15 px-2 py-0.5 text-[11px] font-medium text-cyan-300 border border-cyan-500/25">
                    <Flame className="h-3 w-3" />
                    Zero-Trace
                  </span>
                )}
                {roomMeta.isLocked && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300 border border-amber-500/25">
                    Locked
                  </span>
                )}
              </div>
              <button
                onClick={() => setFingerprintOpen(true)}
                className="mt-0.5 inline-flex items-center gap-1.5 text-[11px] text-slate-400 hover:text-emerald-300 transition"
              >
                <Fingerprint className="h-3 w-3 text-emerald-400" />
                <span>Key Match: {credentials.fingerprintEmojis}</span>
                <span className="hidden sm:inline font-mono text-slate-500">
                  ({credentials.fingerprintHex})
                </span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setInviteOpen(true)}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800/70 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
            >
              <UserPlus className="h-3.5 w-3.5 text-emerald-400" />
              Invite
            </button>

            <button
              onClick={() => setManualBlur((v) => !v)}
              title="Toggle Privacy Blur Shield (Ctrl+Shift+X)"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                isShieldBlurred
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                  : "border-slate-700 bg-slate-800/70 text-slate-200 hover:bg-slate-800"
              }`}
            >
              {isShieldBlurred ? (
                <Eye className="h-3.5 w-3.5" />
              ) : (
                <EyeOff className="h-3.5 w-3.5" />
              )}
              <span className="hidden md:inline">
                {isShieldBlurred ? "Unblur" : "Blur Shield"}
              </span>
            </button>

            <button
              onClick={triggerPanicExit}
              title="Panic Exit (or press Esc twice)"
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600/90 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 transition shadow-sm"
            >
              <AlertOctagon className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Panic Exit</span>
            </button>
          </div>
        </header>

        {/* Messages Feed + Optional Blur Curtain */}
        <div
          className={`relative flex-1 overflow-y-auto px-4 py-5 space-y-3 ${
            copyGuard ? "select-none" : ""
          }`}
          onContextMenu={(e) => {
            if (copyGuard) e.preventDefault();
          }}
        >
          {isShieldBlurred && (
            <div className="fixed inset-0 lg:left-80 top-[61px] z-30 flex flex-col items-center justify-center bg-[#070b11]/80 backdrop-blur-xl p-6 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400 mb-3 border border-emerald-500/30">
                <Shield className="h-7 w-7" />
              </div>
              <h3 className="text-lg font-semibold text-white">
                Privacy Blur Shield Active
              </h3>
              <p className="mt-1 max-w-sm text-xs text-slate-400">
                Your conversation is hidden from onlookers and screen capture.
              </p>
              <button
                onClick={() => {
                  setManualBlur(false);
                  setAutoFocusBlur(false);
                }}
                className="mt-4 rounded-xl bg-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 transition"
              >
                Resume Encrypted Chat
              </button>
            </div>
          )}

          <div
            className={`mx-auto max-w-3xl space-y-3 transition duration-200 ${
              isShieldBlurred ? "blur-lg pointer-events-none" : ""
            }`}
          >
            {timeline.map((entry) => {
              if (entry.kind === "notice") {
                const n = entry.item;
                return (
                  <div key={n.id} className="flex justify-center py-1">
                    <div
                      className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] border ${
                        n.severity === "alert"
                          ? "border-rose-500/30 bg-rose-500/10 text-rose-300"
                          : n.severity === "warning"
                          ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
                          : "border-slate-800 bg-[#0d1420] text-slate-400"
                      }`}
                    >
                      <ShieldAlert className="h-3 w-3 shrink-0" />
                      <span>{n.text}</span>
                    </div>
                  </div>
                );
              }

              const msg = entry.item;
              const isMine = msg.senderId === userId;
              const rawText = msg.content?.text || "";
              const { display: filteredText } = filterHarassmentText(
                rawText,
                safeFilter
              );
              const segments = splitTextWithLinks(filteredText);
              const remainingMs =
                msg.expiresAt !== null ? msg.expiresAt - now : null;

              return (
                <div
                  key={msg.id}
                  className={`group flex flex-col ${
                    isMine ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`relative max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-2.5 shadow-sm border ${
                      isMine
                        ? "rounded-br-sm border-emerald-500/25 bg-emerald-950/50 text-slate-100"
                        : "rounded-bl-sm border-slate-800 bg-[#0d1420] text-slate-100"
                    }`}
                  >
                    {/* Header: Alias + Time + Disappear Timer */}
                    <div className="mb-1 flex items-center gap-2 text-[11px]">
                      <span
                        className="h-2 w-2 rounded-full"
                        style={{ backgroundColor: msg.senderColor }}
                      />
                      <span className="font-semibold text-slate-300">
                        {isMine ? "You" : msg.senderAlias}
                      </span>
                      <span className="text-slate-500">
                        {formatTime(msg.createdAt)}
                      </span>
                      {remainingMs !== null && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-900/90 px-1.5 py-0.5 text-[10px] font-mono text-cyan-300 border border-slate-800">
                          <Timer className="h-2.5 w-2.5" />
                          {formatCountdown(remainingMs)}
                        </span>
                      )}
                    </div>

                    {/* Reply Preview */}
                    {msg.content?.replyTo && (
                      <div className="mb-2 rounded-lg border-l-2 border-emerald-400 bg-black/25 px-2.5 py-1.5 text-xs">
                        <div className="font-semibold text-emerald-300 text-[11px]">
                          {msg.content.replyTo.senderAlias}
                        </div>
                        <div className="truncate text-slate-400">
                          {msg.content.replyTo.snippet}
                        </div>
                      </div>
                    )}

                    {/* Message Body */}
                    {msg.decryptionError ? (
                      <p className="text-xs italic text-rose-300">
                        Unable to decrypt message with current passphrase.
                      </p>
                    ) : (
                      <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">
                        {segments.map((seg, idx) =>
                          seg.type === "link" ? (
                            <button
                              key={`${msg.id}-seg-${idx}`}
                              type="button"
                              onClick={() => setPendingExternalUrl(seg.value)}
                              className="inline underline decoration-cyan-400/60 text-cyan-300 hover:text-cyan-200 break-all text-left"
                            >
                              {seg.value}
                            </button>
                          ) : (
                            <span key={`${msg.id}-seg-${idx}`}>
                              {seg.value}
                            </span>
                          )
                        )}
                      </p>
                    )}

                    {/* Reactions */}
                    {Object.keys(msg.reactions).length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {Object.entries(msg.reactions).map(([emoji, users]) => {
                          const reacted = users.includes(userId);
                          return (
                            <button
                              key={emoji}
                              onClick={() =>
                                socket.emit("message:react", {
                                  messageId: msg.id,
                                  emoji,
                                })
                              }
                              className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs border transition ${
                                reacted
                                  ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200"
                                  : "border-slate-700/80 bg-slate-900/70 text-slate-300 hover:border-slate-600"
                              }`}
                            >
                              <span>{emoji}</span>
                              <span className="text-[10px]">
                                {users.length}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {/* Hover Actions */}
                    <div
                      className={`mt-1.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition ${
                        isMine ? "justify-end" : "justify-start"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setReplyTarget({
                            id: msg.id,
                            senderAlias: isMine ? alias : msg.senderAlias,
                            snippet: filteredText.slice(0, 80),
                          })
                        }
                        title="Reply"
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                      >
                        <CornerUpLeft className="h-3.5 w-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setOpenReactionFor((curr) =>
                            curr === msg.id ? null : msg.id
                          )
                        }
                        title="React"
                        className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                      >
                        <Smile className="h-3.5 w-3.5" />
                      </button>

                      {(isMine || isHost) && (
                        <button
                          type="button"
                          onClick={() =>
                            socket.emit("message:delete", {
                              messageId: msg.id,
                              hostToken: hostToken || undefined,
                            })
                          }
                          title="Unsend for everyone"
                          className="rounded-md p-1 text-slate-400 hover:bg-rose-500/20 hover:text-rose-300"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>

                    {openReactionFor === msg.id && (
                      <div className="mt-1.5 inline-flex items-center gap-1 rounded-full border border-slate-700 bg-[#070b11] px-2 py-1 shadow-lg">
                        {QUICK_REACTIONS.map((emoji) => (
                          <button
                            key={emoji}
                            type="button"
                            onClick={() => {
                              socket.emit("message:react", {
                                messageId: msg.id,
                                emoji,
                              });
                              setOpenReactionFor(null);
                            }}
                            className="rounded-full px-1.5 py-0.5 text-sm hover:bg-slate-800 transition"
                          >
                            {emoji}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            <div ref={chatEndRef} />
          </div>
        </div>

        {/* Typing Indicator */}
        <div className="px-4 h-5 max-w-3xl mx-auto w-full flex items-center">
          {typingNames.length > 0 && (
            <span className="text-[11px] text-emerald-400/90 animate-pulse">
              {typingNames.join(", ")}{" "}
              {typingNames.length === 1 ? "is" : "are"} typing securely...
            </span>
          )}
        </div>

        {/* Composer */}
        <footer className="border-t border-slate-800/80 bg-[#0a1019]/95 px-4 py-3">
          <form
            onSubmit={handleSend}
            className="mx-auto max-w-3xl space-y-2"
          >
            {replyTarget && (
              <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs">
                <div className="min-w-0">
                  <span className="font-semibold text-emerald-300">
                    Replying to {replyTarget.senderAlias}:{" "}
                  </span>
                  <span className="truncate text-slate-300">
                    {replyTarget.snippet}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  className="ml-2 text-slate-400 hover:text-slate-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <div className="flex items-end gap-2">
              <div className="flex-1 rounded-2xl border border-slate-800 bg-[#070b11] px-3.5 py-2 focus-within:border-emerald-500/60 transition">
                <textarea
                  rows={1}
                  value={draft}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSend();
                    }
                  }}
                  placeholder="Write an end-to-end encrypted message..."
                  className="w-full resize-none bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none max-h-32"
                />
                <div className="mt-1.5 flex items-center justify-between border-t border-slate-800/70 pt-1.5 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1 text-emerald-400/90">
                    <Lock className="h-3 w-3" />
                    AES-256-GCM
                  </span>

                  <div className="flex items-center gap-1.5">
                    <Timer className="h-3 w-3 text-cyan-400" />
                    <select
                      value={selectedTtl}
                      onChange={(e) => {
                        const v = e.target.value;
                        setSelectedTtl(
                          v === "default"
                            ? "default"
                            : (Number(v) as RoomTTLOption)
                        );
                      }}
                      className="bg-transparent text-slate-300 focus:outline-none cursor-pointer"
                      aria-label="Message self-destruct timer"
                    >
                      <option value="default" className="bg-[#0d1420]">
                        Timer: Default (
                        {roomMeta.defaultTtlSeconds === 0
                          ? "Off"
                          : `${roomMeta.defaultTtlSeconds}s`}
                        )
                      </option>
                      <option value={30} className="bg-[#0d1420]">
                        Disappear in 30s
                      </option>
                      <option value={300} className="bg-[#0d1420]">
                        Disappear in 5m
                      </option>
                      <option value={3600} className="bg-[#0d1420]">
                        Disappear in 1h
                      </option>
                      <option value={0} className="bg-[#0d1420]">
                        Keep until room closes
                      </option>
                    </select>
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={!draft.trim()}
                className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-cyan-500 text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed"
                aria-label="Send encrypted message"
              >
                <Send className="h-5 w-5" />
              </button>
            </div>
          </form>
        </footer>
      </div>

      {/* Safety Modals */}
      <InviteModal
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        roomCode={roomMeta.roomCode}
        passphrase={passphrase}
      />

      <FingerprintModal
        open={fingerprintOpen}
        onClose={() => setFingerprintOpen(false)}
        fingerprintEmojis={credentials.fingerprintEmojis}
        fingerprintHex={credentials.fingerprintHex}
        roomCode={roomMeta.roomCode}
      />

      <LinkGuardModal
        url={pendingExternalUrl}
        onClose={() => setPendingExternalUrl(null)}
      />

      <NukeConfirmModal
        open={nukeOpen}
        onClose={() => setNukeOpen(false)}
        onConfirm={() => {
          if (hostToken) socket.emit("room:nuke", { hostToken });
        }}
      />
    </div>
  );
}
