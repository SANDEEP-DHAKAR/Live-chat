"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import {
  Ban,
  CornerUpLeft,
  Eye,
  EyeOff,
  Heart,
  Info,
  Lock,
  LogOut,
  Shield,
  Smile,
  SquarePen,
  Timer,
  Trash2,
  Unlock,
  UserPlus,
  UserX,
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

const QUICK_REACTIONS = ["❤️", "😂", "😮", "😢", "🙏", "👍"];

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

function TogglePill({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onChange}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
        checked ? "bg-[#0095f6]" : "bg-neutral-700"
      }`}
      aria-pressed={checked}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
          checked ? "translate-x-6" : "translate-x-1"
        }`}
      />
    </button>
  );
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
  const [notices, setNotices] = useState<SecurityEventNotice[]>([]);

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

  // Quiet background safety toggles
  const [manualBlur, setManualBlur] = useState(false);
  const [autoFocusBlur, setAutoFocusBlur] = useState(false);
  const [autoBlurOnSwitch, setAutoBlurOnSwitch] = useState(true);
  const [copyGuard, setCopyGuard] = useState(false);
  const [safeFilter, setSafeFilter] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [blockedUsers, setBlockedUsers] = useState<string[]>([]);

  // Typing indicators
  const [typingMap, setTypingMap] = useState<Record<string, string>>({});
  const typingTimeoutsRef = useRef<
    Record<string, ReturnType<typeof setTimeout>>
  >({});
  const selfTypingRef = useRef(false);
  const selfTypingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );

  // Instagram Details drawer & modals
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [fingerprintOpen, setFingerprintOpen] = useState(false);
  const [nukeOpen, setNukeOpen] = useState(false);
  const [pendingExternalUrl, setPendingExternalUrl] = useState<string | null>(
    null
  );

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

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, notices.length]);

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
      if (e.key === "Escape") {
        const current = Date.now();
        if (current - lastEscRef.current < 900) {
          e.preventDefault();
          triggerPanicExit();
          return;
        }
        lastEscRef.current = current;
      }

      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "x") {
        e.preventDefault();
        setManualBlur((v) => !v);
      }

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
      setNotices((prev) => [...prev.slice(-20), notice]);
    };

    const onRoomNuked = () => {
      setMessages([]);
    };

    const onRoomKicked = (data: { reason?: string }) => {
      onLeave(data?.reason || "You were removed from the chat.");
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

  const sendMessageText = async (textToSend: string) => {
    const cleanText = textToSend.trim();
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
              text: res.error || "Could not send message.",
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

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await sendMessageText(draft);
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

  return (
    <div className="flex h-screen bg-black text-neutral-100 overflow-hidden">
      {/* Left Instagram DM Inbox Sidebar (Desktop) */}
      <aside className="hidden md:flex md:w-80 shrink-0 flex-col border-r border-neutral-800 bg-black">
        {/* Username header */}
        <div className="flex h-16 items-center justify-between px-5 border-b border-neutral-900">
          <div className="flex items-center gap-2 min-w-0">
            <span className="truncate text-base font-bold text-white">
              {alias}
            </span>
            <span className="h-2 w-2 rounded-full bg-emerald-500 shrink-0" />
          </div>
          <button
            onClick={() => setInviteOpen(true)}
            title="Invite someone"
            className="rounded-lg p-1.5 text-neutral-300 hover:bg-neutral-900 hover:text-white transition"
          >
            <SquarePen className="h-5 w-5" />
          </button>
        </div>

        {/* Messages Header */}
        <div className="flex items-center justify-between px-5 pt-4 pb-2">
          <span className="text-sm font-bold text-white">Messages</span>
          <span className="text-xs text-neutral-400">
            {roomMeta.participants.length} active
          </span>
        </div>

        {/* Active Chat Thread Tile */}
        <div className="px-2">
          <div className="flex items-center gap-3 rounded-xl bg-[#1a1a1a] px-3 py-2.5">
            <div className="h-12 w-12 shrink-0 rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px]">
              <div className="flex h-full w-full items-center justify-center rounded-full bg-black text-sm font-bold text-white">
                {roomMeta.roomCode.slice(0, 2)}
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between">
                <span className="truncate text-sm font-semibold text-white">
                  {roomMeta.roomCode}
                </span>
                <Lock className="h-3 w-3 text-neutral-400 shrink-0" />
              </div>
              <p className="truncate text-xs text-neutral-400">
                Active now · Private
              </p>
            </div>
          </div>
        </div>

        {/* Active People List */}
        <div className="px-5 pt-5 pb-2">
          <span className="text-xs font-semibold text-neutral-400">
            Active in Chat
          </span>
        </div>
        <div className="flex-1 overflow-y-auto px-2 space-y-0.5">
          {roomMeta.participants.map((p) => {
            const isSelf = p.id === userId;
            const isBlocked = blockedUsers.includes(p.id);
            return (
              <div
                key={p.id}
                className="flex items-center justify-between rounded-xl px-3 py-2 hover:bg-neutral-900/80 transition"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="relative">
                    <div
                      className="flex h-10 w-10 items-center justify-center rounded-full text-xs font-bold text-white"
                      style={{ backgroundColor: p.color }}
                    >
                      {p.alias.slice(0, 2).toUpperCase()}
                    </div>
                    <span className="absolute bottom-0 right-0 h-2.5 w-2.5 rounded-full border-2 border-black bg-emerald-500" />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-sm font-medium text-white">
                      {p.alias}
                      {isSelf ? " (You)" : ""}
                    </div>
                    <div className="text-[11px] text-neutral-400">
                      {p.isHost ? "Admin · Active now" : "Active now"}
                    </div>
                  </div>
                </div>

                {!isSelf && (
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => toggleBlockUser(p.id)}
                      title={isBlocked ? "Unblock" : "Mute"}
                      className={`rounded-lg p-1.5 ${
                        isBlocked
                          ? "text-rose-400"
                          : "text-neutral-500 hover:text-neutral-200"
                      }`}
                    >
                      <Ban className="h-4 w-4" />
                    </button>
                    {isHost && (
                      <button
                        onClick={() =>
                          socket.emit("room:kick", {
                            hostToken,
                            targetUserId: p.id,
                          })
                        }
                        title="Remove"
                        className="rounded-lg p-1.5 text-neutral-500 hover:text-rose-400"
                      >
                        <UserX className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Bottom quick actions */}
        <div className="border-t border-neutral-900 p-3 flex items-center justify-between gap-2">
          <button
            onClick={() => setManualBlur((v) => !v)}
            className="flex-1 rounded-xl bg-neutral-900 py-2 text-xs font-semibold text-neutral-200 hover:bg-neutral-800 transition"
          >
            {isShieldBlurred ? "Show Chat" : "Hide Chat"}
          </button>
          <button
            onClick={triggerPanicExit}
            className="flex-1 rounded-xl bg-rose-600/90 py-2 text-xs font-semibold text-white hover:bg-rose-500 transition"
          >
            Quick Exit
          </button>
        </div>
      </aside>

      {/* Main Conversation Column (Instagram DM Thread) */}
      <div className="flex flex-1 flex-col min-w-0 bg-black relative">
        {/* Top Instagram DM Header */}
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-neutral-800 px-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 shrink-0 rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px]">
              <div className="flex h-full w-full items-center justify-center rounded-full bg-black text-xs font-bold text-white">
                {roomMeta.roomCode.slice(0, 2)}
              </div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-semibold text-white">
                  {roomMeta.roomCode}
                </span>
                {roomMeta.isLocked && (
                  <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                )}
              </div>
              <p className="text-xs text-neutral-400">
                Active now · {roomMeta.participants.length} online
              </p>
            </div>
          </div>

          {/* Instagram DM top-right icons */}
          <div className="flex items-center gap-1 sm:gap-2">
            <button
              onClick={() => setInviteOpen(true)}
              title="Invite"
              className="rounded-full p-2 text-neutral-200 hover:bg-neutral-900 transition"
            >
              <UserPlus className="h-5 w-5" />
            </button>

            <button
              onClick={() => setManualBlur((v) => !v)}
              title="Hide screen (Ctrl+Shift+X)"
              className={`rounded-full p-2 transition ${
                isShieldBlurred
                  ? "bg-amber-500/20 text-amber-300"
                  : "text-neutral-200 hover:bg-neutral-900"
              }`}
            >
              {isShieldBlurred ? (
                <Eye className="h-5 w-5" />
              ) : (
                <EyeOff className="h-5 w-5" />
              )}
            </button>

            <button
              onClick={triggerPanicExit}
              title="Quick Exit (Esc × 2)"
              className="md:hidden rounded-full bg-rose-600/90 px-2.5 py-1 text-xs font-semibold text-white"
            >
              Exit
            </button>

            <button
              onClick={() => setDetailsOpen(true)}
              title="Chat details & safety"
              className="rounded-full p-2 text-neutral-200 hover:bg-neutral-900 transition"
              aria-label="Details"
            >
              <Info className="h-5 w-5" />
            </button>
          </div>
        </header>

        {/* Chat Thread */}
        <main
          className={`relative flex-1 overflow-y-auto px-4 py-4 ${
            copyGuard ? "select-none" : ""
          }`}
          onContextMenu={(e) => {
            if (copyGuard) e.preventDefault();
          }}
        >
          {isShieldBlurred && (
            <div className="fixed inset-0 md:left-80 top-16 z-30 flex flex-col items-center justify-center bg-black/85 backdrop-blur-xl p-6 text-center">
              <div className="flex h-14 w-14 items-center justify-center rounded-full bg-neutral-900 border border-neutral-800 text-white mb-3">
                <Shield className="h-6 w-6" />
              </div>
              <h2 className="text-base font-semibold text-white">
                Chat Hidden
              </h2>
              <p className="mt-1 text-xs text-neutral-400">
                Tap below when you want to view messages again.
              </p>
              <button
                onClick={() => {
                  setManualBlur(false);
                  setAutoFocusBlur(false);
                }}
                className="mt-4 rounded-lg bg-[#0095f6] px-5 py-2 text-xs font-semibold text-white hover:bg-[#1877f2]"
              >
                View Chat
              </button>
            </div>
          )}

          <div
            className={`mx-auto max-w-3xl space-y-2 ${
              isShieldBlurred ? "blur-lg pointer-events-none" : ""
            }`}
          >
            {/* Instagram DM Intro Card at top of thread */}
            <div className="flex flex-col items-center py-8 text-center">
              <div className="h-20 w-20 rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[3px] mb-3">
                <div className="flex h-full w-full items-center justify-center rounded-full bg-black text-xl font-bold text-white">
                  {roomMeta.roomCode.slice(0, 2)}
                </div>
              </div>
              <h2 className="text-base font-bold text-white">
                {roomMeta.roomCode}
              </h2>
              <p className="mt-0.5 text-xs text-neutral-400">
                Private end-to-end encrypted chat · Kavach
              </p>
              <button
                onClick={() => setInviteOpen(true)}
                className="mt-3 rounded-lg bg-[#262626] px-4 py-1.5 text-xs font-semibold text-white hover:bg-neutral-700 transition"
              >
                Invite Friends
              </button>
            </div>

            {timeline.map((entry) => {
              if (entry.kind === "notice") {
                return (
                  <div key={entry.item.id} className="flex justify-center py-2">
                    <span className="text-[11px] text-neutral-500">
                      {entry.item.text}
                    </span>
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
              const hasReactions = Object.keys(msg.reactions).length > 0;

              return (
                <div
                  key={msg.id}
                  className={`group flex flex-col ${
                    isMine ? "items-end" : "items-start"
                  } ${hasReactions ? "mb-3" : ""}`}
                >
                  {msg.content?.replyTo && (
                    <div
                      className={`mb-1 max-w-[70%] text-[11px] text-neutral-400 ${
                        isMine ? "text-right mr-2" : "ml-10"
                      }`}
                    >
                      <div className="mb-0.5">
                        Replied to {msg.content.replyTo.senderAlias}
                      </div>
                      <div className="inline-block rounded-2xl bg-[#1a1a1a] px-3 py-1.5 text-neutral-300 truncate max-w-full">
                        {msg.content.replyTo.snippet}
                      </div>
                    </div>
                  )}

                  <div
                    className={`flex items-end gap-2 max-w-[82%] sm:max-w-[68%] ${
                      isMine ? "flex-row-reverse" : "flex-row"
                    }`}
                  >
                    {!isMine && (
                      <div
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white mb-0.5"
                        style={{ backgroundColor: msg.senderColor }}
                        title={msg.senderAlias}
                      >
                        {msg.senderAlias.slice(0, 2).toUpperCase()}
                      </div>
                    )}

                    <div className="relative">
                      {!isMine && (
                        <div className="ml-2 mb-0.5 text-[11px] text-neutral-400">
                          {msg.senderAlias}
                        </div>
                      )}

                      {/* Instagram Bubble */}
                      <div
                        onDoubleClick={() =>
                          socket.emit("message:react", {
                            messageId: msg.id,
                            emoji: "❤️",
                          })
                        }
                        title="Double-click to heart"
                        className={`rounded-3xl px-4 py-2.5 text-sm leading-relaxed select-text cursor-pointer ${
                          isMine
                            ? "bg-[#3797f0] text-white"
                            : "bg-[#262626] text-neutral-100"
                        }`}
                      >
                        {msg.decryptionError ? (
                          <span className="text-xs italic opacity-80">
                            Unable to unlock message
                          </span>
                        ) : (
                          <p className="whitespace-pre-wrap break-words">
                            {segments.map((seg, idx) =>
                              seg.type === "link" ? (
                                <button
                                  key={`${msg.id}-seg-${idx}`}
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setPendingExternalUrl(seg.value);
                                  }}
                                  className="inline underline break-all text-left font-medium"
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
                      </div>

                      {/* Overlapping Instagram Reaction Pill */}
                      {hasReactions && (
                        <div
                          className={`absolute -bottom-3 flex items-center gap-1 rounded-full border-2 border-black bg-[#262626] px-2 py-0.5 text-xs shadow ${
                            isMine ? "right-2" : "left-2"
                          }`}
                        >
                          {Object.entries(msg.reactions).map(([emoji, users]) => (
                            <button
                              key={emoji}
                              onClick={() =>
                                socket.emit("message:react", {
                                  messageId: msg.id,
                                  emoji,
                                })
                              }
                              className="inline-flex items-center gap-0.5"
                            >
                              <span>{emoji}</span>
                              {users.length > 1 && (
                                <span className="text-[10px] text-neutral-300">
                                  {users.length}
                                </span>
                              )}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {/* Instagram-style Hover Action Icons beside bubble */}
                    <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition pb-1">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenReactionFor((curr) =>
                            curr === msg.id ? null : msg.id
                          )
                        }
                        title="React"
                        className="rounded-full p-1 text-neutral-500 hover:bg-neutral-900 hover:text-neutral-200"
                      >
                        <Smile className="h-3.5 w-3.5" />
                      </button>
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
                        className="rounded-full p-1 text-neutral-500 hover:bg-neutral-900 hover:text-neutral-200"
                      >
                        <CornerUpLeft className="h-3.5 w-3.5" />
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
                          title="Unsend"
                          className="rounded-full p-1 text-neutral-500 hover:bg-neutral-900 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Subtle Time + Countdown */}
                  <div
                    className={`mt-1 flex items-center gap-2 text-[10px] text-neutral-500 ${
                      isMine ? "mr-1" : "ml-9"
                    } ${hasReactions ? "mt-2.5" : ""}`}
                  >
                    <span>{formatTime(msg.createdAt)}</span>
                    {remainingMs !== null && (
                      <span className="inline-flex items-center gap-0.5 text-neutral-400">
                        <Timer className="h-2.5 w-2.5" />
                        {formatCountdown(remainingMs)}
                      </span>
                    )}
                  </div>

                  {openReactionFor === msg.id && (
                    <div className="mt-1 inline-flex items-center gap-1 rounded-full border border-neutral-800 bg-[#262626] px-2.5 py-1 shadow-xl">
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
                          className="rounded-full px-1 py-0.5 text-base hover:scale-125 transition"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {/* Instagram 3-dot Typing Indicator Bubble */}
            {typingNames.length > 0 && (
              <div className="flex items-center gap-2 pt-1">
                <div className="rounded-3xl bg-[#262626] px-4 py-2.5 text-xs text-neutral-300 flex items-center gap-1.5">
                  <span className="h-1.5 w-1.5 rounded-full bg-neutral-400 animate-bounce" />
                  <span className="h-1.5 w-1.5 rounded-full bg-neutral-400 animate-bounce [animation-delay:150ms]" />
                  <span className="h-1.5 w-1.5 rounded-full bg-neutral-400 animate-bounce [animation-delay:300ms]" />
                  <span className="ml-1 text-[11px] text-neutral-400">
                    {typingNames.join(", ")}
                  </span>
                </div>
              </div>
            )}

            <div ref={chatEndRef} />
          </div>
        </main>

        {/* Instagram DM Pill Composer */}
        <footer className="px-4 py-3 bg-black">
          <form onSubmit={handleSend} className="mx-auto max-w-3xl space-y-2">
            {replyTarget && (
              <div className="flex items-center justify-between border-t border-neutral-800 pt-2 px-2 text-xs">
                <div className="min-w-0">
                  <span className="text-neutral-400">Replying to </span>
                  <span className="font-semibold text-white">
                    {replyTarget.senderAlias}
                  </span>
                  <p className="truncate text-neutral-400">
                    {replyTarget.snippet}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  className="ml-2 text-neutral-400 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            <div className="flex items-center gap-2 rounded-full border border-neutral-700/90 bg-black px-3.5 py-2 focus-within:border-neutral-500 transition">
              <select
                value={selectedTtl}
                onChange={(e) => {
                  const v = e.target.value;
                  setSelectedTtl(
                    v === "default" ? "default" : (Number(v) as RoomTTLOption)
                  );
                }}
                title="Auto-delete timer"
                className="rounded-full bg-[#262626] px-2.5 py-1 text-[11px] font-medium text-neutral-200 focus:outline-none cursor-pointer"
              >
                <option value="default">
                  ⏱{" "}
                  {roomMeta.defaultTtlSeconds === 0
                    ? "Off"
                    : roomMeta.defaultTtlSeconds < 60
                    ? `${roomMeta.defaultTtlSeconds}s`
                    : `${Math.round(roomMeta.defaultTtlSeconds / 60)}m`}
                </option>
                <option value={30}>30s</option>
                <option value={300}>5m</option>
                <option value={3600}>1h</option>
                <option value={0}>Off</option>
              </select>

              <input
                type="text"
                value={draft}
                onChange={(e) => handleDraftChange(e.target.value)}
                placeholder="Message..."
                className="flex-1 bg-transparent text-sm text-white placeholder:text-neutral-500 focus:outline-none"
              />

              {draft.trim() ? (
                <button
                  type="submit"
                  className="px-2 text-sm font-semibold text-[#0095f6] hover:text-white transition"
                >
                  Send
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void sendMessageText("❤️")}
                  title="Send heart"
                  className="p-1 text-neutral-200 hover:text-rose-500 transition"
                >
                  <Heart className="h-5 w-5" />
                </button>
              )}
            </div>
          </form>
        </footer>
      </div>

      {/* Instagram DM "Details" Right Drawer */}
      {detailsOpen && (
        <div className="fixed inset-0 z-40 flex justify-end">
          <div
            className="fixed inset-0 bg-black/65"
            onClick={() => setDetailsOpen(false)}
          />
          <aside className="relative z-50 flex h-full w-80 max-w-[85vw] flex-col border-l border-neutral-800 bg-black text-neutral-100">
            <div className="flex h-16 items-center justify-between border-b border-neutral-800 px-5">
              <span className="text-base font-bold text-white">Details</span>
              <button
                onClick={() => setDetailsOpen(false)}
                className="text-neutral-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-neutral-900">
              {/* Privacy Switches */}
              <div className="p-5 space-y-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">
                      Auto-hide chat
                    </div>
                    <div className="text-xs text-neutral-400">
                      Blur when switching tabs
                    </div>
                  </div>
                  <TogglePill
                    checked={autoBlurOnSwitch}
                    onChange={() => setAutoBlurOnSwitch((v) => !v)}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">
                      Clean language
                    </div>
                    <div className="text-xs text-neutral-400">
                      Mask offensive words
                    </div>
                  </div>
                  <TogglePill
                    checked={safeFilter}
                    onChange={() => setSafeFilter((v) => !v)}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">
                      Copy protection
                    </div>
                    <div className="text-xs text-neutral-400">
                      Block selecting messages
                    </div>
                  </div>
                  <TogglePill
                    checked={copyGuard}
                    onChange={() => setCopyGuard((v) => !v)}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">
                      Message sounds
                    </div>
                    <div className="text-xs text-neutral-400">
                      Play chime on new message
                    </div>
                  </div>
                  <TogglePill
                    checked={soundEnabled}
                    onChange={() => setSoundEnabled((v) => !v)}
                  />
                </div>

                <button
                  onClick={() => {
                    setDetailsOpen(false);
                    setFingerprintOpen(true);
                  }}
                  className="flex w-full items-center justify-between pt-1 text-left text-sm text-[#0095f6] hover:underline"
                >
                  <span>Verify encryption</span>
                  <span className="text-base">
                    {credentials.fingerprintEmojis}
                  </span>
                </button>
              </div>

              {/* Members */}
              <div className="p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-sm font-bold text-white">Members</span>
                  <button
                    onClick={() => {
                      setDetailsOpen(false);
                      setInviteOpen(true);
                    }}
                    className="text-xs font-semibold text-[#0095f6]"
                  >
                    Add people
                  </button>
                </div>

                <div className="space-y-2.5">
                  {roomMeta.participants.map((p) => {
                    const isSelf = p.id === userId;
                    const isBlocked = blockedUsers.includes(p.id);
                    return (
                      <div
                        key={p.id}
                        className="flex items-center justify-between"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div
                            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                            style={{ backgroundColor: p.color }}
                          >
                            {p.alias.slice(0, 2).toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <div className="truncate text-sm font-medium text-white">
                              {p.alias}
                              {isSelf ? " (You)" : ""}
                            </div>
                            <div className="text-[11px] text-neutral-400">
                              {p.isHost ? "Admin" : "Member"}
                            </div>
                          </div>
                        </div>

                        {!isSelf && (
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => toggleBlockUser(p.id)}
                              className={`rounded-lg px-2 py-1 text-xs font-medium ${
                                isBlocked
                                  ? "bg-rose-500/20 text-rose-400"
                                  : "bg-[#262626] text-neutral-200 hover:bg-neutral-700"
                              }`}
                            >
                              {isBlocked ? "Unmute" : "Mute"}
                            </button>
                            {isHost && (
                              <button
                                onClick={() =>
                                  socket.emit("room:kick", {
                                    hostToken,
                                    targetUserId: p.id,
                                  })
                                }
                                title="Remove"
                                className="rounded-lg p-1.5 text-neutral-400 hover:text-rose-400"
                              >
                                <UserX className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Admin / Actions */}
              <div className="p-5 space-y-3 text-sm">
                {isHost && (
                  <>
                    <button
                      onClick={() =>
                        updateHostSettings({ isLocked: !roomMeta.isLocked })
                      }
                      className="flex w-full items-center gap-2.5 text-left text-white hover:opacity-80"
                    >
                      {roomMeta.isLocked ? (
                        <Lock className="h-4 w-4 text-amber-400" />
                      ) : (
                        <Unlock className="h-4 w-4 text-neutral-300" />
                      )}
                      <span>
                        {roomMeta.isLocked ? "Unlock Room" : "Lock Room"}
                      </span>
                    </button>

                    <button
                      onClick={() => {
                        setDetailsOpen(false);
                        setNukeOpen(true);
                      }}
                      className="flex w-full items-center gap-2.5 text-left font-medium text-rose-500 hover:opacity-80"
                    >
                      <Trash2 className="h-4 w-4" />
                      <span>Clear All Messages</span>
                    </button>
                  </>
                )}

                <button
                  onClick={() => {
                    socket.emit("room:leave");
                    onLeave();
                  }}
                  className="flex w-full items-center gap-2.5 text-left font-semibold text-rose-500 hover:opacity-80"
                >
                  <LogOut className="h-4 w-4" />
                  <span>Leave Chat</span>
                </button>
              </div>
            </div>
          </aside>
        </div>
      )}

      {/* Modals */}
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
