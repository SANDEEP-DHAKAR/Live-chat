"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Socket } from "socket.io-client";
import { detectMediaType, uploadMediaFile } from "@/lib/media";
import { newId, type PendingMessage } from "@/lib/pending";
import { playMessageSound } from "@/lib/sounds";
import type {
  ActiveCallSession,
  CallType,
  ChatMessage,
  DmThreadSummary,
  IceServer,
  PublicUser,
  ReplyPreview,
} from "@/lib/types";
import type { FirstMessage } from "./AppEntry";
import { CallOverlay } from "./CallOverlay";
import { ChatWindow } from "./chat/ChatWindow";
import type { MessageActions } from "./chat/MessageItem";
import { Sidebar } from "./chat/Sidebar";
import {
  ChatDetails,
  LinkDialog,
  MediaViewer,
  ReportDialog,
  SendMediaDialog,
} from "./ChatDialogs";
import { SettingsPanel } from "./SettingsPanel";

interface OpenAck {
  ok?: boolean;
  error?: string;
  thread?: DmThreadSummary;
  messages?: ChatMessage[];
  hasMore?: boolean;
}

type SimpleAck = { ok?: boolean; error?: string };

function snippetOf(msg: ChatMessage): string {
  if (msg.msgType === "image") return "Photo";
  if (msg.msgType === "video") return "Video";
  if (msg.msgType === "audio") return "Voice message";
  return msg.body.slice(0, 80);
}

