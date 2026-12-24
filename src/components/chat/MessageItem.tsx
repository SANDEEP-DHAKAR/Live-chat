"use client";

import { useEffect, useRef, useState } from "react";
import {
  Copy,
  CornerUpLeft,
  Download,
  EllipsisVertical,
  Pencil,
  Phone,
  Trash2,
  Video,
} from "lucide-react";
import { splitTextWithLinks } from "@/lib/safety";
import type { ChatMessage } from "@/lib/types";
import { VoiceNote } from "./VoiceNote";

const REACTIONS = ["❤️", "😂", "😮", "😢", "🙏", "👍"];

export const formatTime = (ts: number) =>
  new Date(ts).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

export interface MessageActions {
  onReact: (msg: ChatMessage, emoji: string) => void;
  onReply: (msg: ChatMessage) => void;
  onEdit: (msg: ChatMessage) => void;
  onUnsend: (msg: ChatMessage) => void;
  onOpenLink: (url: string) => void;
  onOpenImage: (url: string) => void;
  onOpenViewOnce: (msg: ChatMessage) => void;
}

interface Props extends MessageActions {
  msg: ChatMessage;
  mine: boolean;
  /** Whether the next message continues this one's group. */
  joined: boolean;
  hideMedia: boolean;
  menuOpen: boolean;
  /** Set for messages that are still being sent. */
  footer?: React.ReactNode;
  onToggleMenu: (id: string | null) => void;
}

function CallLine({ msg }: { msg: ChatMessage }) {
  // Older entries start with an emoji
  const text = msg.body.replace(/^[^A-Za-z]+/, "");
  const Icon = text.startsWith("Video") ? Video : Phone;
  return (
    <p className="my-4 flex items-center justify-center gap-2 text-sm text-muted">
      <Icon className="h-4 w-4" aria-hidden="true" />
      {text}, {formatTime(msg.createdAt)}
    </p>
  );
}

function Media({
  msg,
  hidden,
  onOpenImage,
}: {
  msg: ChatMessage;
  hidden: boolean;
  onOpenImage: (url: string) => void;
}) {
  const [broken, setBroken] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const label = msg.msgType === "video" ? "video" : "photo";

  if (hidden && !revealed) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setRevealed(true);
        }}
        className="rounded-2xl bg-bubble px-5 py-8 text-[15px] font-medium"
      >
        Show {label} from someone new
      </button>
    );
  }
  if (broken) {
    return (
      <a
        href={msg.body}
        download
        onClick={(e) => e.stopPropagation()}
        className="flex items-center gap-2 rounded-2xl bg-bubble px-4 py-3 text-[15px] font-medium text-ink"
      >
        <Download className="h-5 w-5" />
        Download {label}
      </a>
    );
  }
  if (msg.msgType === "video") {
    return (
      <video
        src={msg.body}
        controls
        playsInline
        preload="metadata"
        onError={() => setBroken(true)}
        className="max-h-96 w-auto max-w-full rounded-2xl bg-black"
      />
    );
  }
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpenImage(msg.body);
      }}
      aria-label="Open photo"
      className="block"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={msg.body}
        alt="Shared photo"
        onError={() => setBroken(true)}
        className="max-h-96 min-h-16 w-auto min-w-16 max-w-full rounded-2xl bg-bubble object-cover"
      />
    </button>
  );
}

