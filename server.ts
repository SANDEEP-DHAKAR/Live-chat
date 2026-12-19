import { createServer } from "node:http";
import crypto from "node:crypto";
import next from "next";
import { Server as SocketIOServer, type Socket } from "socket.io";
import {
  dbCreateRoom,
  dbDeleteMessage,
  dbGetRoom,
  dbGetRoomMessages,
  dbNukeRoomMessages,
  dbPruneExpiredMessages,
  dbSaveMessage,
  dbUpdateMessageReactions,
  dbUpdateRoomSettings,
  initDb,
  isDbConnected,
} from "./src/lib/db";
import type {
  EncryptedPayload,
  RoomParticipant,
  RoomStateMeta,
  RoomTTLOption,
  ServerEncryptedMessage,
} from "./src/lib/types";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "localhost";
const port = Number.parseInt(process.env.PORT || "3000", 10);

interface InternalParticipant extends RoomParticipant {
  socketId: string;
}

interface InternalRoom {
  roomCode: string;
  authHash: string;
  hostId: string;
  hostTokenHash: string;
  isLocked: boolean;
  zeroTraceMode: boolean;
  defaultTtlSeconds: RoomTTLOption;
  participants: Map<string, InternalParticipant>;
  messages: ServerEncryptedMessage[];
  messageOwners: Map<string, string>;
  cleanupTimer?: NodeJS.Timeout;
}

const VALID_TTLS = new Set<RoomTTLOption>([0, 30, 300, 3600]);
const MAX_MESSAGES_PER_ROOM = 150;
const MAX_CIPHERTEXT_LENGTH = 24000;
const EMPTY_ROOM_GRACE_MS = 20000;

const rooms = new Map<string, InternalRoom>();
const socketSession = new Map<string, { roomCode: string; userId: string }>();
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function safeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sanitizeAlias(raw: unknown): string {
  if (typeof raw !== "string") return "Anon";
  const cleaned = raw.replace(/[\r\n\t<>]/g, "").trim().slice(0, 24);
  return cleaned || "Anon";
}

function sanitizeColor(raw: unknown): string {
  if (typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw)) {
    return raw;
  }
  return "#10b981";
}

function sanitizeRoomCode(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "")
    .slice(0, 24);
}

function isValidPayload(payload: unknown): payload is EncryptedPayload {
  if (!payload || typeof payload !== "object") return false;
  const candidate = payload as Record<string, unknown>;
  return (
    typeof candidate.ciphertext === "string" &&
    typeof candidate.iv === "string" &&
    candidate.ciphertext.length > 0 &&
    candidate.ciphertext.length <= MAX_CIPHERTEXT_LENGTH &&
    candidate.iv.length > 0 &&
    candidate.iv.length <= 64
  );
}

function checkRateLimit(socketId: string): boolean {
  const now = Date.now();
  const entry = rateBuckets.get(socketId);
  if (!entry || now >= entry.resetAt) {
    rateBuckets.set(socketId, { count: 1, resetAt: now + 10000 });
    return true;
  }
  if (entry.count >= 25) {
    return false;
  }
  entry.count += 1;
  return true;
}

function buildRoomMeta(room: InternalRoom): RoomStateMeta {
  return {
    roomCode: room.roomCode,
    isLocked: room.isLocked,
    zeroTraceMode: room.zeroTraceMode,
    defaultTtlSeconds: room.defaultTtlSeconds,
    hostId: room.hostId,
    participants: Array.from(room.participants.values()).map(
      ({ socketId: _ignored, ...participant }) => participant
    ),
  };
}

function pruneExpiredMessages(room: InternalRoom, io: SocketIOServer): void {
  if (room.messages.length === 0) return;
  const now = Date.now();
  const expiredIds: string[] = [];
  room.messages = room.messages.filter((msg) => {
    if (msg.expiresAt !== null && msg.expiresAt <= now) {
      expiredIds.push(msg.id);
      room.messageOwners.delete(msg.id);
      return false;
    }
    return true;
  });
  if (expiredIds.length > 0) {
    io.to(room.roomCode).emit("messages:expired", { messageIds: expiredIds });
  }
}

