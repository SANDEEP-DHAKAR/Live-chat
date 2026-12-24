"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Check, ImagePlus, Mic, Trash2, X } from "lucide-react";
import { blobToDataUrl } from "@/lib/media";
import type { ReplyPreview } from "@/lib/types";

const MAX_VOICE_SECONDS = 90;

export function Composer({
  value,
  onChange,
  onSend,
  onVoice,
  onPickFile,
  onError,
  replyTo,
  editing,
  onCancelContext,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  onVoice: (dataUrl: string) => void;
  onPickFile: (file: File) => void;
  onError: (text: string) => void;
  replyTo: ReplyPreview | null;
  editing: boolean;
  onCancelContext: () => void;
}) {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const keepRef = useRef(false);
  const [recordedSec, setRecordedSec] = useState<number | null>(null);
  const recording = recordedSec !== null;

  // Grow with the text, up to about six lines
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [value, recording]);

  useEffect(() => {
    if (replyTo || editing) inputRef.current?.focus();
  }, [replyTo, editing]);

  const finishRecording = (keep: boolean) => {
    keepRef.current = keep;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
  };

  useEffect(() => {
    if (!recording) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      const sec = Math.floor((Date.now() - startedAt) / 1000);
      setRecordedSec(sec);
      if (sec >= MAX_VOICE_SECONDS) finishRecording(true);
    }, 250);
    return () => clearInterval(timer);
  }, [recording]);

  // Leaving the chat discards a recording in progress
  useEffect(() => () => finishRecording(false), []);

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream, { audioBitsPerSecond: 32000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        setRecordedSec(null);
        if (!keepRef.current) return;
        const dataUrl = await blobToDataUrl(
          new Blob(chunks, { type: recorder.mimeType || "audio/webm" })
        );
        if (dataUrl.length > 650_000) {
          onError("That voice message is too long. Try a shorter one.");
        } else if (dataUrl.length > 700) {
          onVoice(dataUrl);
        }
      };
      recorderRef.current = recorder;
      recorder.start();
      setRecordedSec(0);
    } catch {
      onError("Allow microphone access in your browser to record.");
    }
  };

  if (recording) {
    return (
      <div className="flex items-center gap-2 px-3 py-2.5">
        <button
          onClick={() => finishRecording(false)}
          className="icon-btn text-danger"
          aria-label="Discard recording"
        >
          <Trash2 className="h-5 w-5" />
        </button>
        <p className="flex flex-1 items-center gap-2.5" role="status">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-danger" />
          Recording
          <span className="tabular-nums text-muted">
            {Math.floor(recordedSec / 60)}:
            {(recordedSec % 60).toString().padStart(2, "0")}
          </span>
        </p>
        <button
          onClick={() => finishRecording(true)}
          className="icon-btn bg-accent text-white hover:bg-accent-hover!"
          aria-label="Send voice message"
        >
          <ArrowUp className="h-5 w-5" />
        </button>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSend();
        inputRef.current?.focus();
      }}
      className="px-3 py-2.5"
    >
      {(replyTo || editing) && (
        <div className="mb-1 flex items-center gap-2 pl-3 text-sm">
          <p className="min-w-0 flex-1 truncate text-muted">
            <span className="font-medium text-ink">
              {editing ? "Editing message" : "Replying to "}
            </span>
            {!editing && replyTo?.snippet}
          </p>
          <button
            type="button"
            onClick={onCancelContext}
            className="icon-btn h-9 w-9"
            aria-label="Cancel"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      <div className="flex items-end gap-1">
        <input
          ref={fileRef}
          type="file"
          accept="image/*,video/*,.heic,.heif"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) onPickFile(file);
          }}
        />
        {!editing && (
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            className="icon-btn"
            aria-label="Send a photo or video"
            title="Photo or video"
          >
            <ImagePlus className="h-5 w-5" />
          </button>
        )}
        <textarea
          ref={inputRef}
          value={value}
          rows={1}
          maxLength={4000}
          placeholder="Message"
          aria-label="Message"
          onChange={(e) => onChange(e.target.value)}
          onPaste={(e) => {
            const file = e.clipboardData.files[0];
            if (file && !editing) {
              e.preventDefault();
              onPickFile(file);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && (replyTo || editing)) onCancelContext();
            // Touch keyboards have no Shift+Enter, so there Enter adds a line
            const isTouch = window.matchMedia("(pointer: coarse)").matches;
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              !isTouch
            ) {
              e.preventDefault();
              onSend();
            }
          }}
          className="min-h-11 flex-1 resize-none rounded-[1.375rem] bg-bubble px-4 py-2.5 text-base leading-6 placeholder:text-muted focus:outline-none"
        />
        {value.trim() ? (
          <button
            type="submit"
            // Keeps the phone keyboard open after sending
            onMouseDown={(e) => e.preventDefault()}
            className="icon-btn bg-accent text-white hover:bg-accent-hover!"
            aria-label={editing ? "Save" : "Send"}
          >
            {editing ? <Check className="h-5 w-5" /> : <ArrowUp className="h-5 w-5" />}
          </button>
        ) : (
          <button
            type="button"
            onClick={startRecording}
            className="icon-btn"
            aria-label="Record a voice message"
            title="Voice message"
          >
            <Mic className="h-5 w-5" />
          </button>
        )}
      </div>
    </form>
  );
}
