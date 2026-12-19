export type ChatScopeType = "dm" | "lounge" | "match";
export type MessageKind = "text" | "image" | "video" | "audio" | "call";
export type ThreadStatus = "accepted" | "pending" | "declined";
export type CallType = "audio" | "video";

export interface PublicUser {
  id: string;
  username: string;
  displayName: string;
  avatarColor: string;
  bio: string;
  isGuest: boolean;
  online?: boolean;
}

export interface ReplyPreview {
  id: string;
  senderUsername: string;
  snippet: string;
}

export interface ChatMessage {
  id: string;
  scopeType: ChatScopeType;
  scopeId: string;
  senderId: string;
  senderUsername: string;
  senderColor: string;
  msgType: MessageKind;
  body: string;
  replyTo?: ReplyPreview;
  viewOnce: boolean;
  viewedBy: string[];
  vanish: boolean;
  isEdited: boolean;
  seenBy: string[];
  reactions: Record<string, string[]>;
  createdAt: number;
  expiresAt: number | null;
}

export interface DmThreadSummary {
  threadId: string;
  peer: PublicUser;
  status: ThreadStatus;
  initiatorId: string;
  vanishMode: boolean;
  updatedAt: number;
  lastMessage?: {
    id: string;
    senderId: string;
    msgType: MessageKind;
    preview: string;
    createdAt: number;
  };
  unreadCount: number;
}

export interface LoungeRoomInfo {
  id: string;
  name: string;
  topic: string;
  emoji: string;
  onlineCount: number;
}

export interface MatchSessionInfo {
  matchId: string;
  peer: PublicUser;
}

export interface SecurityNotice {
  id: string;
  text: string;
  createdAt: number;
  severity: "info" | "warning";
}

export interface ActiveCallSession {
  callId: string;
  callType: CallType;
  peer: PublicUser;
  scopeType: "dm" | "match";
  scopeId: string;
  direction: "outgoing" | "incoming";
  status: "ringing" | "connecting" | "connected";
}
