"use client";

import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, Phone, Video } from "lucide-react";
import type { PendingMessage } from "@/lib/pending";
import type {
  CallType,
  ChatMessage,
  DmThreadSummary,
  ReplyPreview,
} from "@/lib/types";
import { Avatar } from "../Avatar";
import { Composer } from "./Composer";
import { MessageItem, type MessageActions } from "./MessageItem";

const GROUP_GAP_MS = 5 * 60 * 1000;

function dayLabel(ts: number): string {
  const day = new Date(ts).toDateString();
  if (day === new Date().toDateString()) return "Today";
  if (day === new Date(Date.now() - 86_400_000).toDateString()) {
    return "Yesterday";
  }
  return new Date(ts).toLocaleDateString([], {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
}

export function ChatWindow({
  thread,
  currentUserId,
  messages,
  pending,
  hasMore,
  typing,
  draft,
  replyTo,
  editing,
  actions,
  onLoadMore,
  onBack,
  onOpenDetails,
  onCall,
  onAnswerRequest,
  onReport,
  onDraftChange,
  onSend,
  onVoice,
  onPickFile,
  onCancelContext,
  onRetry,
  onDiscard,
  onError,
}: {
  thread: DmThreadSummary;
  currentUserId: string;
  messages: ChatMessage[];
  pending: PendingMessage[];
  hasMore: boolean;
  typing: boolean;
  draft: string;
  replyTo: ReplyPreview | null;
  editing: boolean;
  actions: MessageActions;
  onLoadMore: () => void;
  onBack: () => void;
  onOpenDetails: () => void;
  onCall: (type: CallType) => void;
  onAnswerRequest: (accept: boolean) => void;
  onReport: () => void;
  onDraftChange: (value: string) => void;
  onSend: () => void;
  onVoice: (dataUrl: string) => void;
  onPickFile: (file: File) => void;
  onCancelContext: () => void;
  onRetry: (item: PendingMessage) => void;
  onDiscard: (item: PendingMessage) => void;
  onError: (text: string) => void;
}) {
  const { peer } = thread;
  const isRequest =
    thread.status === "pending" && thread.initiatorId !== currentUserId;
  const [menuFor, setMenuFor] = useState<string | null>(null);

  // Follow new messages only while the reader is already at the bottom, and
  // hold the view still when older messages are added above.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const atBottomRef = useRef(true);
  const firstIdRef = useRef<string | undefined>(undefined);
  const heightRef = useRef(0);
  const viewHeightRef = useRef(0);
  const firstId = messages[0]?.id;

  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    if (firstIdRef.current && firstIdRef.current !== firstId && !atBottomRef.current) {
      el.scrollTop += el.scrollHeight - heightRef.current;
    }
    firstIdRef.current = firstId;
    heightRef.current = el.scrollHeight;
  }, [firstId, messages.length]);

  useLayoutEffect(() => {
    if (pending.length) atBottomRef.current = true;
  }, [pending.length]);

  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content) return;
    // Also covers photos loading and the phone keyboard opening
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current) el.scrollTop = el.scrollHeight;
      heightRef.current = el.scrollHeight;
      viewHeightRef.current = el.clientHeight;
    });
    observer.observe(content);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const known = new Set(messages.map((m) => m.id));
  const waiting = pending.filter((p) => !known.has(p.id));
  const lastSeenId = messages.findLast(
    (m) =>
      m.senderId === currentUserId &&
      m.msgType !== "call" &&
      m.seenBy.length > 0
  )?.id;

  const canCall = thread.status === "accepted";

  return (
    <section
      className="flex h-full flex-col"
      aria-label={`Chat with ${peer.displayName}`}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const file = e.dataTransfer.files[0];
        if (file && !isRequest) onPickFile(file);
      }}
    >
      <header className="flex shrink-0 items-center gap-1 border-b border-line px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <button
          onClick={onBack}
          className="icon-btn md:hidden"
          aria-label="Back to chats"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <button
          onClick={onOpenDetails}
          title="Chat details"
          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl px-2 py-1.5 text-left hover:bg-hover"
        >
          <Avatar user={peer} className="h-10 w-10 text-sm" />
          <span className="min-w-0">
            <span className="block truncate font-semibold leading-tight">
              {peer.displayName}
            </span>
            <span className="block truncate text-sm text-muted" role="status">
              {typing ? "Typing…" : peer.online ? "Online" : `@${peer.username}`}
            </span>
          </span>
        </button>
        {canCall && (
          <>
            <button
              onClick={() => onCall("audio")}
              className="icon-btn"
              aria-label="Audio call"
              title="Audio call"
            >
              <Phone className="h-5 w-5" />
            </button>
            <button
              onClick={() => onCall("video")}
              className="icon-btn"
              aria-label="Video call"
              title="Video call"
            >
              <Video className="h-6 w-6" />
            </button>
          </>
        )}
      </header>

      {thread.vanishMode && (
        <p className="shrink-0 border-b border-line px-4 py-2 text-center text-sm text-muted">
          Vanish mode is on. New messages are deleted when it&apos;s turned off.
        </p>
      )}

      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          // A resize also fires this; only a real scroll may stop the follow
          if (
            el.scrollHeight !== heightRef.current ||
            el.clientHeight !== viewHeightRef.current
          ) {
            return;
          }
          atBottomRef.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div ref={contentRef} className="mx-auto max-w-3xl px-4 py-5">
          {hasMore && (
            <button
              onClick={onLoadMore}
              className="btn btn-quiet mx-auto mb-4 flex py-2"
            >
              Show earlier messages
            </button>
          )}
          {messages.length + waiting.length === 0 && (
            <div className="flex flex-col items-center gap-3 py-16 text-center">
              <Avatar user={peer} className="h-20 w-20 text-2xl" />
              <div>
                <p className="text-lg font-semibold">{peer.displayName}</p>
                {peer.bio && <p className="text-muted">{peer.bio}</p>}
              </div>
              {thread.status === "pending" && (
                <p className="max-w-xs text-muted">
                  Your first message is sent as a request. You can call once
                  they accept.
                </p>
              )}
            </div>
          )}

          {messages.map((msg, i) => {
            const previous = messages[i - 1];
            const next = messages[i + 1];
            const newDay =
              !previous ||
              new Date(previous.createdAt).toDateString() !==
                new Date(msg.createdAt).toDateString();
            const joined =
              next?.senderId === msg.senderId &&
              next.msgType !== "call" &&
              next.createdAt - msg.createdAt < GROUP_GAP_MS;
            return (
              <Fragment key={msg.id}>
                {newDay && (
                  <p className="my-4 text-center text-sm text-muted">
                    {dayLabel(msg.createdAt)}
                  </p>
                )}
                <MessageItem
                  {...actions}
                  msg={msg}
                  mine={msg.senderId === currentUserId}
                  joined={joined}
                  hideMedia={isRequest}
                  menuOpen={menuFor === msg.id}
                  onToggleMenu={setMenuFor}
                />
                {msg.id === lastSeenId && waiting.length === 0 && (
                  <p className="-mt-2 mb-3 pr-1 text-right text-sm text-muted">
                    Seen
                  </p>
                )}
              </Fragment>
            );
          })}

          {waiting.map((p) => (
            <MessageItem
              key={p.id}
              {...actions}
              msg={{
                ...p,
                scopeType: "dm",
                scopeId: p.threadId,
                senderId: currentUserId,
                senderUsername: "",
                senderColor: "",
                viewedBy: [],
                vanish: false,
                isEdited: false,
                seenBy: [],
                reactions: {},
                expiresAt: null,
              }}
              mine
              joined={false}
              hideMedia={false}
              menuOpen={false}
              onToggleMenu={setMenuFor}
              footer={
                p.error ? (
                  <p role="alert" className="mt-1 text-right text-sm text-danger">
                    {p.error}{" "}
                    <button
                      onClick={() => onRetry(p)}
                      className="font-semibold underline"
                    >
                      Try again
                    </button>{" "}
                    <button
                      onClick={() => onDiscard(p)}
                      className="font-semibold underline"
                    >
                      Delete
                    </button>
                  </p>
                ) : (
                  <p className="mt-1 text-sm text-muted">Sending…</p>
                )
              }
            />
          ))}
        </div>
      </div>

      <footer className="mx-auto w-full max-w-3xl shrink-0 pb-[env(safe-area-inset-bottom)]">
        {isRequest ? (
          <div className="space-y-3 border-t border-line p-4">
            <p>
              <span className="font-semibold">{peer.displayName}</span> wants to
              message you. They won&apos;t see that you&apos;re online or have
              read this until you accept.
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => onAnswerRequest(true)}
                className="btn btn-primary flex-1"
              >
                Accept
              </button>
              <button
                onClick={() => onAnswerRequest(false)}
                className="btn btn-quiet flex-1"
              >
                Decline
              </button>
              <button onClick={onReport} className="btn btn-quiet text-danger">
                Report
              </button>
            </div>
          </div>
        ) : (
          <Composer
            value={draft}
            onChange={onDraftChange}
            onSend={onSend}
            onVoice={onVoice}
            onPickFile={onPickFile}
            onError={onError}
            replyTo={replyTo}
            editing={editing}
            onCancelContext={onCancelContext}
          />
        )}
      </footer>
    </section>
  );
}
