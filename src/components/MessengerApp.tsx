"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import {
  ArrowLeft,
  Ban,
  Check,
  CornerUpLeft,
  Download,
  Eye,
  EyeOff,
  Flame,
  Heart,
  Image as ImageIcon,
  Info,
  Link2,
  Lock,
  LogOut,
  Mic,
  Pause,
  Pencil,
  Phone,
  Play,
  Search,
  Shield,
  ShieldAlert,
  Shuffle,
  SkipForward,
  Smile,
  Sparkles,
  Square,
  Timer,
  Trash2,
  UserCog,
  Users,
  Video,
  X,
} from "lucide-react";
import { blobToDataUrl, uploadMediaFile } from "@/lib/media";
import {
  filterHarassmentText,
  playGentleChime,
  splitTextWithLinks,
} from "@/lib/safety";
import type {
  ActiveCallSession,
  CallType,
  ChatMessage,
  ChatScopeType,
  DmThreadSummary,
  LoungeRoomInfo,
  MatchSessionInfo,
  PublicUser,
  ReplyPreview,
  SecurityNotice,
} from "@/lib/types";
import { CallOverlay } from "./CallOverlay";
import {
  EditProfileModal,
  LinkGuardModal,
  MediaLightboxModal,
  PinLockOverlay,
  PinSetupModal,
  ReportModal,
  ShareLinkModal,
  ViewOnceModal,
} from "./SafetyModals";

