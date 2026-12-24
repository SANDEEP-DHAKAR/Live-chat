import crypto from "node:crypto";
import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import type {
  ChatMessage,
  ChatScopeType,
  MessageKind,
  PublicUser,
  ReplyPreview,
  ThreadStatus,
} from "./types";

export interface StoredUser extends PublicUser {
  passwordHash: string;
  email?: string | null;
  googleId?: string | null;
  createdAt: number;
}

export interface StoredThread {
  id: string;
  user1Id: string;
  user2Id: string;
  status: ThreadStatus;
  initiatorId: string;
  vanishMode: boolean;
  updatedAt: number;
}

let pool: Pool | null = null;
let dbEnabled = false;

// In-memory fallback stores (used automatically if TiDB env vars aren't set or unreachable)
const memUsersById = new Map<string, StoredUser>();
const memUsersByName = new Map<string, StoredUser>();
const memThreads = new Map<string, StoredThread>();
const memMessages = new Map<string, ChatMessage>();
const memBlocks = new Set<string>(); // `${blockerId}::${blockedId}`
const memConfig = new Map<string, string>();
const memMedia = new Map<
  string,
  {
    mimeType: string;
    buffer: Buffer;
    createdAt: number;
    uploaderId: string;
    deleteAt: number | null;
  }
>();

const MEDIA_CHUNK_SIZE = 512 * 1024; // 512 KB per row (safe for TiDB row limits)

function getSafeDbName(raw: string | undefined): string {
  const cleaned = (raw || "live_chat").replace(/[^a-zA-Z0-9_]/g, "");
  return cleaned || "live_chat";
}

export function isDbConnected(): boolean {
  return dbEnabled && pool !== null;
}

export function canonicalDmThreadId(userA: string, userB: string): string {
  return userA < userB ? `dm_${userA}__${userB}` : `dm_${userB}__${userA}`;
}

