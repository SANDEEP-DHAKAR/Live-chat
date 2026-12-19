import type { DecryptedMessageContent, EncryptedPayload } from "./types";

const ROOM_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PASS_CHARS = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$";
const FINGERPRINT_EMOJIS = [
  "🛡️",
  "🔐",
  "🔑",
  "🌿",
  "🧭",
  "⚡",
  "❄️",
  "🌊",
  "🪐",
  "🕊️",
  "💎",
  "🔥",
  "🦉",
  "🌙",
  "🍀",
  "🛰️",
];

export const AVATAR_COLORS = [
  "#10b981",
  "#06b6d4",
  "#3b82f6",
  "#8b5cf6",
  "#ec4899",
  "#f59e0b",
  "#14b8a6",
  "#6366f1",
];

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isWebCryptoAvailable(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.crypto !== "undefined" &&
    typeof window.crypto.subtle !== "undefined"
  );
}

export function normalizeRoomCode(code: string): string {
  return code
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "")
    .slice(0, 24);
}

export function generateRoomCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let out = "KVC-";
  for (let i = 0; i < 8; i += 1) {
    if (i === 4) out += "-";
    out += ROOM_CHARS[bytes[i] % ROOM_CHARS.length];
  }
  return out;
}

export function generatePassphrase(length = 16): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += PASS_CHARS[bytes[i] % PASS_CHARS.length];
  }
  return out;
}

export interface DerivedVaultCredentials {
  roomCode: string;
  authHash: string;
  encryptionKey: CryptoKey;
  fingerprintEmojis: string;
  fingerprintHex: string;
}

async function sha256Bytes(input: string): Promise<Uint8Array<ArrayBuffer>> {
  const encoded = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", encoded);
  return new Uint8Array(digest);
}

export async function deriveVaultCredentials(
  rawRoomCode: string,
  passphrase: string
): Promise<DerivedVaultCredentials> {
  if (!isWebCryptoAvailable()) {
    throw new Error(
      "Web Crypto API requires HTTPS or localhost. Please open this app over HTTPS or http://localhost."
    );
  }

  const roomCode = normalizeRoomCode(rawRoomCode);
  const cleanPass = passphrase.trim();
  if (roomCode.length < 4) {
    throw new Error("Room code must be at least 4 characters.");
  }
  if (cleanPass.length < 4) {
    throw new Error("Passphrase / PIN must be at least 4 characters.");
  }

  const authBytes = await sha256Bytes(`kavach-auth-v1:${roomCode}:${cleanPass}`);
  const authHash = Array.from(authBytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  const fpBytes = await sha256Bytes(`kavach-fp-v1:${roomCode}:${cleanPass}`);
  const fingerprintEmojis = Array.from(fpBytes.slice(0, 5))
    .map((b) => FINGERPRINT_EMOJIS[b % FINGERPRINT_EMOJIS.length])
    .join(" ");
  const fingerprintHex = Array.from(fpBytes.slice(5, 9))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();

  const saltFull = await sha256Bytes(`kavach-e2ee-salt-v1:${roomCode}`);
  const salt = saltFull.slice(0, 16);

  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(cleanPass),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );

  const encryptionKey = await crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations: 120000,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );

  return {
    roomCode,
    authHash,
    encryptionKey,
    fingerprintEmojis,
    fingerprintHex,
  };
}

export async function encryptPayload(
  key: CryptoKey,
  content: DecryptedMessageContent
): Promise<EncryptedPayload> {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const plaintext = new TextEncoder().encode(JSON.stringify(content));
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    plaintext
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    iv: bytesToBase64(iv),
  };
}

export async function decryptPayload(
  key: CryptoKey,
  payload: EncryptedPayload
): Promise<DecryptedMessageContent> {
  const iv = base64ToBytes(payload.iv);
  const ciphertext = base64ToBytes(payload.ciphertext);
  const plainBuffer = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    ciphertext
  );
  const decoded = new TextDecoder().decode(plainBuffer);
  const parsed = JSON.parse(decoded) as DecryptedMessageContent;
  if (!parsed || typeof parsed.text !== "string") {
    throw new Error("Invalid decrypted message format");
  }
  return parsed;
}
