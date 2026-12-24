import type { ReplyPreview } from "./types";

/** A message shown right away while it is still on its way to the server. */
export interface PendingMessage {
  id: string;
  threadId: string;
  msgType: "text" | "image" | "video" | "audio";
  /** Text, audio data, or a local preview address for a file. */
  body: string;
  file?: File;
  uploadedUrl?: string;
  viewOnce: boolean;
  replyTo?: ReplyPreview;
  createdAt: number;
  error?: string;
}

/** crypto.randomUUID is missing on plain http pages, e.g. testing over Wi-Fi. */
export function newId(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