export async function initDb(): Promise<boolean> {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  const host = process.env.TIDB_HOST?.trim();
  const user = process.env.TIDB_USER?.trim();
  const password = process.env.TIDB_PASSWORD?.trim();
  const port = Number.parseInt(process.env.TIDB_PORT || "4000", 10);
  const database = getSafeDbName(process.env.TIDB_DATABASE);

  if (!databaseUrl && (!host || !user || !password)) {
    console.log("> TiDB env vars not set; running in memory-only mode.");
    return false;
  }

  try {
    const sslOption =
      process.env.TIDB_SSL === "false"
        ? undefined
        : { minVersion: "TLSv1.2" as const, rejectUnauthorized: true };

    if (databaseUrl) {
      pool = mysql.createPool({
        uri: databaseUrl,
        ssl: sslOption,
        waitForConnections: true,
        connectionLimit: 10,
      });
    } else {
      const bootstrapConn = await mysql.createConnection({
        host,
        port,
        user,
        password,
        ssl: sslOption,
      });
      await bootstrapConn.query(
        `CREATE DATABASE IF NOT EXISTS \`${database}\``
      );
      await bootstrapConn.end();

      pool = mysql.createPool({
        host,
        port,
        user,
        password,
        database,
        ssl: sslOption,
        waitForConnections: true,
        connectionLimit: 10,
      });
    }

    await pool.query(`
      CREATE TABLE IF NOT EXISTS app_config (
        k VARCHAR(64) PRIMARY KEY,
        v VARCHAR(255) NOT NULL
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id VARCHAR(64) PRIMARY KEY,
        username VARCHAR(32) NOT NULL UNIQUE,
        display_name VARCHAR(64) NOT NULL,
        password_hash VARCHAR(255) NOT NULL,
        avatar_color VARCHAR(16) NOT NULL,
        bio VARCHAR(160) NOT NULL DEFAULT '',
        is_guest TINYINT(1) NOT NULL DEFAULT 0,
        email VARCHAR(160) NULL,
        google_id VARCHAR(128) NULL,
        created_at BIGINT NOT NULL
      )
    `);

    // Safe migration for pre-existing TiDB users table
    for (const alterSql of [
      `ALTER TABLE users ADD COLUMN email VARCHAR(160) NULL`,
      `ALTER TABLE users ADD COLUMN google_id VARCHAR(128) NULL`,
    ]) {
      try {
        await pool.query(alterSql);
      } catch {
        // Column already exists
      }
    }

    await pool.query(`
      CREATE TABLE IF NOT EXISTS dm_threads (
        id VARCHAR(140) PRIMARY KEY,
        user1_id VARCHAR(64) NOT NULL,
        user2_id VARCHAR(64) NOT NULL,
        status VARCHAR(16) NOT NULL DEFAULT 'pending',
        initiator_id VARCHAR(64) NOT NULL,
        vanish_mode TINYINT(1) NOT NULL DEFAULT 0,
        updated_at BIGINT NOT NULL,
        INDEX idx_u1 (user1_id),
        INDEX idx_u2 (user2_id)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS chat_messages (
        id VARCHAR(64) PRIMARY KEY,
        scope_type VARCHAR(16) NOT NULL,
        scope_id VARCHAR(140) NOT NULL,
        sender_id VARCHAR(64) NOT NULL,
        sender_username VARCHAR(32) NOT NULL,
        sender_color VARCHAR(16) NOT NULL,
        msg_type VARCHAR(16) NOT NULL DEFAULT 'text',
        body MEDIUMTEXT NOT NULL,
        reply_to TEXT NULL,
        view_once TINYINT(1) NOT NULL DEFAULT 0,
        viewed_by TEXT NOT NULL,
        vanish TINYINT(1) NOT NULL DEFAULT 0,
        is_edited TINYINT(1) NOT NULL DEFAULT 0,
        seen_by TEXT NOT NULL,
        reactions TEXT NOT NULL,
        created_at BIGINT NOT NULL,
        expires_at BIGINT NULL,
        INDEX idx_scope_time (scope_type, scope_id, created_at),
        INDEX idx_expires (expires_at)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS blocks (
        blocker_id VARCHAR(64) NOT NULL,
        blocked_id VARCHAR(64) NOT NULL,
        created_at BIGINT NOT NULL,
        PRIMARY KEY (blocker_id, blocked_id)
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS reports (
        id VARCHAR(64) PRIMARY KEY,
        reporter_id VARCHAR(64) NOT NULL,
        reported_id VARCHAR(64) NOT NULL,
        reason VARCHAR(255) NOT NULL,
        created_at BIGINT NOT NULL
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS media_files (
        id VARCHAR(64) PRIMARY KEY,
        uploader_id VARCHAR(64) NOT NULL,
        mime_type VARCHAR(128) NOT NULL,
        total_size INT NOT NULL,
        chunk_count INT NOT NULL,
        created_at BIGINT NOT NULL,
        delete_at BIGINT NULL,
        INDEX idx_delete_at (delete_at)
      )
    `);

    // Safe migration for pre-existing TiDB media_files table
    for (const alterSql of [
      `ALTER TABLE media_files ADD COLUMN delete_at BIGINT NULL`,
      `ALTER TABLE media_files ADD INDEX idx_delete_at (delete_at)`,
    ]) {
      try {
        await pool.query(alterSql);
      } catch (err) {
        const code = (err as { code?: string }).code;
        if (code !== "ER_DUP_FIELDNAME" && code !== "ER_DUP_KEYNAME") {
          console.error("> media_files migration failed:", err);
        }
      }
    }

    await pool.query(`
      CREATE TABLE IF NOT EXISTS media_chunks (
        media_id VARCHAR(64) NOT NULL,
        chunk_index INT NOT NULL,
        data MEDIUMBLOB NOT NULL,
        PRIMARY KEY (media_id, chunk_index)
      )
    `);

    dbEnabled = true;
    console.log(`> Connected to TiDB Cloud (${database})`);
    return true;
  } catch (err) {
    console.error("> TiDB connection failed, falling back to memory:", err);
    pool = null;
    dbEnabled = false;
    return false;
  }
}

export async function getOrCreateAuthSecret(): Promise<string> {
  if (process.env.AUTH_SECRET?.trim()) {
    return process.env.AUTH_SECRET.trim();
  }
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT v FROM app_config WHERE k = 'auth_secret' LIMIT 1`
    );
    if (rows.length > 0 && rows[0].v) {
      return String(rows[0].v);
    }
    const generated = crypto.randomBytes(32).toString("hex");
    await pool.query(
      `INSERT INTO app_config (k, v) VALUES ('auth_secret', ?)
       ON DUPLICATE KEY UPDATE v = v`,
      [generated]
    );
    const [again] = await pool.query<RowDataPacket[]>(
      `SELECT v FROM app_config WHERE k = 'auth_secret' LIMIT 1`
    );
    return again.length > 0 ? String(again[0].v) : generated;
  }

  let secret = memConfig.get("auth_secret");
  if (!secret) {
    secret = crypto.randomBytes(32).toString("hex");
    memConfig.set("auth_secret", secret);
  }
  return secret;
}

function mapUserRow(r: RowDataPacket): StoredUser {
  return {
    id: String(r.id),
    username: String(r.username),
    displayName: String(r.display_name),
    passwordHash: String(r.password_hash),
    avatarColor: String(r.avatar_color),
    bio: String(r.bio || ""),
    isGuest: Boolean(r.is_guest),
    email: r.email ? String(r.email) : null,
    googleId: r.google_id ? String(r.google_id) : null,
    createdAt: Number(r.created_at),
  };
}

export function toPublicUser(u: StoredUser, online?: boolean): PublicUser {
  return {
    id: u.id,
    username: u.username,
    displayName: u.displayName,
    avatarColor: u.avatarColor,
    bio: u.bio,
    isGuest: u.isGuest,
    ...(typeof online === "boolean" ? { online } : {}),
  };
}

export async function dbCreateUser(user: StoredUser): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(
      `INSERT INTO users (id, username, display_name, password_hash, avatar_color, bio, is_guest, email, google_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        user.id,
        user.username,
        user.displayName,
        user.passwordHash,
        user.avatarColor,
        user.bio,
        user.isGuest ? 1 : 0,
        user.email || null,
        user.googleId || null,
        user.createdAt,
      ]
    );
    return;
  }
  memUsersById.set(user.id, user);
  memUsersByName.set(user.username.toLowerCase(), user);
}

