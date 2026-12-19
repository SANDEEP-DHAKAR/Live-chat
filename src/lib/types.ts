export type RoomTTLOption = 0 | 30 | 300 | 3600;

export interface EncryptedPayload {
  ciphertext: string;
  iv: string;
}

export interface DecryptedMessageContent {
  type: "text" | "system-note";
  text: string;
  replyTo?: {
    id: string;
    senderAlias: string;
    snippet: string;
  };
}

export interface RoomParticipant {
  id: string;
  alias: string;
  color: string;
  isHost: boolean;
  joinedAt: number;
}

export interface ServerEncryptedMessage {
  id: string;
  roomCode: string;
  senderId: string;
  senderAlias: string;
  senderColor: string;
  payload: EncryptedPayload;
  createdAt: number;
  expiresAt: number | null;
  ttlSeconds: number;
  reactions: Record<string, string[]>;
}

export interface ClientMessage {
  id: string;
  senderId: string;
  senderAlias: string;
  senderColor: string;
  createdAt: number;
  expiresAt: number | null;
  ttlSeconds: number;
  content: DecryptedMessageContent | null;
  decryptionError?: boolean;
  reactions: Record<string, string[]>;
}

export interface RoomStateMeta {
  roomCode: string;
  isLocked: boolean;
  zeroTraceMode: boolean;
  defaultTtlSeconds: RoomTTLOption;
  hostId: string;
  participants: RoomParticipant[];
}

export interface SecurityEventNotice {
  id: string;
  text: string;
  createdAt: number;
  severity: "info" | "warning" | "alert";
}
