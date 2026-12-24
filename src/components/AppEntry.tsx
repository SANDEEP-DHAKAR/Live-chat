"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { AuthScreen, type AuthRequest } from "@/components/AuthScreen";
import { MessengerApp } from "@/components/MessengerApp";
import type { PublicUser } from "@/lib/types";

const TOKEN_KEY = "kavach_session_token";
const FIRST_MESSAGE_KEY = "kavach_first_message";

export interface FirstMessage {
  to: string;
  text: string;
  /** True when they pressed Send; otherwise it is only kept as a draft. */
  send: boolean;
}

interface ResumeAck {
  ok?: boolean;
  user?: PublicUser;
  expired?: boolean;
  newToken?: string;
}

const SESSION_ENDED = "You've been logged out. Log in again to continue.";

function takeFirstMessage(to: string): FirstMessage | null {
  try {
    const raw = sessionStorage.getItem(FIRST_MESSAGE_KEY);
    sessionStorage.removeItem(FIRST_MESSAGE_KEY);
    const saved = raw ? (JSON.parse(raw) as FirstMessage) : null;
    return saved?.to === to && saved.text ? saved : null;
  } catch {
    return null;
  }
}

/** Reads what the Google sign-in redirect left in the address bar. */
function readRedirectResult(): string | null {
  const url = new URL(window.location.href);
  const error = url.searchParams.get("auth_error");
  const token = url.hash.startsWith("#auth_token=")
    ? decodeURIComponent(url.hash.slice("#auth_token=".length))
    : "";
  if (token) localStorage.setItem(TOKEN_KEY, token);
  if (error || token) {
    url.searchParams.delete("auth_error");
    window.history.replaceState(null, "", url.pathname + url.search);
  }
  return error;
}

export function AppEntry({ targetUsername }: { targetUsername?: string }) {
  const [session, setSession] = useState<{
    socket: Socket;
    token: string;
    firstMessage: FirstMessage | null;
  } | null>(null);
  const [user, setUser] = useState<PublicUser | null>(null);
  const [target, setTarget] = useState<PublicUser | null>(null);
  const [booting, setBooting] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const socketRef = useRef<Socket | null>(null);

  const ensureSocket = useCallback(async (): Promise<Socket> => {
    if (socketRef.current?.connected) return socketRef.current;
    socketRef.current?.disconnect();
    const socket = io({
      path: "/api/socket",
      transports: ["websocket", "polling"],
    });
    socketRef.current = socket;
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Couldn't reach the server. Try again.")),
        10000
      );
      socket.once("connect", () => {
        clearTimeout(timer);
        resolve();
      });
    });
    return socket;
  }, []);

  const startSession = useCallback(
    async (token: string): Promise<ResumeAck> => {
      const socket = await ensureSocket();
      const res: ResumeAck = await socket
        .timeout(10000)
        .emitWithAck("auth:resume", { token });
      if (res.ok && res.user) {
        token = res.newToken ?? token;
        // Sent again on every automatic reconnect, so the session survives drops
        socket.auth = { token };
        localStorage.setItem(TOKEN_KEY, token);
        setUser(res.user);
        setSession({
          socket,
          token,
          firstMessage: targetUsername ? takeFirstMessage(targetUsername) : null,
        });
      } else if (res.expired) {
        localStorage.removeItem(TOKEN_KEY);
      }
      return res;
    },
    [ensureSocket, targetUsername]
  );

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const redirectError = readRedirectResult();
        if (redirectError) setError(redirectError);
        const token = localStorage.getItem(TOKEN_KEY);
        if (token) {
          const res = await startSession(token);
          if (res.ok) return;
          if (res.expired) setError(SESSION_ENDED);
        }
        if (targetUsername) {
          const socket = await ensureSocket();
          const res: { ok?: boolean; user?: PublicUser } = await socket
            .timeout(10000)
            .emitWithAck("auth:lookup-username", { username: targetUsername });
          if (active && res.ok && res.user) setTarget(res.user);
        }
      } catch {
        if (active) setError("Couldn't reach the server. Check your connection.");
      } finally {
        if (active) setBooting(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [ensureSocket, startSession, targetUsername]);

  /** Switches to a replacement token, e.g. after a password change. */
  const adoptToken = useCallback((token: string) => {
    localStorage.setItem(TOKEN_KEY, token);
    if (socketRef.current) socketRef.current.auth = { token };
    setSession((prev) => prev && { ...prev, token });
  }, []);

  // Socket.IO stops retrying when the server refuses the handshake (for example
  // while its database is briefly unavailable), so keep trying ourselves.
  useEffect(() => {
    const socket = session?.socket;
    if (!socket) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onConnectError = () => {
      if (socket.active) return;
      clearTimeout(timer);
      timer = setTimeout(() => socket.connect(), 3000);
    };
    socket.on("connect_error", onConnectError);
    return () => {
      clearTimeout(timer);
      socket.off("connect_error", onConnectError);
    };
  }, [session]);

  const saveFirstMessage = (text: string, send: boolean) => {
    if (!targetUsername || !text.trim()) return;
    const message: FirstMessage = { to: targetUsername, text: text.trim(), send };
    sessionStorage.setItem(FIRST_MESSAGE_KEY, JSON.stringify(message));
  };

  const authenticate = async (request: AuthRequest) => {
    setError(null);
    setSubmitting(true);
    try {
      saveFirstMessage(request.firstMessage, true);
      const res = await fetch(`/api/auth/${request.mode}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request.fields),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        token?: string;
      };
      if (!data.ok || !data.token) {
        setError(data.error || "Couldn't sign you in.");
        return;
      }
      if (!(await startSession(data.token)).ok) {
        setError("Couldn't open your chats. Try again.");
      }
    } catch {
      setError("Couldn't reach the server. Check your connection.");
    } finally {
      setSubmitting(false);
    }
  };

  const closeSession = useCallback(() => {
    socketRef.current?.disconnect();
    socketRef.current = null;
    setSession(null);
    setUser(null);
  }, []);

  const signOut = useCallback(() => {
    localStorage.removeItem(TOKEN_KEY);
    closeSession();
  }, [closeSession]);

  const currentToken = session?.token;
  const endSession = useCallback(() => {
    const stored = localStorage.getItem(TOKEN_KEY);
    // Another tab of this browser may already hold a newer session
    if (stored && stored !== currentToken) {
      window.location.reload();
      return;
    }
    localStorage.removeItem(TOKEN_KEY);
    closeSession();
    setError(SESSION_ENDED);
  }, [closeSession, currentToken]);

  if (session && user) {
    return (
      <MessengerApp
        socket={session.socket}
        authToken={session.token}
        currentUser={user}
        initialUsername={targetUsername ?? null}
        firstMessage={session.firstMessage}
        onUpdateUser={setUser}
        onNewToken={adoptToken}
        onSignOut={signOut}
        onSessionEnded={endSession}
      />
    );
  }

  if (booting) {
    return (
      <div className="flex min-h-dvh items-center justify-center text-muted">
        Opening Kavach…
      </div>
    );
  }

  return (
    <AuthScreen
      targetUsername={targetUsername}
      target={target}
      submitting={submitting}
      error={error}
      onClearError={() => setError(null)}
      onSubmit={authenticate}
      onGoogle={(draft) => {
        saveFirstMessage(draft, false);
        window.location.href = `/api/auth/google?next=${encodeURIComponent(
          window.location.pathname
        )}`;
      }}
    />
  );
}