export async function dbGetUserByUsername(
  username: string
): Promise<StoredUser | null> {
  const clean = username.trim().toLowerCase().replace(/^@/, "");
  if (!clean) return null;
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, username, display_name, password_hash, avatar_color, bio, is_guest, email, google_id, created_at
       FROM users WHERE username = ? LIMIT 1`,
      [clean]
    );
    return rows.length ? mapUserRow(rows[0]) : null;
  }
  return memUsersByName.get(clean) || null;
}

export async function dbGetUserByUsernameOrEmail(
  identifier: string
): Promise<StoredUser | null> {
  const clean = identifier.trim().toLowerCase().replace(/^@/, "");
  if (!clean) return null;
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, username, display_name, password_hash, avatar_color, bio, is_guest, email, google_id, created_at
       FROM users WHERE username = ? OR email = ? LIMIT 1`,
      [clean, clean]
    );
    return rows.length ? mapUserRow(rows[0]) : null;
  }
  const byName = memUsersByName.get(clean);
  if (byName) return byName;
  for (const u of memUsersById.values()) {
    if (u.email && u.email.toLowerCase() === clean) return u;
  }
  return null;
}

export async function dbGetUserByGoogleIdOrEmail(
  googleId: string,
  email?: string | null
): Promise<StoredUser | null> {
  const cleanEmail = email?.trim().toLowerCase() || null;
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      cleanEmail
        ? `SELECT id, username, display_name, password_hash, avatar_color, bio, is_guest, email, google_id, created_at
           FROM users WHERE google_id = ? OR email = ? LIMIT 1`
        : `SELECT id, username, display_name, password_hash, avatar_color, bio, is_guest, email, google_id, created_at
           FROM users WHERE google_id = ? LIMIT 1`,
      cleanEmail ? [googleId, cleanEmail] : [googleId]
    );
    return rows.length ? mapUserRow(rows[0]) : null;
  }
  for (const u of memUsersById.values()) {
    if (u.googleId === googleId || (cleanEmail && u.email?.toLowerCase() === cleanEmail)) {
      return u;
    }
  }
  return null;
}

export async function dbLinkGoogleAccount(
  userId: string,
  googleId: string,
  email?: string | null
): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(
      `UPDATE users SET google_id = ?, email = COALESCE(email, ?) WHERE id = ?`,
      [googleId, email || null, userId]
    );
    return;
  }
  const u = memUsersById.get(userId);
  if (u) {
    u.googleId = googleId;
    if (!u.email && email) u.email = email;
  }
}

export async function dbUpdateUserProfile(
  userId: string,
  patch: {
    displayName: string;
    bio: string;
    avatarColor: string;
    passwordHash?: string;
  }
): Promise<void> {
  if (pool && dbEnabled) {
    if (patch.passwordHash) {
      await pool.query(
        `UPDATE users SET display_name = ?, bio = ?, avatar_color = ?, password_hash = ? WHERE id = ?`,
        [
          patch.displayName,
          patch.bio,
          patch.avatarColor,
          patch.passwordHash,
          userId,
        ]
      );
    } else {
      await pool.query(
        `UPDATE users SET display_name = ?, bio = ?, avatar_color = ? WHERE id = ?`,
        [patch.displayName, patch.bio, patch.avatarColor, userId]
      );
    }
    return;
  }
  const u = memUsersById.get(userId);
  if (u) {
    u.displayName = patch.displayName;
    u.bio = patch.bio;
    u.avatarColor = patch.avatarColor;
    if (patch.passwordHash) u.passwordHash = patch.passwordHash;
  }
}

export async function dbGetUserById(id: string): Promise<StoredUser | null> {
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, username, display_name, password_hash, avatar_color, bio, is_guest, email, google_id, created_at
       FROM users WHERE id = ? LIMIT 1`,
      [id]
    );
    return rows.length ? mapUserRow(rows[0]) : null;
  }
  return memUsersById.get(id) || null;
}

export async function dbGetUsersByIds(
  ids: string[]
): Promise<Map<string, StoredUser>> {
  const found = new Map<string, StoredUser>();
  if (ids.length === 0) return found;
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, username, display_name, password_hash, avatar_color, bio, is_guest, email, google_id, created_at
       FROM users WHERE id IN (?)`,
      [ids]
    );
    for (const r of rows) found.set(String(r.id), mapUserRow(r));
    return found;
  }
  for (const id of ids) {
    const u = memUsersById.get(id);
    if (u) found.set(id, u);
  }
  return found;
}