function scheduleEmptyCleanup(room: InternalRoom): void {
  if (room.cleanupTimer) {
    clearTimeout(room.cleanupTimer);
  }
  if (room.participants.size > 0) return;
  room.cleanupTimer = setTimeout(() => {
    const current = rooms.get(room.roomCode);
    if (current && current.participants.size === 0) {
      current.messages = [];
      rooms.delete(room.roomCode);
    }
  }, EMPTY_ROOM_GRACE_MS);
}

function leaveCurrentRoom(socket: Socket, io: SocketIOServer): void {
  const session = socketSession.get(socket.id);
  if (!session) return;
  socketSession.delete(socket.id);

  const room = rooms.get(session.roomCode);
  if (!room) return;

  const leaving = room.participants.get(session.userId);
  if (leaving && leaving.socketId === socket.id) {
    room.participants.delete(session.userId);
    socket.leave(room.roomCode);

    if (room.hostId === session.userId && room.participants.size > 0) {
      const nextHost = room.participants.values().next().value;
      if (nextHost) {
        nextHost.isHost = true;
        room.hostId = nextHost.id;
      }
    }

    io.to(room.roomCode).emit("room:meta", buildRoomMeta(room));
    io.to(room.roomCode).emit("room:notice", {
      id: crypto.randomUUID(),
      text: `${leaving.alias} left the vault`,
      createdAt: Date.now(),
      severity: "info",
    });

    if (room.participants.size === 0) {
      scheduleEmptyCleanup(room);
    }
  }
}

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

