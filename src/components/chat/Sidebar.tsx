"use client";

import { useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import { Check, Link2, Search, X } from "lucide-react";
import type { DmThreadSummary, PublicUser } from "@/lib/types";
import { Avatar } from "../Avatar";

function formatWhen(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) {
    return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  const isThisWeek = now.getTime() - ts < 6 * 86_400_000;
  return date.toLocaleDateString(
    [],
    isThisWeek ? { weekday: "short" } : { day: "numeric", month: "short" }
  );
}

export function Sidebar({
  socket,
  currentUser,
  threads,
  activeThreadId,
  onOpen,
  onOpenSettings,
}: {
  socket: Socket;
  currentUser: PublicUser;
  threads: DmThreadSummary[] | null;
  activeThreadId: string | null;
  onOpen: (user: PublicUser) => void;
  onOpenSettings: () => void;
}) {
  const [tab, setTab] = useState<"chats" | "requests">("chats");
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<PublicUser[] | null>(null);
  const [copied, setCopied] = useState(false);

  const isRequest = (t: DmThreadSummary) =>
    t.status === "pending" && t.initiatorId !== currentUser.id;
  const requests = threads?.filter(isRequest) ?? [];
  const chats = threads?.filter((t) => !isRequest(t)) ?? [];
  const search = query.trim();
  const activeIsChat = chats.some((t) => t.threadId === activeThreadId);

  // An accepted request moves to Chats, so follow it there
  useEffect(() => {
    if (activeIsChat) setTab("chats");
  }, [activeIsChat, activeThreadId]);

  useEffect(() => {
    setResults(null);
    if (!search) return;
    let active = true;
    const timer = setTimeout(() => {
      socket.emit(
        "users:search",
        { query: search },
        (res: { users?: PublicUser[] }) => {
          if (active) setResults(res?.users ?? []);
        }
      );
    }, 200);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [search, socket]);

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(
        `${window.location.origin}/u/${currentUser.username}`
      );
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onOpenSettings();
    }
  };

  const inviteButton = currentUser.isGuest ? (
    <button onClick={onOpenSettings} className="btn btn-primary">
      Create an account to get your link
    </button>
  ) : (
    <button onClick={copyLink} className="btn btn-primary">
      {copied ? <Check className="h-5 w-5" /> : <Link2 className="h-5 w-5" />}
      {copied ? "Link copied" : "Copy my chat link"}
    </button>
  );

  const row = (
    user: PublicUser,
    body: React.ReactNode,
    active: boolean,
    key: string
  ) => (
    <li key={key}>
      <button
        onClick={() => {
          setQuery("");
          onOpen(user);
        }}
        aria-current={active || undefined}
        className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left ${
          active ? "bg-hover" : "hover:bg-hover"
        }`}
      >
        <Avatar user={user} showOnline className="h-12 w-12 text-base" />
        {body}
      </button>
    </li>
  );

  const threadRow = (t: DmThreadSummary) => {
    const unread = t.unreadCount > 0 && t.threadId !== activeThreadId;
    const last = t.lastMessage;
    return row(
      t.peer,
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline justify-between gap-2">
          <span className="truncate font-semibold">{t.peer.displayName}</span>
          {last && (
            <span className="shrink-0 text-sm text-muted">
              {formatWhen(last.createdAt)}
            </span>
          )}
        </span>
        <span className="mt-0.5 flex items-center justify-between gap-2">
          <span
            className={`truncate text-[15px] ${
              unread ? "font-medium text-ink" : "text-muted"
            }`}
          >
            {last?.senderId === currentUser.id && last.msgType !== "call"
              ? "You: "
              : ""}
            {last ? last.preview.replace(/^(📹|📞)\s*/u, "") : "No messages yet"}
          </span>
          {unread && (
            <span className="flex h-6 min-w-6 shrink-0 items-center justify-center rounded-full bg-accent px-1.5 text-sm font-semibold text-white">
              {t.unreadCount > 99 ? "99+" : t.unreadCount}
            </span>
          )}
        </span>
      </span>,
      t.threadId === activeThreadId,
      t.threadId
    );
  };

  const tabButton = (id: typeof tab, label: string, count: number) => (
    <button
      role="tab"
      aria-selected={tab === id}
      onClick={() => setTab(id)}
      className={`flex-1 border-b-2 py-3 text-[15px] font-semibold ${
        tab === id
          ? "border-accent text-ink"
          : "border-transparent text-muted hover:text-ink"
      }`}
    >
      {label}
      {count > 0 && ` (${count})`}
    </button>
  );

  const list = tab === "chats" ? chats : requests;

  return (
    <div className="flex h-full flex-col bg-panel">
      <header className="flex items-center gap-3 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <h1 className="flex-1 text-2xl font-semibold tracking-tight">Kavach</h1>
        {!currentUser.isGuest && (
          <button
            onClick={copyLink}
            className="icon-btn"
            aria-label="Copy my chat link"
            title="Copy my chat link"
          >
            {copied ? (
              <Check className="h-5 w-5 text-ok" />
            ) : (
              <Link2 className="h-5 w-5" />
            )}
          </button>
        )}
        <button
          onClick={onOpenSettings}
          aria-label="Your profile and settings"
          title="Profile and settings"
          className="rounded-full"
        >
          <Avatar user={currentUser} className="h-10 w-10 text-sm" />
        </button>
      </header>

      <div className="relative px-4 py-2">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-7 top-1/2 h-5 w-5 -translate-y-1/2 text-muted"
        />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Find people"
          aria-label="Find people"
          autoCapitalize="none"
          spellCheck={false}
          className="field py-2.5 pl-11 pr-11"
        />
        {query && (
          <button
            onClick={() => setQuery("")}
            aria-label="Clear search"
            className="absolute right-4 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center text-muted"
          >
            <X className="h-5 w-5" />
          </button>
        )}
      </div>

      {search ? (
        <ul className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
          {results?.map((u) =>
            row(
              u,
              <span className="min-w-0">
                <span className="block truncate font-semibold">
                  {u.displayName}
                </span>
                <span className="block truncate text-[15px] text-muted">
                  @{u.username}
                </span>
              </span>,
              false,
              u.id
            )
          )}
          {results?.length === 0 && (
            <li className="px-3 py-6 text-muted">
              No one matches “{search}”.
            </li>
          )}
        </ul>
      ) : (
        <>
          <div role="tablist" className="flex border-b border-line px-4">
            {tabButton("chats", "Chats", 0)}
            {tabButton("requests", "Requests", requests.length)}
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
            {list.map(threadRow)}
            {threads && list.length === 0 && (
              <li className="space-y-4 px-3 py-6">
                <p className="text-muted">
                  {tab === "chats"
                    ? "Share your link and people can message you without your number. You can also find someone by name above."
                    : "When someone new writes to you, their message waits here until you accept."}
                </p>
                {tab === "chats" && inviteButton}
              </li>
            )}
          </ul>
        </>
      )}
    </div>
  );
}