export async function dbClaimGuestAccount(
  userId: string,
  username: string,
  passwordHash: string
): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(
      `UPDATE users SET username = ?, password_hash = ?, is_guest = 0, bio = '' WHERE id = ? AND is_guest = 1`,
      [username, passwordHash, userId]
    );
    return;
  }
  const u = memUsersById.get(userId);
  if (!u) return;
  memUsersByName.delete(u.username);
  Object.assign(u, { username, passwordHash, isGuest: false, bio: "" });
  memUsersByName.set(username, u);
}

export async function dbSearchUsers(
  query: string,
  excludeUserId: string,
  excludedIds: Set<string>
): Promise<StoredUser[]> {
  const clean = query.trim().toLowerCase().replace(/^@/, "");
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      clean
        ? `SELECT id, username, display_name, password_hash, avatar_color, bio, is_guest, created_at
           FROM users
           WHERE id <> ? AND is_guest = 0 AND (username LIKE ? OR display_name LIKE ?)
           ORDER BY created_at DESC LIMIT 20`
        : `SELECT id, username, display_name, password_hash, avatar_color, bio, is_guest, created_at
           FROM users
           WHERE id <> ? AND is_guest = 0
           ORDER BY created_at DESC LIMIT 15`,
      clean ? [excludeUserId, `%${clean}%`, `%${clean}%`] : [excludeUserId]
    );
    return rows.map(mapUserRow).filter((u) => !excludedIds.has(u.id));
  }

  return Array.from(memUsersById.values())
    .filter(
      (u) =>
        u.id !== excludeUserId &&
        !u.isGuest &&
        !excludedIds.has(u.id) &&
        (!clean ||
          u.username.includes(clean) ||
          u.displayName.toLowerCase().includes(clean))
    )
    .slice(0, 20);
}

export async function dbBlockUser(
  blockerId: string,
  blockedId: string
): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(
      `INSERT IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)`,
      [blockerId, blockedId, Date.now()]
    );
    return;
  }
  memBlocks.add(`${blockerId}::${blockedId}`);
}

export async function dbUnblockUser(
  blockerId: string,
  blockedId: string
): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(
      `DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?`,
      [blockerId, blockedId]
    );
    return;
  }
  memBlocks.delete(`${blockerId}::${blockedId}`);
}

export async function dbGetBlockRelations(userId: string): Promise<{
  blockedByMe: Set<string>;
  allBlockedEitherWay: Set<string>;
}> {
  const blockedByMe = new Set<string>();
  const allBlockedEitherWay = new Set<string>();

  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT blocker_id, blocked_id FROM blocks WHERE blocker_id = ? OR blocked_id = ?`,
      [userId, userId]
    );
    for (const r of rows) {
      const blocker = String(r.blocker_id);
      const blocked = String(r.blocked_id);
      if (blocker === userId) {
        blockedByMe.add(blocked);
        allBlockedEitherWay.add(blocked);
      } else {
        allBlockedEitherWay.add(blocker);
      }
    }
    return { blockedByMe, allBlockedEitherWay };
  }

  for (const key of memBlocks) {
    const [blocker, blocked] = key.split("::");
    if (blocker === userId) {
      blockedByMe.add(blocked);
      allBlockedEitherWay.add(blocked);
    } else if (blocked === userId) {
      allBlockedEitherWay.add(blocker);
    }
  }
  return { blockedByMe, allBlockedEitherWay };
}

export async function dbCreateReport(
  reporterId: string,
  reportedId: string,
  reason: string
): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(
      `INSERT INTO reports (id, reporter_id, reported_id, reason, created_at) VALUES (?, ?, ?, ?, ?)`,
      [crypto.randomUUID(), reporterId, reportedId, reason.slice(0, 255), Date.now()]
    );
  }
}

export async function dbGetOrCreateDmThread(
  userA: string,
  userB: string,
  initiatorId: string,
  defaultStatus: ThreadStatus = "pending"
): Promise<StoredThread> {
  const id = canonicalDmThreadId(userA, userB);
  const user1Id = userA < userB ? userA : userB;
  const user2Id = userA < userB ? userB : userA;

  if (pool && dbEnabled) {
    const [existing] = await pool.query<RowDataPacket[]>(
      `SELECT id, user1_id, user2_id, status, initiator_id, vanish_mode, updated_at
       FROM dm_threads WHERE id = ? LIMIT 1`,
      [id]
    );
    if (existing.length) {
      const r = existing[0];
      return {
        id: String(r.id),
        user1Id: String(r.user1_id),
        user2Id: String(r.user2_id),
        status: String(r.status) as ThreadStatus,
        initiatorId: String(r.initiator_id),
        vanishMode: Boolean(r.vanish_mode),
        updatedAt: Number(r.updated_at),
      };
    }

    const now = Date.now();
    await pool.query(
      `INSERT INTO dm_threads (id, user1_id, user2_id, status, initiator_id, vanish_mode, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`,
      [id, user1Id, user2Id, defaultStatus, initiatorId, now]
    );
    return {
      id,
      user1Id,
      user2Id,
      status: defaultStatus,
      initiatorId,
      vanishMode: false,
      updatedAt: now,
    };
  }

  const memExisting = memThreads.get(id);
  if (memExisting) return memExisting;
  const created: StoredThread = {
    id,
    user1Id,
    user2Id,
    status: defaultStatus,
    initiatorId,
    vanishMode: false,
    updatedAt: Date.now(),
  };
  memThreads.set(id, created);
  return created;
}

export async function dbGetThreadById(
  threadId: string
): Promise<StoredThread | null> {
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, user1_id, user2_id, status, initiator_id, vanish_mode, updated_at
       FROM dm_threads WHERE id = ? LIMIT 1`,
      [threadId]
    );
    if (!rows.length) return null;
    const r = rows[0];
    return {
      id: String(r.id),
      user1Id: String(r.user1_id),
      user2Id: String(r.user2_id),
      status: String(r.status) as ThreadStatus,
      initiatorId: String(r.initiator_id),
      vanishMode: Boolean(r.vanish_mode),
      updatedAt: Number(r.updated_at),
    };
  }
  return memThreads.get(threadId) || null;
}

