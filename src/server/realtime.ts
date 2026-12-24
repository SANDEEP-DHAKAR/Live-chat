import crypto from "node:crypto";
import type { Server as HttpServer } from "node:http";
import { Server as SocketIOServer, type Socket } from "socket.io";
import {
  dbBlockUser,
  dbClaimGuestAccount,
  dbClearMessageBody,
  dbCreateReport,
  dbDeleteMedia,
  dbDeleteMessage,
  dbDeleteVanishMessagesForScope,
  dbGetBlockRelations,
  dbGetMessageById,
  dbGetMessages,
  dbGetOrCreateDmThread,
  dbGetThreadById,
  dbGetThreadPreviews,
  dbGetUserById,
  dbGetUserByUsername,
  dbGetUsersByIds,
  dbGetUserThreads,
  dbMarkMessagesSeen,
  dbMarkMessageViewedOnce,
  dbPruneExpiredMessages,
  dbPruneScheduledMedia,
  dbSaveMessage,
  dbScheduleMediaDeletion,
  dbSearchUsers,
  dbSetThreadInitiator,
  dbTouchThread,
  dbUnblockUser,
  dbUpdateMessageBody,
  dbUpdateMessageReactions,
  dbUpdateThreadStatus,
  dbUpdateThreadVanish,
  dbSetPassword,
  dbUpdateUserProfile,
  toPublicUser,
  type StoredThread,
  type StoredUser,
} from "../lib/db";
import type {
  CallType,
  ChatMessage,
  DmThreadSummary,
  IceServer,
  MessageKind,
} from "../lib/types";
import {
  createViewOnceUrl,
  GOOGLE_ONLY,
  hashPassword,
  parseMediaUrl,
  passwordProblem,
  sanitizeColor,
  sanitizeDisplayName,
  sanitizeUsername,
  verifyPassword,
  VIEW_ONCE_LINK_MS,
} from "./security";
import {
  passwordChangeLimits,
  refundAttempt,
  takeAttempt,
  waitMessage,
} from "./limits";
import { issueToken, resolveSession } from "./session";

const RING_TIMEOUT_MS = 40_000;
/** How long a call survives when one side loses its connection to the server. */
const CALL_REJOIN_MS = 20_000;
const HISTORY_PAGE = 50;
const MAX_TEXT_LENGTH = 4000;
const UUID_REGEX = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const REACTIONS = new Set(["❤️", "😂", "😮", "😢", "🙏", "👍"]);

type Data = Record<string, unknown>;
type Ack = (res: Data) => void;

interface ActiveCall {
  callId: string;
  callerId: string;
  calleeId: string;
  callType: CallType;
  threadId: string;
  acceptedAt: number | null;
  /** The one tab each person is using for this call. */
  sockets: Map<string, string>;
  dropTimers: Map<string, NodeJS.Timeout>;
  ringTimer: NodeJS.Timeout;
}

const socketToUser = new Map<string, string>();
const userSockets = new Map<string, Set<string>>();
const activeCalls = new Map<string, ActiveCall>();
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

const userRoom = (userId: string) => `user:${userId}`;
const str = (value: unknown) => (typeof value === "string" ? value : "");

function isUserOnline(userId: string): boolean {
  return (userSockets.get(userId)?.size ?? 0) > 0;
}

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(userId);
  if (!entry || now >= entry.resetAt) {
    rateBuckets.set(userId, { count: 1, resetAt: now + 10_000 });
    return true;
  }
  entry.count += 1;
  return entry.count <= 30;
}

function getIceServers(): IceServer[] {
  const servers: IceServer[] = [
    { urls: ["stun:stun.l.google.com:19302", "stun:stun.cloudflare.com:3478"] },
  ];
  const turnUrls = process.env.TURN_URLS?.split(",")
    .map((u) => u.trim())
    .filter(Boolean);
  if (turnUrls?.length) {
    servers.push({
      urls: turnUrls,
      username: process.env.TURN_USERNAME?.trim() || "",
      credential: process.env.TURN_CREDENTIAL?.trim() || "",
    });
  }
  return servers;
}

/** View-once content is only ever handed out by the chat:view-once event. */
function toClientMessage(msg: ChatMessage): ChatMessage {
  return msg.viewOnce ? { ...msg, body: "" } : msg;
}

function isThreadMember(thread: StoredThread, userId: string): boolean {
  return thread.user1Id === userId || thread.user2Id === userId;
}

