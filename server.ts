import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import crypto from "node:crypto";
import next from "next";
import { Server as SocketIOServer, type Socket } from "socket.io";
import {
  canonicalDmThreadId,
  dbBlockUser,
  dbCreateReport,
  dbCreateUser,
  dbDeleteMessage,
  dbDeleteVanishMessagesForScope,
  dbGetBlockRelations,
  dbGetMediaMeta,
  dbGetMediaRange,
  dbGetMessageById,
  dbGetMessages,
  dbGetOrCreateDmThread,
  dbGetThreadById,
  dbGetUserByGoogleIdOrEmail,
  dbGetUserById,
  dbGetUserByUsername,
  dbGetUserByUsernameOrEmail,
  dbGetUserThreads,
  dbLinkGoogleAccount,
  dbMarkMessageViewedOnce,
  dbMarkMessagesSeen,
  dbPruneExpiredMessages,
  dbSaveMedia,
  dbSaveMessage,
  dbSearchUsers,
  dbTouchThread,
  dbUnblockUser,
  dbUpdateMessageBody,
  dbUpdateMessageReactions,
  dbUpdateThreadStatus,
  dbUpdateThreadVanish,
  dbUpdateUserProfile,
  getOrCreateAuthSecret,
  initDb,
  toPublicUser,
  type StoredUser,
} from "./src/lib/db";
import type {
  CallType,
  ChatMessage,
  ChatScopeType,
  DmThreadSummary,
  LoungeRoomInfo,
  MessageKind,
  ReplyPreview,
} from "./src/lib/types";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "localhost";
const port = Number.parseInt(process.env.PORT || "3000", 10);

const LOUNGE_DEFS: Array<Omit<LoungeRoomInfo, "onlineCount">> = [
  {
    id: "chill",
    name: "#chill",
    topic: "Relaxed everyday conversations",
    emoji: "💬",
  },
  {
    id: "late-night",
    name: "#late-night",
    topic: "Calm late-night chats",
    emoji: "🌙",
  },
  {
    id: "study-tech",
    name: "#study-tech",
    topic: "Coding, college & career",
    emoji: "💻",
  },
  {
    id: "safe-vent",
    name: "#safe-vent",
    topic: "Judgment-free support space",
    emoji: "🕊️",
  },
];

const LOUNGE_IDS = new Set(LOUNGE_DEFS.map((r) => r.id));
const AVATAR_COLORS = [
  "#3797f0",
  "#e1306c",
  "#833ab4",
  "#10b981",
  "#f59e0b",
  "#06b6d4",
];

let AUTH_SECRET = "dev-fallback-secret";

const socketToUser = new Map<string, string>();
const userSockets = new Map<string, Set<string>>();
const matchQueue: string[] = [];
const activeMatches = new Map<string, { user1: string; user2: string }>();
const activeCalls = new Map<
  string,
  {
    callId: string;
    callerId: string;
    calleeId: string;
    callType: CallType;
    scopeType: "dm" | "match";
    scopeId: string;
    acceptedAt: number | null;
  }
>();
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const [salt, keyHex] = storedHash.split(":");
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, "hex");
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

function signToken(userId: string): string {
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

function verifyToken(token: string): string | null {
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

function sanitizeUsername(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.]/g, "")
    .slice(0, 24);
}

function sanitizeDisplayName(raw: unknown, fallback: string): string {
  if (typeof raw !== "string") return fallback;
  const cleaned = raw.replace(/[\r\n\t<>]/g, "").trim().slice(0, 32);
  return cleaned || fallback;
}

function sanitizeColor(raw: unknown): string {
  if (typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw)) return raw;
  return AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
}

function isUserOnline(userId: string): boolean {
  const set = userSockets.get(userId);
  return Boolean(set && set.size > 0);
}

function checkRateLimit(socketId: string): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(socketId);
  if (!entry || now >= entry.resetAt) {
    rateBuckets.set(socketId, { count: 1, resetAt: now + 10000 });
    return true;
  }
  if (entry.count >= 30) return false;
  entry.count += 1;
  return true;
}

function getLoungeList(io: SocketIOServer): LoungeRoomInfo[] {
  return LOUNGE_DEFS.map((r) => ({
    ...r,
    onlineCount: io.sockets.adapter.rooms.get(`lounge:${r.id}`)?.size || 0,
  }));
}

function previewTextForMessage(msg: ChatMessage): string {
  if (msg.msgType === "image") {
    return msg.viewOnce ? "Sent a view-once photo" : "Sent a photo";
  }
  if (msg.msgType === "video") {
    return msg.viewOnce ? "Sent a view-once video" : "Sent a video";
  }
  if (msg.msgType === "audio") {
    return "Sent a voice message";
  }
  if (msg.msgType === "call") {
    return msg.body;
  }
  return msg.body.slice(0, 70);
}

function signMediaId(id: string): string {
  return crypto
    .createHmac("sha256", AUTH_SECRET)
    .update(`media:${id}`)
    .digest("base64url");
}

