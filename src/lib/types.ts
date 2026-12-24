export type ChatScopeType = "dm";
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
  /** The DM thread id. */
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

export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

export interface ActiveCallSession {
  callId: string;
  callType: CallType;
  peer: PublicUser;
  direction: "outgoing" | "incoming";
  iceServers: IceServer[];
}