function peerOf(thread: StoredThread, userId: string): string {
  return thread.user1Id === userId ? thread.user2Id : thread.user1Id;
}

function previewText(msg: {
  msgType: MessageKind;
  body: string;
  viewOnce: boolean;
}): string {
  if (msg.msgType === "image") return msg.viewOnce ? "View-once photo" : "Photo";
  if (msg.msgType === "video") return msg.viewOnce ? "View-once video" : "Video";
  if (msg.msgType === "audio") return "Voice message";
  return msg.body.slice(0, 80);
}

async function buildThreadList(userId: string): Promise<DmThreadSummary[]> {
  const [allThreads, { allBlockedEitherWay }] = await Promise.all([
    dbGetUserThreads(userId),
    dbGetBlockRelations(userId),
  ]);
  const threads = allThreads.filter(
    (t) => !allBlockedEitherWay.has(peerOf(t, userId))
  );
  if (threads.length === 0) return [];

  const [peers, previews] = await Promise.all([
    dbGetUsersByIds(threads.map((t) => peerOf(t, userId))),
    dbGetThreadPreviews(
      threads.map((t) => t.id),
      userId
    ),
  ]);

  const list: DmThreadSummary[] = [];
  for (const t of threads) {
    const peer = peers.get(peerOf(t, userId));
    const preview = previews.get(t.id);
    // Opening a profile creates the thread; it is not a request until they write
    if (!peer || (t.status === "pending" && !preview?.last)) continue;
    list.push({
      ...summarize(t, peer),
      ...(preview?.last
        ? {
            lastMessage: {
              id: preview.last.id,
              senderId: preview.last.senderId,
              msgType: preview.last.msgType,
              preview: previewText(preview.last),
              createdAt: preview.last.createdAt,
            },
          }
        : {}),
      unreadCount: preview?.unread ?? 0,
    });
  }
  return list;
}

function summarize(thread: StoredThread, peer: StoredUser): DmThreadSummary {
  return {
    threadId: thread.id,
    // Online status is shared only once a request has been accepted
    peer: toPublicUser(
      peer,
      thread.status === "accepted" && isUserOnline(peer.id)
    ),
    status: thread.status,
    initiatorId: thread.initiatorId,
    vanishMode: thread.vanishMode,
    updatedAt: thread.updatedAt,
    unreadCount: 0,
  };
}