export async function dbGetUserThreads(
  userId: string
): Promise<StoredThread[]> {
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, user1_id, user2_id, status, initiator_id, vanish_mode, updated_at
       FROM dm_threads
       WHERE (user1_id = ? OR user2_id = ?) AND status <> 'declined'
       ORDER BY updated_at DESC
       LIMIT 60`,
      [userId, userId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      user1Id: String(r.user1_id),
      user2Id: String(r.user2_id),
      status: String(r.status) as ThreadStatus,
      initiatorId: String(r.initiator_id),
      vanishMode: Boolean(r.vanish_mode),
      updatedAt: Number(r.updated_at),
    }));
  }
  return Array.from(memThreads.values())
    .filter(
      (t) =>
        (t.user1Id === userId || t.user2Id === userId) &&
        t.status !== "declined"
    )
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function dbSetThreadInitiator(
  threadId: string,
  initiatorId: string
): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(`UPDATE dm_threads SET initiator_id = ? WHERE id = ?`, [
      initiatorId,
      threadId,
    ]);
    return;
  }
  const t = memThreads.get(threadId);
  if (t) t.initiatorId = initiatorId;
}

export async function dbUpdateThreadStatus(
  threadId: string,
  status: ThreadStatus
): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(
      `UPDATE dm_threads SET status = ?, updated_at = ? WHERE id = ?`,
      [status, Date.now(), threadId]
    );
    return;
  }
  const t = memThreads.get(threadId);
  if (t) {
    t.status = status;
    t.updatedAt = Date.now();
  }
}

export async function dbUpdateThreadVanish(
  threadId: string,
  vanishMode: boolean
): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(
      `UPDATE dm_threads SET vanish_mode = ?, updated_at = ? WHERE id = ?`,
      [vanishMode ? 1 : 0, Date.now(), threadId]
    );
    return;
  }
  const t = memThreads.get(threadId);
  if (t) {
    t.vanishMode = vanishMode;
    t.updatedAt = Date.now();
  }
}

export async function dbTouchThread(threadId: string): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(`UPDATE dm_threads SET updated_at = ? WHERE id = ?`, [
      Date.now(),
      threadId,
    ]);
    return;
  }
  const t = memThreads.get(threadId);
  if (t) t.updatedAt = Date.now();
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (typeof raw !== "string") return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapMsgRow(r: RowDataPacket): ChatMessage {
  return {
    id: String(r.id),
    scopeType: String(r.scope_type) as ChatScopeType,
    scopeId: String(r.scope_id),
    senderId: String(r.sender_id),
    senderUsername: String(r.sender_username),
    senderColor: String(r.sender_color),
    msgType: String(r.msg_type) as MessageKind,
    body: String(r.body),
    replyTo: r.reply_to
      ? parseJsonSafe<ReplyPreview | undefined>(r.reply_to, undefined)
      : undefined,
    viewOnce: Boolean(r.view_once),
    viewedBy: parseJsonSafe<string[]>(r.viewed_by, []),
    vanish: Boolean(r.vanish),
    isEdited: Boolean(r.is_edited),
    seenBy: parseJsonSafe<string[]>(r.seen_by, []),
    reactions: parseJsonSafe<Record<string, string[]>>(r.reactions, {}),
    createdAt: Number(r.created_at),
    expiresAt: r.expires_at !== null ? Number(r.expires_at) : null,
  };
}

export async function dbSaveMessage(msg: ChatMessage): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(
      `INSERT INTO chat_messages (
        id, scope_type, scope_id, sender_id, sender_username, sender_color,
        msg_type, body, reply_to, view_once, viewed_by, vanish, is_edited,
        seen_by, reactions, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        msg.id,
        msg.scopeType,
        msg.scopeId,
        msg.senderId,
        msg.senderUsername,
        msg.senderColor,
        msg.msgType,
        msg.body,
        msg.replyTo ? JSON.stringify(msg.replyTo) : null,
        msg.viewOnce ? 1 : 0,
        JSON.stringify(msg.viewedBy),
        msg.vanish ? 1 : 0,
        msg.isEdited ? 1 : 0,
        JSON.stringify(msg.seenBy),
        JSON.stringify(msg.reactions),
        msg.createdAt,
        msg.expiresAt,
      ]
    );
    return;
  }
  memMessages.set(msg.id, msg);
}

