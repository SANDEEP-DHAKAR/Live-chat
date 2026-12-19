"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import {
  Ban,
  CornerUpLeft,
  Eye,
  EyeOff,
  Lock,
  LogOut,
  Send,
  Settings2,
  Shield,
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

const QUICK_REACTIONS = ["👍", "❤️", "😂", "🙏", "🔥"];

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

  // Clean drawer & modals
  const [drawerOpen, setDrawerOpen] = useState(false);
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
      onLeave(data?.reason || "You were removed from the room.");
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
    <div className="flex h-screen flex-col bg-[#070b11] text-slate-100">
      {/* Clean Top Bar */}
      <header className="border-b border-slate-800/80 bg-[#0d1420]/95 backdrop-blur">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-mono text-sm font-bold text-white truncate">
                  {roomMeta.roomCode}
                </h1>
                {roomMeta.isLocked && (
                  <Lock className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                )}
              </div>
              <p className="flex items-center gap-1.5 text-xs text-slate-400">
                <span className="h-2 w-2 rounded-full bg-emerald-400" />
                <span>{roomMeta.participants.length} online</span>
                <span className="text-slate-600">·</span>
                <span className="text-emerald-400/90">Private</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={() => setInviteOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/25 transition"
            >
              <UserPlus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Invite</span>
            </button>

            <button
              onClick={() => setManualBlur((v) => !v)}
              title="Hide screen (Ctrl+Shift+X)"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                isShieldBlurred
                  ? "border-amber-500/40 bg-amber-500/15 text-amber-300"
                  : "border-slate-700/80 bg-slate-800/70 text-slate-200 hover:bg-slate-800"
              }`}
            >
              {isShieldBlurred ? (
                <Eye className="h-3.5 w-3.5" />
              ) : (
                <EyeOff className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {isShieldBlurred ? "Show" : "Hide"}
              </span>
            </button>

            <button
              onClick={triggerPanicExit}
              title="Quick Exit (press Esc twice)"
              className="rounded-xl bg-rose-600/90 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 transition"
            >
              Exit
            </button>

            <button
              onClick={() => setDrawerOpen(true)}
              title="People & Safety Settings"
              className="rounded-xl border border-slate-700/80 bg-slate-800/70 p-2 text-slate-300 hover:bg-slate-800 hover:text-white transition"
              aria-label="Open people and settings"
            >
              <Settings2 className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Message Feed */}
      <main
        className={`relative flex-1 overflow-y-auto px-4 py-5 ${
          copyGuard ? "select-none" : ""
        }`}
        onContextMenu={(e) => {
          if (copyGuard) e.preventDefault();
        }}
      >
        {isShieldBlurred && (
          <div className="fixed inset-0 top-[61px] z-30 flex flex-col items-center justify-center bg-[#070b11]/85 backdrop-blur-xl p-6 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-emerald-500/15 text-emerald-400 mb-3">
              <Shield className="h-6 w-6" />
            </div>
            <h2 className="text-base font-semibold text-white">
              Chat Hidden for Privacy
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Tap below whenever you&apos;re ready to continue.
            </p>
            <button
              onClick={() => {
                setManualBlur(false);
                setAutoFocusBlur(false);
              }}
              className="mt-4 rounded-xl bg-emerald-500 px-5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 transition"
            >
              Show Chat
            </button>
          </div>
        )}

        <div
          className={`mx-auto max-w-2xl space-y-3 transition ${
            isShieldBlurred ? "blur-lg pointer-events-none" : ""
          }`}
        >
          {timeline.length === 0 && (
            <div className="my-12 rounded-3xl border border-slate-800/80 bg-[#0d1420]/70 p-8 text-center">
              <p className="text-sm font-medium text-slate-200">
                Your private chat room is ready!
              </p>
              <p className="mt-1 text-xs text-slate-400">
                Share the invite link so your friend can join securely.
              </p>
              <button
                onClick={() => setInviteOpen(true)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 transition"
              >
                <UserPlus className="h-3.5 w-3.5" />
                Share Invite Link
              </button>
            </div>
          )}

          {timeline.map((entry) => {
            if (entry.kind === "notice") {
              return (
                <div key={entry.item.id} className="flex justify-center py-1">
                  <span className="rounded-full bg-[#0f1623] border border-slate-800/80 px-3 py-1 text-[11px] text-slate-400">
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

            return (
              <div
                key={msg.id}
                className={`group flex flex-col ${
                  isMine ? "items-end" : "items-start"
                }`}
              >
                <div
                  className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-4 py-2.5 shadow-sm ${
                    isMine
                      ? "rounded-br-sm bg-emerald-600/25 border border-emerald-500/25 text-slate-100"
                      : "rounded-bl-sm bg-[#121a27] border border-slate-800/80 text-slate-100"
                  }`}
                >
                  {!isMine && (
                    <div
                      className="mb-1 text-xs font-semibold"
                      style={{ color: msg.senderColor }}
                    >
                      {msg.senderAlias}
                    </div>
                  )}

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

                  {msg.decryptionError ? (
                    <p className="text-xs italic text-rose-300">
                      Could not unlock message (PIN mismatch).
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
                          <span key={`${msg.id}-seg-${idx}`}>{seg.value}</span>
                        )
                      )}
                    </p>
                  )}

                  <div className="mt-1 flex items-center justify-end gap-2 text-[10px] text-slate-400">
                    {remainingMs !== null && (
                      <span className="inline-flex items-center gap-0.5 text-cyan-300/90 font-mono">
                        <Timer className="h-2.5 w-2.5" />
                        {formatCountdown(remainingMs)}
                      </span>
                    )}
                    <span>{formatTime(msg.createdAt)}</span>
                  </div>

                  {Object.keys(msg.reactions).length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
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
                            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs border ${
                              reacted
                                ? "border-emerald-500/50 bg-emerald-500/20 text-emerald-200"
                                : "border-slate-700 bg-slate-900/70 text-slate-300"
                            }`}
                          >
                            <span>{emoji}</span>
                            <span className="text-[10px]">{users.length}</span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Subtle hover actions */}
                <div className="mt-1 flex items-center gap-1 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition">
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
                    className="rounded-md p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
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
                    className="rounded-md p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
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
                      title="Delete for everyone"
                      className="rounded-md p-1 text-slate-500 hover:bg-rose-500/20 hover:text-rose-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                {openReactionFor === msg.id && (
                  <div className="mt-1 inline-flex items-center gap-1 rounded-full border border-slate-700 bg-[#0d1420] px-2 py-1 shadow-lg">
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
                        className="rounded-full px-1.5 py-0.5 text-sm hover:bg-slate-800"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          <div ref={chatEndRef} />
        </div>
      </main>

      {/* Typing Indicator */}
      <div className="mx-auto w-full max-w-2xl px-4 h-5 flex items-center">
        {typingNames.length > 0 && (
          <span className="text-xs text-emerald-400 animate-pulse">
            {typingNames.join(", ")}{" "}
            {typingNames.length === 1 ? "is" : "are"} typing...
          </span>
        )}
      </div>

      {/* Simple Bottom Message Bar */}
      <footer className="border-t border-slate-800/80 bg-[#0d1420]/95 px-4 py-3">
        <form onSubmit={handleSend} className="mx-auto max-w-2xl space-y-2">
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
                className="ml-2 text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-center gap-2">
            <div className="flex flex-1 items-center gap-2 rounded-2xl border border-slate-800 bg-[#080d14] px-3.5 py-2 focus-within:border-emerald-500/60 transition">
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
                placeholder="Type a message..."
                className="flex-1 resize-none bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none max-h-28"
              />

              <select
                value={selectedTtl}
                onChange={(e) => {
                  const v = e.target.value;
                  setSelectedTtl(
                    v === "default" ? "default" : (Number(v) as RoomTTLOption)
                  );
                }}
                title="Auto-delete timer"
                className="rounded-lg bg-slate-900/90 px-2 py-1 text-[11px] text-slate-300 border border-slate-800 focus:outline-none cursor-pointer"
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
            </div>

            <button
              type="submit"
              disabled={!draft.trim()}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40 disabled:cursor-not-allowed"
              aria-label="Send message"
            >
              <Send className="h-4 w-4" />
            </button>
          </div>
        </form>
      </footer>

      {/* Slide-over People & Safety Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 flex justify-end">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-sm"
            onClick={() => setDrawerOpen(false)}
          />
          <aside className="relative z-50 flex h-full w-80 max-w-[85vw] flex-col border-l border-slate-800 bg-[#0d1420] text-slate-200 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
              <span className="font-semibold text-sm text-white">
                People &amp; Safety
              </span>
              <button
                onClick={() => setDrawerOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {/* People */}
              <div>
                <h3 className="text-xs font-semibold text-slate-400 mb-2.5">
                  People in Chat ({roomMeta.participants.length})
                </h3>
                <ul className="space-y-2">
                  {roomMeta.participants.map((p) => {
                    const isSelf = p.id === userId;
                    const isBlocked = blockedUsers.includes(p.id);
                    return (
                      <li
                        key={p.id}
                        className="flex items-center justify-between rounded-xl border border-slate-800 bg-[#080d14] px-3 py-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className="h-2.5 w-2.5 rounded-full shrink-0"
                            style={{ backgroundColor: p.color }}
                          />
                          <span className="truncate text-xs font-medium text-white">
                            {p.alias}
                            {isSelf ? " (You)" : ""}
                          </span>
                        </div>
                        {!isSelf && (
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() => toggleBlockUser(p.id)}
                              title={isBlocked ? "Unblock" : "Mute / Block"}
                              className={`rounded-lg p-1.5 ${
                                isBlocked
                                  ? "bg-rose-500/20 text-rose-300"
                                  : "text-slate-400 hover:text-rose-300"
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
                                title="Remove from chat"
                                className="rounded-lg p-1.5 text-slate-400 hover:text-rose-300"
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

              {/* Simple Privacy Options */}
              <div className="space-y-2">
                <h3 className="text-xs font-semibold text-slate-400">
                  Privacy &amp; Comfort
                </h3>

                <button
                  onClick={() => setAutoBlurOnSwitch((v) => !v)}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-[#080d14] px-3.5 py-2.5 text-xs"
                >
                  <span>Auto-hide on tab switch</span>
                  <span
                    className={
                      autoBlurOnSwitch ? "text-emerald-400 font-semibold" : "text-slate-500"
                    }
                  >
                    {autoBlurOnSwitch ? "ON" : "OFF"}
                  </span>
                </button>

                <button
                  onClick={() => setSafeFilter((v) => !v)}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-[#080d14] px-3.5 py-2.5 text-xs"
                >
                  <span>Clean language filter</span>
                  <span
                    className={
                      safeFilter ? "text-emerald-400 font-semibold" : "text-slate-500"
                    }
                  >
                    {safeFilter ? "ON" : "OFF"}
                  </span>
                </button>

                <button
                  onClick={() => setCopyGuard((v) => !v)}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-[#080d14] px-3.5 py-2.5 text-xs"
                >
                  <span>Prevent text copying</span>
                  <span
                    className={
                      copyGuard ? "text-emerald-400 font-semibold" : "text-slate-500"
                    }
                  >
                    {copyGuard ? "ON" : "OFF"}
                  </span>
                </button>

                <button
                  onClick={() => setSoundEnabled((v) => !v)}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-[#080d14] px-3.5 py-2.5 text-xs"
                >
                  <span className="flex items-center gap-2">
                    {soundEnabled ? (
                      <Volume2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <VolumeX className="h-3.5 w-3.5 text-slate-500" />
                    )}
                    Message sound
                  </span>
                  <span
                    className={
                      soundEnabled ? "text-emerald-400 font-semibold" : "text-slate-500"
                    }
                  >
                    {soundEnabled ? "ON" : "OFF"}
                  </span>
                </button>

                <button
                  onClick={() => {
                    setDrawerOpen(false);
                    setFingerprintOpen(true);
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-[#080d14] px-3.5 py-2.5 text-xs hover:border-slate-700"
                >
                  <span>Verify chat privacy</span>
                  <span className="text-sm">{credentials.fingerprintEmojis}</span>
                </button>
              </div>

              {/* Host Controls */}
              {isHost && (
                <div className="space-y-2 border-t border-slate-800 pt-4">
                  <h3 className="text-xs font-semibold text-emerald-400">
                    Room Admin
                  </h3>
                  <button
                    onClick={() =>
                      updateHostSettings({ isLocked: !roomMeta.isLocked })
                    }
                    className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-[#080d14] px-3.5 py-2.5 text-xs"
                  >
                    <span className="flex items-center gap-2">
                      {roomMeta.isLocked ? (
                        <Lock className="h-3.5 w-3.5 text-amber-400" />
                      ) : (
                        <Unlock className="h-3.5 w-3.5 text-emerald-400" />
                      )}
                      {roomMeta.isLocked ? "Room Locked" : "Lock Room"}
                    </span>
                    <span className="text-slate-400">
                      {roomMeta.isLocked ? "Locked" : "Open"}
                    </span>
                  </button>

                  <button
                    onClick={() => {
                      setDrawerOpen(false);
                      setNukeOpen(true);
                    }}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 py-2.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Clear All Messages
                  </button>
                </div>
              )}
            </div>

            <div className="border-t border-slate-800 p-4">
              <button
                onClick={() => {
                  socket.emit("room:leave");
                  onLeave();
                }}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/80 py-2.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
              >
                <LogOut className="h-3.5 w-3.5" />
                Leave Chat
              </button>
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