app.prepare().then(async () => {
  await initDb();

  const httpServer = createServer((req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    handle(req, res);
  });

  const io = new SocketIOServer(httpServer, {
    path: "/api/socket",
    addTrailingSlash: false,
    cors: {
      origin: dev ? "*" : false,
    },
    maxHttpBufferSize: 1e5,
  });

  let dbPruneTick = 0;
  setInterval(() => {
    for (const room of rooms.values()) {
      pruneExpiredMessages(room, io);
    }
    dbPruneTick += 1;
    if (isDbConnected() && dbPruneTick >= 10) {
      dbPruneTick = 0;
      void dbPruneExpiredMessages().catch(() => {});
    }
  }, 3000);

  io.on("connection", (socket) => {
    socket.on(
      "room:create",
      async (
        payload: {
          roomCode?: string;
          authHash?: string;
          alias?: string;
          color?: string;
          zeroTraceMode?: boolean;
          defaultTtlSeconds?: RoomTTLOption;
        },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const roomCode = sanitizeRoomCode(payload?.roomCode);
        const authHash =
          typeof payload?.authHash === "string" ? payload.authHash.trim() : "";

        if (roomCode.length < 4 || authHash.length < 16) {
          ack?.({ ok: false, error: "Invalid room code or passphrase hash." });
          return;
        }

        const existingDbRoom = isDbConnected() ? await dbGetRoom(roomCode).catch(() => null) : null;
        if (rooms.has(roomCode) || existingDbRoom) {
          ack?.({
            ok: false,
            error: "Room code is already active. Try generating a fresh code or joining it.",
          });
          return;
        }

        leaveCurrentRoom(socket, io);

        const userId = crypto.randomUUID();
        const hostToken = crypto.randomBytes(24).toString("hex");
        const ttl = VALID_TTLS.has(payload?.defaultTtlSeconds as RoomTTLOption)
          ? (payload.defaultTtlSeconds as RoomTTLOption)
          : 300;

        const participant: InternalParticipant = {
          id: userId,
          alias: sanitizeAlias(payload?.alias),
          color: sanitizeColor(payload?.color),
          isHost: true,
          joinedAt: Date.now(),
          socketId: socket.id,
        };

        const room: InternalRoom = {
          roomCode,
          authHash,
          hostId: userId,
          hostTokenHash: sha256Hex(hostToken),
          isLocked: false,
          zeroTraceMode: Boolean(payload?.zeroTraceMode),
          defaultTtlSeconds: ttl,
          participants: new Map([[userId, participant]]),
          messages: [],
          messageOwners: new Map(),
        };

        rooms.set(roomCode, room);
        if (isDbConnected()) {
          await dbCreateRoom({
            room_code: room.roomCode,
            auth_hash: room.authHash,
            host_id: room.hostId,
            host_token_hash: room.hostTokenHash,
            is_locked: room.isLocked,
            zero_trace_mode: room.zeroTraceMode,
            default_ttl_seconds: room.defaultTtlSeconds,
          }).catch((err) => console.error("dbCreateRoom error:", err));
        }
        socketSession.set(socket.id, { roomCode, userId });
        socket.join(roomCode);

        ack?.({
          ok: true,
          userId,
          hostToken,
          roomMeta: buildRoomMeta(room),
          messages: [],
        });
      }
    );

    socket.on(
      "room:join",
      async (
        payload: {
          roomCode?: string;
          authHash?: string;
          alias?: string;
          color?: string;
        },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        const roomCode = sanitizeRoomCode(payload?.roomCode);
        const authHash =
          typeof payload?.authHash === "string" ? payload.authHash.trim() : "";

        let room = rooms.get(roomCode);
        if (!room && isDbConnected()) {
          const dbRoom = await dbGetRoom(roomCode).catch(() => null);
          if (dbRoom) {
            const dbMessages = dbRoom.zero_trace_mode
              ? []
              : await dbGetRoomMessages(roomCode).catch(() => []);
            const messageOwners = new Map<string, string>();
            for (const m of dbMessages) {
              messageOwners.set(m.id, m.senderId);
            }
            room = {
              roomCode: dbRoom.room_code,
              authHash: dbRoom.auth_hash,
              hostId: dbRoom.host_id,
              hostTokenHash: dbRoom.host_token_hash,
              isLocked: dbRoom.is_locked,
              zeroTraceMode: dbRoom.zero_trace_mode,
              defaultTtlSeconds: dbRoom.default_ttl_seconds,
              participants: new Map(),
              messages: dbMessages,
              messageOwners,
            };
            rooms.set(roomCode, room);
          }
        }

        if (!room) {
          ack?.({
            ok: false,
            error: "Vault not found or already destroyed.",
          });
          return;
        }

        if (!safeEqualString(room.authHash, authHash)) {
          ack?.({
            ok: false,
            error: "Incorrect passphrase / PIN for this vault.",
          });
          return;
        }

        if (room.isLocked) {
          ack?.({
            ok: false,
            error: "This vault is locked by the host.",
          });
          return;
        }

        leaveCurrentRoom(socket, io);

        if (room.cleanupTimer) {
          clearTimeout(room.cleanupTimer);
          room.cleanupTimer = undefined;
        }

        pruneExpiredMessages(room, io);

        const userId = crypto.randomUUID();
        const participant: InternalParticipant = {
          id: userId,
          alias: sanitizeAlias(payload?.alias),
          color: sanitizeColor(payload?.color),
          isHost: false,
          joinedAt: Date.now(),
          socketId: socket.id,
        };

        room.participants.set(userId, participant);
        socketSession.set(socket.id, { roomCode, userId });
        socket.join(roomCode);

        const meta = buildRoomMeta(room);
        io.to(roomCode).emit("room:meta", meta);
        socket.to(roomCode).emit("room:notice", {
          id: crypto.randomUUID(),
          text: `${participant.alias} joined the E2EE vault`,
          createdAt: Date.now(),
          severity: "info",
        });

        ack?.({
          ok: true,
          userId,
          roomMeta: meta,
          messages: room.zeroTraceMode ? [] : room.messages,
        });
      }
    );

    socket.on(
      "message:send",
      (
        data: { payload?: EncryptedPayload; ttlSeconds?: number },
        ack?: (res: Record<string, unknown>) => void
      ) => {
        if (!checkRateLimit(socket.id)) {
          ack?.({ ok: false, error: "Rate limit exceeded. Slow down briefly." });
          return;
        }

        const session = socketSession.get(socket.id);
        if (!session) {
          ack?.({ ok: false, error: "Not in a vault." });
          return;
        }

        const room = rooms.get(session.roomCode);
        const sender = room?.participants.get(session.userId);
        if (!room || !sender) {
          ack?.({ ok: false, error: "Vault session invalid." });
          return;
        }

        if (!isValidPayload(data?.payload)) {
          ack?.({ ok: false, error: "Invalid encrypted payload." });
          return;
        }

        const requestedTtl = data?.ttlSeconds as RoomTTLOption | undefined;
        const ttlSeconds = VALID_TTLS.has(requestedTtl as RoomTTLOption)
          ? (requestedTtl as RoomTTLOption)
          : room.defaultTtlSeconds;

        const now = Date.now();
        const message: ServerEncryptedMessage = {
          id: crypto.randomUUID(),
          roomCode: room.roomCode,
          senderId: sender.id,
          senderAlias: sender.alias,
          senderColor: sender.color,
          payload: data.payload,
          createdAt: now,
          expiresAt: ttlSeconds > 0 ? now + ttlSeconds * 1000 : null,
          ttlSeconds,
          reactions: {},
        };

        room.messageOwners.set(message.id, sender.id);
        if (room.messageOwners.size > 500) {
          const oldestKey = room.messageOwners.keys().next().value;
          if (oldestKey) room.messageOwners.delete(oldestKey);
        }

        if (!room.zeroTraceMode) {
          room.messages.push(message);
          if (room.messages.length > MAX_MESSAGES_PER_ROOM) {
            const dropped = room.messages.shift();
            if (dropped) room.messageOwners.delete(dropped.id);
          }
          if (isDbConnected()) {
            void dbSaveMessage(message).catch((err) =>
              console.error("dbSaveMessage error:", err)
            );
          }
        }

        io.to(room.roomCode).emit("message:new", message);
        ack?.({ ok: true, id: message.id });
      }
    );

    socket.on(
      "message:react",
      (data: { messageId?: string; emoji?: string }) => {
        const session = socketSession.get(socket.id);
        if (!session) return;
        const room = rooms.get(session.roomCode);
        if (!room) return;

        const messageId =
          typeof data?.messageId === "string" ? data.messageId : "";
        const emoji =
          typeof data?.emoji === "string" ? data.emoji.slice(0, 8) : "";
        if (!messageId || !emoji) return;

        const target = room.messages.find((m) => m.id === messageId);
        if (target) {
          const existing = target.reactions[emoji] || [];
          if (existing.includes(session.userId)) {
            const filtered = existing.filter((id) => id !== session.userId);
            if (filtered.length === 0) {
              delete target.reactions[emoji];
            } else {
              target.reactions[emoji] = filtered;
            }
          } else {
            target.reactions[emoji] = [...existing, session.userId];
          }
          if (isDbConnected()) {
            void dbUpdateMessageReactions(messageId, target.reactions).catch(
              () => {}
            );
          }
        }

        io.to(room.roomCode).emit("message:reaction-update", {
          messageId,
          emoji,
          userId: session.userId,
        });
      }
    );

    socket.on("message:delete", (data: { messageId?: string; hostToken?: string }) => {
      const session = socketSession.get(socket.id);
      if (!session) return;
      const room = rooms.get(session.roomCode);
      if (!room) return;

      const messageId = typeof data?.messageId === "string" ? data.messageId : "";
      if (!messageId) return;

      const msg = room.messages.find((m) => m.id === messageId);
      const ownerId = msg?.senderId ?? room.messageOwners.get(messageId);
      const isHost =
        typeof data?.hostToken === "string" &&
        safeEqualString(room.hostTokenHash, sha256Hex(data.hostToken));

      if (!ownerId || (ownerId !== session.userId && !isHost)) {
        return;
      }

      room.messageOwners.delete(messageId);
      if (msg) {
        room.messages = room.messages.filter((m) => m.id !== messageId);
      }
      if (isDbConnected()) {
        void dbDeleteMessage(messageId).catch(() => {});
      }

      io.to(room.roomCode).emit("message:deleted", {
        messageId,
        requesterId: session.userId,
      });
    });

    socket.on("typing:update", (data: { isTyping?: boolean }) => {
      const session = socketSession.get(socket.id);
      if (!session) return;
      const room = rooms.get(session.roomCode);
      const sender = room?.participants.get(session.userId);
      if (!room || !sender) return;

      socket.to(room.roomCode).emit("typing:state", {
        userId: sender.id,
        alias: sender.alias,
        isTyping: Boolean(data?.isTyping),
      });
    });

    socket.on("privacy:capture-alert", (data: { reason?: string }) => {
      const session = socketSession.get(socket.id);
      if (!session) return;
      const room = rooms.get(session.roomCode);
      const sender = room?.participants.get(session.userId);
      if (!room || !sender) return;

      const reason =
        typeof data?.reason === "string"
          ? data.reason.slice(0, 60)
          : "triggered a screen-capture warning";

      io.to(room.roomCode).emit("room:notice", {
        id: crypto.randomUUID(),
        text: `Shield Alert: ${sender.alias} ${reason}`,
        createdAt: Date.now(),
        severity: "warning",
      });
    });

    socket.on(
      "room:update-settings",
      (data: {
        hostToken?: string;
        isLocked?: boolean;
        zeroTraceMode?: boolean;
        defaultTtlSeconds?: RoomTTLOption;
      }) => {
        const session = socketSession.get(socket.id);
        if (!session) return;
        const room = rooms.get(session.roomCode);
        if (!room) return;

        if (
          typeof data?.hostToken !== "string" ||
          !safeEqualString(room.hostTokenHash, sha256Hex(data.hostToken))
        ) {
          return;
        }

        if (typeof data.isLocked === "boolean") {
          room.isLocked = data.isLocked;
        }
        if (typeof data.zeroTraceMode === "boolean") {
          room.zeroTraceMode = data.zeroTraceMode;
          if (room.zeroTraceMode) {
            room.messages = [];
            if (isDbConnected()) {
              void dbNukeRoomMessages(room.roomCode).catch(() => {});
            }
          }
        }
        if (VALID_TTLS.has(data.defaultTtlSeconds as RoomTTLOption)) {
          room.defaultTtlSeconds = data.defaultTtlSeconds as RoomTTLOption;
        }
        if (isDbConnected()) {
          void dbUpdateRoomSettings(room.roomCode, {
            isLocked: room.isLocked,
            zeroTraceMode: room.zeroTraceMode,
            defaultTtlSeconds: room.defaultTtlSeconds,
          }).catch(() => {});
        }

        io.to(room.roomCode).emit("room:meta", buildRoomMeta(room));
        io.to(room.roomCode).emit("room:notice", {
          id: crypto.randomUUID(),
          text: `Host updated vault settings (${room.isLocked ? "Locked" : "Unlocked"} · ${
            room.zeroTraceMode ? "Zero-Trace ON" : "Buffer ON"
          })`,
          createdAt: Date.now(),
          severity: "info",
        });
      }
    );

    socket.on("room:nuke", (data: { hostToken?: string }) => {
      const session = socketSession.get(socket.id);
      if (!session) return;
      const room = rooms.get(session.roomCode);
      if (!room) return;

      if (
        typeof data?.hostToken !== "string" ||
        !safeEqualString(room.hostTokenHash, sha256Hex(data.hostToken))
      ) {
        return;
      }

      room.messages = [];
      room.messageOwners.clear();
      if (isDbConnected()) {
        void dbNukeRoomMessages(room.roomCode).catch(() => {});
      }
      io.to(room.roomCode).emit("room:nuked");
      io.to(room.roomCode).emit("room:notice", {
        id: crypto.randomUUID(),
        text: "Host wiped all messages from this vault.",
        createdAt: Date.now(),
        severity: "alert",
      });
    });

    socket.on(
      "room:kick",
      (data: { hostToken?: string; targetUserId?: string }) => {
        const session = socketSession.get(socket.id);
        if (!session) return;
        const room = rooms.get(session.roomCode);
        if (!room) return;

        if (
          typeof data?.hostToken !== "string" ||
          !safeEqualString(room.hostTokenHash, sha256Hex(data.hostToken))
        ) {
          return;
        }

        const targetId =
          typeof data?.targetUserId === "string" ? data.targetUserId : "";
        if (!targetId || targetId === session.userId) return;

        const target = room.participants.get(targetId);
        if (!target) return;

        room.participants.delete(targetId);
        socketSession.delete(target.socketId);

        const targetSocket = io.sockets.sockets.get(target.socketId);
        if (targetSocket) {
          targetSocket.emit("room:kicked", {
            reason: "You were removed from the vault by the host.",
          });
          targetSocket.leave(room.roomCode);
        }

        io.to(room.roomCode).emit("room:meta", buildRoomMeta(room));
        io.to(room.roomCode).emit("room:notice", {
          id: crypto.randomUUID(),
          text: `${target.alias} was removed by host`,
          createdAt: Date.now(),
          severity: "warning",
        });
      }
    );

    socket.on("room:leave", () => {
      leaveCurrentRoom(socket, io);
    });

    socket.on("disconnect", () => {
      rateBuckets.delete(socket.id);
      leaveCurrentRoom(socket, io);
    });
  });

  httpServer.listen(port, () => {
    console.log(`> Kavach SafeChat listening on http://${hostname}:${port}`);
  });
});