const QUICK_REACTIONS = ["❤️", "😂", "😮", "😢", "🙏", "👍"];
const WAVE_BARS = [35, 65, 90, 45, 80, 55, 95, 60, 40, 85, 70, 50, 90, 45, 65, 35];

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatAudioSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function formatCountdown(msRemaining: number): string {
  const totalSec = Math.max(0, Math.ceil(msRemaining / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  if (min < 60) return `${min}m ${sec.toString().padStart(2, "0")}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h ${min % 60}m`;
}

function VoiceMessagePlayer({
  src,
  isMine,
}: {
  src: string;
  isMine: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [duration, setDuration] = useState(0);

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el) return;
    if (playing) {
      el.pause();
      setPlaying(false);
    } else {
      void el.play();
      setPlaying(true);
    }
  };

  return (
    <div
      className={`flex items-center gap-3 rounded-[22px] px-3.5 py-2.5 min-w-[210px] sm:min-w-[240px] ${
        isMine
          ? "bg-gradient-to-br from-[#3b9eff] via-[#2b7fff] to-[#5b5ce6] text-white shadow-[0_6px_24px_rgba(43,127,255,0.22)]"
          : "bg-[#16161c] border border-white/[0.08] text-zinc-100"
      }`}
    >
      <audio
        ref={audioRef}
        src={src}
        onLoadedMetadata={(e) => setDuration(e.currentTarget.duration)}
        onTimeUpdate={(e) => {
          const d = e.currentTarget.duration;
          if (d > 0) setProgress((e.currentTarget.currentTime / d) * 100);
        }}
        onEnded={() => {
          setPlaying(false);
          setProgress(0);
        }}
      />
      <button
        type="button"
        onClick={togglePlay}
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ${
          isMine
            ? "bg-white/20 hover:bg-white/30 text-white"
            : "bg-white/10 hover:bg-white/20 text-white"
        }`}
        aria-label={playing ? "Pause voice note" : "Play voice note"}
      >
        {playing ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
      </button>

      <div className="flex flex-1 items-center gap-[3px] h-7">
        {WAVE_BARS.map((height, idx) => {
          const active = (idx / WAVE_BARS.length) * 100 <= progress;
          return (
            <span
              key={idx}
              className={`w-[3px] rounded-full transition-colors ${
                active
                  ? "bg-white"
                  : isMine
                  ? "bg-white/40"
                  : "bg-zinc-600"
              }`}
              style={{ height: `${Math.max(22, height)}%` }}
            />
          );
        })}
      </div>

      <span className="text-[11px] font-mono opacity-85 shrink-0">
        {formatAudioSeconds(duration)}
      </span>
    </div>
  );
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
        checked ? "bg-[#0095f6]" : "bg-zinc-700"
      }`}
      aria-pressed={checked}
    >
      <span
        className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
          checked ? "translate-x-6" : "translate-x-1"
        }`}
      />
    </button>
  );
}

interface MessengerAppProps {
  socket: Socket;
  authToken: string;
  currentUser: PublicUser;
  initialDmUsername?: string | null;
  onUpdateUser: (user: PublicUser) => void;
  onLogout: () => void;
}

type LeftTab = "chats" | "requests" | "lounge" | "match";

export function MessengerApp({
  socket,
  authToken,
  currentUser,
  initialDmUsername,
  onUpdateUser,
  onLogout,
}: MessengerAppProps) {
  const [leftTab, setLeftTab] = useState<LeftTab>("chats");
  const [threads, setThreads] = useState<DmThreadSummary[]>([]);
  const [loungeRooms, setLoungeRooms] = useState<LoungeRoomInfo[]>([]);

  const [activeScope, setActiveScope] = useState<{
    type: ChatScopeType;
    id: string;
  } | null>(null);
  const [activeDm, setActiveDm] = useState<DmThreadSummary | null>(null);
  const [activeLounge, setActiveLounge] = useState<LoungeRoomInfo | null>(null);
  const [activeMatch, setActiveMatch] = useState<MatchSessionInfo | null>(null);
  const [matchStatus, setMatchStatus] = useState<
    "idle" | "waiting" | "matched"
  >("idle");
  const [matchEndedReason, setMatchEndedReason] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<PublicUser[]>([]);

  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [notices, setNotices] = useState<SecurityNotice[]>([]);
  const [draft, setDraft] = useState("");
  const [selectedTtl, setSelectedTtl] = useState<number>(0);
  const [replyTarget, setReplyTarget] = useState<ReplyPreview | null>(null);
  const [editingMsg, setEditingMsg] = useState<{
    id: string;
    text: string;
  } | null>(null);
  const [openReactionFor, setOpenReactionFor] = useState<string | null>(null);

  const [viewOnceNextPhoto, setViewOnceNextPhoto] = useState(false);
  const [isUploadingMedia, setIsUploadingMedia] = useState(false);
  const [revealedImages, setRevealedImages] = useState<Record<string, boolean>>(
    {}
  );
  const [brokenMedia, setBrokenMedia] = useState<Record<string, boolean>>({});
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [viewOnceMedia, setViewOnceMedia] = useState<{
    kind: "image" | "video";
    url: string;
  } | null>(null);
  const [activeCall, setActiveCall] = useState<ActiveCallSession | null>(null);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [typingUsers, setTypingUsers] = useState<Record<string, string>>({});
  const typingTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>(
    {}
  );
  const selfTypingRef = useRef(false);
  const selfTypingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [manualBlur, setManualBlur] = useState(false);
  const [autoFocusBlur, setAutoFocusBlur] = useState(false);
  const [autoBlurOnSwitch, setAutoBlurOnSwitch] = useState(true);
  const [safeFilter, setSafeFilter] = useState(true);
  const [safeImageBlur, setSafeImageBlur] = useState(true);
  const [copyGuard, setCopyGuard] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [browserNotifs, setBrowserNotifs] = useState(false);
  const [appPin, setAppPin] = useState<string | null>(null);
  const [isPinLocked, setIsPinLocked] = useState(false);

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [shareLinkOpen, setShareLinkOpen] = useState(false);
  const [pinSetupOpen, setPinSetupOpen] = useState(false);
  const [reportTarget, setReportTarget] = useState<{
    id: string;
    username: string;
  } | null>(null);
  const [pendingExternalUrl, setPendingExternalUrl] = useState<string | null>(
    null
  );

  const [bgUnreadCount, setBgUnreadCount] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const lastEscRef = useRef<number>(0);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const activeScopeRef = useRef(activeScope);
  activeScopeRef.current = activeScope;

  const isShieldBlurred = manualBlur || autoFocusBlur;

  const refreshThreads = useCallback(() => {
    socket.emit(
      "dm:list",
      {},
      (res: { ok?: boolean; threads?: DmThreadSummary[] }) => {
        if (res?.ok && res.threads) {
          setThreads(res.threads);
        }
      }
    );
  }, [socket]);

  const refreshLounges = useCallback(() => {
    socket.emit(
      "lounge:list",
      {},
      (res: { ok?: boolean; rooms?: LoungeRoomInfo[] }) => {
        if (res?.ok && res.rooms) {
          setLoungeRooms(res.rooms);
        }
      }
    );
  }, [socket]);

  const openDmWithUser = useCallback(
    (target: { targetUserId?: string; targetUsername?: string }) => {
      socket.emit(
        "dm:open-with-user",
        target,
        (res: {
          ok?: boolean;
          thread?: DmThreadSummary;
          messages?: ChatMessage[];
        }) => {
          if (res?.ok && res.thread) {
            if (activeScopeRef.current?.type === "lounge") {
              socket.emit("lounge:leave", {
                roomId: activeScopeRef.current.id,
              });
            }
            setActiveLounge(null);
            setActiveMatch(null);
            setActiveDm(res.thread);
            setActiveScope({ type: "dm", id: res.thread.threadId });
            setMessages(res.messages || []);
            setNotices([]);
            setTypingUsers({});
            setReplyTarget(null);
            setEditingMsg(null);
            refreshThreads();
          }
        }
      );
    },
    [socket, refreshThreads]
  );

  const openLoungeRoom = useCallback(
    (room: LoungeRoomInfo) => {
      socket.emit(
        "lounge:join",
        { roomId: room.id },
        (res: { ok?: boolean; messages?: ChatMessage[] }) => {
          if (res?.ok) {
            setActiveDm(null);
            setActiveMatch(null);
            setActiveLounge(room);
            setActiveScope({ type: "lounge", id: room.id });
            setMessages(res.messages || []);
            setNotices([
              {
                id: `lounge-intro-${room.id}`,
                text: `Joined ${room.name} · Respectful & safe conversations`,
                createdAt: Date.now(),
                severity: "info",
              },
            ]);
            setTypingUsers({});
            setReplyTarget(null);
            setEditingMsg(null);
          }
        }
      );
    },
    [socket]
  );

  useEffect(() => {
    try {
      const savedPin = localStorage.getItem(`kavach_pin_${currentUser.id}`);
      if (savedPin && /^\d{4}$/.test(savedPin)) {
        setAppPin(savedPin);
      }
    } catch {
      // Ignore storage errors
    }
  }, [currentUser.id]);

  useEffect(() => {
    refreshThreads();
    refreshLounges();
    if (
      initialDmUsername &&
      initialDmUsername.toLowerCase() !== currentUser.username.toLowerCase()
    ) {
      openDmWithUser({ targetUsername: initialDmUsername });
    }
  }, [
    refreshThreads,
    refreshLounges,
    initialDmUsername,
    currentUser.username,
    openDmWithUser,
  ]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (!q) {
      setSearchResults([]);
      return;
    }
    const t = setTimeout(() => {
      socket.emit(
        "users:search",
        { query: q },
        (res: { ok?: boolean; users?: PublicUser[] }) => {
          if (res?.ok && res.users) {
            setSearchResults(res.users);
          }
        }
      );
    }, 180);
    return () => clearTimeout(t);
  }, [searchQuery, socket]);

  const triggerPanicExit = useCallback(() => {
    try {
      setMessages([]);
      setDraft("");
      socket.disconnect();
    } catch {
      // Ignore cleanup errors
    }
    window.location.replace("https://www.wikipedia.org");
  }, [socket]);

  useEffect(() => {
    const id = setInterval(() => {
      const t = Date.now();
      setNow(t);
      setMessages((prev) =>
        prev.filter((m) => m.expiresAt === null || m.expiresAt > t)
      );
    }, 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length, notices.length]);

  useEffect(() => {
    const onVis = () => {
      if (document.hidden) {
        if (autoBlurOnSwitch) setAutoFocusBlur(true);
      } else {
        setBgUnreadCount(0);
        document.title = "Kavach — Safe Live Chat";
      }
    };
    const onBlur = () => {
      if (autoBlurOnSwitch) setAutoFocusBlur(true);
    };
    const onFocus = () => {
      setAutoFocusBlur(false);
      setBgUnreadCount(0);
      document.title = "Kavach — Safe Live Chat";
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        const t = Date.now();
        if (t - lastEscRef.current < 900) {
          e.preventDefault();
          triggerPanicExit();
          return;
        }
        lastEscRef.current = t;
      }
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "x") {
        e.preventDefault();
        setManualBlur((v) => !v);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "p") {
        e.preventDefault();
        setManualBlur(true);
        const cur = activeScopeRef.current;
        if (cur) {
          socket.emit("safety:capture-alert", {
            scopeType: cur.type,
            scopeId: cur.id,
            reason: "attempted to print the chat",
          });
        }
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === "PrintScreen") {
        setManualBlur(true);
        const cur = activeScopeRef.current;
        if (cur) {
          socket.emit("safety:capture-alert", {
            scopeType: cur.type,
            scopeId: cur.id,
            reason: "pressed PrintScreen",
          });
        }
      }
    };

    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [autoBlurOnSwitch, socket, triggerPanicExit]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    if (bgUnreadCount > 0 && document.hidden) {
      document.title = `(${bgUnreadCount}) New message · Kavach`;
    }
  }, [bgUnreadCount]);

  useEffect(() => {
    const onMessage = (msg: ChatMessage) => {
      const cur = activeScopeRef.current;
      const isCurrentThread =
        cur && cur.type === msg.scopeType && cur.id === msg.scopeId;

      if (isCurrentThread) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          return [...prev, msg];
        });
        if (msg.senderId !== currentUser.id) {
          socket.emit("chat:mark-seen", {
            scopeType: msg.scopeType,
            scopeId: msg.scopeId,
          });
        }
      }

      if (msg.senderId !== currentUser.id) {
        if (soundEnabled) playGentleChime();
        if (typeof document !== "undefined" && document.hidden) {
          setBgUnreadCount((c) => c + 1);
          if (
            browserNotifs &&
            typeof Notification !== "undefined" &&
            Notification.permission === "granted"
          ) {
            new Notification("Kavach", {
              body: "You have a new private message",
            });
          }
        }
      }
    };

    const onEdited = (data: { messageId: string; newText: string }) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === data.messageId
            ? { ...m, body: data.newText, isEdited: true }
            : m
        )
      );
    };

    const onDeleted = (data: { messageId: string }) => {
      setMessages((prev) => prev.filter((m) => m.id !== data.messageId));
    };

    const onReaction = (data: {
      messageId: string;
      reactions: Record<string, string[]>;
    }) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === data.messageId ? { ...m, reactions: data.reactions } : m
        )
      );
    };

    const onSeenUpdate = (data: {
      scopeType: ChatScopeType;
      scopeId: string;
      messageIds: string[];
      viewerId: string;
    }) => {
      const cur = activeScopeRef.current;
      if (!cur || cur.type !== data.scopeType || cur.id !== data.scopeId) return;
      const idSet = new Set(data.messageIds);
      setMessages((prev) =>
        prev.map((m) =>
          idSet.has(m.id) && !m.seenBy.includes(data.viewerId)
            ? { ...m, seenBy: [...m.seenBy, data.viewerId] }
            : m
        )
      );
    };

    const onViewedOnce = (data: { messageId: string; viewedBy: string[] }) => {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === data.messageId ? { ...m, viewedBy: data.viewedBy } : m
        )
      );
    };

    const onVanishCleared = (data: {
      scopeType: ChatScopeType;
      scopeId: string;
    }) => {
      const cur = activeScopeRef.current;
      if (!cur || cur.type !== data.scopeType || cur.id !== data.scopeId) return;
      setMessages((prev) => prev.filter((m) => !m.vanish));
    };

    const onDmRefresh = () => refreshThreads();

    const onDmStatusChanged = (data: {
      threadId: string;
      status: "accepted" | "pending" | "declined";
    }) => {
      setActiveDm((prev) =>
        prev && prev.threadId === data.threadId
          ? { ...prev, status: data.status }
          : prev
      );
      refreshThreads();
    };

    const onDmVanishChanged = (data: {
      threadId: string;
      vanishMode: boolean;
    }) => {
      setActiveDm((prev) =>
        prev && prev.threadId === data.threadId
          ? { ...prev, vanishMode: data.vanishMode }
          : prev
      );
      refreshThreads();
    };

    const onPresence = (data: { userId: string; online: boolean }) => {
      setThreads((prev) =>
        prev.map((t) =>
          t.peer.id === data.userId &&
          (t.status === "accepted" || t.initiatorId === currentUser.id)
            ? { ...t, peer: { ...t.peer, online: data.online } }
            : t
        )
      );
      setActiveDm((prev) =>
        prev &&
        prev.peer.id === data.userId &&
        (prev.status === "accepted" || prev.initiatorId === currentUser.id)
          ? { ...prev, peer: { ...prev.peer, online: data.online } }
          : prev
      );
    };

    const onLoungeCounts = (data: { rooms: LoungeRoomInfo[] }) => {
      setLoungeRooms(data.rooms);
    };

    const onMatchFound = (data: { matchId: string; peer: PublicUser }) => {
      setMatchStatus("matched");
      setMatchEndedReason(null);
      setActiveDm(null);
      setActiveLounge(null);
      setActiveMatch({ matchId: data.matchId, peer: data.peer });
      setActiveScope({ type: "match", id: data.matchId });
      setMessages([]);
      setNotices([
        {
          id: `match-${data.matchId}`,
          text: `Matched with @${data.peer.username} · Say hi!`,
          createdAt: Date.now(),
          severity: "info",
        },
      ]);
      setLeftTab("match");
    };

    const onMatchEnded = (data: { matchId: string; reason?: string }) => {
      setMatchStatus("idle");
      setMatchEndedReason(data.reason || "Match ended.");
      const cur = activeScopeRef.current;
      if (cur?.type === "match" && cur.id === data.matchId) {
        setNotices((prev) => [
          ...prev,
          {
            id: `match-end-${Date.now()}`,
            text: data.reason || "Partner left the match.",
            createdAt: Date.now(),
            severity: "warning",
          },
        ]);
      }
    };

    const onTypingState = (data: {
      scopeType: ChatScopeType;
      scopeId: string;
      userId: string;
      username: string;
      isTyping: boolean;
    }) => {
      const cur = activeScopeRef.current;
      if (
        !cur ||
        cur.type !== data.scopeType ||
        cur.id !== data.scopeId ||
        data.userId === currentUser.id
      ) {
        return;
      }
      if (typingTimersRef.current[data.userId]) {
        clearTimeout(typingTimersRef.current[data.userId]);
      }
      if (data.isTyping) {
        setTypingUsers((prev) => ({ ...prev, [data.userId]: data.username }));
        typingTimersRef.current[data.userId] = setTimeout(() => {
          setTypingUsers((prev) => {
            const copy = { ...prev };
            delete copy[data.userId];
            return copy;
          });
        }, 3500);
      } else {
        setTypingUsers((prev) => {
          const copy = { ...prev };
          delete copy[data.userId];
          return copy;
        });
      }
    };

    const onChatNotice = (data: {
      scopeType: ChatScopeType;
      scopeId: string;
      notice: SecurityNotice;
    }) => {
      const cur = activeScopeRef.current;
      if (!cur || cur.type !== data.scopeType || cur.id !== data.scopeId) return;
      setNotices((prev) => [...prev.slice(-20), data.notice]);
    };

    const onBlockedUser = (data: { threadId: string }) => {
      const cur = activeScopeRef.current;
      if (cur && (cur.id === data.threadId || cur.type === "match")) {
        setActiveScope(null);
        setActiveDm(null);
        setActiveMatch(null);
        setMessages([]);
      }
    };

    const onIncomingCall = (data: {
      callId: string;
      callType: CallType;
      scopeType: "dm" | "match";
      scopeId: string;
      caller: PublicUser;
    }) => {
      if (soundEnabled) playGentleChime();
      setActiveCall({
        callId: data.callId,
        callType: data.callType,
        peer: data.caller,
        scopeType: data.scopeType,
        scopeId: data.scopeId,
        direction: "incoming",
        status: "ringing",
      });
    };

    socket.on("chat:message", onMessage);
    socket.on("chat:edited", onEdited);
    socket.on("chat:deleted", onDeleted);
    socket.on("chat:reaction", onReaction);
    socket.on("chat:seen-update", onSeenUpdate);
    socket.on("chat:viewed-once", onViewedOnce);
    socket.on("chat:vanish-cleared", onVanishCleared);
    socket.on("dm:refresh", onDmRefresh);
    socket.on("dm:status-changed", onDmStatusChanged);
    socket.on("dm:vanish-changed", onDmVanishChanged);
    socket.on("presence:update", onPresence);
    socket.on("lounge:counts", onLoungeCounts);
    socket.on("match:found", onMatchFound);
    socket.on("match:ended", onMatchEnded);
    socket.on("chat:typing-state", onTypingState);
    socket.on("chat:notice", onChatNotice);
    socket.on("safety:blocked-user", onBlockedUser);
    socket.on("call:incoming", onIncomingCall);

    return () => {
      socket.off("chat:message", onMessage);
      socket.off("chat:edited", onEdited);
      socket.off("chat:deleted", onDeleted);
      socket.off("chat:reaction", onReaction);
      socket.off("chat:seen-update", onSeenUpdate);
      socket.off("chat:viewed-once", onViewedOnce);
      socket.off("chat:vanish-cleared", onVanishCleared);
      socket.off("dm:refresh", onDmRefresh);
      socket.off("dm:status-changed", onDmStatusChanged);
      socket.off("dm:vanish-changed", onDmVanishChanged);
      socket.off("presence:update", onPresence);
      socket.off("lounge:counts", onLoungeCounts);
      socket.off("match:found", onMatchFound);
      socket.off("match:ended", onMatchEnded);
      socket.off("chat:typing-state", onTypingState);
      socket.off("chat:notice", onChatNotice);
      socket.off("safety:blocked-user", onBlockedUser);
      socket.off("call:incoming", onIncomingCall);
    };
  }, [socket, currentUser.id, soundEnabled, browserNotifs, refreshThreads]);

  const acceptedChats = useMemo(
    () =>
      threads.filter(
        (t) => t.status === "accepted" || t.initiatorId === currentUser.id
      ),
    [threads, currentUser.id]
  );

  const incomingRequests = useMemo(
    () =>
      threads.filter(
        (t) => t.status === "pending" && t.initiatorId !== currentUser.id
      ),
    [threads, currentUser.id]
  );

  const emitTyping = (typing: boolean) => {
    if (!activeScope) return;
    if (selfTypingRef.current !== typing) {
      selfTypingRef.current = typing;
      socket.emit("chat:typing", {
        scopeType: activeScope.type,
        scopeId: activeScope.id,
        isTyping: typing,
      });
    }
  };

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (val.trim()) {
      emitTyping(true);
      if (selfTypingTimerRef.current) clearTimeout(selfTypingTimerRef.current);
      selfTypingTimerRef.current = setTimeout(() => emitTyping(false), 1800);
    } else {
      emitTyping(false);
    }
  };

  const sendPayload = (payload: {
    msgType: "text" | "image" | "video" | "audio";
    body: string;
    viewOnce?: boolean;
  }) => {
    if (!activeScope) return;
    emitTyping(false);
    socket.emit(
      "chat:send",
      {
        scopeType: activeScope.type,
        scopeId: activeScope.id,
        msgType: payload.msgType,
        body: payload.body,
        viewOnce: payload.viewOnce,
        ttlSeconds: selectedTtl,
        ...(replyTarget ? { replyTo: replyTarget } : {}),
      },
      (res: { ok?: boolean; error?: string }) => {
        if (!res?.ok && res?.error) {
          setNotices((prev) => [
            ...prev,
            {
              id: `err-${Date.now()}`,
              text: res.error || "Message could not be sent.",
              createdAt: Date.now(),
              severity: "warning",
            },
          ]);
        }
      }
    );
    setReplyTarget(null);
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (editingMsg) {
      const clean = editingMsg.text.trim();
      if (clean) {
        socket.emit("chat:edit", {
          messageId: editingMsg.id,
          newText: clean,
        });
      }
      setEditingMsg(null);
      return;
    }
    const clean = draft.trim();
    if (!clean) return;
    sendPayload({ msgType: "text", body: clean });
    setDraft("");
  };

  const processSelectedFile = async (file: File) => {
    if (isUploadingMedia) return;
    setIsUploadingMedia(true);
    try {
      const { kind, url } = await uploadMediaFile(file, authToken);
      sendPayload({
        msgType: kind,
        body: url,
        viewOnce: viewOnceNextPhoto,
      });
      setViewOnceNextPhoto(false);
    } catch (err) {
      setNotices((prev) => [
        ...prev,
        {
          id: `media-err-${Date.now()}`,
          text:
            err instanceof Error
              ? err.message
              : "Could not upload image or video.",
          createdAt: Date.now(),
          severity: "warning",
        },
      ]);
    } finally {
      setIsUploadingMedia(false);
    }
  };

  const handleMediaPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    await processSelectedFile(file);
  };

  const toggleVoiceRecord = async () => {
    if (isRecording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(audioChunksRef.current, {
          type: recorder.mimeType || "audio/webm",
        });
        if (blob.size > 500) {
          const dataUrl = await blobToDataUrl(blob);
          sendPayload({ msgType: "audio", body: dataUrl });
        }
      };
      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);
    } catch {
      setNotices((prev) => [
        ...prev,
        {
          id: `mic-err-${Date.now()}`,
          text: "Microphone permission is needed to send voice notes.",
          createdAt: Date.now(),
          severity: "warning",
        },
      ]);
    }
  };

  const handleToggleNotifications = async () => {
    if (browserNotifs) {
      setBrowserNotifs(false);
      return;
    }
    if (typeof Notification === "undefined") return;
    if (Notification.permission === "default") {
      const perm = await Notification.requestPermission();
      setBrowserNotifs(perm === "granted");
    } else {
      setBrowserNotifs(Notification.permission === "granted");
    }
  };

  const savePin = (pin: string) => {
    setAppPin(pin);
    try {
      localStorage.setItem(`kavach_pin_${currentUser.id}`, pin);
    } catch {
      // Ignore storage error
    }
  };

  const removePin = () => {
    setAppPin(null);
    setIsPinLocked(false);
    try {
      localStorage.removeItem(`kavach_pin_${currentUser.id}`);
    } catch {
      // Ignore storage error
    }
  };

  const lastSeenMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i];
      if (m.senderId === currentUser.id && m.seenBy.length > 0) {
        return m.id;
      }
    }
    return null;
  }, [messages, currentUser.id]);

  const timeline = useMemo(() => {
    const msgs = messages.map((m) => ({
      kind: "message" as const,
      ts: m.createdAt,
      item: m,
    }));
    const nts = notices.map((n) => ({
      kind: "notice" as const,
      ts: n.createdAt,
      item: n,
    }));
    return [...msgs, ...nts].sort((a, b) => a.ts - b.ts);
  }, [messages, notices]);

  const activePeer =
    activeScope?.type === "dm"
      ? activeDm?.peer || null
      : activeScope?.type === "match"
      ? activeMatch?.peer || null
      : null;

  const isPendingIncomingRequest = Boolean(
    activeScope?.type === "dm" &&
      activeDm &&
      activeDm.status === "pending" &&
      activeDm.initiatorId !== currentUser.id
  );

  const isStrangerThread = Boolean(
    activeScope?.type === "match" ||
      activeScope?.type === "lounge" ||
      isPendingIncomingRequest
  );

  const typingNames = Object.values(typingUsers);

  return (
    <div className="flex h-screen bg-[#050507] text-zinc-100 overflow-hidden relative">
      {/* Ambient top lighting */}
      <div className="pointer-events-none fixed inset-x-0 -top-40 h-72 bg-gradient-to-b from-indigo-500/[0.06] via-fuchsia-500/[0.03] to-transparent blur-3xl" />

      {/* Left Luxury Sidebar */}
      <aside
        className={`${
          activeScope ? "hidden md:flex" : "flex"
        } relative z-10 w-full md:w-[360px] shrink-0 flex-col border-r border-white/[0.07] bg-[#08080c]/95 backdrop-blur-2xl`}
      >
        {/* Top Profile Header */}
        <div className="flex h-[68px] items-center justify-between px-4 border-b border-white/[0.06]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-9 w-9 shrink-0 rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px]">
              <div
                className="flex h-full w-full items-center justify-center rounded-full text-xs font-bold text-white"
                style={{ backgroundColor: currentUser.avatarColor }}
              >
                {currentUser.username.slice(0, 2).toUpperCase()}
              </div>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-bold tracking-tight text-white">
                  @{currentUser.username}
                </span>
                <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)] shrink-0" />
              </div>
              <p className="text-[11px] text-zinc-500 truncate">
                {currentUser.isGuest ? "Guest session" : "Active on Kavach"}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            <button
              onClick={() => setShareLinkOpen(true)}
              title="Share your /u/ link"
              className="rounded-xl p-2 text-zinc-300 hover:bg-white/[0.08] hover:text-white transition"
            >
              <Link2 className="h-4 w-4" />
            </button>
            {appPin && (
              <button
                onClick={() => setIsPinLocked(true)}
                title="Lock app now"
                className="rounded-xl p-2 text-zinc-300 hover:bg-white/[0.08] hover:text-white transition"
              >
                <Lock className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={() => setEditProfileOpen(true)}
              title="Edit Profile & Password"
              className="rounded-xl p-2 text-zinc-300 hover:bg-white/[0.08] hover:text-white transition"
            >
              <UserCog className="h-4 w-4" />
            </button>
            <button
              onClick={() => setDetailsOpen(true)}
              title="Settings & Privacy"
              className="rounded-xl p-2 text-zinc-300 hover:bg-white/[0.08] hover:text-white transition"
            >
              <Info className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Frosted Search Input */}
        <div className="px-3.5 pt-3.5 pb-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search @username..."
              className="w-full rounded-2xl border border-white/[0.07] bg-white/[0.04] pl-10 pr-8 py-2.5 text-xs text-white placeholder:text-zinc-500 focus:border-[#0095f6]/60 focus:bg-white/[0.06] focus:outline-none transition"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Search Results or Segmented Tabs */}
        {searchQuery.trim() ? (
          <div className="flex-1 overflow-y-auto px-3 py-1 space-y-1">
            <div className="px-2 py-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              People
            </div>
            {searchResults.length === 0 ? (
              <p className="px-3 py-8 text-center text-xs text-zinc-500">
                No user found. Share your `/u/` link to invite friends!
              </p>
            ) : (
              searchResults.map((u) => (
                <button
                  key={u.id}
                  onClick={() => {
                    setSearchQuery("");
                    openDmWithUser({ targetUserId: u.id });
                  }}
                  className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left hover:bg-white/[0.06] transition"
                >
                  <div className="relative">
                    <div
                      className="flex h-11 w-11 items-center justify-center rounded-full text-xs font-bold text-white"
                      style={{ backgroundColor: u.avatarColor }}
                    >
                      {u.username.slice(0, 2).toUpperCase()}
                    </div>
                    {u.online && (
                      <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-[#08080c] bg-emerald-400" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-white">
                      @{u.username}
                    </div>
                    <div className="truncate text-xs text-zinc-400">
                      {u.displayName}
                    </div>
                  </div>
                  <span className="rounded-full bg-[#0095f6]/15 px-3 py-1 text-[11px] font-semibold text-[#38a1ff]">
                    Message
                  </span>
                </button>
              ))
            )}
          </div>
        ) : (
          <>
            {/* Segmented Pill Tabs */}
            <div className="px-3.5 pb-2.5">
              <div className="grid grid-cols-4 gap-1 rounded-2xl bg-white/[0.04] p-1 border border-white/[0.06] text-xs font-semibold">
                <button
                  onClick={() => setLeftTab("chats")}
                  className={`rounded-xl py-2 transition ${
                    leftTab === "chats"
                      ? "bg-white/[0.12] text-white shadow-sm"
                      : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  Chats
                </button>
                <button
                  onClick={() => setLeftTab("requests")}
                  className={`rounded-xl py-2 transition flex items-center justify-center gap-1 ${
                    leftTab === "requests"
                      ? "bg-white/[0.12] text-white shadow-sm"
                      : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  <span>Req</span>
                  {incomingRequests.length > 0 && (
                    <span className="rounded-full bg-[#0095f6] px-1.5 py-0.2 text-[10px] text-white">
                      {incomingRequests.length}
                    </span>
                  )}
                </button>
                <button
                  onClick={() => {
                    setLeftTab("lounge");
                    refreshLounges();
                  }}
                  className={`rounded-xl py-2 transition ${
                    leftTab === "lounge"
                      ? "bg-white/[0.12] text-white shadow-sm"
                      : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  Lounge
                </button>
                <button
                  onClick={() => setLeftTab("match")}
                  className={`rounded-xl py-2 transition ${
                    leftTab === "match"
                      ? "bg-white/[0.12] text-white shadow-sm"
                      : "text-zinc-500 hover:text-zinc-200"
                  }`}
                >
                  Match
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-1">
              {leftTab === "chats" && (
                <>
                  {/* Instagram Active Online Strip */}
                  {acceptedChats.some((t) => t.peer.online) && (
                    <div className="flex items-center gap-3 overflow-x-auto px-3 py-2 border-b border-white/[0.05] mb-1">
                      {acceptedChats
                        .filter((t) => t.peer.online)
                        .map((t) => (
                          <button
                            key={`active-${t.threadId}`}
                            onClick={() =>
                              openDmWithUser({ targetUserId: t.peer.id })
                            }
                            className="flex flex-col items-center gap-1 shrink-0 group"
                          >
                            <div className="relative rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px]">
                              <div
                                className="flex h-11 w-11 items-center justify-center rounded-full text-xs font-bold text-white border-2 border-[#08080c]"
                                style={{ backgroundColor: t.peer.avatarColor }}
                              >
                                {t.peer.username.slice(0, 2).toUpperCase()}
                              </div>
                              <span className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-[#08080c] bg-emerald-400" />
                            </div>
                            <span className="text-[10px] text-zinc-300 max-w-[54px] truncate group-hover:text-white">
                              {t.peer.username}
                            </span>
                          </button>
                        ))}
                    </div>
                  )}

                  {acceptedChats.length === 0 ? (
                    <div className="m-2 rounded-3xl border border-white/[0.06] bg-white/[0.02] p-6 text-center space-y-3">
                      <p className="text-xs text-zinc-400 leading-relaxed">
                        No conversations yet. Share your private link or meet
                        people in the Lounge.
                      </p>
                      <div className="flex flex-col gap-2">
                        <button
                          onClick={() => setShareLinkOpen(true)}
                          className="rounded-2xl bg-gradient-to-r from-[#0095f6] to-[#3b82f6] py-2.5 text-xs font-semibold text-white shadow-md shadow-sky-500/20 hover:brightness-110 transition"
                        >
                          Share /u/{currentUser.username}
                        </button>
                        <button
                          onClick={() => setLeftTab("lounge")}
                          className="rounded-2xl bg-white/[0.07] py-2.5 text-xs font-semibold text-white hover:bg-white/[0.12] transition"
                        >
                          Explore Safe Lounge
                        </button>
                      </div>
                    </div>
                  ) : (
                    acceptedChats.map((t) => {
                      const isActive =
                        activeScope?.type === "dm" &&
                        activeScope.id === t.threadId;
                      return (
                        <button
                          key={t.threadId}
                          onClick={() =>
                            openDmWithUser({ targetUserId: t.peer.id })
                          }
                          className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${
                            isActive
                              ? "bg-white/[0.09] border border-white/[0.08]"
                              : "border border-transparent hover:bg-white/[0.04]"
                          }`}
                        >
                          <div className="relative shrink-0">
                            <div
                              className={`rounded-full p-[2px] ${
                                t.unreadCount > 0 || t.peer.online
                                  ? "bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5]"
                                  : "bg-transparent"
                              }`}
                            >
                              <div
                                className="flex h-11 w-11 items-center justify-center rounded-full text-xs font-bold text-white border-2 border-[#08080c]"
                                style={{ backgroundColor: t.peer.avatarColor }}
                              >
                                {t.peer.username.slice(0, 2).toUpperCase()}
                              </div>
                            </div>
                            {t.peer.online && (
                              <span className="absolute bottom-0.5 right-0.5 h-3 w-3 rounded-full border-2 border-[#08080c] bg-emerald-400" />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate text-sm font-semibold text-white">
                                @{t.peer.username}
                              </span>
                              {t.vanishMode && (
                                <Flame className="h-3.5 w-3.5 text-violet-400 shrink-0" />
                              )}
                            </div>
                            <p
                              className={`truncate text-xs ${
                                t.unreadCount > 0
                                  ? "font-semibold text-white"
                                  : "text-zinc-400"
                              }`}
                            >
                              {t.lastMessage
                                ? t.lastMessage.preview
                                : t.status === "pending"
                                ? "Request sent"
                                : "Tap to chat"}
                            </p>
                          </div>

                          {t.unreadCount > 0 && (
                            <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-[#0095f6] px-1.5 text-[10px] font-bold text-white shrink-0">
                              {t.unreadCount}
                            </span>
                          )}
                        </button>
                      );
                    })
                  )}
                </>
              )}

              {leftTab === "requests" && (
                <>
                  {incomingRequests.length === 0 ? (
                    <div className="m-2 rounded-3xl border border-white/[0.06] bg-white/[0.02] p-6 text-center text-xs text-zinc-500 leading-relaxed">
                      No pending requests. New visitors from your `/u/` link
                      wait here until you accept.
                    </div>
                  ) : (
                    incomingRequests.map((t) => (
                      <button
                        key={t.threadId}
                        onClick={() =>
                          openDmWithUser({ targetUserId: t.peer.id })
                        }
                        className={`flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition ${
                          activeScope?.id === t.threadId
                            ? "bg-white/[0.09] border border-white/[0.08]"
                            : "hover:bg-white/[0.04]"
                        }`}
                      >
                        <div
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                          style={{ backgroundColor: t.peer.avatarColor }}
                        >
                          {t.peer.username.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-sm font-semibold text-white">
                            @{t.peer.username}
                          </div>
                          <div className="truncate text-xs text-zinc-400">
                            {t.lastMessage?.preview || "Wants to message you"}
                          </div>
                        </div>
                        <span className="rounded-full bg-[#0095f6]/20 border border-[#0095f6]/30 px-2.5 py-0.5 text-[10px] font-semibold text-[#4daeff]">
                          Review
                        </span>
                      </button>
                    ))
                  )}
                </>
              )}

              {leftTab === "lounge" && (
                <div className="space-y-1.5 p-1">
                  <p className="px-2 pb-1 text-[11px] text-zinc-500">
                    Public safe spaces · Zero personal info shared
                  </p>
                  {loungeRooms.map((room) => {
                    const isActive =
                      activeScope?.type === "lounge" &&
                      activeScope.id === room.id;
                    return (
                      <button
                        key={room.id}
                        onClick={() => openLoungeRoom(room)}
                        className={`flex w-full items-center gap-3 rounded-2xl px-3 py-3 text-left transition ${
                          isActive
                            ? "bg-white/[0.09] border border-white/[0.08]"
                            : "border border-transparent hover:bg-white/[0.04]"
                        }`}
                      >
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-white/[0.05] border border-white/[0.08] text-lg">
                          {room.emoji}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between">
                            <span className="text-sm font-semibold text-white">
                              {room.name}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-400">
                              {room.onlineCount} live
                            </span>
                          </div>
                          <p className="truncate text-xs text-zinc-400 mt-0.5">
                            {room.topic}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}

              {leftTab === "match" && (
                <div className="m-2 rounded-3xl border border-white/[0.07] bg-white/[0.02] p-5 text-center space-y-4">
                  <div className="relative mx-auto flex h-16 w-16 items-center justify-center">
                    {matchStatus === "waiting" && (
                      <span className="absolute inset-0 rounded-full bg-[#0095f6]/25 animate-ping" />
                    )}
                    <div className="relative flex h-16 w-16 items-center justify-center rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px]">
                      <div className="flex h-full w-full items-center justify-center rounded-full bg-[#09090d]">
                        <Shuffle className="h-6 w-6 text-white" />
                      </div>
                    </div>
                  </div>
                  <div>
                    <h3 className="text-sm font-bold text-white">
                      Safe 1-on-1 Match
                    </h3>
                    <p className="mt-1 text-xs text-zinc-400 leading-relaxed">
                      Instant anonymous pairing with Skip &amp; Report safety.
                    </p>
                  </div>

                  {matchStatus === "waiting" ? (
                    <div className="space-y-2">
                      <p className="text-xs text-[#38a1ff] animate-pulse">
                        Finding someone online...
                      </p>
                      <button
                        onClick={() => {
                          socket.emit("match:cancel");
                          setMatchStatus("idle");
                        }}
                        className="w-full rounded-2xl bg-white/[0.08] py-2.5 text-xs font-semibold text-white hover:bg-white/[0.14] transition"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => {
                        setMatchEndedReason(null);
                        socket.emit(
                          "match:find",
                          {},
                          (res: { status?: string }) => {
                            if (res?.status === "waiting") {
                              setMatchStatus("waiting");
                            }
                          }
                        );
                      }}
                      className="w-full rounded-2xl bg-gradient-to-r from-[#0095f6] to-[#3b82f6] py-2.5 text-sm font-semibold text-white shadow-lg shadow-sky-500/20 hover:brightness-110 transition"
                    >
                      Find Safe Match
                    </button>
                  )}

                  {matchEndedReason && (
                    <p className="text-xs text-zinc-400">{matchEndedReason}</p>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {/* Bottom quick safety bar */}
        <div className="border-t border-white/[0.06] p-3 flex items-center gap-2">
          <button
            onClick={() => setManualBlur((v) => !v)}
            className="flex-1 rounded-2xl bg-white/[0.06] py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/[0.11] transition"
          >
            {isShieldBlurred ? "Show Chat" : "Hide Screen"}
          </button>
          <button
            onClick={triggerPanicExit}
            className="flex-1 rounded-2xl bg-rose-600/90 py-2.5 text-xs font-semibold text-white hover:bg-rose-500 shadow-sm shadow-rose-600/20 transition"
          >
            Quick Exit
          </button>
        </div>
      </aside>

      {/* Main Conversation Stage */}
      <div
        className={`${
          activeScope ? "flex" : "hidden md:flex"
        } relative z-10 flex-1 flex-col min-w-0 bg-[#050507]`}
      >
        {!activeScope ? (
          <div className="flex flex-1 flex-col items-center justify-center p-6 text-center animate-soft-pop">
            <div className="mb-5 flex h-24 w-24 items-center justify-center rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px] shadow-2xl shadow-pink-500/15">
              <div className="flex h-full w-full items-center justify-center rounded-full bg-[#07070b]">
                <Users className="h-10 w-10 text-white" />
              </div>
            </div>
            <h2 className="text-2xl font-bold tracking-tight text-white">
              Your Private Inbox
            </h2>
            <p className="mt-1.5 max-w-xs text-xs text-zinc-400 leading-relaxed">
              Send disappearing DMs, view-once photos, and voice notes—or jump
              into the Safe Lounge anytime.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <button
                onClick={() => setShareLinkOpen(true)}
                className="rounded-2xl bg-gradient-to-r from-[#0095f6] to-[#3b82f6] px-5 py-2.5 text-xs font-semibold text-white shadow-lg shadow-sky-500/20 hover:brightness-110 transition"
              >
                Share My Chat Link
              </button>
              <button
                onClick={() => {
                  setLeftTab("lounge");
                  if (loungeRooms[0]) openLoungeRoom(loungeRooms[0]);
                }}
                className="rounded-2xl bg-white/[0.08] border border-white/[0.08] px-5 py-2.5 text-xs font-semibold text-white hover:bg-white/[0.14] transition"
              >
                Open Safe Lounge
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Frosted Glass Chat Header */}
            <header className="flex h-[68px] shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#09090d]/80 backdrop-blur-2xl px-3 sm:px-5">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  onClick={() => {
                    if (activeScope.type === "lounge") {
                      socket.emit("lounge:leave", { roomId: activeScope.id });
                    }
                    setActiveScope(null);
                    setActiveDm(null);
                    setActiveLounge(null);
                    setActiveMatch(null);
                  }}
                  className="md:hidden rounded-full p-2 text-zinc-300 hover:bg-white/10"
                  aria-label="Back to chats"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>

                {activePeer ? (
                  <div className="h-10 w-10 shrink-0 rounded-full bg-gradient-to-tr from-[#feda75] via-[#d62976] to-[#4f5bd5] p-[2px]">
                    <div
                      className="flex h-full w-full items-center justify-center rounded-full text-xs font-bold text-white border border-black"
                      style={{ backgroundColor: activePeer.avatarColor }}
                    >
                      {activePeer.username.slice(0, 2).toUpperCase()}
                    </div>
                  </div>
                ) : (
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-white/[0.06] border border-white/[0.08] text-lg">
                    {activeLounge?.emoji || "💬"}
                  </div>
                )}

                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-sm font-bold tracking-tight text-white">
                      {activePeer
                        ? `@${activePeer.username}`
                        : activeLounge?.name || "Chat"}
                    </span>
                    {activeDm?.vanishMode && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/20 border border-violet-400/30 px-2 py-0.5 text-[10px] font-semibold text-violet-300">
                        <Sparkles className="h-2.5 w-2.5" />
                        Vanish
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-400 truncate flex items-center gap-1.5">
                    {activeScope.type === "dm" ? (
                      activePeer?.online ? (
                        <>
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                          <span className="text-emerald-400/90">Active now</span>
                        </>
                      ) : isPendingIncomingRequest ? (
                        "Message Request"
                      ) : (
                        "Private DM"
                      )
                    ) : activeScope.type === "lounge" ? (
                      activeLounge?.topic
                    ) : (
                      "Safe 1-on-1 Match"
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5">
                {activeScope.type === "match" && (
                  <button
                    onClick={() => {
                      socket.emit("match:skip", { matchId: activeScope.id });
                      setActiveMatch(null);
                      setActiveScope(null);
                      setMatchStatus("waiting");
                      socket.emit("match:find", {});
                    }}
                    className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] border border-white/[0.08] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white/[0.15] transition"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                    <span>Next</span>
                  </button>
                )}

                {activePeer &&
                  (activeScope.type === "match" ||
                    (activeScope.type === "dm" &&
                      activeDm?.status === "accepted")) && (
                    <>
                      <button
                        onClick={() => {
                          socket.emit(
                            "call:start",
                            {
                              targetUserId: activePeer.id,
                              callType: "audio",
                              scopeType: activeScope.type,
                              scopeId: activeScope.id,
                            },
                            (res: {
                              ok?: boolean;
                              callId?: string;
                              error?: string;
                            }) => {
                              if (res?.ok && res.callId) {
                                setActiveCall({
                                  callId: res.callId,
                                  callType: "audio",
                                  peer: activePeer,
                                  scopeType: activeScope.type as "dm" | "match",
                                  scopeId: activeScope.id,
                                  direction: "outgoing",
                                  status: "ringing",
                                });
                              } else if (res?.error) {
                                setNotices((prev) => [
                                  ...prev,
                                  {
                                    id: `call-err-${Date.now()}`,
                                    text: res.error || "Cannot start call.",
                                    createdAt: Date.now(),
                                    severity: "warning",
                                  },
                                ]);
                              }
                            }
                          );
                        }}
                        title="Audio Call"
                        className="rounded-full p-2 text-zinc-300 hover:bg-white/[0.08] hover:text-white transition"
                      >
                        <Phone className="h-5 w-5" />
                      </button>

                      <button
                        onClick={() => {
                          socket.emit(
                            "call:start",
                            {
                              targetUserId: activePeer.id,
                              callType: "video",
                              scopeType: activeScope.type,
                              scopeId: activeScope.id,
                            },
                            (res: {
                              ok?: boolean;
                              callId?: string;
                              error?: string;
                            }) => {
                              if (res?.ok && res.callId) {
                                setActiveCall({
                                  callId: res.callId,
                                  callType: "video",
                                  peer: activePeer,
                                  scopeType: activeScope.type as "dm" | "match",
                                  scopeId: activeScope.id,
                                  direction: "outgoing",
                                  status: "ringing",
                                });
                              } else if (res?.error) {
                                setNotices((prev) => [
                                  ...prev,
                                  {
                                    id: `call-err-${Date.now()}`,
                                    text: res.error || "Cannot start call.",
                                    createdAt: Date.now(),
                                    severity: "warning",
                                  },
                                ]);
                              }
                            }
                          );
                        }}
                        title="Video Call"
                        className="rounded-full p-2 text-zinc-300 hover:bg-white/[0.08] hover:text-white transition"
                      >
                        <Video className="h-5 w-5" />
                      </button>
                    </>
                  )}

                {activeScope.type === "dm" &&
                  activeDm &&
                  activeDm.status === "accepted" && (
                    <button
                      onClick={() =>
                        socket.emit("dm:toggle-vanish", {
                          threadId: activeDm.threadId,
                          enabled: !activeDm.vanishMode,
                        })
                      }
                      title="Toggle Vanish Mode"
                      className={`rounded-full p-2 transition ${
                        activeDm.vanishMode
                          ? "bg-violet-500/20 text-violet-300"
                          : "text-zinc-300 hover:bg-white/[0.08]"
                      }`}
                    >
                      <Flame className="h-5 w-5" />
                    </button>
                  )}

                <button
                  onClick={() => setManualBlur((v) => !v)}
                  title="Hide screen (Ctrl+Shift+X)"
                  className={`rounded-full p-2 transition ${
                    isShieldBlurred
                      ? "bg-amber-500/20 text-amber-300"
                      : "text-zinc-300 hover:bg-white/[0.08]"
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
                  className="md:hidden rounded-full bg-rose-600/90 px-3 py-1 text-xs font-semibold text-white"
                >
                  Exit
                </button>

                <button
                  onClick={() => setDetailsOpen(true)}
                  title="Details & Safety"
                  className="rounded-full p-2 text-zinc-300 hover:bg-white/[0.08] transition"
                >
                  <Info className="h-5 w-5" />
                </button>
              </div>
            </header>

            {/* Vanish Banner */}
            {activeDm?.vanishMode && (
              <div className="border-b border-dashed border-violet-500/30 bg-violet-950/20 px-4 py-1.5 text-center text-[11px] text-violet-300">
                Vanish Mode ON — Messages sent here vanish when turned off.
              </div>
            )}

            {/* Messages Area (supports drag-and-drop image/video) */}
            <main
              className={`relative flex-1 overflow-y-auto px-4 py-5 ${
                copyGuard ? "select-none" : ""
              }`}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const file = e.dataTransfer.files?.[0];
                if (file && !isPendingIncomingRequest) {
                  void processSelectedFile(file);
                }
              }}
              onContextMenu={(e) => {
                if (copyGuard) e.preventDefault();
              }}
            >
              {isShieldBlurred && (
                <div className="fixed inset-0 md:left-[360px] top-[68px] z-30 flex flex-col items-center justify-center bg-[#050507]/85 backdrop-blur-2xl p-6 text-center">
                  <div className="flex h-14 w-14 items-center justify-center rounded-3xl bg-white/[0.06] border border-white/10 text-white mb-3">
                    <Shield className="h-6 w-6" />
                  </div>
                  <h3 className="text-base font-semibold text-white">
                    Screen Hidden for Privacy
                  </h3>
                  <p className="mt-1 text-xs text-zinc-400">
                    Tap below when it&apos;s safe to view again.
                  </p>
                  <button
                    onClick={() => {
                      setManualBlur(false);
                      setAutoFocusBlur(false);
                    }}
                    className="mt-4 rounded-2xl bg-[#0095f6] px-6 py-2.5 text-xs font-semibold text-white shadow-lg shadow-sky-500/20"
                  >
                    Show Messages
                  </button>
                </div>
              )}

              <div
                className={`mx-auto max-w-3xl space-y-2.5 transition ${
                  isShieldBlurred ? "blur-xl pointer-events-none" : ""
                }`}
              >
                {timeline.map((entry) => {
                  if (entry.kind === "notice") {
                    return (
                      <div
                        key={entry.item.id}
                        className="flex justify-center py-1.5"
                      >
                        <span className="rounded-full bg-white/[0.04] border border-white/[0.06] px-3.5 py-1 text-[11px] text-zinc-400">
                          {entry.item.text}
                        </span>
                      </div>
                    );
                  }

                  const msg = entry.item;
                  if (msg.msgType === "call") {
                    return (
                      <div
                        key={msg.id}
                        className="flex justify-center py-1.5 animate-soft-pop"
                      >
                        <span className="inline-flex items-center gap-2 rounded-full bg-white/[0.05] border border-white/[0.08] px-4 py-1.5 text-xs text-zinc-300">
                          <span>{msg.body}</span>
                          <span className="text-[10px] text-zinc-500">
                            {formatTime(msg.createdAt)}
                          </span>
                        </span>
                      </div>
                    );
                  }

                  const isMine = msg.senderId === currentUser.id;
                  const hasReactions = Object.keys(msg.reactions).length > 0;
                  const remainingMs =
                    msg.expiresAt !== null ? msg.expiresAt - now : null;
                  const viewedByMe = msg.viewedBy.includes(currentUser.id);

                  const filteredText =
                    msg.msgType === "text"
                      ? filterHarassmentText(msg.body, safeFilter).display
                      : "";
                  const segments =
                    msg.msgType === "text"
                      ? splitTextWithLinks(filteredText)
                      : [];
                  const shouldBlurImage =
                    msg.msgType === "image" &&
                    !msg.viewOnce &&
                    !isMine &&
                    safeImageBlur &&
                    isStrangerThread &&
                    !revealedImages[msg.id];

                  return (
                    <div
                      key={msg.id}
                      className={`group animate-soft-pop flex flex-col ${
                        isMine ? "items-end" : "items-start"
                      } ${hasReactions ? "mb-3.5" : ""}`}
                    >
                      {msg.replyTo && (
                        <div
                          className={`mb-1 max-w-[72%] text-[11px] text-zinc-400 ${
                            isMine ? "text-right mr-2" : "ml-10"
                          }`}
                        >
                          <div className="mb-0.5">
                            Replied to @{msg.replyTo.senderUsername}
                          </div>
                          <div className="inline-block rounded-2xl bg-white/[0.06] border border-white/[0.06] px-3 py-1.5 text-zinc-300 truncate max-w-full">
                            {msg.replyTo.snippet}
                          </div>
                        </div>
                      )}

                      <div
                        className={`flex items-end gap-2 max-w-[84%] sm:max-w-[68%] ${
                          isMine ? "flex-row-reverse" : "flex-row"
                        }`}
                      >
                        {!isMine && (
                          <button
                            type="button"
                            onClick={() => {
                              if (activeScope.type === "lounge") {
                                openDmWithUser({ targetUserId: msg.senderId });
                              }
                            }}
                            title={
                              activeScope.type === "lounge"
                                ? `Message @${msg.senderUsername}`
                                : `@${msg.senderUsername}`
                            }
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white mb-0.5 shadow"
                            style={{ backgroundColor: msg.senderColor }}
                          >
                            {msg.senderUsername.slice(0, 2).toUpperCase()}
                          </button>
                        )}

                        <div className="relative">
                          {!isMine && activeScope.type === "lounge" && (
                            <div className="ml-2 mb-0.5 text-[11px] text-zinc-400">
                              @{msg.senderUsername}
                            </div>
                          )}

                          {msg.msgType === "image" || msg.msgType === "video" ? (
                            msg.viewOnce ? (
                              <button
                                type="button"
                                disabled={!isMine && viewedByMe}
                                onClick={() => {
                                  socket.emit(
                                    "chat:view-once",
                                    { messageId: msg.id },
                                    (res: { ok?: boolean; body?: string }) => {
                                      if (res?.ok && res.body) {
                                        setViewOnceMedia({
                                          kind:
                                            msg.msgType === "video"
                                              ? "video"
                                              : "image",
                                          url: res.body,
                                        });
                                      }
                                    }
                                  );
                                }}
                                className={`flex items-center gap-2.5 rounded-[22px] px-4 py-3 text-xs font-semibold border transition ${
                                  !isMine && viewedByMe
                                    ? "border-white/[0.06] bg-white/[0.03] text-zinc-500 cursor-default"
                                    : isMine
                                    ? "border-sky-400/30 bg-sky-500/15 text-white hover:bg-sky-500/25"
                                    : "border-white/10 bg-[#16161c] text-white hover:bg-white/[0.08]"
                                }`}
                              >
                                <span className="flex h-6 w-6 items-center justify-center rounded-full border border-current text-[10px]">
                                  1
                                </span>
                                <span>
                                  {!isMine && viewedByMe
                                    ? "Opened"
                                    : isMine
                                    ? `View-once ${
                                        msg.msgType === "video"
                                          ? "video"
                                          : "photo"
                                      } sent`
                                    : `Tap to view ${
                                        msg.msgType === "video"
                                          ? "video"
                                          : "photo"
                                      }`}
                                </span>
                              </button>
                            ) : (
                              <div className="relative overflow-hidden rounded-[22px] border border-white/10 bg-[#121218] shadow-lg">
                                {brokenMedia[msg.id] ? (
                                  <a
                                    href={msg.body}
                                    download
                                    className="flex items-center gap-2.5 px-4 py-3 text-xs font-medium text-zinc-200 hover:bg-white/[0.05]"
                                  >
                                    <Download className="h-4 w-4 text-[#38a1ff]" />
                                    <span>
                                      Preview unsupported — Tap to download
                                    </span>
                                  </a>
                                ) : msg.msgType === "video" ? (
                                  <video
                                    src={msg.body}
                                    controls
                                    playsInline
                                    preload="metadata"
                                    onError={() =>
                                      setBrokenMedia((prev) => ({
                                        ...prev,
                                        [msg.id]: true,
                                      }))
                                    }
                                    className={`max-h-80 max-w-[270px] sm:max-w-sm bg-black transition duration-300 ${
                                      shouldBlurImage
                                        ? "blur-2xl scale-105"
                                        : ""
                                    }`}
                                  />
                                ) : (
                                  /* eslint-disable-next-line @next/next/no-img-element */
                                  <img
                                    src={msg.body}
                                    alt="Shared media"
                                    onClick={() => {
                                      if (!shouldBlurImage) {
                                        setLightboxUrl(msg.body);
                                      }
                                    }}
                                    onError={() =>
                                      setBrokenMedia((prev) => ({
                                        ...prev,
                                        [msg.id]: true,
                                      }))
                                    }
                                    className={`max-h-72 max-w-[260px] sm:max-w-xs object-cover cursor-zoom-in transition duration-300 ${
                                      shouldBlurImage
                                        ? "blur-2xl scale-105"
                                        : ""
                                    }`}
                                  />
                                )}
                                {shouldBlurImage && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setRevealedImages((prev) => ({
                                        ...prev,
                                        [msg.id]: true,
                                      }))
                                    }
                                    className="absolute inset-0 flex flex-col items-center justify-center bg-black/45 backdrop-blur-sm text-xs font-semibold text-white"
                                  >
                                    <EyeOff className="h-5 w-5 mb-1.5" />
                                    Tap to reveal{" "}
                                    {msg.msgType === "video"
                                      ? "video"
                                      : "photo"}
                                  </button>
                                )}
                              </div>
                            )
                          ) : msg.msgType === "audio" ? (
                            <VoiceMessagePlayer src={msg.body} isMine={isMine} />
                          ) : (
                            <div
                              onDoubleClick={() =>
                                socket.emit("chat:react", {
                                  messageId: msg.id,
                                  emoji: "❤️",
                                })
                              }
                              className={`px-4 py-2.5 text-sm leading-relaxed cursor-pointer transition ${
                                msg.vanish
                                  ? "rounded-[22px] border border-dashed border-violet-400/35 bg-violet-950/35 text-zinc-100"
                                  : isMine
                                  ? "rounded-[22px] rounded-br-[6px] bg-gradient-to-br from-[#3b9eff] via-[#2b7fff] to-[#5b5ce6] text-white shadow-[0_6px_22px_rgba(43,127,255,0.22)]"
                                  : "rounded-[22px] rounded-bl-[6px] bg-[#16161c] border border-white/[0.07] text-zinc-100"
                              }`}
                            >
                              <p className="whitespace-pre-wrap break-words">
                                {segments.map((seg, idx) =>
                                  seg.type === "link" ? (
                                    <button
                                      key={`${msg.id}-${idx}`}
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
                                    <span key={`${msg.id}-${idx}`}>
                                      {seg.value}
                                    </span>
                                  )
                                )}
                              </p>
                            </div>
                          )}

                          {hasReactions && (
                            <div
                              className={`absolute -bottom-3 flex items-center gap-1 rounded-full border border-white/10 bg-[#1c1c24] px-2 py-0.5 text-xs shadow-lg ${
                                isMine ? "right-2" : "left-2"
                              }`}
                            >
                              {Object.entries(msg.reactions).map(
                                ([emoji, users]) => (
                                  <button
                                    key={emoji}
                                    onClick={() =>
                                      socket.emit("chat:react", {
                                        messageId: msg.id,
                                        emoji,
                                      })
                                    }
                                    className="inline-flex items-center gap-0.5"
                                  >
                                    <span>{emoji}</span>
                                    {users.length > 1 && (
                                      <span className="text-[10px] text-zinc-300">
                                        {users.length}
                                      </span>
                                    )}
                                  </button>
                                )
                              )}
                            </div>
                          )}
                        </div>

                        {/* Subtle Hover Actions */}
                        <div className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition pb-1">
                          <button
                            type="button"
                            onClick={() =>
                              setOpenReactionFor((c) =>
                                c === msg.id ? null : msg.id
                              )
                            }
                            title="React"
                            className="rounded-full p-1.5 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200 transition"
                          >
                            <Smile className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setReplyTarget({
                                id: msg.id,
                                senderUsername: msg.senderUsername,
                                snippet:
                                  msg.msgType === "text"
                                    ? filteredText.slice(0, 70)
                                    : msg.msgType === "video"
                                    ? "Video"
                                    : msg.msgType === "image"
                                    ? "Photo"
                                    : "Voice note",
                              })
                            }
                            title="Reply"
                            className="rounded-full p-1.5 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200 transition"
                          >
                            <CornerUpLeft className="h-3.5 w-3.5" />
                          </button>
                          {isMine && msg.msgType === "text" && (
                            <button
                              type="button"
                              onClick={() =>
                                setEditingMsg({ id: msg.id, text: msg.body })
                              }
                              title="Edit"
                              className="rounded-full p-1.5 text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200 transition"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {isMine && (
                            <button
                              type="button"
                              onClick={() =>
                                socket.emit("chat:delete", {
                                  messageId: msg.id,
                                })
                              }
                              title="Unsend"
                              className="rounded-full p-1.5 text-zinc-500 hover:bg-rose-500/15 hover:text-rose-400 transition"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      <div
                        className={`mt-1 flex items-center gap-2 text-[10px] text-zinc-500 ${
                          isMine ? "mr-1" : "ml-9"
                        } ${hasReactions ? "mt-2.5" : ""}`}
                      >
                        <span>{formatTime(msg.createdAt)}</span>
                        {msg.isEdited && <span>· Edited</span>}
                        {remainingMs !== null && (
                          <span className="inline-flex items-center gap-0.5 text-zinc-400 font-mono">
                            <Timer className="h-2.5 w-2.5" />
                            {formatCountdown(remainingMs)}
                          </span>
                        )}
                        {msg.id === lastSeenMessageId && (
                          <span className="text-zinc-400 font-medium">
                            · Seen
                          </span>
                        )}
                      </div>

                      {openReactionFor === msg.id && (
                        <div className="mt-1 inline-flex items-center gap-1 rounded-full border border-white/10 bg-[#181820] px-2.5 py-1 shadow-2xl">
                          {QUICK_REACTIONS.map((emoji) => (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => {
                                socket.emit("chat:react", {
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

                {typingNames.length > 0 && (
                  <div className="flex items-center gap-2 pt-1">
                    <div className="rounded-[20px] bg-[#16161c] border border-white/[0.06] px-4 py-2.5 text-xs text-zinc-300 flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-zinc-400 animate-bounce" />
                      <span className="h-1.5 w-1.5 rounded-full bg-zinc-400 animate-bounce [animation-delay:150ms]" />
                      <span className="h-1.5 w-1.5 rounded-full bg-zinc-400 animate-bounce [animation-delay:300ms]" />
                    </div>
                  </div>
                )}

                <div ref={chatEndRef} />
              </div>
            </main>

            {/* Bottom: Request Accept Bar OR Floating Glass Pill Composer */}
            {isPendingIncomingRequest && activeDm ? (
              <div className="border-t border-white/[0.07] bg-[#0c0c11]/95 backdrop-blur-xl p-4 text-center space-y-3">
                <div>
                  <p className="text-sm font-semibold text-white">
                    Accept message request from @{activeDm.peer.username}?
                  </p>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Your Online and Seen status stay hidden until you accept.
                  </p>
                </div>
                <div className="mx-auto flex max-w-md gap-2.5">
                  <button
                    onClick={() =>
                      socket.emit("dm:accept", { threadId: activeDm.threadId })
                    }
                    className="flex-1 rounded-2xl bg-gradient-to-r from-[#0095f6] to-[#3b82f6] py-2.5 text-xs font-semibold text-white shadow-md shadow-sky-500/20"
                  >
                    Accept
                  </button>
                  <button
                    onClick={() => {
                      socket.emit("dm:decline", {
                        threadId: activeDm.threadId,
                      });
                      setActiveScope(null);
                      setActiveDm(null);
                    }}
                    className="flex-1 rounded-2xl bg-white/[0.08] py-2.5 text-xs font-semibold text-zinc-200 hover:bg-white/[0.14]"
                  >
                    Delete
                  </button>
                  <button
                    onClick={() =>
                      setReportTarget({
                        id: activeDm.peer.id,
                        username: activeDm.peer.username,
                      })
                    }
                    className="flex-1 rounded-2xl bg-rose-500/15 border border-rose-500/30 py-2.5 text-xs font-semibold text-rose-400 hover:bg-rose-500/25"
                  >
                    Report
                  </button>
                </div>
              </div>
            ) : (
              <footer className="px-4 py-3 bg-gradient-to-t from-[#050507] via-[#050507]/95 to-transparent">
                <form
                  onSubmit={handleFormSubmit}
                  className="mx-auto max-w-3xl space-y-2"
                >
                  {replyTarget && (
                    <div className="flex items-center justify-between rounded-2xl bg-white/[0.04] border border-white/[0.07] px-3.5 py-2 text-xs">
                      <div className="min-w-0">
                        <span className="text-zinc-400">Replying to </span>
                        <span className="font-semibold text-white">
                          @{replyTarget.senderUsername}
                        </span>
                        <p className="truncate text-zinc-400">
                          {replyTarget.snippet}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setReplyTarget(null)}
                        className="text-zinc-400 hover:text-white"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  )}

                  {editingMsg && (
                    <div className="flex items-center justify-between rounded-2xl bg-sky-500/10 border border-sky-500/25 px-3.5 py-2 text-xs">
                      <span className="text-[#38a1ff] font-semibold">
                        Editing message
                      </span>
                      <button
                        type="button"
                        onClick={() => setEditingMsg(null)}
                        className="text-zinc-400 hover:text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-2 rounded-[28px] border border-white/[0.1] bg-[#101016]/90 backdrop-blur-2xl px-3.5 py-2 shadow-[0_10px_35px_rgba(0,0,0,0.45)] focus-within:border-white/25 transition">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/*,video/*,.heic,.heif,.mkv,.mov,.avi,.3gp,.webm,.mp4,.gif,.webp,.svg,.avif"
                      onChange={handleMediaPick}
                      className="hidden"
                    />

                    <button
                      type="button"
                      disabled={isUploadingMedia}
                      onClick={() => fileInputRef.current?.click()}
                      title="Send any image or video (up to 25 MB)"
                      className="rounded-full p-1.5 text-zinc-300 hover:bg-white/[0.08] hover:text-white transition disabled:opacity-40"
                    >
                      <ImageIcon className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewOnceNextPhoto((v) => !v)}
                      title="View-once mode for next photo or video"
                      className={`flex h-6 w-6 items-center justify-center rounded-full border text-[10px] font-bold transition ${
                        viewOnceNextPhoto
                          ? "border-[#0095f6] bg-[#0095f6] text-white shadow shadow-sky-500/30"
                          : "border-white/15 text-zinc-400 hover:text-white"
                      }`}
                    >
                      1
                    </button>

                    <button
                      type="button"
                      onClick={toggleVoiceRecord}
                      title={
                        isRecording
                          ? "Stop & send voice note"
                          : "Record voice note"
                      }
                      className={`rounded-full p-1.5 transition ${
                        isRecording
                          ? "bg-rose-600 text-white animate-pulse"
                          : "text-zinc-300 hover:bg-white/[0.08] hover:text-white"
                      }`}
                    >
                      {isRecording ? (
                        <Square className="h-4 w-4" />
                      ) : (
                        <Mic className="h-4 w-4" />
                      )}
                    </button>

                    <select
                      value={selectedTtl}
                      onChange={(e) => setSelectedTtl(Number(e.target.value))}
                      title="Auto-delete timer"
                      className="rounded-full bg-white/[0.07] px-2.5 py-1 text-[11px] text-zinc-200 focus:outline-none cursor-pointer"
                    >
                      <option value={0} className="bg-[#16161c]">
                        ⏱ Off
                      </option>
                      <option value={30} className="bg-[#16161c]">
                        30s
                      </option>
                      <option value={300} className="bg-[#16161c]">
                        5m
                      </option>
                      <option value={3600} className="bg-[#16161c]">
                        1h
                      </option>
                    </select>

                    <input
                      type="text"
                      value={editingMsg ? editingMsg.text : draft}
                      onChange={(e) =>
                        editingMsg
                          ? setEditingMsg({
                              ...editingMsg,
                              text: e.target.value,
                            })
                          : handleDraftChange(e.target.value)
                      }
                      placeholder={
                        isUploadingMedia
                          ? "Uploading media..."
                          : isRecording
                          ? "Recording voice note..."
                          : "Message..."
                      }
                      className="flex-1 min-w-0 bg-transparent text-sm text-white placeholder:text-zinc-500 focus:outline-none"
                    />

                    {(editingMsg ? editingMsg.text : draft).trim() ? (
                      <button
                        type="submit"
                        className="rounded-full bg-gradient-to-r from-[#0095f6] to-[#3b82f6] px-4 py-1.5 text-xs font-semibold text-white shadow shadow-sky-500/25 hover:brightness-110 transition"
                      >
                        {editingMsg ? <Check className="h-4 w-4" /> : "Send"}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          sendPayload({ msgType: "text", body: "❤️" })
                        }
                        title="Send heart"
                        className="p-1.5 text-zinc-300 hover:text-rose-500 transition"
                      >
                        <Heart className="h-5 w-5" />
                      </button>
                    )}
                  </div>
                </form>
              </footer>
            )}
          </>
        )}
      </div>

      {/* Right Frosted Glass "Details & Safety" Drawer */}
      {detailsOpen && (
        <div className="fixed inset-0 z-40 flex justify-end">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-sm"
            onClick={() => setDetailsOpen(false)}
          />
          <aside className="relative z-50 flex h-full w-80 max-w-[88vw] flex-col border-l border-white/[0.08] bg-[#0b0b10]/95 backdrop-blur-2xl text-zinc-100 shadow-2xl">
            <div className="flex h-[68px] items-center justify-between border-b border-white/[0.07] px-5">
              <span className="text-base font-bold tracking-tight text-white">
                Details &amp; Safety
              </span>
              <button
                onClick={() => setDetailsOpen(false)}
                className="rounded-full p-1 text-zinc-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* Grouped Privacy Card */}
              <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] p-4 space-y-4">
                {activeDm && activeDm.status === "accepted" && (
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-medium text-white">
                        Vanish Mode
                      </div>
                      <div className="text-xs text-zinc-400">
                        Disappears when turned off
                      </div>
                    </div>
                    <TogglePill
                      checked={activeDm.vanishMode}
                      onChange={() =>
                        socket.emit("dm:toggle-vanish", {
                          threadId: activeDm.threadId,
                          enabled: !activeDm.vanishMode,
                        })
                      }
                    />
                  </div>
                )}

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">
                      Auto-hide on tab switch
                    </div>
                    <div className="text-xs text-zinc-400">
                      Blur when switching windows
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
                      Safe photo blur
                    </div>
                    <div className="text-xs text-zinc-400">
                      Blur images from strangers
                    </div>
                  </div>
                  <TogglePill
                    checked={safeImageBlur}
                    onChange={() => setSafeImageBlur((v) => !v)}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">
                      Clean language filter
                    </div>
                    <div className="text-xs text-zinc-400">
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
                    <div className="text-xs text-zinc-400">
                      Disable selecting text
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
                    <div className="text-xs text-zinc-400">
                      Gentle chime on message
                    </div>
                  </div>
                  <TogglePill
                    checked={soundEnabled}
                    onChange={() => setSoundEnabled((v) => !v)}
                  />
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-medium text-white">
                      Private alerts
                    </div>
                    <div className="text-xs text-zinc-400">
                      Hides text in notifications
                    </div>
                  </div>
                  <TogglePill
                    checked={browserNotifs}
                    onChange={handleToggleNotifications}
                  />
                </div>
              </div>

              {/* Grouped Tools Card */}
              <div className="rounded-2xl border border-white/[0.07] bg-white/[0.03] p-4 space-y-3.5 text-sm">
                <button
                  onClick={() => {
                    setDetailsOpen(false);
                    setEditProfileOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 text-white hover:opacity-80"
                >
                  <UserCog className="h-4 w-4 text-[#38a1ff]" />
                  <span>Edit Profile &amp; Password</span>
                </button>

                <button
                  onClick={() => {
                    setDetailsOpen(false);
                    setPinSetupOpen(true);
                  }}
                  className="flex w-full items-center justify-between text-white hover:opacity-80"
                >
                  <span className="flex items-center gap-2.5">
                    <ShieldAlert className="h-4 w-4 text-[#0095f6]" />
                    <span>4-Digit App Lock</span>
                  </span>
                  <span className="text-xs text-zinc-400">
                    {appPin ? "ON" : "OFF"}
                  </span>
                </button>

                <button
                  onClick={() => {
                    setDetailsOpen(false);
                    setShareLinkOpen(true);
                  }}
                  className="flex w-full items-center gap-2.5 text-[#38a1ff] hover:opacity-80"
                >
                  <Link2 className="h-4 w-4" />
                  <span>Share /u/{currentUser.username} Link</span>
                </button>
              </div>

              {activePeer && (
                <div className="rounded-2xl border border-rose-500/20 bg-rose-500/[0.04] p-4 space-y-3 text-sm">
                  <button
                    onClick={() => {
                      socket.emit("safety:block", {
                        targetUserId: activePeer.id,
                      });
                      setDetailsOpen(false);
                    }}
                    className="flex w-full items-center gap-2.5 text-rose-400 hover:opacity-80"
                  >
                    <Ban className="h-4 w-4" />
                    <span>Block @{activePeer.username}</span>
                  </button>

                  <button
                    onClick={() => {
                      setDetailsOpen(false);
                      setReportTarget({
                        id: activePeer.id,
                        username: activePeer.username,
                      });
                    }}
                    className="flex w-full items-center gap-2.5 text-rose-500 hover:opacity-80"
                  >
                    <ShieldAlert className="h-4 w-4" />
                    <span>Report @{activePeer.username}</span>
                  </button>
                </div>
              )}

              <button
                onClick={onLogout}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border border-white/[0.07] bg-white/[0.04] py-3 text-xs font-semibold text-rose-400 hover:bg-white/[0.08] transition"
              >
                <LogOut className="h-4 w-4" />
                <span>Log Out</span>
              </button>
            </div>
          </aside>
        </div>
      )}

      {/* Modals */}
      <ShareLinkModal
        open={shareLinkOpen}
        onClose={() => setShareLinkOpen(false)}
        username={currentUser.username}
        isGuest={currentUser.isGuest}
      />

      <ViewOnceModal
        media={viewOnceMedia}
        onClose={() => setViewOnceMedia(null)}
      />

      <ReportModal
        targetUsername={reportTarget?.username || null}
        onClose={() => setReportTarget(null)}
        onSubmit={(reason) => {
          if (reportTarget) {
            socket.emit("safety:report", {
              targetUserId: reportTarget.id,
              reason,
            });
          }
          setReportTarget(null);
        }}
      />

      <PinSetupModal
        open={pinSetupOpen}
        hasExistingPin={Boolean(appPin)}
        onClose={() => setPinSetupOpen(false)}
        onSavePin={savePin}
        onRemovePin={removePin}
      />

      <PinLockOverlay
        locked={isPinLocked && Boolean(appPin)}
        expectedPin={appPin || ""}
        onUnlock={() => setIsPinLocked(false)}
        onPanicExit={triggerPanicExit}
      />

      <LinkGuardModal
        url={pendingExternalUrl}
        onClose={() => setPendingExternalUrl(null)}
      />

      <MediaLightboxModal
        url={lightboxUrl}
        onClose={() => setLightboxUrl(null)}
      />

      <EditProfileModal
        open={editProfileOpen}
        user={currentUser}
        onClose={() => setEditProfileOpen(false)}
        onSave={async (patch) => {
          const ack = await new Promise<{
            ok?: boolean;
            error?: string;
            user?: PublicUser;
          }>((resolve) => {
            socket.emit("user:update-profile", patch, resolve);
          });
          if (!ack?.ok || !ack.user) {
            return ack?.error || "Could not update profile.";
          }
          onUpdateUser(ack.user);
          return null;
        }}
      />

      {activeCall && (
        <CallOverlay
          socket={socket}
          session={activeCall}
          onUpdateStatus={(status) =>
            setActiveCall((prev) => (prev ? { ...prev, status } : null))
          }
          onClose={(noticeText) => {
            setActiveCall(null);
            if (noticeText) {
              setNotices((prev) => [
                ...prev,
                {
                  id: `call-notice-${Date.now()}`,
                  text: noticeText,
                  createdAt: Date.now(),
                  severity: "info",
                },
              ]);
            }
          }}
        />
      )}
    </div>
  );
}