export function MessengerApp({
  socket,
  authToken,
  currentUser,
  initialUsername,
  firstMessage,
  onUpdateUser,
  onNewToken,
  onSignOut,
  onSessionEnded,
}: {
  socket: Socket;
  authToken: string;
  currentUser: PublicUser;
  initialUsername: string | null;
  firstMessage: FirstMessage | null;
  onUpdateUser: (user: PublicUser) => void;
  onNewToken: (token: string) => void;
  onSignOut: () => void;
  onSessionEnded: () => void;
}) {
  const myId = currentUser.id;
  const [threads, setThreads] = useState<DmThreadSummary[] | null>(null);
  const [active, setActive] = useState<DmThreadSummary | null>(null);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [pending, setPending] = useState<PendingMessage[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [replyTo, setReplyTo] = useState<ReplyPreview | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(
    null
  );
  const [typing, setTyping] = useState(false);
  const [call, setCall] = useState<ActiveCallSession | null>(null);
  const [online, setOnline] = useState(true);
  const [toast, setToast] = useState<string | null>(null);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [reporting, setReporting] = useState<PublicUser | null>(null);
  const [linkToOpen, setLinkToOpen] = useState<string | null>(null);
  const [fileToSend, setFileToSend] = useState<File | null>(null);
  const [viewer, setViewer] = useState<{
    kind: "image" | "video";
    url: string;
    viewOnce: boolean;
  } | null>(null);

  const activeRef = useRef(active);
  activeRef.current = active;
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const openRequestRef = useRef(0);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined
  );
  const sentTypingRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startedRef = useRef(false);

  const activeId = active?.threadId ?? null;

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast]);

  const refreshThreads = useCallback(() => {
    socket.emit("dm:list", {}, (res: { threads?: DmThreadSummary[] }) => {
      if (res?.threads) setThreads(res.threads);
    });
  }, [socket]);

  const clearChat = useCallback(() => {
    openRequestRef.current += 1;
    setActive(null);
    setMessages([]);
    setReplyTo(null);
    setEditing(null);
    setTyping(false);
    setDetailsOpen(false);
  }, []);

  const deliver = useCallback(
    async (item: PendingMessage) => {
      const update = (patch: Partial<PendingMessage>) =>
        setPending((prev) =>
          prev.map((p) => (p.id === item.id ? { ...p, ...patch } : p))
        );
      update({ error: undefined });
      try {
        let body = item.uploadedUrl ?? item.body;
        if (item.file && !item.uploadedUrl) {
          body = (await uploadMediaFile(item.file, authToken)).url;
          update({ uploadedUrl: body });
        }
        const res: SimpleAck = await socket
          .timeout(20000)
          .emitWithAck("chat:send", {
            id: item.id,
            threadId: item.threadId,
            msgType: item.msgType,
            body,
            viewOnce: item.viewOnce,
            replyTo: item.replyTo,
          });
        if (!res.ok) throw new Error(res.error || "Not sent.");
        setPending((prev) => prev.filter((p) => p.id !== item.id));
        if (item.file) URL.revokeObjectURL(item.body);
      } catch (err) {
        const message = err instanceof Error ? err.message : "";
        update({
          error: /timed out|disconnected|fetch/i.test(message)
            ? "Not sent. Check your connection."
            : message || "Not sent.",
        });
      }
    },
    [socket, authToken]
  );

  const queue = useCallback(
    (
      threadId: string,
      content: Pick<PendingMessage, "msgType" | "body"> &
        Partial<Pick<PendingMessage, "file" | "viewOnce" | "replyTo">>
    ) => {
      const item: PendingMessage = {
        viewOnce: false,
        ...content,
        id: newId(),
        threadId,
        createdAt: Date.now(),
      };
      setPending((prev) => [...prev, item]);
      void deliver(item);
    },
    [deliver]
  );

  const openChat = useCallback(
    (
      target: { targetUserId: string } | { targetUsername: string },
      onOpened?: (thread: DmThreadSummary) => void
    ) => {
      const request = ++openRequestRef.current;
      socket.emit("dm:open-with-user", target, (res: OpenAck) => {
        if (request !== openRequestRef.current) return;
        if (!res?.ok || !res.thread) {
          setToast(res?.error || "Couldn't open this chat.");
          return;
        }
        // Lets the phone's back button return to the list
        if (!window.history.state?.kavachChat) {
          window.history.pushState({ kavachChat: true }, "");
        }
        setActive(res.thread);
        setMessages(res.messages ?? []);
        setHasMore(Boolean(res.hasMore));
        setReplyTo(null);
        setEditing(null);
        setTyping(false);
        refreshThreads();
        onOpened?.(res.thread);
      });
    },
    [socket, refreshThreads]
  );

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    refreshThreads();
    if (
      initialUsername &&
      initialUsername.toLowerCase() !== currentUser.username
    ) {
      openChat({ targetUsername: initialUsername }, (thread) => {
        if (!firstMessage) return;
        if (firstMessage.send) {
          queue(thread.threadId, { msgType: "text", body: firstMessage.text });
        } else {
          setDrafts((d) => ({ ...d, [thread.threadId]: firstMessage.text }));
        }
      });
    }
  }, [
    refreshThreads,
    openChat,
    queue,
    initialUsername,
    firstMessage,
    currentUser.username,
  ]);

  useEffect(() => {
    const onPopState = (e: PopStateEvent) => {
      if (!e.state?.kavachChat) clearChat();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [clearChat]);

  const unreadTotal =
    threads?.reduce((sum, t) => sum + t.unreadCount, 0) ?? 0;
  useEffect(() => {
    document.title = unreadTotal > 0 ? `(${unreadTotal}) Kavach` : "Kavach";
  }, [unreadTotal]);

  // "Seen" should mean seen: wait until the tab is actually visible
  const markSeen = useCallback(() => {
    const thread = activeRef.current;
    if (thread?.status === "accepted" && !document.hidden) {
      socket.emit("chat:mark-seen", { threadId: thread.threadId });
    }
  }, [socket]);

  useEffect(() => {
    document.addEventListener("visibilitychange", markSeen);
    return () => document.removeEventListener("visibilitychange", markSeen);
  }, [markSeen]);

  useEffect(() => {
    let refreshTimer: ReturnType<typeof setTimeout> | undefined;
    const patchMessage = (id: string, patch: Partial<ChatMessage>) =>
      setMessages((prev) =>
        prev.map((m) => (m.id === id ? { ...m, ...patch } : m))
      );
    const patchActive = (threadId: string, patch: Partial<DmThreadSummary>) =>
      setActive((prev) =>
        prev?.threadId === threadId ? { ...prev, ...patch } : prev
      );

    /** Loads what was missed while offline into the chat that is open. */
    const resync = () => {
      const thread = activeRef.current;
      if (!thread) return;
      const before = new Set(messagesRef.current.map((m) => m.id));
      socket.emit(
        "dm:open-with-user",
        { targetUserId: thread.peer.id, markSeen: !document.hidden },
        (res: OpenAck) => {
          if (
            !res?.ok ||
            !res.thread ||
            activeRef.current?.threadId !== thread.threadId
          ) {
            return;
          }
          const fresh = res.messages ?? [];
          const freshIds = new Set(fresh.map((m) => m.id));
          setActive(res.thread);
          setHasMore(Boolean(res.hasMore));
          // Keep messages that arrived live while this was loading
          setMessages((prev) => [
            ...fresh,
            ...prev.filter((m) => !before.has(m.id) && !freshIds.has(m.id)),
          ]);
        }
      );
    };

    const handlers: Record<string, (data: never) => void> = {
      connect: () => setOnline(true),
      disconnect: () => setOnline(false),
      "session:invalid": () => onSessionEnded(),
      "session:ready": (d: { newToken?: string }) => {
        if (d.newToken) onNewToken(d.newToken);
        refreshThreads();
        resync();
      },
      "dm:refresh": () => {
        clearTimeout(refreshTimer);
        refreshTimer = setTimeout(refreshThreads, 120);
      },
      "chat:message": (msg: ChatMessage) => {
        const isOpen = activeRef.current?.threadId === msg.scopeId;
        if (isOpen) {
          setMessages((prev) =>
            prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]
          );
          if (msg.senderId !== myId) setTyping(false);
        }
        if (msg.senderId === myId) return;
        if (isOpen) markSeen();
        if (msg.msgType !== "call" && (!isOpen || document.hidden)) {
          playMessageSound();
        }
      },
      "chat:edited": (d: { messageId: string; newText: string }) =>
        patchMessage(d.messageId, { body: d.newText, isEdited: true }),
      "chat:deleted": (d: { messageId: string }) =>
        setMessages((prev) => prev.filter((m) => m.id !== d.messageId)),
      "chat:reaction": (d: {
        messageId: string;
        reactions: Record<string, string[]>;
      }) => patchMessage(d.messageId, { reactions: d.reactions }),
      "chat:viewed-once": (d: { messageId: string; viewedBy: string[] }) =>
        patchMessage(d.messageId, { viewedBy: d.viewedBy }),
      "chat:seen-update": (d: { messageIds: string[]; viewerId: string }) => {
        const ids = new Set(d.messageIds);
        setMessages((prev) =>
          prev.map((m) => (ids.has(m.id) ? { ...m, seenBy: [d.viewerId] } : m))
        );
      },
      "chat:typing-state": (d: { threadId: string; isTyping: boolean }) => {
        if (activeRef.current?.threadId !== d.threadId) return;
        clearTimeout(typingTimerRef.current);
        setTyping(d.isTyping);
        if (d.isTyping) {
          typingTimerRef.current = setTimeout(() => setTyping(false), 6000);
        }
      },
      "dm:status-changed": (d: {
        threadId: string;
        status: DmThreadSummary["status"];
      }) => patchActive(d.threadId, { status: d.status }),
      "dm:vanish-changed": (d: { threadId: string; vanishMode: boolean }) => {
        patchActive(d.threadId, { vanishMode: d.vanishMode });
        if (!d.vanishMode && activeRef.current?.threadId === d.threadId) {
          setMessages((prev) => prev.filter((m) => !m.vanish));
        }
      },
      "presence:update": (d: { userId: string; online: boolean }) => {
        const update = (t: DmThreadSummary) =>
          t.peer.id === d.userId
            ? { ...t, peer: { ...t.peer, online: d.online } }
            : t;
        setThreads((prev) => prev?.map(update) ?? null);
        setActive((prev) => prev && update(prev));
      },
      "call:incoming": (d: {
        callId: string;
        callType: CallType;
        caller: PublicUser;
        iceServers: IceServer[];
      }) => {
        setToast(null);
        setCall({
          callId: d.callId,
          callType: d.callType,
          peer: d.caller,
          direction: "incoming",
          iceServers: d.iceServers,
        });
      },
    };

    for (const [event, handler] of Object.entries(handlers)) {
      socket.on(event, handler as (data: unknown) => void);
    }
    return () => {
      clearTimeout(refreshTimer);
      for (const [event, handler] of Object.entries(handlers)) {
        socket.off(event, handler as (data: unknown) => void);
      }
    };
  }, [socket, myId, refreshThreads, markSeen, onNewToken, onSessionEnded]);

  const stopTyping = useCallback(() => {
    if (!sentTypingRef.current) return;
    clearTimeout(sentTypingRef.current);
    sentTypingRef.current = null;
    socket.emit("chat:typing", {
      threadId: activeRef.current?.threadId,
      isTyping: false,
    });
  }, [socket]);

  const changeDraft = (value: string) => {
    if (editing) {
      setEditing({ ...editing, text: value });
      return;
    }
    if (!activeId) return;
    setDrafts((d) => ({ ...d, [activeId]: value }));
    if (!value.trim()) {
      stopTyping();
      return;
    }
    if (sentTypingRef.current) clearTimeout(sentTypingRef.current);
    else socket.emit("chat:typing", { threadId: activeId, isTyping: true });
    sentTypingRef.current = setTimeout(stopTyping, 3000);
  };

  const report = (res: SimpleAck) => {
    if (!res?.ok) setToast(res?.error || "Something went wrong.");
  };

  const send = () => {
    if (!activeId) return;
    if (editing) {
      const newText = editing.text.trim();
      if (newText) {
        socket.emit("chat:edit", { messageId: editing.id, newText }, report);
      }
      setEditing(null);
      return;
    }
    const body = (drafts[activeId] ?? "").trim();
    if (!body) return;
    stopTyping();
    setDrafts((d) => ({ ...d, [activeId]: "" }));
    setReplyTo(null);
    queue(activeId, { msgType: "text", body, replyTo: replyTo ?? undefined });
  };

  const loadMore = () => {
    if (!activeId || !messages[0]) return;
    socket.emit(
      "dm:history",
      { threadId: activeId, before: messages[0].createdAt },
      (res: OpenAck) => {
        if (!res?.ok || activeRef.current?.threadId !== activeId) return;
        setMessages((prev) => {
          const known = new Set(prev.map((m) => m.id));
          const older = (res.messages ?? []).filter((m) => !known.has(m.id));
          return [...older, ...prev];
        });
        setHasMore(Boolean(res.hasMore));
      }
    );
  };

  const startCall = (callType: CallType) => {
    if (!active || call) return;
    const { peer, threadId } = active;
    socket.emit(
      "call:start",
      { threadId, callType },
      (res: SimpleAck & { callId?: string; iceServers?: IceServer[] }) => {
        if (!res?.ok || !res.callId) {
          setToast(res?.error || "Couldn't start the call.");
          return;
        }
        setToast(null);
        setCall({
          callId: res.callId,
          callType,
          peer,
          direction: "outgoing",
          iceServers: res.iceServers ?? [],
        });
      }
    );
  };

  const leaveChat = () => {
    if (window.history.state?.kavachChat) window.history.back();
    else clearChat();
  };

  const answerRequest = (accept: boolean) => {
    if (!activeId) return;
    socket.emit(
      accept ? "dm:accept" : "dm:decline",
      { threadId: activeId },
      report
    );
    if (!accept) leaveChat();
  };

  const blockOrReport = (peer: PublicUser, reason?: string) => {
    socket.emit(
      reason ? "safety:report" : "safety:block",
      { targetUserId: peer.id, reason },
      (res: SimpleAck) => {
        report(res);
        if (!res?.ok) return;
        setToast(`${peer.displayName} is blocked.`);
        if (activeRef.current?.peer.id === peer.id) leaveChat();
      }
    );
    setReporting(null);
    setDetailsOpen(false);
  };

  const actions: MessageActions = {
    onReact: (msg, emoji) =>
      socket.emit("chat:react", { messageId: msg.id, emoji }),
    onReply: (msg) => {
      setEditing(null);
      setReplyTo({
        id: msg.id,
        senderUsername: msg.senderUsername,
        snippet: snippetOf(msg),
      });
    },
    onEdit: (msg) => {
      setReplyTo(null);
      setEditing({ id: msg.id, text: msg.body });
    },
    onUnsend: (msg) => {
      socket.emit("chat:delete", { messageId: msg.id }, report);
    },
    onOpenLink: setLinkToOpen,
    onOpenImage: (url) => setViewer({ kind: "image", url, viewOnce: false }),
    onOpenViewOnce: (msg) => {
      socket.emit(
        "chat:view-once",
        { messageId: msg.id },
        (res: SimpleAck & { body?: string }) => {
          if (res?.ok && res.body) {
            setViewer({
              kind: msg.msgType === "video" ? "video" : "image",
              url: res.body,
              viewOnce: true,
            });
          } else report(res);
        }
      );
    },
  };

  return (
    <div className="flex h-dvh overflow-hidden">
      <aside
        className={`w-full shrink-0 md:block md:w-88 md:border-r md:border-line ${
          active ? "hidden" : ""
        }`}
      >
        <Sidebar
          socket={socket}
          currentUser={currentUser}
          threads={threads}
          activeThreadId={activeId}
          onOpen={(user) => openChat({ targetUserId: user.id })}
          onOpenSettings={() => setSettingsOpen(true)}
        />
      </aside>

      <main
        className={`min-w-0 flex-1 flex-col md:flex ${active ? "flex" : "hidden"}`}
      >
        {active ? (
          <ChatWindow
            key={active.threadId}
            thread={active}
            currentUserId={myId}
            messages={messages}
            pending={pending.filter((p) => p.threadId === active.threadId)}
            hasMore={hasMore}
            typing={typing}
            draft={editing ? editing.text : drafts[active.threadId] ?? ""}
            replyTo={replyTo}
            editing={Boolean(editing)}
            actions={actions}
            onLoadMore={loadMore}
            onBack={leaveChat}
            onOpenDetails={() => setDetailsOpen(true)}
            onCall={startCall}
            onAnswerRequest={answerRequest}
            onReport={() => setReporting(active.peer)}
            onDraftChange={changeDraft}
            onSend={send}
            onVoice={(body) =>
              queue(active.threadId, { msgType: "audio", body })
            }
            onPickFile={(file) =>
              detectMediaType(file)
                ? setFileToSend(file)
                : setToast("Only photos and videos can be sent.")
            }
            onCancelContext={() => {
              setReplyTo(null);
              setEditing(null);
            }}
            onRetry={(item) => void deliver(item)}
            onDiscard={(item) =>
              setPending((prev) => prev.filter((p) => p.id !== item.id))
            }
            onError={setToast}
          />
        ) : (
          <p className="m-auto text-lg text-muted">
            Choose a chat to start messaging
          </p>
        )}
      </main>

      {(!online || toast) && (
        <p
          role="status"
          className="pointer-events-none fixed left-1/2 top-20 z-[60] max-w-[calc(100%-2rem)] -translate-x-1/2 rounded-xl bg-ink px-4 py-2.5 text-[15px] font-medium text-bg shadow-lg"
        >
          {toast ?? "Reconnecting…"}
        </p>
      )}

      {settingsOpen && (
        <SettingsPanel
          socket={socket}
          user={currentUser}
          onUpdateUser={onUpdateUser}
          onNewToken={onNewToken}
          onSignOut={onSignOut}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      {detailsOpen && active && (
        <ChatDetails
          socket={socket}
          thread={active}
          onClose={() => setDetailsOpen(false)}
          onBlock={() => blockOrReport(active.peer)}
          onReport={() => {
            setDetailsOpen(false);
            setReporting(active.peer);
          }}
        />
      )}
      {reporting && (
        <ReportDialog
          name={reporting.displayName}
          onClose={() => setReporting(null)}
          onSubmit={(reason) => blockOrReport(reporting, reason)}
        />
      )}
      {linkToOpen && (
        <LinkDialog url={linkToOpen} onClose={() => setLinkToOpen(null)} />
      )}
      {fileToSend && activeId && (
        <SendMediaDialog
          file={fileToSend}
          onClose={() => setFileToSend(null)}
          onSend={(viewOnce) => {
            queue(activeId, {
              msgType: detectMediaType(fileToSend)?.kind ?? "image",
              body: URL.createObjectURL(fileToSend),
              file: fileToSend,
              viewOnce,
            });
            setFileToSend(null);
          }}
        />
      )}
      {viewer && <MediaViewer {...viewer} onClose={() => setViewer(null)} />}

      {call && (
        <CallOverlay
          key={call.callId}
          socket={socket}
          session={call}
          onClose={(notice) => {
            setCall(null);
            if (notice) setToast(notice);
          }}
        />
      )}
    </div>
  );
}