export function MessageItem(props: Props) {
  const { msg, mine, joined, hideMedia, menuOpen, footer, onToggleMenu } = props;
  const menuRef = useRef<HTMLDivElement | null>(null);
  const isPending = footer !== undefined;

  useEffect(() => {
    if (menuOpen) menuRef.current?.scrollIntoView({ block: "nearest" });
  }, [menuOpen]);

  if (msg.msgType === "call") return <CallLine msg={msg} />;

  const isMedia = msg.msgType === "image" || msg.msgType === "video";
  const opened = msg.viewedBy.length > 0;
  const reactions = Object.entries(msg.reactions);
  const bubble = `rounded-[1.25rem] px-4 py-2.5 ${
    mine ? "bg-accent text-white" : "bg-bubble text-ink"
  } ${joined ? "" : mine ? "rounded-br-md" : "rounded-bl-md"} ${
    msg.vanish ? "border border-dashed border-current" : ""
  }`;

  const toggleMenu = () => {
    if (isPending || window.getSelection()?.toString()) return;
    onToggleMenu(menuOpen ? null : msg.id);
  };
  const run = (action: () => void) => () => {
    onToggleMenu(null);
    action();
  };

  const menuButton =
    "flex items-center gap-2 rounded-lg px-3 py-2.5 text-[15px] hover:bg-hover";

  return (
    <div
      className={`group flex flex-col ${mine ? "items-end" : "items-start"} ${
        joined ? "mb-0.5" : "mb-3"
      }`}
    >
      <div
        className={`flex max-w-[82%] items-center gap-1 sm:max-w-[70%] ${
          mine ? "flex-row-reverse" : ""
        }`}
      >
        <div
          onClick={toggleMenu}
          className={`min-w-0 ${isPending ? "opacity-70" : "cursor-pointer"}`}
        >
          {msg.replyTo && (
            <p className="mb-1 truncate border-l-2 border-line pl-2 text-sm text-muted">
              {msg.replyTo.snippet}
            </p>
          )}

          {isMedia && msg.viewOnce ? (
            <button
              type="button"
              disabled={isPending || opened}
              onClick={(e) => {
                e.stopPropagation();
                props.onOpenViewOnce(msg);
              }}
              className={`${bubble} flex items-center gap-2.5 font-medium disabled:opacity-60`}
            >
              <span
                aria-hidden="true"
                className="flex h-6 w-6 items-center justify-center rounded-full border-2 border-current text-xs font-bold"
              >
                1
              </span>
              {opened
                ? "Opened"
                : `${mine ? "View-once" : "View"} ${
                    msg.msgType === "video" ? "video" : "photo"
                  }`}
            </button>
          ) : isMedia ? (
            <Media msg={msg} hidden={hideMedia} onOpenImage={props.onOpenImage} />
          ) : msg.msgType === "audio" ? (
            <div className={bubble}>
              <VoiceNote src={msg.body} mine={mine} />
            </div>
          ) : (
            <div className={bubble}>
              <p className="whitespace-pre-wrap break-words leading-snug [overflow-wrap:anywhere]">
                {splitTextWithLinks(msg.body).map((seg, i) =>
                  seg.type === "link" ? (
                    <button
                      key={i}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        props.onOpenLink(seg.value);
                      }}
                      className="break-all text-left underline underline-offset-2"
                    >
                      {seg.value}
                    </button>
                  ) : (
                    <span key={i}>{seg.value}</span>
                  )
                )}
              </p>
            </div>
          )}
        </div>

        {!isPending && (
          <button
            type="button"
            onClick={() => onToggleMenu(menuOpen ? null : msg.id)}
            aria-label="Message options"
            aria-expanded={menuOpen}
            className="icon-btn h-9 w-9 text-muted opacity-0 focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:hidden"
          >
            <EllipsisVertical className="h-4 w-4" />
          </button>
        )}
      </div>

      {reactions.length > 0 && (
        <div className="-mt-1.5 flex gap-1 px-2">
          {reactions.map(([emoji, users]) => (
            <button
              key={emoji}
              onClick={() => props.onReact(msg, emoji)}
              aria-label={`${emoji} ${users.length}`}
              className="rounded-full border border-line bg-raised px-2 py-0.5 text-sm"
            >
              {emoji}
              {users.length > 1 && ` ${users.length}`}
            </button>
          ))}
        </div>
      )}

      {menuOpen && (
        <div
          ref={menuRef}
          className="mt-1.5 rounded-2xl border border-line bg-raised p-1.5 shadow-lg"
        >
          <div className="flex">
            {REACTIONS.map((emoji) => (
              <button
                key={emoji}
                onClick={run(() => props.onReact(msg, emoji))}
                aria-label={`React ${emoji}`}
                className="h-11 w-11 rounded-full text-2xl hover:bg-hover"
              >
                {emoji}
              </button>
            ))}
          </div>
          <div className="mt-1 grid grid-cols-2 border-t border-line pt-1">
            <button className={menuButton} onClick={run(() => props.onReply(msg))}>
              <CornerUpLeft className="h-4 w-4" /> Reply
            </button>
            {msg.msgType === "text" && (
              <button
                className={menuButton}
                onClick={run(
                  () => void navigator.clipboard?.writeText(msg.body).catch(() => {})
                )}
              >
                <Copy className="h-4 w-4" /> Copy
              </button>
            )}
            {mine && msg.msgType === "text" && (
              <button className={menuButton} onClick={run(() => props.onEdit(msg))}>
                <Pencil className="h-4 w-4" /> Edit
              </button>
            )}
            {mine && (
              <button
                className={`${menuButton} text-danger`}
                onClick={run(() => props.onUnsend(msg))}
              >
                <Trash2 className="h-4 w-4" /> Unsend
              </button>
            )}
          </div>
          <p className="px-3 pb-1 pt-1.5 text-sm text-muted">
            {formatTime(msg.createdAt)}
            {msg.isEdited && ", edited"}
          </p>
        </div>
      )}

      {footer}
    </div>
  );
}
