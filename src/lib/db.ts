import mysql, { type Pool, type RowDataPacket } from "mysql2/promise";
import type { RoomTTLOption, ServerEncryptedMessage } from "./types";

export interface DbRoomRow {
  room_code: string;
  auth_hash: string;
  host_id: string;
  host_token_hash: string;
  is_locked: boolean;
  zero_trace_mode: boolean;
  default_ttl_seconds: RoomTTLOption;
}

let pool: Pool | null = null;
let dbEnabled = false;

function getSafeDbName(raw: string | undefined): string {
  const cleaned = (raw || "live_chat").replace(/[^a-zA-Z0-9_]/g, "");
  return cleaned || "live_chat";
}

export function isDbConnected(): boolean {
  return dbEnabled && pool !== null;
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
      // Connect first without specifying database so we can create it if needed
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
      CREATE TABLE IF NOT EXISTS rooms (
        room_code VARCHAR(32) PRIMARY KEY,
        auth_hash VARCHAR(128) NOT NULL,
        host_id VARCHAR(64) NOT NULL,
        host_token_hash VARCHAR(128) NOT NULL,
        is_locked TINYINT(1) NOT NULL DEFAULT 0,
        zero_trace_mode TINYINT(1) NOT NULL DEFAULT 0,
        default_ttl_seconds INT NOT NULL DEFAULT 300,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL
      )
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS messages (
        id VARCHAR(64) PRIMARY KEY,
        room_code VARCHAR(32) NOT NULL,
        sender_id VARCHAR(64) NOT NULL,
        sender_alias VARCHAR(64) NOT NULL,
        sender_color VARCHAR(16) NOT NULL,
        ciphertext TEXT NOT NULL,
        iv VARCHAR(64) NOT NULL,
        created_at BIGINT NOT NULL,
        expires_at BIGINT NULL,
        ttl_seconds INT NOT NULL DEFAULT 300,
        reactions TEXT NOT NULL,
        INDEX idx_room_created (room_code, created_at),
        INDEX idx_expires (expires_at)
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

export async function dbCreateRoom(room: DbRoomRow): Promise<void> {
  if (!pool || !dbEnabled) return;
  const now = Date.now();
  await pool.query(
    `INSERT INTO rooms (
      room_code, auth_hash, host_id, host_token_hash,
      is_locked, zero_trace_mode, default_ttl_seconds, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      auth_hash = VALUES(auth_hash),
      host_id = VALUES(host_id),
      host_token_hash = VALUES(host_token_hash),
      is_locked = VALUES(is_locked),
      zero_trace_mode = VALUES(zero_trace_mode),
      default_ttl_seconds = VALUES(default_ttl_seconds),
      updated_at = VALUES(updated_at)`,
    [
      room.room_code,
      room.auth_hash,
      room.host_id,
      room.host_token_hash,
      room.is_locked ? 1 : 0,
      room.zero_trace_mode ? 1 : 0,
      room.default_ttl_seconds,
      now,
      now,
    ]
  );
}

export async function dbGetRoom(roomCode: string): Promise<DbRoomRow | null> {
  if (!pool || !dbEnabled) return null;
  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT room_code, auth_hash, host_id, host_token_hash, is_locked, zero_trace_mode, default_ttl_seconds
     FROM rooms WHERE room_code = ? LIMIT 1`,
    [roomCode]
  );
  if (!rows.length) return null;
  const r = rows[0];
  return {
    room_code: String(r.room_code),
    auth_hash: String(r.auth_hash),
    host_id: String(r.host_id),
    host_token_hash: String(r.host_token_hash),
    is_locked: Boolean(r.is_locked),
    zero_trace_mode: Boolean(r.zero_trace_mode),
    default_ttl_seconds: Number(r.default_ttl_seconds) as RoomTTLOption,
  };
}

export async function dbUpdateRoomSettings(
  roomCode: string,
  patch: {
    isLocked: boolean;
    zeroTraceMode: boolean;
    defaultTtlSeconds: RoomTTLOption;
  }
): Promise<void> {
  if (!pool || !dbEnabled) return;
  await pool.query(
    `UPDATE rooms
     SET is_locked = ?, zero_trace_mode = ?, default_ttl_seconds = ?, updated_at = ?
     WHERE room_code = ?`,
    [
      patch.isLocked ? 1 : 0,
      patch.zeroTraceMode ? 1 : 0,
      patch.defaultTtlSeconds,
      Date.now(),
      roomCode,
    ]
  );
}

export async function dbSaveMessage(msg: ServerEncryptedMessage): Promise<void> {
  if (!pool || !dbEnabled) return;
  await pool.query(
    `INSERT INTO messages (
      id, room_code, sender_id, sender_alias, sender_color,
      ciphertext, iv, created_at, expires_at, ttl_seconds, reactions
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      msg.id,
      msg.roomCode,
      msg.senderId,
      msg.senderAlias,
      msg.senderColor,
      msg.payload.ciphertext,
      msg.payload.iv,
      msg.createdAt,
      msg.expiresAt,
      msg.ttlSeconds,
      JSON.stringify(msg.reactions || {}),
    ]
  );
}

export async function dbGetRoomMessages(
  roomCode: string
): Promise<ServerEncryptedMessage[]> {
  if (!pool || !dbEnabled) return [];
  const now = Date.now();
  await pool.query(
    `DELETE FROM messages WHERE room_code = ? AND expires_at IS NOT NULL AND expires_at <= ?`,
    [roomCode, now]
  );

  const [rows] = await pool.query<RowDataPacket[]>(
    `SELECT id, room_code, sender_id, sender_alias, sender_color,
            ciphertext, iv, created_at, expires_at, ttl_seconds, reactions
     FROM messages
     WHERE room_code = ?
     ORDER BY created_at ASC
     LIMIT 150`,
    [roomCode]
  );

  return rows.map((r) => {
    let reactions: Record<string, string[]> = {};
    try {
      reactions = JSON.parse(String(r.reactions || "{}"));
    } catch {
      reactions = {};
    }
    return {
      id: String(r.id),
      roomCode: String(r.room_code),
      senderId: String(r.sender_id),
      senderAlias: String(r.sender_alias),
      senderColor: String(r.sender_color),
      payload: {
        ciphertext: String(r.ciphertext),
        iv: String(r.iv),
      },
      createdAt: Number(r.created_at),
      expiresAt: r.expires_at !== null ? Number(r.expires_at) : null,
      ttlSeconds: Number(r.ttl_seconds),
      reactions,
    };
  });
}

export async function dbUpdateMessageReactions(
  messageId: string,
  reactions: Record<string, string[]>
): Promise<void> {
  if (!pool || !dbEnabled) return;
  await pool.query(`UPDATE messages SET reactions = ? WHERE id = ?`, [
    JSON.stringify(reactions),
    messageId,
  ]);
}

export async function dbDeleteMessage(messageId: string): Promise<void> {
  if (!pool || !dbEnabled) return;
  await pool.query(`DELETE FROM messages WHERE id = ?`, [messageId]);
}

export async function dbNukeRoomMessages(roomCode: string): Promise<void> {
  if (!pool || !dbEnabled) return;
  await pool.query(`DELETE FROM messages WHERE room_code = ?`, [roomCode]);
}

export async function dbPruneExpiredMessages(): Promise<void> {
  if (!pool || !dbEnabled) return;
  await pool.query(
    `DELETE FROM messages WHERE expires_at IS NOT NULL AND expires_at <= ?`,
    [Date.now()]
  );
}
