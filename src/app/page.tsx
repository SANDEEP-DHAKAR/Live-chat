"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { ChatRoom } from "@/components/ChatRoom";
import { VaultLobby, type VaultJoinInput } from "@/components/VaultLobby";
import {
  deriveVaultCredentials,
  normalizeRoomCode,
  type DerivedVaultCredentials,
} from "@/lib/crypto";
import type { RoomStateMeta, ServerEncryptedMessage } from "@/lib/types";

interface ActiveSession {
  socket: Socket;
  credentials: DerivedVaultCredentials;
  passphrase: string;
  userId: string;
  alias: string;
  hostToken: string | null;
  roomMeta: RoomStateMeta;
  initialMessages: ServerEncryptedMessage[];
}

export default function HomePage() {
  const [inviteRoomCode, setInviteRoomCode] = useState("");
  const [invitePassphrase, setInvitePassphrase] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<ActiveSession | null>(null);
  const socketRef = useRef<Socket | null>(null);

  // Read invite link parameters (?room=KVC-...#key=...) without leaking #key to server
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get("room");
    if (roomParam) {
      setInviteRoomCode(normalizeRoomCode(roomParam));
    }

    const hash = window.location.hash;
    if (hash.startsWith("#key=")) {
      const keyVal = decodeURIComponent(hash.slice(5));
      setInvitePassphrase(keyVal);
      // Clean sensitive key fragment from address bar after reading it into memory
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search
      );
    }
  }, []);

  useEffect(() => {
    return () => {
      socketRef.current?.disconnect();
    };
  }, []);

  const handleLeave = useCallback((reason?: string) => {
    if (socketRef.current) {
      socketRef.current.disconnect();
      socketRef.current = null;
    }
    setSession(null);
    if (reason) {
      setError(reason);
    }
  }, []);

  const handleVaultSubmit = async (input: VaultJoinInput) => {
    setError(null);
    setIsSubmitting(true);

    try {
      const credentials = await deriveVaultCredentials(
        input.roomCode,
        input.passphrase
      );

      if (socketRef.current) {
        socketRef.current.disconnect();
      }

      const socket = io({
        path: "/api/socket",
        transports: ["websocket", "polling"],
      });
      socketRef.current = socket;

      await new Promise<void>((resolve, reject) => {
        const timeout = setTimeout(() => {
          reject(new Error("Connection to vault server timed out."));
        }, 8000);

        socket.once("connect", () => {
          clearTimeout(timeout);
          resolve();
        });
        socket.once("connect_error", (err) => {
          clearTimeout(timeout);
          reject(err);
        });
      });

      const eventName =
        input.mode === "create" ? "room:create" : "room:join";

      const ack = await new Promise<{
        ok?: boolean;
        error?: string;
        userId?: string;
        hostToken?: string;
        roomMeta?: RoomStateMeta;
        messages?: ServerEncryptedMessage[];
      }>((resolve) => {
        socket.emit(
          eventName,
          {
            roomCode: credentials.roomCode,
            authHash: credentials.authHash,
            alias: input.alias,
            color: input.color,
            zeroTraceMode: input.zeroTraceMode,
            defaultTtlSeconds: input.defaultTtlSeconds,
          },
          (res: Record<string, unknown>) => resolve(res)
        );
      });

      if (!ack?.ok || !ack.userId || !ack.roomMeta) {
        socket.disconnect();
        socketRef.current = null;
        setError(ack?.error || "Unable to enter vault.");
        setIsSubmitting(false);
        return;
      }

      setSession({
        socket,
        credentials,
        passphrase: input.passphrase,
        userId: ack.userId,
        alias: input.alias,
        hostToken: ack.hostToken || null,
        roomMeta: ack.roomMeta,
        initialMessages: ack.messages || [],
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to initialize vault."
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (session) {
    return (
      <ChatRoom
        socket={session.socket}
        credentials={session.credentials}
        passphrase={session.passphrase}
        userId={session.userId}
        alias={session.alias}
        hostToken={session.hostToken}
        initialRoomMeta={session.roomMeta}
        initialMessages={session.initialMessages}
        onLeave={handleLeave}
      />
    );
  }

  return (
    <VaultLobby
      initialRoomCode={inviteRoomCode}
      initialPassphrase={invitePassphrase}
      isSubmitting={isSubmitting}
      error={error}
      onSubmit={handleVaultSubmit}
    />
  );
}