export async function dbGetMessages(
  scopeType: ChatScopeType,
  scopeId: string,
  limit = 100,
  before = Number.MAX_SAFE_INTEGER
): Promise<ChatMessage[]> {
  const now = Date.now();
  if (pool && dbEnabled) {
    // Expired rows are removed, with their media, by dbPruneExpiredMessages
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM chat_messages
       WHERE scope_type = ? AND scope_id = ?
         AND (expires_at IS NULL OR expires_at > ?)
         AND created_at < ?
       ORDER BY created_at DESC
       LIMIT ?`,
      [scopeType, scopeId, now, before, limit]
    );
    return rows.map(mapMsgRow).reverse();
  }

  return Array.from(memMessages.values())
    .filter(
      (m) =>
        m.scopeType === scopeType &&
        m.scopeId === scopeId &&
        m.createdAt < before &&
        (m.expiresAt === null || m.expiresAt > now)
    )
    .sort((a, b) => a.createdAt - b.createdAt)
    .slice(-limit);
}

export async function dbGetMessageById(
  id: string
): Promise<ChatMessage | null> {
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT * FROM chat_messages WHERE id = ? LIMIT 1`,
      [id]
    );
    return rows.length ? mapMsgRow(rows[0]) : null;
  }
  return memMessages.get(id) || null;
}

export async function dbUpdateMessageBody(
  id: string,
  body: string
): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(
      `UPDATE chat_messages SET body = ?, is_edited = 1 WHERE id = ?`,
      [body, id]
    );
    return;
  }
  const m = memMessages.get(id);
  if (m) {
    m.body = body;
    m.isEdited = true;
  }
}

export async function dbClearMessageBody(id: string): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(`UPDATE chat_messages SET body = '' WHERE id = ?`, [id]);
    return;
  }
  const m = memMessages.get(id);
  if (m) m.body = "";
}

export async function dbUpdateMessageReactions(
  id: string,
  reactions: Record<string, string[]>
): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(`UPDATE chat_messages SET reactions = ? WHERE id = ?`, [
      JSON.stringify(reactions),
      id,
    ]);
    return;
  }
  const m = memMessages.get(id);
  if (m) m.reactions = reactions;
}

export interface ThreadPreview {
  last?: Pick<
    ChatMessage,
    "id" | "senderId" | "msgType" | "body" | "viewOnce" | "createdAt"
  >;
  unread: number;
}

/** Last message and unread count for many threads, in two queries. */
export async function dbGetThreadPreviews(
  threadIds: string[],
  viewerId: string
): Promise<Map<string, ThreadPreview>> {
  const previews = new Map<string, ThreadPreview>();
  if (threadIds.length === 0) return previews;

  if (pool && dbEnabled) {
    const [[lastRows], [unreadRows]] = await Promise.all([
      pool.query<RowDataPacket[]>(
        `SELECT id, scope_id, sender_id, msg_type, body, view_once, created_at
         FROM (
           SELECT id, scope_id, sender_id, msg_type, LEFT(body, 120) AS body,
             view_once, created_at,
             ROW_NUMBER() OVER (PARTITION BY scope_id ORDER BY created_at DESC) AS rn
           FROM chat_messages
           WHERE scope_type = 'dm' AND scope_id IN (?)
         ) ranked
         WHERE rn = 1`,
        [threadIds]
      ),
      pool.query<RowDataPacket[]>(
        `SELECT scope_id, COUNT(*) AS unread
         FROM chat_messages
         WHERE scope_type = 'dm' AND scope_id IN (?) AND sender_id <> ?
           AND seen_by NOT LIKE ?
         GROUP BY scope_id`,
        [threadIds, viewerId, `%"${viewerId}"%`]
      ),
    ]);
    for (const r of lastRows) {
      previews.set(String(r.scope_id), {
        last: {
          id: String(r.id),
          senderId: String(r.sender_id),
          msgType: String(r.msg_type) as MessageKind,
          body: String(r.body),
          viewOnce: Boolean(r.view_once),
          createdAt: Number(r.created_at),
        },
        unread: 0,
      });
    }
    for (const r of unreadRows) {
      const preview = previews.get(String(r.scope_id));
      if (preview) preview.unread = Number(r.unread);
    }
    return previews;
  }

  const wanted = new Set(threadIds);
  for (const m of memMessages.values()) {
    if (!wanted.has(m.scopeId)) continue;
    const preview = previews.get(m.scopeId) ?? { unread: 0 };
    if (!preview.last || m.createdAt >= preview.last.createdAt) preview.last = m;
    if (m.senderId !== viewerId && !m.seenBy.includes(viewerId)) {
      preview.unread += 1;
    }
    previews.set(m.scopeId, preview);
  }
  return previews;
}

