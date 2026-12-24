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

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 200;
const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "12345678",
  "123456789",
  "1234567890",
  "11111111",
  "00000000",
  "87654321",
  "qwertyuiop",
  "qwerty123",
  "iloveyou",
  "abcd1234",
  "india123",
]);

/** The stored value for accounts that only sign in with Google. */
export const GOOGLE_ONLY = "GOOGLE_OAUTH_ONLY";

/** Returns what is wrong with a new password, or null if it is fine. */
export function passwordProblem(password: string, username: string): string | null {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters.`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) return "That password is too long.";
  const lower = password.toLowerCase();
  if (COMMON_PASSWORDS.has(lower) || lower === username.toLowerCase()) {
    return "That password is too easy to guess. Choose another one.";
  }
  return null;
}

// The async version runs off the main thread, so logins don't stall the chat
const scrypt = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) =>
    crypto.scrypt(password, salt, 64, (err, key) =>
      err ? reject(err) : resolve(key)
    )
  );

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${(await scrypt(password, salt)).toString("hex")}`;
}

/** A stored value that no password matches; unique, so guest sessions differ. */
export const unusablePassword = () => `none.${crypto.randomBytes(16).toString("hex")}`;

/**
 * Takes as long for a missing or password-less account as for a real one, so
 * the response time does not reveal which accounts exist.
 */
export async function verifyPassword(
  password: string,
  storedHash: string | undefined
): Promise<boolean> {
  const [salt, keyHex] = (storedHash ?? "").split(":");
  const derived = await scrypt(
    password.slice(0, MAX_PASSWORD_LENGTH + 1),
    salt || "no-such-account"
  );
  const expected = Buffer.from(keyHex || "", "hex");
  return (
    expected.length === derived.length && crypto.timingSafeEqual(expected, derived)
  );
}

const hmac = (value: string) =>
  crypto.createHmac("sha256", AUTH_SECRET).update(value).digest("base64url");

function sameText(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

/** Changes whenever the password does, without revealing anything about it. */
export const credentialMark = (userId: string, passwordHash: string): string =>
  hmac(`mark:${userId}:${passwordHash}`).slice(0, 22);

export function signToken(userId: string, mark: string): string {
  const payload = Buffer.from(
    JSON.stringify({ uid: userId, iat: Date.now(), mark }),
    "utf8"
  ).toString("base64url");
  return `${payload}.${hmac(payload)}`;
}

export function readToken(
  token: string
): { userId: string; issuedAt: number; mark: string | null } | null {
  const [payload, sig, extra] = token.split(".");
  if (!payload || !sig || extra !== undefined) return null;
  if (!sameText(sig, hmac(payload))) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    ) as { uid?: unknown; iat?: unknown; mark?: unknown };
    if (typeof parsed.uid !== "string" || typeof parsed.iat !== "number") {
      return null;
    }
    return {
      userId: parsed.uid,
      issuedAt: parsed.iat,
      mark: typeof parsed.mark === "string" ? parsed.mark : null,
    };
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

export const signMediaId = (id: string): string => hmac(`media:${id}`);

export const verifyMediaSig = (id: string, sig: string): boolean =>
  sameText(sig, signMediaId(id));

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

const OAUTH_STATE_MS = 10 * 60 * 1000;

/** The nonce also goes into a cookie, which ties the sign-in to one browser. */
export function createOAuthState(nextPath: string): { state: string; nonce: string } {
  const nonce = crypto.randomBytes(16).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({ nonce, next: nextPath, exp: Date.now() + OAUTH_STATE_MS }),
    "utf8"
  ).toString("base64url");
  return { state: `${payload}.${hmac(`oauth:${payload}`)}`, nonce };
}

/** `valid` is false for a state that expired or began in another browser. */
export function readOAuthState(
  state: string,
  cookieNonce: string
): { next: string; valid: boolean } {
  const [payload = "", sig = ""] = state.split(".");
  if (!sameText(sig, hmac(`oauth:${payload}`))) return { next: "/", valid: false };
  try {
    const parsed = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    ) as { nonce?: string; next?: string; exp?: number };
    return {
      next: safeNextPath(parsed.next),
      valid:
        Boolean(parsed.nonce) &&
        sameText(cookieNonce, parsed.nonce ?? "") &&
        Number(parsed.exp) > Date.now(),
    };
  } catch {
    return { next: "/", valid: false };
  }
}