export function attachRealtime(httpServer: HttpServer, dev: boolean): void {
  const io = new SocketIOServer(httpServer, {
    path: "/api/socket",
    addTrailingSlash: false,
    cors: { origin: dev ? "*" : false },
    maxHttpBufferSize: 1e6,
  });

  setInterval(() => {
    dbPruneExpiredMessages().catch((err) =>
      console.error("Message cleanup error:", err)
    );
    dbPruneScheduledMedia().catch((err) =>
      console.error("Media cleanup error:", err)
    );
    const now = Date.now();
    for (const [key, entry] of rateBuckets) {
      if (now >= entry.resetAt) rateBuckets.delete(key);
    }
  }, 15_000);

  const toBoth = (thread: StoredThread) =>
    io.to([userRoom(thread.user1Id), userRoom(thread.user2Id)]);

  async function announcePresence(userId: string): Promise<void> {
    const [threads, { allBlockedEitherWay }] = await Promise.all([
      dbGetUserThreads(userId),
      dbGetBlockRelations(userId),
    ]);
    const rooms = threads
      .filter((t) => t.status === "accepted")
      .map((t) => peerOf(t, userId))
      .filter((id) => !allBlockedEitherWay.has(id))
      .map(userRoom);
    if (rooms.length === 0) return;
    // Read at send time, so quick reconnects cannot arrive out of order
    io.to(rooms).emit("presence:update", {
      userId,
      online: isUserOnline(userId),
    });
  }

  const presenceChanged = (userId: string) => {
    announcePresence(userId).catch((err) =>
      console.error("Presence error:", err)
    );
  };

  function attachUser(socket: Socket, userId: string): void {
    const previous = socketToUser.get(socket.id);
    if (previous === userId) return;
    if (previous) detachUser(socket);
    const wasOffline = !isUserOnline(userId);
    socketToUser.set(socket.id, userId);
    const set = userSockets.get(userId) ?? new Set<string>();
    set.add(socket.id);
    userSockets.set(userId, set);
    socket.join(userRoom(userId));
    if (wasOffline) presenceChanged(userId);
  }

  function detachUser(socket: Socket): void {
    const userId = socketToUser.get(socket.id);
    if (!userId) return;
    socketToUser.delete(socket.id);
    socket.leave(userRoom(userId));
    const set = userSockets.get(userId);
    set?.delete(socket.id);
    if (set?.size === 0) {
      userSockets.delete(userId);
      presenceChanged(userId);
    }
  }

  // ---- Calls ----

  function callOf(userId: string): ActiveCall | undefined {
    for (const call of activeCalls.values()) {
      if (call.callerId === userId || call.calleeId === userId) return call;
    }
    return undefined;
  }

  function memberCall(callId: unknown, userId: string): ActiveCall | null {
    const call = activeCalls.get(str(callId));
    return call && (call.callerId === userId || call.calleeId === userId)
      ? call
      : null;
  }

  async function finishCall(
    call: ActiveCall,
    reason: string,
    outcome: "Missed" | "Declined" = "Missed"
  ): Promise<void> {
    if (!activeCalls.delete(call.callId)) return;
    clearTimeout(call.ringTimer);
    for (const timer of call.dropTimers.values()) clearTimeout(timer);
    io.to([userRoom(call.callerId), userRoom(call.calleeId)]).emit(
      "call:ended",
      { callId: call.callId, reason }
    );

    const [caller, thread] = await Promise.all([
      dbGetUserById(call.callerId),
      dbGetThreadById(call.threadId),
    ]);
    if (!caller || !thread) return;
    let result: string = outcome;
    if (call.acceptedAt) {
      const sec = Math.max(1, Math.round((Date.now() - call.acceptedAt) / 1000));
      const min = Math.floor(sec / 60);
      result = min > 0 ? `${min}m ${sec % 60}s` : `${sec}s`;
    }
    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      scopeType: "dm",
      scopeId: call.threadId,
      senderId: caller.id,
      senderUsername: caller.username,
      senderColor: caller.avatarColor,
      msgType: "call",
      body: `${call.callType === "video" ? "Video" : "Audio"} call · ${result}`,
      viewOnce: false,
      viewedBy: [],
      vanish: false,
      isEdited: false,
      seenBy: [],
      reactions: {},
      createdAt: Date.now(),
      expiresAt: null,
    };
    await dbSaveMessage(msg);
    await dbTouchThread(call.threadId);
    toBoth(thread).emit("chat:message", msg);
    toBoth(thread).emit("dm:refresh");
  }

  const endCall = (
    call: ActiveCall,
    reason: string,
    outcome?: "Missed" | "Declined"
  ) => {
    finishCall(call, reason, outcome).catch((err) =>
      console.error("Call log error:", err)
    );
  };

  // Reconnecting clients send their token in the handshake, so the socket is
  // signed in before any event it queued while offline is handled.
  io.use(async (socket, nextFn) => {
    const token: unknown = socket.handshake.auth?.token;
    if (typeof token !== "string" || !token) {
      nextFn();
      return;
    }
    try {
      const session = await resolveSession(token);
      socket.data.sessionUserId = session?.user.id ?? null;
      socket.data.newToken = session?.newToken;
      nextFn();
    } catch (err) {
      console.error("Socket session check error:", err);
      nextFn(new Error("Session check failed."));
    }
  });

  io.on("connection", (socket) => {
    const sessionUserId = socket.data.sessionUserId as string | null | undefined;
    if (sessionUserId) {
      attachUser(socket, sessionUserId);
      socket.emit("session:ready", {
        callId: callOf(sessionUserId)?.callId ?? null,
        newToken: socket.data.newToken,
      });
    } else if (sessionUserId === null) {
      socket.emit("session:invalid");
    }

    const listen = (
      event: string,
      handler: (data: Data, ack: Ack) => void | Promise<void>
    ) => {
      socket.on(event, async (rawData: unknown, rawAck: unknown) => {
        const ack: Ack =
          typeof rawAck === "function" ? (rawAck as Ack) : () => {};
        const data =
          rawData && typeof rawData === "object" ? (rawData as Data) : {};
        try {
          await handler(data, ack);
        } catch (err) {
          console.error(`Socket ${event} error:`, err);
          ack({ ok: false, error: "Something went wrong. Please try again." });
        }
      });
    };

    /** Registers an event that needs a signed-in user. */
    const on = (
      event: string,
      handler: (userId: string, data: Data, ack: Ack) => void | Promise<void>
    ) =>
      listen(event, (data, ack) => {
        const userId = socketToUser.get(socket.id);
        if (!userId) {
          ack({ ok: false, error: "Not signed in." });
          return;
        }
        return handler(userId, data, ack);
      });

    const memberThread = async (threadId: unknown, userId: string) => {
      const thread = str(threadId) ? await dbGetThreadById(str(threadId)) : null;
      return thread && isThreadMember(thread, userId) ? thread : null;
    };

    // ---- Session and people ----

    listen("auth:lookup-username", async (data, ack) => {
      const user = await dbGetUserByUsername(sanitizeUsername(data.username));
      if (!user || user.isGuest) {
        ack({ ok: false, error: "User not found." });
        return;
      }
      ack({ ok: true, user: toPublicUser(user) });
    });

    listen("auth:resume", async (data, ack) => {
      const session = await resolveSession(str(data.token));
      if (!session) {
        ack({ ok: false, error: "Session expired.", expired: true });
        return;
      }
      attachUser(socket, session.user.id);
      ack({
        ok: true,
        user: toPublicUser(session.user, true),
        newToken: session.newToken,
      });
    });

    /** Signs out every other tab and device after the credentials changed. */
    const endOtherSessions = (userId: string) => {
      for (const id of [...(userSockets.get(userId) ?? [])]) {
        if (id === socket.id) continue;
        const other = io.sockets.sockets.get(id);
        other?.emit("session:invalid");
        other?.disconnect();
      }
    };

    on("users:search", async (userId, data, ack) => {
      const { allBlockedEitherWay } = await dbGetBlockRelations(userId);
      const users = await dbSearchUsers(
        str(data.query),
        userId,
        allBlockedEitherWay
      );
      ack({ ok: true, users: users.map((u) => toPublicUser(u)) });
    });

    on("user:update-profile", async (userId, data, ack) => {
      const user = await dbGetUserById(userId);
      if (!user) {
        ack({ ok: false, error: "Account not found." });
        return;
      }
      await dbUpdateUserProfile(userId, {
        displayName: sanitizeDisplayName(data.displayName, user.displayName),
        bio:
          typeof data.bio === "string"
            ? data.bio.replace(/[\r\n\t<>]/g, "").trim().slice(0, 140)
            : user.bio,
        avatarColor: sanitizeColor(data.avatarColor || user.avatarColor),
      });
      const updated = await dbGetUserById(userId);
      if (!updated) return;
      ack({ ok: true, user: toPublicUser(updated, true) });
      const threads = await dbGetUserThreads(userId);
      if (threads.length) {
        io.to(threads.map((t) => userRoom(peerOf(t, userId)))).emit("dm:refresh");
      }
    });

    on("user:account-info", async (userId, _data, ack) => {
      const user = await dbGetUserById(userId);
      ack({
        ok: true,
        hasPassword: Boolean(
          user && !user.isGuest && user.passwordHash !== GOOGLE_ONLY
        ),
      });
    });

    on("user:change-password", async (userId, data, ack) => {
      const user = await dbGetUserById(userId);
      if (!user || user.isGuest || user.passwordHash === GOOGLE_ONLY) {
        ack({ ok: false, error: "This account doesn't use a password." });
        return;
      }
      const newPassword = str(data.newPassword);
      const problem = passwordProblem(newPassword, user.username);
      if (problem) {
        ack({ ok: false, error: problem });
        return;
      }
      const limits = passwordChangeLimits(userId);
      const wait = takeAttempt(limits);
      if (wait > 0) {
        ack({ ok: false, error: waitMessage(wait) });
        return;
      }
      if (!(await verifyPassword(str(data.currentPassword), user.passwordHash))) {
        ack({ ok: false, error: "Your current password is wrong." });
        return;
      }
      refundAttempt(limits);
      const passwordHash = await hashPassword(newPassword);
      await dbSetPassword(userId, passwordHash);
      ack({ ok: true, newToken: issueToken({ ...user, passwordHash }) });
      endOtherSessions(userId);
    });

    /** Turns a guest into a permanent account without losing any chats. */
    on("user:claim-account", async (userId, data, ack) => {
      const user = await dbGetUserById(userId);
      const username = sanitizeUsername(data.username);
      const password = str(data.password);
      if (!user?.isGuest) {
        ack({ ok: false, error: "This account is already permanent." });
        return;
      }
      if (username.length < 3) {
        ack({ ok: false, error: "Username must be at least 3 letters or numbers." });
        return;
      }
      const problem = passwordProblem(password, username);
      if (problem) {
        ack({ ok: false, error: problem });
        return;
      }
      if (await dbGetUserByUsername(username)) {
        ack({ ok: false, error: "Username is already taken." });
        return;
      }
      await dbClaimGuestAccount(userId, username, await hashPassword(password));
      const updated = await dbGetUserById(userId);
      if (!updated) return;
      ack({
        ok: true,
        user: toPublicUser(updated, true),
        newToken: issueToken(updated),
      });
      endOtherSessions(userId);
    });

    // ---- Threads ----

    on("dm:list", async (userId, _data, ack) => {
      ack({ ok: true, threads: await buildThreadList(userId) });
    });

    on("dm:open-with-user", async (userId, data, ack) => {
      const target = str(data.targetUserId)
        ? await dbGetUserById(str(data.targetUserId))
        : await dbGetUserByUsername(sanitizeUsername(data.targetUsername));
      if (!target || target.id === userId) {
        ack({ ok: false, error: "User not found." });
        return;
      }
      const { allBlockedEitherWay } = await dbGetBlockRelations(userId);
      if (allBlockedEitherWay.has(target.id)) {
        ack({ ok: false, error: "Messaging is unavailable with this user." });
        return;
      }

      const thread = await dbGetOrCreateDmThread(
        userId,
        target.id,
        userId,
        "pending"
      );
      if (thread.status === "declined") {
        // Only the person who declined can bring the conversation back
        if (thread.initiatorId === userId) {
          ack({ ok: false, error: "Messaging is unavailable with this user." });
          return;
        }
        await dbUpdateThreadStatus(thread.id, "pending");
        thread.status = "pending";
      }

      const messages = await dbGetMessages("dm", thread.id, HISTORY_PAGE);
      if (
        thread.status === "pending" &&
        thread.initiatorId !== userId &&
        messages.length === 0
      ) {
        // They opened this chat but never wrote, so there is nothing to accept
        await dbSetThreadInitiator(thread.id, userId);
        thread.initiatorId = userId;
      }

      if (thread.status === "accepted" && data.markSeen !== false) {
        await markSeen(thread, userId);
      }
      ack({
        ok: true,
        thread: summarize(thread, target),
        messages: messages.map(toClientMessage),
        hasMore: messages.length === HISTORY_PAGE,
      });
    });

    on("dm:history", async (userId, data, ack) => {
      const thread = await memberThread(data.threadId, userId);
      if (!thread || typeof data.before !== "number") {
        ack({ ok: false, error: "Chat not found." });
        return;
      }
      const messages = await dbGetMessages(
        "dm",
        thread.id,
        HISTORY_PAGE,
        data.before
      );
      ack({
        ok: true,
        messages: messages.map(toClientMessage),
        hasMore: messages.length === HISTORY_PAGE,
      });
    });

    async function markSeen(thread: StoredThread, userId: string) {
      const messageIds = await dbMarkMessagesSeen("dm", thread.id, userId);
      if (messageIds.length === 0) return;
      io.to(userRoom(peerOf(thread, userId))).emit("chat:seen-update", {
        threadId: thread.id,
        messageIds,
        viewerId: userId,
      });
      io.to(userRoom(userId)).emit("dm:refresh");
    }

    const answerRequest = async (
      userId: string,
      data: Data,
      ack: Ack,
      status: "accepted" | "declined"
    ) => {
      const thread = await memberThread(data.threadId, userId);
      if (
        !thread ||
        thread.status !== "pending" ||
        thread.initiatorId === userId
      ) {
        ack({ ok: false, error: "Only the recipient can answer a request." });
        return;
      }
      await dbUpdateThreadStatus(thread.id, status);
      ack({ ok: true });
      if (status === "declined") {
        io.to(userRoom(userId)).emit("dm:refresh");
        return;
      }
      await markSeen(thread, userId);
      toBoth(thread).emit("dm:status-changed", { threadId: thread.id, status });
      toBoth(thread).emit("dm:refresh");
      presenceChanged(thread.user1Id);
      presenceChanged(thread.user2Id);
    };
    on("dm:accept", (userId, data, ack) =>
      answerRequest(userId, data, ack, "accepted")
    );
    on("dm:decline", (userId, data, ack) =>
      answerRequest(userId, data, ack, "declined")
    );

    on("dm:toggle-vanish", async (userId, data, ack) => {
      const thread = await memberThread(data.threadId, userId);
      if (!thread || thread.status !== "accepted") {
        ack({ ok: false, error: "Chat not found." });
        return;
      }
      const enabled = Boolean(data.enabled);
      await dbUpdateThreadVanish(thread.id, enabled);
      if (!enabled) await dbDeleteVanishMessagesForScope("dm", thread.id);
      toBoth(thread).emit("dm:vanish-changed", {
        threadId: thread.id,
        vanishMode: enabled,
      });
      toBoth(thread).emit("dm:refresh");
      ack({ ok: true });
    });

    // ---- Messages ----

    on("chat:send", async (userId, data, ack) => {
      if (!checkRateLimit(userId)) {
        ack({ ok: false, error: "Sending too fast. Wait a moment." });
        return;
      }
      const [sender, thread] = await Promise.all([
        dbGetUserById(userId),
        memberThread(data.threadId, userId),
      ]);
      if (!sender || !thread) {
        ack({ ok: false, error: "Chat not found." });
        return;
      }

      // The client picks the id, so a retry can never create a second copy
      const id = str(data.id).toLowerCase();
      if (!UUID_REGEX.test(id)) {
        ack({ ok: false, error: "Invalid message." });
        return;
      }
      const existing = await dbGetMessageById(id);
      if (existing) {
        const isRetry =
          existing.senderId === userId && existing.scopeId === thread.id;
        ack(isRetry ? { ok: true } : { ok: false, error: "Invalid message." });
        return;
      }

      const peerId = peerOf(thread, userId);
      const { allBlockedEitherWay } = await dbGetBlockRelations(userId);
      if (allBlockedEitherWay.has(peerId) || thread.status === "declined") {
        ack({ ok: false, error: "Messaging is unavailable with this user." });
        return;
      }

      const msgType: MessageKind =
        data.msgType === "image" ||
        data.msgType === "video" ||
        data.msgType === "audio"
          ? data.msgType
          : "text";
      const body = str(data.body).trim();
      const isValid =
        msgType === "text"
          ? body.length > 0 && body.length <= MAX_TEXT_LENGTH
          : msgType === "audio"
          ? body.startsWith("data:audio/") && body.length <= 650_000
          : parseMediaUrl(body) !== null;
      if (!isValid) {
        ack({ ok: false, error: "This message is empty or too long." });
        return;
      }

      const reply = data.replyTo as Data | undefined;
      const message: ChatMessage = {
        id,
        scopeType: "dm",
        scopeId: thread.id,
        senderId: sender.id,
        senderUsername: sender.username,
        senderColor: sender.avatarColor,
        msgType,
        body,
        ...(reply && typeof reply === "object"
          ? {
              replyTo: {
                id: str(reply.id).slice(0, 64),
                senderUsername: str(reply.senderUsername).slice(0, 32),
                snippet: str(reply.snippet).slice(0, 90),
              },
            }
          : {}),
        viewOnce:
          (msgType === "image" || msgType === "video") &&
          Boolean(data.viewOnce),
        viewedBy: [],
        vanish: thread.vanishMode,
        isEdited: false,
        seenBy: [],
        reactions: {},
        createdAt: Date.now(),
        expiresAt: null,
      };
      await dbSaveMessage(message);
      await dbTouchThread(thread.id);
      toBoth(thread).emit("chat:message", toClientMessage(message));
      toBoth(thread).emit("dm:refresh");
      ack({ ok: true });
    });

    /** Loads a message together with its thread, if the user may see it. */
    const memberMessage = async (messageId: unknown, userId: string) => {
      const msg = str(messageId) ? await dbGetMessageById(str(messageId)) : null;
      const thread = msg ? await memberThread(msg.scopeId, userId) : null;
      return msg && thread ? { msg, thread } : null;
    };

    on("chat:edit", async (userId, data, ack) => {
      const found = await memberMessage(data.messageId, userId);
      const newText = str(data.newText).trim();
      if (
        !found ||
        found.msg.senderId !== userId ||
        found.msg.msgType !== "text" ||
        !newText ||
        newText.length > MAX_TEXT_LENGTH
      ) {
        ack({ ok: false, error: "This message can't be edited." });
        return;
      }
      await dbUpdateMessageBody(found.msg.id, newText);
      toBoth(found.thread).emit("chat:edited", {
        messageId: found.msg.id,
        newText,
      });
      toBoth(found.thread).emit("dm:refresh");
      ack({ ok: true });
    });

    on("chat:delete", async (userId, data, ack) => {
      const found = await memberMessage(data.messageId, userId);
      if (
        !found ||
        found.msg.senderId !== userId ||
        found.msg.msgType === "call"
      ) {
        ack({ ok: false, error: "This message can't be unsent." });
        return;
      }
      const mediaId = parseMediaUrl(found.msg.body);
      await dbDeleteMessage(found.msg.id);
      if (mediaId) await dbDeleteMedia(mediaId, userId);
      toBoth(found.thread).emit("chat:deleted", { messageId: found.msg.id });
      toBoth(found.thread).emit("dm:refresh");
      ack({ ok: true });
    });

    on("chat:react", async (userId, data) => {
      const emoji = str(data.emoji);
      const found = await memberMessage(data.messageId, userId);
      if (!found || !REACTIONS.has(emoji)) return;
      const reactions = { ...found.msg.reactions };
      const users = reactions[emoji] ?? [];
      const next = users.includes(userId)
        ? users.filter((id) => id !== userId)
        : [...users, userId];
      if (next.length) reactions[emoji] = next;
      else delete reactions[emoji];
      await dbUpdateMessageReactions(found.msg.id, reactions);
      toBoth(found.thread).emit("chat:reaction", {
        messageId: found.msg.id,
        reactions,
      });
    });

    on("chat:mark-seen", async (userId, data) => {
      const thread = await memberThread(data.threadId, userId);
      if (thread?.status === "accepted") await markSeen(thread, userId);
    });

    on("chat:view-once", async (userId, data, ack) => {
      const found = await memberMessage(data.messageId, userId);
      if (!found?.msg.viewOnce) return;
      const { msg, thread } = found;
      const isSender = msg.senderId === userId;
      const body = msg.body;
      if (!body || (!isSender && msg.viewedBy.includes(userId))) {
        ack({ ok: false, error: "This was already opened." });
        return;
      }
      const mediaId = parseMediaUrl(body);
      if (!isSender) {
        const viewedBy = await dbMarkMessageViewedOnce(msg.id, userId);
        // Nobody else is left to open it, so erase it
        await dbClearMessageBody(msg.id);
        if (mediaId) {
          await dbScheduleMediaDeletion(
            mediaId,
            msg.senderId,
            Date.now() + VIEW_ONCE_LINK_MS
          );
        }
        toBoth(thread).emit("chat:viewed-once", { messageId: msg.id, viewedBy });
      }
      ack({ ok: true, body: mediaId ? createViewOnceUrl(mediaId) : body });
    });

    on("chat:typing", async (userId, data) => {
      const thread = await memberThread(data.threadId, userId);
      if (thread?.status !== "accepted") return;
      io.to(userRoom(peerOf(thread, userId))).emit("chat:typing-state", {
        threadId: thread.id,
        isTyping: Boolean(data.isTyping),
      });
    });

    // ---- Safety ----

    const blockUser = async (userId: string, targetId: string) => {
      await dbBlockUser(userId, targetId);
      const call = callOf(userId);
      if (call && (call.callerId === targetId || call.calleeId === targetId)) {
        endCall(call, "Call ended");
      }
      io.to([userRoom(userId), userRoom(targetId)]).emit("dm:refresh");
      io.to(userRoom(targetId)).emit("presence:update", {
        userId,
        online: false,
      });
    };

    on("safety:block", async (userId, data, ack) => {
      const target = await dbGetUserById(str(data.targetUserId));
      if (!target || target.id === userId) {
        ack({ ok: false, error: "User not found." });
        return;
      }
      await blockUser(userId, target.id);
      ack({ ok: true });
    });

    on("safety:unblock", async (userId, data, ack) => {
      await dbUnblockUser(userId, str(data.targetUserId));
      io.to(userRoom(userId)).emit("dm:refresh");
      ack({ ok: true });
    });

    on("safety:blocked-list", async (userId, _data, ack) => {
      const { blockedByMe } = await dbGetBlockRelations(userId);
      const users = await dbGetUsersByIds([...blockedByMe]);
      ack({
        ok: true,
        users: [...users.values()].map((u) => toPublicUser(u)),
      });
    });

    on("safety:report", async (userId, data, ack) => {
      const target = await dbGetUserById(str(data.targetUserId));
      if (!target || target.id === userId) {
        ack({ ok: false, error: "User not found." });
        return;
      }
      await dbCreateReport(
        userId,
        target.id,
        str(data.reason).trim() || "Inappropriate behavior"
      );
      await blockUser(userId, target.id);
      ack({ ok: true });
    });

    // ---- Calls ----

    on("call:start", async (userId, data, ack) => {
      const [caller, thread, { allBlockedEitherWay }] = await Promise.all([
        dbGetUserById(userId),
        memberThread(data.threadId, userId),
        dbGetBlockRelations(userId),
      ]);
      if (!caller || !thread || thread.status !== "accepted") {
        ack({ ok: false, error: "You can call once the request is accepted." });
        return;
      }
      const calleeId = peerOf(thread, userId);
      if (allBlockedEitherWay.has(calleeId)) {
        ack({ ok: false, error: "Calling is unavailable with this user." });
        return;
      }
      if (!isUserOnline(calleeId)) {
        ack({ ok: false, error: "They're offline right now." });
        return;
      }
      if (callOf(userId)) {
        ack({ ok: false, error: "You're already on a call." });
        return;
      }
      if (callOf(calleeId)) {
        ack({ ok: false, error: "They're on another call." });
        return;
      }

      const call: ActiveCall = {
        callId: `call_${crypto.randomUUID()}`,
        callerId: userId,
        calleeId,
        callType: data.callType === "video" ? "video" : "audio",
        threadId: thread.id,
        acceptedAt: null,
        sockets: new Map([[userId, socket.id]]),
        dropTimers: new Map(),
        ringTimer: setTimeout(() => endCall(call, "No answer"), RING_TIMEOUT_MS),
      };
      activeCalls.set(call.callId, call);
      const iceServers = getIceServers();
      io.to(userRoom(calleeId)).emit("call:incoming", {
        callId: call.callId,
        callType: call.callType,
        caller: toPublicUser(caller, true),
        iceServers,
      });
      ack({ ok: true, callId: call.callId, iceServers });
    });

    on("call:accept", (userId, data, ack) => {
      const call = memberCall(data.callId, userId);
      if (!call || call.calleeId !== userId || call.acceptedAt) {
        ack({ ok: false, error: "This call has ended." });
        return;
      }
      clearTimeout(call.ringTimer);
      call.acceptedAt = Date.now();
      call.sockets.set(userId, socket.id);
      // Stop ringing in this person's other tabs
      socket.to(userRoom(userId)).emit("call:taken", { callId: call.callId });
      io.to(userRoom(call.callerId)).emit("call:accepted", {
        callId: call.callId,
      });
      ack({ ok: true });
    });

    on("call:end", (userId, data) => {
      const call = memberCall(data.callId, userId);
      if (!call) return;
      const declined = !call.acceptedAt && call.calleeId === userId;
      endCall(
        call,
        declined ? "Call declined" : "Call ended",
        declined ? "Declined" : "Missed"
      );
    });

    on("call:signal", (userId, data) => {
      const call = memberCall(data.callId, userId);
      if (!call?.acceptedAt) return;
      const otherId = call.callerId === userId ? call.calleeId : call.callerId;
      io.to(userRoom(otherId)).emit("call:signal", {
        callId: call.callId,
        signal: data.signal,
      });
    });

    on("call:rejoin", (userId, data, ack) => {
      const call = memberCall(data.callId, userId);
      if (!call) {
        ack({ ok: false });
        return;
      }
      call.sockets.set(userId, socket.id);
      clearTimeout(call.dropTimers.get(userId));
      call.dropTimers.delete(userId);
      ack({ ok: true, accepted: call.acceptedAt !== null });
    });

    socket.on("disconnect", () => {
      const userId = socketToUser.get(socket.id);
      if (!userId) return;
      const call = callOf(userId);
      if (call && call.sockets.get(userId) === socket.id) {
        clearTimeout(call.dropTimers.get(userId));
        call.dropTimers.set(
          userId,
          setTimeout(() => endCall(call, "Connection lost"), CALL_REJOIN_MS)
        );
      }
      detachUser(socket);
    });
  });
}