/** Marks everything the other person sent as seen. Returns the changed ids. */
export async function dbMarkMessagesSeen(
  scopeType: ChatScopeType,
  scopeId: string,
  viewerId: string
): Promise<string[]> {
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id FROM chat_messages
       WHERE scope_type = ? AND scope_id = ? AND sender_id <> ? AND seen_by NOT LIKE ?`,
      [scopeType, scopeId, viewerId, `%"${viewerId}"%`]
    );
    const ids = rows.map((r) => String(r.id));
    if (ids.length) {
      // A DM has a single reader per message, so the list is always just them
      await pool.query(`UPDATE chat_messages SET seen_by = ? WHERE id IN (?)`, [
        JSON.stringify([viewerId]),
        ids,
      ]);
    }
    return ids;
  }

  const ids: string[] = [];
  for (const m of memMessages.values()) {
    if (
      m.scopeId === scopeId &&
      m.senderId !== viewerId &&
      !m.seenBy.includes(viewerId)
    ) {
      m.seenBy = [...m.seenBy, viewerId];
      ids.push(m.id);
    }
  }
  return ids;
}

export async function dbMarkMessageViewedOnce(
  id: string,
  viewerId: string
): Promise<string[]> {
  const msg = await dbGetMessageById(id);
  if (!msg) return [];
  const nextViewed = msg.viewedBy.includes(viewerId)
    ? msg.viewedBy
    : [...msg.viewedBy, viewerId];

  if (pool && dbEnabled) {
    await pool.query(`UPDATE chat_messages SET viewed_by = ? WHERE id = ?`, [
      JSON.stringify(nextViewed),
      id,
    ]);
  } else {
    const memMsg = memMessages.get(id);
    if (memMsg) memMsg.viewedBy = nextViewed;
  }
  return nextViewed;
}

export async function dbDeleteMessage(id: string): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(`DELETE FROM chat_messages WHERE id = ?`, [id]);
    return;
  }
  memMessages.delete(id);
}

const MEDIA_BODY_REGEX = /^\/api\/media\/([0-9a-f-]{36})\?/;

async function deleteMediaOfMessages(
  msgs: Array<{ senderId: string; body: string }>
): Promise<void> {
  for (const m of msgs) {
    const mediaId = MEDIA_BODY_REGEX.exec(m.body)?.[1];
    if (mediaId) await dbDeleteMedia(mediaId, m.senderId);
  }
}

/** Deletes messages matching a fixed SQL condition, along with their media. */
async function deleteMessagesWhere(
  db: Pool,
  condition: string,
  params: Array<string | number>
): Promise<void> {
  const [rows] = await db.query<RowDataPacket[]>(
    `SELECT sender_id, body FROM chat_messages
     WHERE ${condition} AND msg_type IN ('image', 'video') AND body LIKE '/api/media/%'`,
    params
  );
  await deleteMediaOfMessages(
    rows.map((r) => ({ senderId: String(r.sender_id), body: String(r.body) }))
  );
  await db.query(`DELETE FROM chat_messages WHERE ${condition}`, params);
}

export async function dbDeleteVanishMessagesForScope(
  scopeType: ChatScopeType,
  scopeId: string
): Promise<void> {
  if (pool && dbEnabled) {
    await deleteMessagesWhere(
      pool,
      "scope_type = ? AND scope_id = ? AND vanish = 1",
      [scopeType, scopeId]
    );
    return;
  }
  for (const [id, m] of memMessages.entries()) {
    if (m.scopeType === scopeType && m.scopeId === scopeId && m.vanish) {
      memMessages.delete(id);
      await deleteMediaOfMessages([m]);
    }
  }
}

export async function dbPruneExpiredMessages(): Promise<void> {
  const now = Date.now();
  if (pool && dbEnabled) {
    await deleteMessagesWhere(
      pool,
      "expires_at IS NOT NULL AND expires_at <= ?",
      [now]
    );
    return;
  }
  for (const [id, m] of memMessages.entries()) {
    if (m.expiresAt !== null && m.expiresAt <= now) {
      memMessages.delete(id);
      await deleteMediaOfMessages([m]);
    }
  }
}

export interface MediaMeta {
  id: string;
  mimeType: string;
  totalSize: number;
  chunkCount: number;
}

export async function dbSaveMedia(
  id: string,
  uploaderId: string,
  mimeType: string,
  buffer: Buffer
): Promise<void> {
  const totalSize = buffer.length;
  const chunkCount = Math.max(1, Math.ceil(totalSize / MEDIA_CHUNK_SIZE));
  const now = Date.now();

  if (pool && dbEnabled) {
    await pool.query(
      `INSERT INTO media_files (id, uploader_id, mime_type, total_size, chunk_count, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [id, uploaderId, mimeType, totalSize, chunkCount, now]
    );

    for (let idx = 0; idx < chunkCount; idx += 1) {
      const start = idx * MEDIA_CHUNK_SIZE;
      const end = Math.min(totalSize, start + MEDIA_CHUNK_SIZE);
      const slice = buffer.subarray(start, end);
      await pool.query(
        `INSERT INTO media_chunks (media_id, chunk_index, data) VALUES (?, ?, ?)`,
        [id, idx, slice]
      );
    }
    return;
  }

  memMedia.set(id, {
    mimeType,
    buffer,
    createdAt: now,
    uploaderId,
    deleteAt: null,
  });
}