function verifyMediaSig(id: string, sig: string): boolean {
  const expected = signMediaId(id);
  const a = Buffer.from(sig, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function buildUserDmSummaries(userId: string): Promise<DmThreadSummary[]> {
  const threads = await dbGetUserThreads(userId);
  const { allBlockedEitherWay } = await dbGetBlockRelations(userId);
  const summaries: DmThreadSummary[] = [];

  for (const t of threads) {
    const peerId = t.user1Id === userId ? t.user2Id : t.user1Id;
    if (allBlockedEitherWay.has(peerId)) continue;
    const peer = await dbGetUserById(peerId);
    if (!peer) continue;

    const msgs = await dbGetMessages("dm", t.id, 30);
    const last = msgs[msgs.length - 1];
    const unreadCount = msgs.filter(
      (m) => m.senderId !== userId && !m.seenBy.includes(userId)
    ).length;

    // Hide peer online status in unaccepted incoming requests for privacy
    const canSeeOnline =
      t.status === "accepted" || t.initiatorId === userId;

    summaries.push({
      threadId: t.id,
      peer: toPublicUser(peer, canSeeOnline ? isUserOnline(peer.id) : false),
      status: t.status,
      initiatorId: t.initiatorId,
      vanishMode: t.vanishMode,
      updatedAt: t.updatedAt,
      ...(last
        ? {
            lastMessage: {
              id: last.id,
              senderId: last.senderId,
              msgType: last.msgType,
              preview: previewTextForMessage(last),
              createdAt: last.createdAt,
            },
          }
        : {}),
      unreadCount,
    });
  }
  return summaries;
}

function attachSocketUser(socket: Socket, userId: string, io: SocketIOServer): void {
  const prevUserId = socketToUser.get(socket.id);
  if (prevUserId && prevUserId !== userId) {
    const prevSet = userSockets.get(prevUserId);
    prevSet?.delete(socket.id);
    if (prevSet && prevSet.size === 0) {
      userSockets.delete(prevUserId);
      io.emit("presence:update", { userId: prevUserId, online: false });
    }
    socket.leave(`user:${prevUserId}`);
  }

  socketToUser.set(socket.id, userId);
  let set = userSockets.get(userId);
  const wasOffline = !set || set.size === 0;
  if (!set) {
    set = new Set();
    userSockets.set(userId, set);
  }
  set.add(socket.id);
  socket.join(`user:${userId}`);

  if (wasOffline) {
    io.emit("presence:update", { userId, online: true });
  }
}

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

function sendJson(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>
): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 32 * 1024) {
      throw new Error("Request body too large.");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

function getRequestOrigin(req: IncomingMessage): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto =
    typeof protoHeader === "string"
      ? protoHeader.split(",")[0].trim()
      : "http";
  const hostHeader = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${port}`;
  const host =
    typeof hostHeader === "string"
      ? hostHeader.split(",")[0].trim()
      : `localhost:${port}`;
  return `${proto}://${host}`;
}

function signOAuthState(nextPath: string): string {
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

function verifyOAuthState(state: string): { next: string } | null {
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
    const nextPath =
      typeof parsed.next === "string" && parsed.next.startsWith("/")
        ? parsed.next
        : "/";
    return { next: nextPath };
  } catch {
    return null;
  }
}

async function generateUniqueUsername(rawSeed: string): Promise<string> {
  const base =
    rawSeed
      .toLowerCase()
      .replace(/[^a-z0-9_.]/g, "")
      .slice(0, 16) || "user";
  const padded = base.length >= 3 ? base : `${base}_user`;
  const existing = await dbGetUserByUsername(padded);
  if (!existing) return padded;
  for (let i = 0; i < 6; i += 1) {
    const candidate = `${padded.slice(0, 17)}_${crypto
      .randomInt(100, 9999)}`;
    if (!(await dbGetUserByUsername(candidate))) {
      return candidate;
    }
  }
  return `user_${crypto.randomBytes(3).toString("hex")}`;
}

app.prepare().then(async () => {
  await initDb();
  AUTH_SECRET = await getOrCreateAuthSecret();

  const httpServer = createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");

    const reqUrl = new URL(
      req.url || "/",
      `http://${req.headers.host || "localhost"}`
    );

    if (reqUrl.pathname === "/api/auth/providers" && req.method === "GET") {
      const googleEnabled = Boolean(
        process.env.GOOGLE_CLIENT_ID?.trim() &&
          process.env.GOOGLE_CLIENT_SECRET?.trim()
      );
      sendJson(res, 200, {
        ok: true,
        googleEnabled,
        redirectUri: `${getRequestOrigin(req)}/api/auth/google/callback`,
      });
      return;
    }

    if (reqUrl.pathname === "/api/auth/signup" && req.method === "POST") {
      try {
        const body = await readJsonBody(req);
        const username = sanitizeUsername(body.username);
        const password = typeof body.password === "string" ? body.password : "";
        if (username.length < 3) {
          sendJson(res, 400, {
            ok: false,
            error: "Username must be at least 3 letters or numbers.",
          });
          return;
        }
        if (password.length < 4) {
          sendJson(res, 400, {
            ok: false,
            error: "Password must be at least 4 characters.",
          });
          return;
        }
        const existing = await dbGetUserByUsername(username);
        if (existing) {
          sendJson(res, 409, {
            ok: false,
            error: "Username is already taken. Try logging in instead.",
          });
          return;
        }
        const user: StoredUser = {
          id: crypto.randomUUID(),
          username,
          displayName: sanitizeDisplayName(body.displayName, username),
          passwordHash: hashPassword(password),
          avatarColor: sanitizeColor(body.avatarColor),
          bio: "Safe chatting on Kavach",
          isGuest: false,
          createdAt: Date.now(),
        };
        await dbCreateUser(user);
        sendJson(res, 200, {
          ok: true,
          token: signToken(user.id),
          user: toPublicUser(user, true),
        });
      } catch (err) {
        console.error("Signup error:", err);
        sendJson(res, 500, {
          ok: false,
          error: "Could not create account. Please try again.",
        });
      }
      return;
    }

    if (reqUrl.pathname === "/api/auth/login" && req.method === "POST") {
      try {
        const body = await readJsonBody(req);
        const identifier =
          typeof body.username === "string" ? body.username.trim() : "";
        const password = typeof body.password === "string" ? body.password : "";
        if (!identifier || !password) {
          sendJson(res, 400, {
            ok: false,
            error: "Enter both username/email and password.",
          });
          return;
        }
        const user = await dbGetUserByUsernameOrEmail(identifier);
        if (!user || user.isGuest) {
          sendJson(res, 401, {
            ok: false,
            error: "Account not found. Check your username or Sign up.",
          });
          return;
        }
        if (user.passwordHash === "GOOGLE_OAUTH_ONLY") {
          sendJson(res, 401, {
            ok: false,
            error: "This account uses Google Sign-In. Click Continue with Google.",
          });
          return;
        }
        if (!verifyPassword(password, user.passwordHash)) {
          sendJson(res, 401, {
            ok: false,
            error: "Incorrect password. Please try again.",
          });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          token: signToken(user.id),
          user: toPublicUser(user, true),
        });
      } catch (err) {
        console.error("Login error:", err);
        sendJson(res, 500, {
          ok: false,
          error: "Login failed due to a server error.",
        });
      }
      return;
    }

    if (reqUrl.pathname === "/api/auth/guest" && req.method === "POST") {
      try {
        const body = await readJsonBody(req);
        const suffix = crypto.randomBytes(3).toString("hex");
        const username = `guest_${suffix}`;
        const displayName = sanitizeDisplayName(
          body.displayName,
          `Guest ${suffix.slice(0, 4)}`
        );
        const user: StoredUser = {
          id: crypto.randomUUID(),
          username,
          displayName,
          passwordHash: hashPassword(crypto.randomBytes(16).toString("hex")),
          avatarColor: sanitizeColor(body.avatarColor),
          bio: "Guest session",
          isGuest: true,
          createdAt: Date.now(),
        };
        await dbCreateUser(user);
        sendJson(res, 200, {
          ok: true,
          token: signToken(user.id),
          user: toPublicUser(user, true),
        });
      } catch (err) {
        console.error("Guest error:", err);
        sendJson(res, 500, { ok: false, error: "Could not start guest chat." });
      }
      return;
    }

    if (reqUrl.pathname === "/api/auth/google" && req.method === "GET") {
      const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
      const nextRaw = reqUrl.searchParams.get("next") || "/";
      const nextPath = nextRaw.startsWith("/") ? nextRaw : "/";

      if (!clientId || !clientSecret) {
        res.writeHead(302, {
          Location: `${nextPath}?auth_error=${encodeURIComponent(
            "Google Login is not configured yet (add GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET)."
          )}`,
        });
        res.end();
        return;
      }

      const redirectUri = `${getRequestOrigin(req)}/api/auth/google/callback`;
      const state = signOAuthState(nextPath);
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", redirectUri);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", "openid email profile");
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("prompt", "select_account");

      res.writeHead(302, { Location: authUrl.toString() });
      res.end();
      return;
    }

    if (
      reqUrl.pathname === "/api/auth/google/callback" &&
      req.method === "GET"
    ) {
      const stateParam = reqUrl.searchParams.get("state") || "";
      const verifiedState = verifyOAuthState(stateParam);
      const nextPath = verifiedState?.next || "/";

      const errorParam = reqUrl.searchParams.get("error");
      const code = reqUrl.searchParams.get("code");
      if (errorParam || !code || !verifiedState) {
        res.writeHead(302, {
          Location: `${nextPath}?auth_error=${encodeURIComponent(
            "Google sign-in was cancelled or invalid."
          )}`,
        });
        res.end();
        return;
      }

      try {
        const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || "";
        const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || "";
        const redirectUri = `${getRequestOrigin(req)}/api/auth/google/callback`;

        const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri,
            grant_type: "authorization_code",
          }).toString(),
        });

        const tokenJson = (await tokenRes.json()) as {
          access_token?: string;
          error?: string;
          error_description?: string;
        };
        if (!tokenRes.ok || !tokenJson.access_token) {
          throw new Error(
            [tokenJson.error, tokenJson.error_description]
              .filter(Boolean)
              .join(": ") || "Google token exchange failed"
          );
        }

        const profileRes = await fetch(
          "https://openidconnect.googleapis.com/v1/userinfo",
          {
            headers: {
              Authorization: `Bearer ${tokenJson.access_token}`,
            },
          }
        );
        const profile = (await profileRes.json()) as {
          sub?: string;
          email?: string;
          name?: string;
        };
        if (!profileRes.ok || !profile.sub) {
          throw new Error("Could not fetch Google profile");
        }

        let user = await dbGetUserByGoogleIdOrEmail(
          profile.sub,
          profile.email
        );
        if (user) {
          if (!user.googleId) {
            await dbLinkGoogleAccount(user.id, profile.sub, profile.email);
          }
        } else {
          const emailPrefix = profile.email
            ? profile.email.split("@")[0]
            : profile.name || "user";
          const username = await generateUniqueUsername(emailPrefix);
          user = {
            id: crypto.randomUUID(),
            username,
            displayName: sanitizeDisplayName(profile.name, username),
            passwordHash: "GOOGLE_OAUTH_ONLY",
            avatarColor: sanitizeColor(undefined),
            bio: "Safe chatting on Kavach",
            isGuest: false,
            email: profile.email || null,
            googleId: profile.sub,
            createdAt: Date.now(),
          };
          await dbCreateUser(user);
        }

        const sessionToken = signToken(user.id);
        res.writeHead(302, {
          Location: `${nextPath}#auth_token=${encodeURIComponent(
            sessionToken
          )}`,
        });
        res.end();
      } catch (err) {
        console.error("Google callback error:", err);
        const reason =
          err instanceof Error ? err.message.slice(0, 120) : "unknown error";
        res.writeHead(302, {
          Location: `${nextPath}?auth_error=${encodeURIComponent(
            `Google sign-in failed (${reason}).`
          )}`,
        });
        res.end();
      }
      return;
    }

    if (reqUrl.pathname === "/api/media" && req.method === "POST") {
      try {
        const token =
          typeof req.headers["x-auth-token"] === "string"
            ? req.headers["x-auth-token"]
            : "";
        const userId = verifyToken(token);
        if (!userId) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Unauthorized." }));
          return;
        }

        const contentType = String(req.headers["content-type"] || "")
          .split(";")[0]
          .trim()
          .toLowerCase();

        if (
          !contentType.startsWith("image/") &&
          !contentType.startsWith("video/")
        ) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              ok: false,
              error: "Only image and video files are allowed.",
            })
          );
          return;
        }

        const maxBytes = 25 * 1024 * 1024;
        const chunks: Buffer[] = [];
        let total = 0;
        let tooLarge = false;

        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.length;
          if (total > maxBytes) {
            tooLarge = true;
            break;
          }
          chunks.push(buf);
        }

        if (tooLarge || total === 0) {
          res.writeHead(tooLarge ? 413 : 400, {
            "Content-Type": "application/json",
          });
          res.end(
            JSON.stringify({
              ok: false,
              error: tooLarge
                ? "File exceeds 25 MB limit."
                : "Empty file upload.",
            })
          );
          return;
        }

        const mediaId = crypto.randomUUID();
        const buffer = Buffer.concat(chunks);
        await dbSaveMedia(mediaId, userId, contentType, buffer);
        const sig = signMediaId(mediaId);

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            url: `/api/media/${mediaId}?sig=${encodeURIComponent(sig)}`,
          })
        );
      } catch (err) {
        console.error("Media upload error:", err);
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Upload failed." }));
      }
      return;
    }

    if (reqUrl.pathname.startsWith("/api/media/") && req.method === "GET") {
      try {
        const mediaId = reqUrl.pathname.slice("/api/media/".length);
        const sig = reqUrl.searchParams.get("sig") || "";
        if (!mediaId || !verifyMediaSig(mediaId, sig)) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }

        const meta = await dbGetMediaMeta(mediaId);
        if (!meta || meta.totalSize <= 0) {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }

        const safeHeaders: Record<string, string> = {
          "Content-Type": meta.mimeType,
          "Accept-Ranges": "bytes",
          "Cache-Control": "private, max-age=86400",
        };
        if (meta.mimeType.includes("svg")) {
          safeHeaders["Content-Security-Policy"] = "sandbox";
        }

        const rangeHeader = req.headers.range;
        if (rangeHeader) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
          if (!match) {
            res.writeHead(416, {
              "Content-Range": `bytes */${meta.totalSize}`,
            });
            res.end();
            return;
          }
          const start = match[1] ? Number.parseInt(match[1], 10) : 0;
          const end = match[2]
            ? Math.min(meta.totalSize - 1, Number.parseInt(match[2], 10))
            : meta.totalSize - 1;

          if (start < 0 || start >= meta.totalSize || end < start) {
            res.writeHead(416, {
              "Content-Range": `bytes */${meta.totalSize}`,
            });
            res.end();
            return;
          }

          const slice = await dbGetMediaRange(mediaId, start, end);
          if (!slice) {
            res.writeHead(404);
            res.end("Not Found");
            return;
          }

          res.writeHead(206, {
            ...safeHeaders,
            "Content-Range": `bytes ${start}-${end}/${meta.totalSize}`,
            "Content-Length": String(slice.length),
          });
          res.end(slice);
          return;
        }

        const full = await dbGetMediaRange(mediaId, 0, meta.totalSize - 1);
        if (!full) {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }
        res.writeHead(200, {
          ...safeHeaders,
          "Content-Length": String(full.length),
        });
        res.end(full);
      } catch (err) {
        console.error("Media stream error:", err);
        res.writeHead(500);
        res.end("Server Error");
      }
      return;
    }

    handle(req, res);
  });

  const io = new SocketIOServer(httpServer, {
    path: "/api/socket",
    addTrailingSlash: false,
    cors: {
      origin: dev ? "*" : false,
    },
    maxHttpBufferSize: 1e6,
  });

  setInterval(() => {
    void dbPruneExpiredMessages().catch(() => {});
  }, 15000);

  io.on("connection", (socket) => {
    socket.on(
      "auth:lookup-username",
      async (
        data: { username?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const username = sanitizeUsername(data?.username);
        if (!username) {
          ack?.({ ok: false, error: "User not found." });
          return;
        }
        const user = await dbGetUserByUsername(username);
        if (!user || user.isGuest) {
          ack?.({ ok: false, error: "User not found." });
          return;
        }
        ack?.({ ok: true, user: toPublicUser(user, isUserOnline(user.id)) });
      }
    );

    socket.on(
      "auth:signup",
      async (
        data: {
          username?: string;
          password?: string;
          displayName?: string;
          avatarColor?: string;
        },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const username = sanitizeUsername(data?.username);
        const password =
          typeof data?.password === "string" ? data.password : "";

        if (username.length < 3) {
          ack?.({
            ok: false,
            error: "Username must be at least 3 letters/numbers.",
          });
          return;
        }
        if (password.length < 4) {
          ack?.({
            ok: false,
            error: "Password must be at least 4 characters.",
          });
          return;
        }

        const existing = await dbGetUserByUsername(username);
        if (existing) {
          ack?.({ ok: false, error: "Username is already taken." });
          return;
        }

        const user: StoredUser = {
          id: crypto.randomUUID(),
          username,
          displayName: sanitizeDisplayName(data?.displayName, username),
          passwordHash: hashPassword(password),
          avatarColor: sanitizeColor(data?.avatarColor),
          bio: "Safe chatting on Kavach",
          isGuest: false,
          createdAt: Date.now(),
        };

        await dbCreateUser(user);
        attachSocketUser(socket, user.id, io);
        const token = signToken(user.id);

        ack?.({
          ok: true,
          token,
          user: toPublicUser(user, true),
        });
      }
    );

    socket.on(
      "auth:login",
      async (
        data: { username?: string; password?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        try {
          const identifier =
            typeof data?.username === "string" ? data.username.trim() : "";
          const password =
            typeof data?.password === "string" ? data.password : "";
          const user = await dbGetUserByUsernameOrEmail(identifier);

          if (!user || user.isGuest) {
            ack?.({ ok: false, error: "Account not found." });
            return;
          }
          if (
            user.passwordHash === "GOOGLE_OAUTH_ONLY" ||
            !verifyPassword(password, user.passwordHash)
          ) {
            ack?.({ ok: false, error: "Invalid username or password." });
            return;
          }

          attachSocketUser(socket, user.id, io);
          const token = signToken(user.id);
          ack?.({
            ok: true,
            token,
            user: toPublicUser(user, true),
          });
        } catch (err) {
          console.error("Socket auth:login error:", err);
          ack?.({ ok: false, error: "Login failed." });
        }
      }
    );

    socket.on(
      "auth:guest",
      async (
        data: { displayName?: string; avatarColor?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const suffix = crypto.randomBytes(3).toString("hex");
        const username = `guest_${suffix}`;
        const displayName = sanitizeDisplayName(
          data?.displayName,
          `Guest ${suffix.slice(0, 4)}`
        );

        const user: StoredUser = {
          id: crypto.randomUUID(),
          username,
          displayName,
          passwordHash: hashPassword(crypto.randomBytes(16).toString("hex")),
          avatarColor: sanitizeColor(data?.avatarColor),
          bio: "Guest session",
          isGuest: true,
          createdAt: Date.now(),
        };

        await dbCreateUser(user);
        attachSocketUser(socket, user.id, io);
        const token = signToken(user.id);
        ack?.({
          ok: true,
          token,
          user: toPublicUser(user, true),
        });
      }
    );

    socket.on(
      "auth:resume",
      async (
        data: { token?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const token = typeof data?.token === "string" ? data.token : "";
        const userId = verifyToken(token);
        if (!userId) {
          ack?.({ ok: false, error: "Session expired." });
          return;
        }
        const user = await dbGetUserById(userId);
        if (!user) {
          ack?.({ ok: false, error: "Account not found." });
          return;
        }
        attachSocketUser(socket, user.id, io);
        ack?.({
          ok: true,
          user: toPublicUser(user, true),
        });
      }
    );

    socket.on(
      "users:search",
      async (
        data: { query?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const userId = socketToUser.get(socket.id);
        if (!userId) {
          ack?.({ ok: false, users: [] });
          return;
        }
        const { allBlockedEitherWay } = await dbGetBlockRelations(userId);
        const results = await dbSearchUsers(
          typeof data?.query === "string" ? data.query : "",
          userId,
          allBlockedEitherWay
        );
        ack?.({
          ok: true,
          users: results.map((u) => toPublicUser(u, isUserOnline(u.id))),
        });
      }
    );

    socket.on(
      "dm:list",
      async (_data: unknown, ack?: (res: Record<string, unknown>) => void) => {
        const userId = socketToUser.get(socket.id);
        if (!userId) {
          ack?.({ ok: false, threads: [] });
          return;
        }
        const threads = await buildUserDmSummaries(userId);
        ack?.({ ok: true, threads });
      }
    );

    socket.on(
      "dm:open-with-user",
      async (
        data: { targetUserId?: string; targetUsername?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const userId = socketToUser.get(socket.id);
        if (!userId) {
          ack?.({ ok: false, error: "Not signed in." });
          return;
        }

        let target: StoredUser | null = null;
        if (typeof data?.targetUserId === "string" && data.targetUserId) {
          target = await dbGetUserById(data.targetUserId);
        } else if (
          typeof data?.targetUsername === "string" &&
          data.targetUsername
        ) {
          target = await dbGetUserByUsername(
            sanitizeUsername(data.targetUsername)
          );
        }

        if (!target || target.id === userId) {
          ack?.({ ok: false, error: "User not found." });
          return;
        }

        const { allBlockedEitherWay } = await dbGetBlockRelations(userId);
        if (allBlockedEitherWay.has(target.id)) {
          ack?.({ ok: false, error: "Messaging is unavailable with this user." });
          return;
        }

        const thread = await dbGetOrCreateDmThread(
          userId,
          target.id,
          userId,
          "pending"
        );
        if (thread.status === "declined") {
          await dbUpdateThreadStatus(thread.id, "pending");
          thread.status = "pending";
        }

        socket.join(`dm:${thread.id}`);
        const messages = await dbGetMessages("dm", thread.id, 100);

        // Only mark seen if thread is already accepted
        if (thread.status === "accepted") {
          const seenIds = await dbMarkMessagesSeen("dm", thread.id, userId);
          if (seenIds.length > 0) {
            io.to(`user:${target.id}`).emit("chat:seen-update", {
              scopeType: "dm",
              scopeId: thread.id,
              messageIds: seenIds,
              viewerId: userId,
            });
          }
        }

        const canSeeOnline =
          thread.status === "accepted" || thread.initiatorId === userId;

        ack?.({
          ok: true,
          thread: {
            threadId: thread.id,
            peer: toPublicUser(
              target,
              canSeeOnline ? isUserOnline(target.id) : false
            ),
            status: thread.status,
            initiatorId: thread.initiatorId,
            vanishMode: thread.vanishMode,
            updatedAt: thread.updatedAt,
            unreadCount: 0,
          },
          messages,
        });
      }
    );

    socket.on(
      "dm:accept",
      async (
        data: { threadId?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const userId = socketToUser.get(socket.id);
        const threadId = typeof data?.threadId === "string" ? data.threadId : "";
        if (!userId || !threadId) return;

        const thread = await dbGetThreadById(threadId);
        if (
          !thread ||
          (thread.user1Id !== userId && thread.user2Id !== userId)
        ) {
          return;
        }

        await dbUpdateThreadStatus(threadId, "accepted");
        const seenIds = await dbMarkMessagesSeen("dm", threadId, userId);
        const peerId =
          thread.user1Id === userId ? thread.user2Id : thread.user1Id;

        if (seenIds.length > 0) {
          io.to(`user:${peerId}`).emit("chat:seen-update", {
            scopeType: "dm",
            scopeId: threadId,
            messageIds: seenIds,
            viewerId: userId,
          });
        }

        io.to(`user:${userId}`).emit("dm:refresh");
        io.to(`user:${peerId}`).emit("dm:refresh");
        io.to(`dm:${threadId}`).emit("dm:status-changed", {
          threadId,
          status: "accepted",
        });
        ack?.({ ok: true });
      }
    );

    socket.on(
      "dm:decline",
      async (
        data: { threadId?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const userId = socketToUser.get(socket.id);
        const threadId = typeof data?.threadId === "string" ? data.threadId : "";
        if (!userId || !threadId) return;

        const thread = await dbGetThreadById(threadId);
        if (
          !thread ||
          (thread.user1Id !== userId && thread.user2Id !== userId)
        ) {
          return;
        }

        await dbUpdateThreadStatus(threadId, "declined");
        io.to(`user:${userId}`).emit("dm:refresh");
        ack?.({ ok: true });
      }
    );

    socket.on(
      "dm:toggle-vanish",
      async (data: { threadId?: string; enabled?: boolean }) => {
        const userId = socketToUser.get(socket.id);
        const threadId = typeof data?.threadId === "string" ? data.threadId : "";
        if (!userId || !threadId) return;

        const thread = await dbGetThreadById(threadId);
        if (
          !thread ||
          (thread.user1Id !== userId && thread.user2Id !== userId)
        ) {
          return;
        }

        const enabled = Boolean(data?.enabled);
        await dbUpdateThreadVanish(threadId, enabled);

        if (!enabled) {
          await dbDeleteVanishMessagesForScope("dm", threadId);
          io.to(`dm:${threadId}`).emit("chat:vanish-cleared", {
            scopeType: "dm",
            scopeId: threadId,
          });
        }

        const actor = await dbGetUserById(userId);
        const peerId =
          thread.user1Id === userId ? thread.user2Id : thread.user1Id;
        io.to(`user:${userId}`).emit("dm:vanish-changed", {
          threadId,
          vanishMode: enabled,
        });
        io.to(`user:${peerId}`).emit("dm:vanish-changed", {
          threadId,
          vanishMode: enabled,
        });
        io.to(`dm:${threadId}`).emit("chat:notice", {
          scopeType: "dm",
          scopeId: threadId,
          notice: {
            id: crypto.randomUUID(),
            text: `${actor?.username || "Someone"} ${
              enabled ? "turned on Vanish Mode" : "turned off Vanish Mode"
            }`,
            createdAt: Date.now(),
            severity: "info",
          },
        });
      }
    );

    socket.on(
      "lounge:list",
      (_data: unknown, ack?: (res: Record<string, unknown>) => void) => {
        ack?.({ ok: true, rooms: getLoungeList(io) });
      }
    );

    socket.on(
      "lounge:join",
      async (
        data: { roomId?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const userId = socketToUser.get(socket.id);
        const roomId = typeof data?.roomId === "string" ? data.roomId : "";
        if (!userId || !LOUNGE_IDS.has(roomId)) {
          ack?.({ ok: false, error: "Lounge room not found." });
          return;
        }

        for (const id of LOUNGE_IDS) {
          socket.leave(`lounge:${id}`);
        }
        socket.join(`lounge:${roomId}`);
        io.emit("lounge:counts", { rooms: getLoungeList(io) });

        const { allBlockedEitherWay } = await dbGetBlockRelations(userId);
        const rawMessages = await dbGetMessages("lounge", roomId, 60);
        const messages = rawMessages.filter(
          (m) => !allBlockedEitherWay.has(m.senderId)
        );

        ack?.({ ok: true, roomId, messages });
      }
    );

    socket.on("lounge:leave", (data: { roomId?: string }) => {
      const roomId = typeof data?.roomId === "string" ? data.roomId : "";
      if (LOUNGE_IDS.has(roomId)) {
        socket.leave(`lounge:${roomId}`);
        io.emit("lounge:counts", { rooms: getLoungeList(io) });
      }
    });

    socket.on(
      "match:find",
      async (_data: unknown, ack?: (res: Record<string, unknown>) => void) => {
        const userId = socketToUser.get(socket.id);
        if (!userId) {
          ack?.({ ok: false, error: "Not signed in." });
          return;
        }

        // Remove self from queue if already waiting
        const selfIdx = matchQueue.indexOf(userId);
        if (selfIdx !== -1) matchQueue.splice(selfIdx, 1);

        const { allBlockedEitherWay } = await dbGetBlockRelations(userId);
        let partnerId: string | null = null;

        for (let i = 0; i < matchQueue.length; i += 1) {
          const candidate = matchQueue[i];
          if (
            candidate !== userId &&
            !allBlockedEitherWay.has(candidate) &&
            isUserOnline(candidate)
          ) {
            const candidateBlocks = await dbGetBlockRelations(candidate);
            if (!candidateBlocks.allBlockedEitherWay.has(userId)) {
              matchQueue.splice(i, 1);
              partnerId = candidate;
              break;
            }
          }
        }

        if (!partnerId) {
          matchQueue.push(userId);
          ack?.({ ok: true, status: "waiting" });
          return;
        }

        const selfUser = await dbGetUserById(userId);
        const partnerUser = await dbGetUserById(partnerId);
        if (!selfUser || !partnerUser) {
          matchQueue.push(userId);
          ack?.({ ok: true, status: "waiting" });
          return;
        }

        const matchId = `match_${crypto.randomUUID()}`;
        activeMatches.set(matchId, { user1: userId, user2: partnerId });

        // Join all sockets of both users to match room
        for (const sid of userSockets.get(userId) || []) {
          io.sockets.sockets.get(sid)?.join(`match:${matchId}`);
        }
        for (const sid of userSockets.get(partnerId) || []) {
          io.sockets.sockets.get(sid)?.join(`match:${matchId}`);
        }

        io.to(`user:${userId}`).emit("match:found", {
          matchId,
          peer: toPublicUser(partnerUser, true),
        });
        io.to(`user:${partnerId}`).emit("match:found", {
          matchId,
          peer: toPublicUser(selfUser, true),
        });
        ack?.({ ok: true, status: "matched", matchId });
      }
    );

    socket.on("match:cancel", () => {
      const userId = socketToUser.get(socket.id);
      if (!userId) return;
      const idx = matchQueue.indexOf(userId);
      if (idx !== -1) matchQueue.splice(idx, 1);
    });

    socket.on("match:skip", (data: { matchId?: string }) => {
      const userId = socketToUser.get(socket.id);
      const matchId = typeof data?.matchId === "string" ? data.matchId : "";
      if (!userId || !matchId) return;
      const pair = activeMatches.get(matchId);
      if (!pair) return;
      if (pair.user1 !== userId && pair.user2 !== userId) return;

      activeMatches.delete(matchId);
      const peerId = pair.user1 === userId ? pair.user2 : pair.user1;
      io.to(`user:${peerId}`).emit("match:ended", {
        matchId,
        reason: "Partner left the match. Click Find Match for someone new.",
      });
      io.socketsLeave(`match:${matchId}`);
    });

    socket.on(
      "chat:send",
      async (
        data: {
          scopeType?: ChatScopeType;
          scopeId?: string;
          msgType?: MessageKind;
          body?: string;
          replyTo?: ReplyPreview;
          viewOnce?: boolean;
          ttlSeconds?: number;
        },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        if (!checkRateLimit(socket.id)) {
          ack?.({ ok: false, error: "Sending too fast. Wait a moment." });
          return;
        }
        const userId = socketToUser.get(socket.id);
        if (!userId) {
          ack?.({ ok: false, error: "Not signed in." });
          return;
        }

        const sender = await dbGetUserById(userId);
        if (!sender) {
          ack?.({ ok: false, error: "User session invalid." });
          return;
        }

        const scopeType = data?.scopeType;
        const scopeId = typeof data?.scopeId === "string" ? data.scopeId : "";
        const msgType: MessageKind =
          data?.msgType === "image" ||
          data?.msgType === "video" ||
          data?.msgType === "audio"
            ? data.msgType
            : "text";
        const body = typeof data?.body === "string" ? data.body : "";

        if (!body.trim() || body.length > 650_000) {
          ack?.({ ok: false, error: "Message empty or too large." });
          return;
        }

        if (
          msgType === "image" &&
          !body.startsWith("data:image/") &&
          !body.startsWith("/api/media/")
        ) {
          ack?.({ ok: false, error: "Invalid image format." });
          return;
        }
        if (msgType === "video" && !body.startsWith("/api/media/")) {
          ack?.({ ok: false, error: "Invalid video format." });
          return;
        }
        if (msgType === "audio" && !body.startsWith("data:audio/")) {
          ack?.({ ok: false, error: "Invalid audio format." });
          return;
        }

        let vanish = false;
        let dmPeerId: string | null = null;

        if (scopeType === "dm") {
          const thread = await dbGetThreadById(scopeId);
          if (
            !thread ||
            (thread.user1Id !== userId && thread.user2Id !== userId)
          ) {
            ack?.({ ok: false, error: "Chat thread not found." });
            return;
          }
          dmPeerId =
            thread.user1Id === userId ? thread.user2Id : thread.user1Id;
          const { allBlockedEitherWay } = await dbGetBlockRelations(userId);
          if (allBlockedEitherWay.has(dmPeerId)) {
            ack?.({ ok: false, error: "Blocked user." });
            return;
          }
          if (thread.status === "declined") {
            ack?.({ ok: false, error: "Request was declined." });
            return;
          }
          vanish = thread.vanishMode;
          await dbTouchThread(thread.id);
        } else if (scopeType === "lounge") {
          if (!LOUNGE_IDS.has(scopeId)) {
            ack?.({ ok: false, error: "Lounge room not found." });
            return;
          }
        } else if (scopeType === "match") {
          const pair = activeMatches.get(scopeId);
          if (!pair || (pair.user1 !== userId && pair.user2 !== userId)) {
            ack?.({ ok: false, error: "Match session ended." });
            return;
          }
        } else {
          ack?.({ ok: false, error: "Invalid chat scope." });
          return;
        }

        const now = Date.now();
        const ttlSec =
          typeof data?.ttlSeconds === "number" && data.ttlSeconds > 0
            ? Math.min(data.ttlSeconds, 86400)
            : 0;

        const message: ChatMessage = {
          id: crypto.randomUUID(),
          scopeType,
          scopeId,
          senderId: sender.id,
          senderUsername: sender.username,
          senderColor: sender.avatarColor,
          msgType,
          body: msgType === "text" ? body.trim() : body,
          ...(data?.replyTo
            ? {
                replyTo: {
                  id: String(data.replyTo.id).slice(0, 64),
                  senderUsername: String(data.replyTo.senderUsername).slice(
                    0,
                    32
                  ),
                  snippet: String(data.replyTo.snippet).slice(0, 90),
                },
              }
            : {}),
          viewOnce:
            (msgType === "image" || msgType === "video") &&
            Boolean(data?.viewOnce),
          viewedBy: [],
          vanish,
          isEdited: false,
          seenBy: [],
          reactions: {},
          createdAt: now,
          expiresAt: ttlSec > 0 ? now + ttlSec * 1000 : null,
        };

        if (scopeType !== "match") {
          await dbSaveMessage(message);
        } else {
          // Store match messages temporarily in memory map via dbSaveMessage only if needed?
          // Saving ephemeral match messages in memory/DB with short TTL (1h) lets reactions/delete work!
          message.expiresAt = now + 3600 * 1000;
          await dbSaveMessage(message);
        }

        if (scopeType === "dm" && dmPeerId) {
          io.to(`user:${userId}`).emit("chat:message", message);
          io.to(`user:${dmPeerId}`).emit("chat:message", message);
          io.to(`user:${userId}`).emit("dm:refresh");
          io.to(`user:${dmPeerId}`).emit("dm:refresh");
        } else if (scopeType === "lounge") {
          io.to(`lounge:${scopeId}`).emit("chat:message", message);
        } else if (scopeType === "match") {
          io.to(`match:${scopeId}`).emit("chat:message", message);
        }

        ack?.({ ok: true, id: message.id });
      }
    );

    socket.on(
      "chat:edit",
      async (
        data: { messageId?: string; newText?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const userId = socketToUser.get(socket.id);
        const messageId =
          typeof data?.messageId === "string" ? data.messageId : "";
        const newText =
          typeof data?.newText === "string" ? data.newText.trim() : "";
        if (!userId || !messageId || !newText || newText.length > 4000) return;

        const msg = await dbGetMessageById(messageId);
        if (!msg || msg.senderId !== userId || msg.msgType !== "text") return;

        await dbUpdateMessageBody(messageId, newText);
        const targetRoom =
          msg.scopeType === "dm"
            ? `dm:${msg.scopeId}`
            : msg.scopeType === "lounge"
            ? `lounge:${msg.scopeId}`
            : `match:${msg.scopeId}`;

        if (msg.scopeType === "dm") {
          const thread = await dbGetThreadById(msg.scopeId);
          if (thread) {
            io.to(`user:${thread.user1Id}`).emit("chat:edited", {
              messageId,
              newText,
            });
            io.to(`user:${thread.user2Id}`).emit("chat:edited", {
              messageId,
              newText,
            });
          }
        } else {
          io.to(targetRoom).emit("chat:edited", { messageId, newText });
        }
        ack?.({ ok: true });
      }
    );

    socket.on("chat:delete", async (data: { messageId?: string }) => {
      const userId = socketToUser.get(socket.id);
      const messageId =
        typeof data?.messageId === "string" ? data.messageId : "";
      if (!userId || !messageId) return;

      const msg = await dbGetMessageById(messageId);
      if (!msg || msg.senderId !== userId) return;

      await dbDeleteMessage(messageId);
      if (msg.scopeType === "dm") {
        const thread = await dbGetThreadById(msg.scopeId);
        if (thread) {
          io.to(`user:${thread.user1Id}`).emit("chat:deleted", { messageId });
          io.to(`user:${thread.user2Id}`).emit("chat:deleted", { messageId });
          io.to(`user:${thread.user1Id}`).emit("dm:refresh");
          io.to(`user:${thread.user2Id}`).emit("dm:refresh");
        }
      } else {
        const room =
          msg.scopeType === "lounge"
            ? `lounge:${msg.scopeId}`
            : `match:${msg.scopeId}`;
        io.to(room).emit("chat:deleted", { messageId });
      }
    });

    socket.on(
      "chat:react",
      async (data: { messageId?: string; emoji?: string }) => {
        const userId = socketToUser.get(socket.id);
        const messageId =
          typeof data?.messageId === "string" ? data.messageId : "";
        const emoji =
          typeof data?.emoji === "string" ? data.emoji.slice(0, 8) : "";
        if (!userId || !messageId || !emoji) return;

        const msg = await dbGetMessageById(messageId);
        if (!msg) return;

        const nextReactions = { ...msg.reactions };
        const list = nextReactions[emoji] || [];
        if (list.includes(userId)) {
          const filtered = list.filter((id) => id !== userId);
          if (filtered.length === 0) delete nextReactions[emoji];
          else nextReactions[emoji] = filtered;
        } else {
          nextReactions[emoji] = [...list, userId];
        }
        await dbUpdateMessageReactions(messageId, nextReactions);

        if (msg.scopeType === "dm") {
          const thread = await dbGetThreadById(msg.scopeId);
          if (thread) {
            io.to(`user:${thread.user1Id}`).emit("chat:reaction", {
              messageId,
              reactions: nextReactions,
            });
            io.to(`user:${thread.user2Id}`).emit("chat:reaction", {
              messageId,
              reactions: nextReactions,
            });
          }
        } else {
          const room =
            msg.scopeType === "lounge"
              ? `lounge:${msg.scopeId}`
              : `match:${msg.scopeId}`;
          io.to(room).emit("chat:reaction", {
            messageId,
            reactions: nextReactions,
          });
        }
      }
    );

    socket.on(
      "chat:mark-seen",
      async (data: { scopeType?: ChatScopeType; scopeId?: string }) => {
        const userId = socketToUser.get(socket.id);
        const scopeType = data?.scopeType;
        const scopeId = typeof data?.scopeId === "string" ? data.scopeId : "";
        if (!userId || !scopeType || !scopeId) return;

        if (scopeType === "dm") {
          const thread = await dbGetThreadById(scopeId);
          if (!thread || thread.status !== "accepted") return;
          const seenIds = await dbMarkMessagesSeen("dm", scopeId, userId);
          if (seenIds.length > 0) {
            const peerId =
              thread.user1Id === userId ? thread.user2Id : thread.user1Id;
            io.to(`user:${peerId}`).emit("chat:seen-update", {
              scopeType: "dm",
              scopeId,
              messageIds: seenIds,
              viewerId: userId,
            });
            io.to(`user:${userId}`).emit("dm:refresh");
          }
        } else if (scopeType === "match") {
          const seenIds = await dbMarkMessagesSeen("match", scopeId, userId);
          if (seenIds.length > 0) {
            io.to(`match:${scopeId}`).emit("chat:seen-update", {
              scopeType: "match",
              scopeId,
              messageIds: seenIds,
              viewerId: userId,
            });
          }
        }
      }
    );

    socket.on(
      "chat:view-once",
      async (
        data: { messageId?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const userId = socketToUser.get(socket.id);
        const messageId =
          typeof data?.messageId === "string" ? data.messageId : "";
        if (!userId || !messageId) return;

        const msg = await dbGetMessageById(messageId);
        if (!msg || !msg.viewOnce) return;

        if (msg.senderId !== userId && msg.viewedBy.includes(userId)) {
          ack?.({ ok: false, error: "Photo already viewed." });
          return;
        }

        const nextViewed =
          msg.senderId === userId
            ? msg.viewedBy
            : await dbMarkMessageViewedOnce(messageId, userId);

        if (msg.scopeType === "dm") {
          const thread = await dbGetThreadById(msg.scopeId);
          if (thread) {
            io.to(`user:${thread.user1Id}`).emit("chat:viewed-once", {
              messageId,
              viewedBy: nextViewed,
            });
            io.to(`user:${thread.user2Id}`).emit("chat:viewed-once", {
              messageId,
              viewedBy: nextViewed,
            });
          }
        } else {
          const room =
            msg.scopeType === "lounge"
              ? `lounge:${msg.scopeId}`
              : `match:${msg.scopeId}`;
          io.to(room).emit("chat:viewed-once", {
            messageId,
            viewedBy: nextViewed,
          });
        }

        ack?.({ ok: true, body: msg.body });
      }
    );

    socket.on(
      "chat:typing",
      async (data: {
        scopeType?: ChatScopeType;
        scopeId?: string;
        isTyping?: boolean;
      }) => {
        const userId = socketToUser.get(socket.id);
        if (!userId) return;
        const user = await dbGetUserById(userId);
        if (!user) return;
        const scopeType = data?.scopeType;
        const scopeId = typeof data?.scopeId === "string" ? data.scopeId : "";
        if (!scopeType || !scopeId) return;

        const payload = {
          scopeType,
          scopeId,
          userId: user.id,
          username: user.username,
          isTyping: Boolean(data?.isTyping),
        };

        if (scopeType === "dm") {
          const thread = await dbGetThreadById(scopeId);
          if (!thread || thread.status !== "accepted") return;
          const peerId =
            thread.user1Id === userId ? thread.user2Id : thread.user1Id;
          io.to(`user:${peerId}`).emit("chat:typing-state", payload);
        } else if (scopeType === "lounge") {
          socket.to(`lounge:${scopeId}`).emit("chat:typing-state", payload);
        } else if (scopeType === "match") {
          socket.to(`match:${scopeId}`).emit("chat:typing-state", payload);
        }
      }
    );

    socket.on(
      "safety:capture-alert",
      async (data: {
        scopeType?: ChatScopeType;
        scopeId?: string;
        reason?: string;
      }) => {
        const userId = socketToUser.get(socket.id);
        if (!userId) return;
        const user = await dbGetUserById(userId);
        if (!user) return;
        const scopeType = data?.scopeType;
        const scopeId = typeof data?.scopeId === "string" ? data.scopeId : "";
        if (!scopeType || !scopeId) return;

        const reason =
          typeof data?.reason === "string"
            ? data.reason.slice(0, 60)
            : "triggered a capture alert";
        const noticePayload = {
          scopeType,
          scopeId,
          notice: {
            id: crypto.randomUUID(),
            text: `Privacy Alert: ${user.username} ${reason}`,
            createdAt: Date.now(),
            severity: "warning" as const,
          },
        };

        if (scopeType === "dm") {
          const thread = await dbGetThreadById(scopeId);
          if (thread) {
            io.to(`user:${thread.user1Id}`).emit("chat:notice", noticePayload);
            io.to(`user:${thread.user2Id}`).emit("chat:notice", noticePayload);
          }
        } else if (scopeType === "lounge") {
          io.to(`lounge:${scopeId}`).emit("chat:notice", noticePayload);
        } else if (scopeType === "match") {
          io.to(`match:${scopeId}`).emit("chat:notice", noticePayload);
        }
      }
    );

    socket.on(
      "safety:block",
      async (
        data: { targetUserId?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const userId = socketToUser.get(socket.id);
        const targetId =
          typeof data?.targetUserId === "string" ? data.targetUserId : "";
        if (!userId || !targetId || targetId === userId) return;

        await dbBlockUser(userId, targetId);

        // End active match if matched with blocked user
        for (const [matchId, pair] of activeMatches.entries()) {
          if (
            (pair.user1 === userId && pair.user2 === targetId) ||
            (pair.user2 === userId && pair.user1 === targetId)
          ) {
            activeMatches.delete(matchId);
            io.to(`match:${matchId}`).emit("match:ended", {
              matchId,
              reason: "Chat ended.",
            });
          }
        }

        const threadId = canonicalDmThreadId(userId, targetId);
        io.to(`user:${userId}`).emit("dm:refresh");
        io.to(`user:${targetId}`).emit("dm:refresh");
        io.to(`user:${userId}`).emit("safety:blocked-user", { targetId, threadId });
        ack?.({ ok: true });
      }
    );

    socket.on(
      "safety:unblock",
      async (
        data: { targetUserId?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const userId = socketToUser.get(socket.id);
        const targetId =
          typeof data?.targetUserId === "string" ? data.targetUserId : "";
        if (!userId || !targetId) return;
        await dbUnblockUser(userId, targetId);
        io.to(`user:${userId}`).emit("dm:refresh");
        ack?.({ ok: true });
      }
    );

    socket.on(
      "safety:report",
      async (
        data: { targetUserId?: string; reason?: string },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const userId = socketToUser.get(socket.id);
        const targetId =
          typeof data?.targetUserId === "string" ? data.targetUserId : "";
        const reason =
          typeof data?.reason === "string" && data.reason.trim()
            ? data.reason.trim()
            : "Inappropriate behavior";
        if (!userId || !targetId || targetId === userId) return;

        await dbCreateReport(userId, targetId, reason);
        await dbBlockUser(userId, targetId);

        for (const [matchId, pair] of activeMatches.entries()) {
          if (
            (pair.user1 === userId && pair.user2 === targetId) ||
            (pair.user2 === userId && pair.user1 === targetId)
          ) {
            activeMatches.delete(matchId);
            io.to(`match:${matchId}`).emit("match:ended", {
              matchId,
              reason: "User reported and chat ended.",
            });
          }
        }

        io.to(`user:${userId}`).emit("dm:refresh");
        io.to(`user:${targetId}`).emit("dm:refresh");
        ack?.({ ok: true });
      }
    );

    socket.on(
      "user:update-profile",
      async (
        data: {
          displayName?: string;
          bio?: string;
          avatarColor?: string;
          newPassword?: string;
        },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        try {
          const userId = socketToUser.get(socket.id);
          if (!userId) {
            ack?.({ ok: false, error: "Not signed in." });
            return;
          }
          const user = await dbGetUserById(userId);
          if (!user) {
            ack?.({ ok: false, error: "Account not found." });
            return;
          }
          const displayName = sanitizeDisplayName(
            data?.displayName,
            user.displayName
          );
          const bio =
            typeof data?.bio === "string"
              ? data.bio.replace(/[\r\n\t<>]/g, "").trim().slice(0, 140)
              : user.bio;
          const avatarColor = sanitizeColor(
            data?.avatarColor || user.avatarColor
          );

          let passwordHash: string | undefined;
          if (typeof data?.newPassword === "string" && data.newPassword.length > 0) {
            if (data.newPassword.length < 4) {
              ack?.({
                ok: false,
                error: "Password must be at least 4 characters.",
              });
              return;
            }
            passwordHash = hashPassword(data.newPassword);
          }

          await dbUpdateUserProfile(userId, {
            displayName,
            bio,
            avatarColor,
            passwordHash,
          });
          const updated = await dbGetUserById(userId);
          if (updated) {
            io.emit("dm:refresh");
            ack?.({ ok: true, user: toPublicUser(updated, true) });
          }
        } catch (err) {
          console.error("Profile update error:", err);
          ack?.({ ok: false, error: "Could not update profile." });
        }
      }
    );

    async function emitCallLogMessage(call: {
      callerId: string;
      calleeId: string;
      callType: CallType;
      scopeType: "dm" | "match";
      scopeId: string;
      acceptedAt: number | null;
      statusLabel?: string;
    }) {
      const caller = await dbGetUserById(call.callerId);
      if (!caller) return;
      const icon = call.callType === "video" ? "📹" : "📞";
      const label = call.callType === "video" ? "Video call" : "Audio call";
      let suffix = call.statusLabel || "Ended";
      if (call.acceptedAt) {
        const sec = Math.max(1, Math.round((Date.now() - call.acceptedAt) / 1000));
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        suffix = m > 0 ? `${m}m ${s}s` : `${s}s`;
      }
      const msg: ChatMessage = {
        id: crypto.randomUUID(),
        scopeType: call.scopeType,
        scopeId: call.scopeId,
        senderId: caller.id,
        senderUsername: caller.username,
        senderColor: caller.avatarColor,
        msgType: "call",
        body: `${icon} ${label} · ${suffix}`,
        viewOnce: false,
        viewedBy: [],
        vanish: false,
        isEdited: false,
        seenBy: [],
        reactions: {},
        createdAt: Date.now(),
        expiresAt:
          call.scopeType === "match" ? Date.now() + 3600 * 1000 : null,
      };
      await dbSaveMessage(msg);
      if (call.scopeType === "dm") {
        await dbTouchThread(call.scopeId);
        io.to(`user:${call.callerId}`).emit("chat:message", msg);
        io.to(`user:${call.calleeId}`).emit("chat:message", msg);
        io.to(`user:${call.callerId}`).emit("dm:refresh");
        io.to(`user:${call.calleeId}`).emit("dm:refresh");
      } else {
        io.to(`match:${call.scopeId}`).emit("chat:message", msg);
      }
    }

    socket.on(
      "call:start",
      async (
        data: {
          targetUserId?: string;
          callType?: CallType;
          scopeType?: "dm" | "match";
          scopeId?: string;
        },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const callerId = socketToUser.get(socket.id);
        const targetUserId =
          typeof data?.targetUserId === "string" ? data.targetUserId : "";
        const callType: CallType =
          data?.callType === "video" ? "video" : "audio";
        const scopeType = data?.scopeType === "match" ? "match" : "dm";
        const scopeId = typeof data?.scopeId === "string" ? data.scopeId : "";

        if (!callerId || !targetUserId || !scopeId || callerId === targetUserId) {
          ack?.({ ok: false, error: "Invalid call target." });
          return;
        }

        const { allBlockedEitherWay } = await dbGetBlockRelations(callerId);
        if (allBlockedEitherWay.has(targetUserId)) {
          ack?.({ ok: false, error: "Call unavailable." });
          return;
        }

        if (scopeType === "dm") {
          const thread = await dbGetThreadById(scopeId);
          if (!thread || thread.status !== "accepted") {
            ack?.({
              ok: false,
              error: "Calls are enabled once the message request is accepted.",
            });
            return;
          }
        }

        if (!isUserOnline(targetUserId)) {
          ack?.({ ok: false, error: "User is currently offline." });
          return;
        }

        const caller = await dbGetUserById(callerId);
        if (!caller) {
          ack?.({ ok: false, error: "Caller invalid." });
          return;
        }

        const callId = `call_${crypto.randomUUID()}`;
        activeCalls.set(callId, {
          callId,
          callerId,
          calleeId: targetUserId,
          callType,
          scopeType,
          scopeId,
          acceptedAt: null,
        });

        io.to(`user:${targetUserId}`).emit("call:incoming", {
          callId,
          callType,
          scopeType,
          scopeId,
          caller: toPublicUser(caller, true),
        });
        ack?.({ ok: true, callId });
      }
    );

    socket.on("call:accept", (data: { callId?: string }) => {
      const userId = socketToUser.get(socket.id);
      const callId = typeof data?.callId === "string" ? data.callId : "";
      const call = activeCalls.get(callId);
      if (!userId || !call || call.calleeId !== userId) return;

      call.acceptedAt = Date.now();
      io.to(`user:${call.callerId}`).emit("call:accepted", { callId });
    });

    socket.on(
      "call:reject",
      async (data: { callId?: string; reason?: string }) => {
        const userId = socketToUser.get(socket.id);
        const callId = typeof data?.callId === "string" ? data.callId : "";
        const call = activeCalls.get(callId);
        if (!userId || !call) return;
        if (call.callerId !== userId && call.calleeId !== userId) return;

        activeCalls.delete(callId);
        const otherId =
          call.callerId === userId ? call.calleeId : call.callerId;
        const reason =
          typeof data?.reason === "string" ? data.reason : "Declined";
        io.to(`user:${otherId}`).emit("call:rejected", { callId, reason });
        await emitCallLogMessage({ ...call, statusLabel: reason });
      }
    );

    socket.on(
      "call:signal",
      (data: { callId?: string; targetUserId?: string; signal?: unknown }) => {
        const userId = socketToUser.get(socket.id);
        const callId = typeof data?.callId === "string" ? data.callId : "";
        const targetId =
          typeof data?.targetUserId === "string" ? data.targetUserId : "";
        const call = activeCalls.get(callId);
        if (!userId || !call || !targetId) return;
        if (
          (call.callerId !== userId && call.calleeId !== userId) ||
          (call.callerId !== targetId && call.calleeId !== targetId)
        ) {
          return;
        }
        io.to(`user:${targetId}`).emit("call:signal", {
          callId,
          fromUserId: userId,
          signal: data.signal,
        });
      }
    );

    socket.on("call:end", async (data: { callId?: string }) => {
      const userId = socketToUser.get(socket.id);
      const callId = typeof data?.callId === "string" ? data.callId : "";
      const call = activeCalls.get(callId);
      if (!userId || !call) return;
      if (call.callerId !== userId && call.calleeId !== userId) return;

      activeCalls.delete(callId);
      const otherId = call.callerId === userId ? call.calleeId : call.callerId;
      io.to(`user:${otherId}`).emit("call:ended", { callId });
      await emitCallLogMessage({
        ...call,
        statusLabel: call.acceptedAt ? undefined : "Missed",
      });
    });

    socket.on("disconnect", () => {
      rateBuckets.delete(socket.id);
      const userId = socketToUser.get(socket.id);
      socketToUser.delete(socket.id);

      if (userId) {
        const set = userSockets.get(userId);
        set?.delete(socket.id);
        if (set && set.size === 0) {
          userSockets.delete(userId);
          const idx = matchQueue.indexOf(userId);
          if (idx !== -1) matchQueue.splice(idx, 1);

          for (const [matchId, pair] of activeMatches.entries()) {
            if (pair.user1 === userId || pair.user2 === userId) {
              activeMatches.delete(matchId);
              const peerId = pair.user1 === userId ? pair.user2 : pair.user1;
              io.to(`user:${peerId}`).emit("match:ended", {
                matchId,
                reason: "Partner disconnected.",
              });
            }
          }

          for (const [callId, call] of activeCalls.entries()) {
            if (call.callerId === userId || call.calleeId === userId) {
              activeCalls.delete(callId);
              const otherId =
                call.callerId === userId ? call.calleeId : call.callerId;
              io.to(`user:${otherId}`).emit("call:ended", { callId });
              void emitCallLogMessage({
                ...call,
                statusLabel: call.acceptedAt ? undefined : "Missed",
              });
            }
          }

          io.emit("presence:update", { userId, online: false });
        }
      }

      io.emit("lounge:counts", { rooms: getLoungeList(io) });
    });
  });

  httpServer.listen(port, () => {
    console.log(`> Kavach SafeChat listening on http://${hostname}:${port}`);
  });
});
