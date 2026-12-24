import crypto from "node:crypto";

/** How long a view-once link works after opening. The file is erased after this. */
export const VIEW_ONCE_LINK_MS = 5 * 60 * 1000;

const AVATAR_COLORS = [
  "#2563c9",
  "#c02660",
  "#7a3aa8",
  "#0c7a57",
  "#b4540a",
  "#0b7490",
];

// Replaced at startup, before the server accepts any request
let AUTH_SECRET = crypto.randomBytes(32).toString("hex");

export function setAuthSecret(secret: string): void {
  AUTH_SECRET = secret;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, "hex");
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

export function signToken(userId: string): string {
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, iat: Date.now() }),
    "utf8"
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyToken(token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(payload)
    .digest("base64url");
  const bufA = Buffer.from(sig, "utf8");
  const bufB = Buffer.from(expectedSig, "utf8");
  if (bufA.length !== bufB.length || !crypto.timingSafeEqual(bufA, bufB)) {
    return null;
  }
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    ) as { uid?: string };
    return typeof parsed.uid === "string" ? parsed.uid : null;
  } catch {
    return null;
  }
}

export function sanitizeUsername(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, "")
    .slice(0, 24);
}

export function sanitizeDisplayName(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.replace(/[\r\n\t<>]/g, "").trim().slice(0, 32);
  return cleaned || fallback;
}

export function sanitizeColor(raw: unknown): string {
  if (typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw)) return raw;
  return AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
}

export function signMediaId(id: string): string {
  return crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(`media:${id}`)
    .digest("base64url");
}

export function verifyMediaSig(id: string, sig: string): boolean {
  const expected = signMediaId(id);
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function createViewOnceUrl(id: string): string {
  const exp = Date.now() + VIEW_ONCE_LINK_MS;
  return `/api/media/${id}?exp=${exp}&sig=${signMediaId(`${id}:${exp}`)}`;
}

export function verifyMediaRequest(id: string, params: URLSearchParams): boolean {
  const sig = params.get("sig") || "";
  const exp = params.get("exp");
  if (exp === null) return verifyMediaSig(id, sig);
  return Number(exp) > Date.now() && verifyMediaSig(`${id}:${exp}`, sig);
}

/** Returns the media id only for a permanent link that this server issued. */
export function parseMediaUrl(body: string): string | null {
  const match = /^\/api\/media\/([0-9a-f-]{36})\?sig=([\w-]+)$/.exec(body);
  return match && verifyMediaSig(match[1], match[2]) ? match[1] : null;
}

/** Reduces an untrusted "next" value to a path on this site. */
export function safeNextPath(raw: unknown): string {
  if (typeof raw !== "string" || !raw.startsWith("/")) return "/";
  try {
    const base = "http://internal.invalid";
    const parsed = new URL(raw, base);
    if (parsed.origin !== base) return "/";
    // "/.//host" normalizes to "//host", which browsers treat as another site
    return parsed.pathname.replace(/^\/+/, "/");
  } catch {
    return "/";
  }
}

export function signOAuthState(nextPath: string): string {
  const payload = Buffer.from(
    JSON.stringify({ n: crypto.randomBytes(8).toString("hex"), next: nextPath }),
    "utf8"
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(`oauth:${payload}`)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifyOAuthState(state: string): { next: string } | null {
  const parts = state.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expected = crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(`oauth:${payload}`)
    .digest("base64url");
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    ) as { next?: string };
    return { next: safeNextPath(parsed.next) };
  } catch {
    return null;
  }
}