/**
 * Erases a file. The owner check matters: anyone who received a media link can
 * re-send it, and unsending that copy must not delete the original.
 */
export async function dbDeleteMedia(
  id: string,
  ownerId: string
): Promise<void> {
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id FROM media_files WHERE id = ? AND uploader_id = ? LIMIT 1`,
      [id, ownerId]
    );
    if (!rows.length) return;
    // Chunks first, so a failure leaves a row that can still be found
    await pool.query(`DELETE FROM media_chunks WHERE media_id = ?`, [id]);
    await pool.query(`DELETE FROM media_files WHERE id = ?`, [id]);
    return;
  }
  if (memMedia.get(id)?.uploaderId === ownerId) memMedia.delete(id);
}

export async function dbScheduleMediaDeletion(
  id: string,
  ownerId: string,
  deleteAt: number
): Promise<void> {
  if (pool && dbEnabled) {
    await pool.query(
      `UPDATE media_files SET delete_at = ? WHERE id = ? AND uploader_id = ?`,
      [deleteAt, id, ownerId]
    );
    return;
  }
  const entry = memMedia.get(id);
  if (entry && entry.uploaderId === ownerId) entry.deleteAt = deleteAt;
}

export async function dbPruneScheduledMedia(): Promise<void> {
  const now = Date.now();
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, uploader_id FROM media_files
       WHERE delete_at IS NOT NULL AND delete_at <= ? LIMIT 100`,
      [now]
    );
    for (const r of rows) {
      await dbDeleteMedia(String(r.id), String(r.uploader_id));
    }
    return;
  }
  for (const [id, entry] of memMedia.entries()) {
    if (entry.deleteAt !== null && entry.deleteAt <= now) memMedia.delete(id);
  }
}

export async function dbGetMediaMeta(id: string): Promise<MediaMeta | null> {
  if (pool && dbEnabled) {
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT id, mime_type, total_size, chunk_count FROM media_files WHERE id = ? LIMIT 1`,
      [id]
    );
    if (!rows.length) return null;
    return {
      id: String(rows[0].id),
      mimeType: String(rows[0].mime_type),
      totalSize: Number(rows[0].total_size),
      chunkCount: Number(rows[0].chunk_count),
    };
  }

  const entry = memMedia.get(id);
  if (!entry) return null;
  return {
    id,
    mimeType: entry.mimeType,
    totalSize: entry.buffer.length,
    chunkCount: 1,
  };
}

export async function dbGetMediaRange(
  id: string,
  startByte: number,
  endByte: number
): Promise<Buffer | null> {
  if (pool && dbEnabled) {
    const startChunk = Math.floor(startByte / MEDIA_CHUNK_SIZE);
    const endChunk = Math.floor(endByte / MEDIA_CHUNK_SIZE);
    const [rows] = await pool.query<RowDataPacket[]>(
      `SELECT chunk_index, data FROM media_chunks
       WHERE media_id = ? AND chunk_index BETWEEN ? AND ?
       ORDER BY chunk_index ASC`,
      [id, startChunk, endChunk]
    );
    if (!rows.length) return null;

    const pieces: Buffer[] = [];
    for (const r of rows) {
      const idx = Number(r.chunk_index);
      const chunkBuf = Buffer.isBuffer(r.data)
        ? r.data
        : Buffer.from(r.data as Uint8Array);
      const chunkGlobalStart = idx * MEDIA_CHUNK_SIZE;
      const sliceStart = Math.max(0, startByte - chunkGlobalStart);
      const sliceEnd = Math.min(chunkBuf.length, endByte - chunkGlobalStart + 1);
      if (sliceEnd > sliceStart) {
        pieces.push(chunkBuf.subarray(sliceStart, sliceEnd));
      }
    }
    return Buffer.concat(pieces);
  }

  const entry = memMedia.get(id);
  if (!entry) return null;
  return entry.buffer.subarray(startByte, endByte + 1);
}
