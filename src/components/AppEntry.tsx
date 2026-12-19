"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import { AuthScreen } from "@/components/AuthScreen";
import { MessengerApp } from "@/components/MessengerApp";
import type { PublicUser } from "@/lib/types";

const TOKEN_STORAGE_KEY = "kavach_session_token";

export function AppEntry({
  targetUsername,
}: {
  targetUsername?: string;
}) {
  const [socket, setSocket] = useState<Socket | null>(null);
  const [authToken, setAuthToken] = useState<string>("");
  const [currentUser, setCurrentUser] = useState<PublicUser | null>(null);
  const [targetProfile, setTargetProfile] = useState<PublicUser | null>(null);
  const [booting, setBooting] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const socketRef = useRef<Socket | null>(null);

  const ensureSocket = useCallback(async (): Promise<Socket> => {
    if (socketRef.current && socketRef.current.connected) {
      return socketRef.current;
    }
    if (socketRef.current) {
      socketRef.current.disconnect();
    }
    const s = io({
      path: "/api/socket",
      transports: ["websocket", "polling"],
    });
    socketRef.current = s;

    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(
        () => reject(new Error("Connection timed out.")),
        8000
      );
      s.once("connect", () => {
        clearTimeout(t);
        resolve();
      });
      s.once("connect_error", (err) => {
        clearTimeout(t);
        reject(err);
      });
    });
    return s;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const s = await ensureSocket();
        if (!active) return;

        if (targetUsername) {
          s.emit(
            "auth:lookup-username",
            { username: targetUsername },
            (res: { ok?: boolean; user?: PublicUser }) => {
              if (active && res?.ok && res.user) {
                setTargetProfile(res.user);
              }
            }
          );
        }

        const savedToken = localStorage.getItem(TOKEN_STORAGE_KEY);
        if (savedToken) {
          await new Promise<void>((resolve) => {
            s.emit(
              "auth:resume",
              { token: savedToken },
              (res: { ok?: boolean; user?: PublicUser }) => {
                if (active && res?.ok && res.user) {
                  setSocket(s);
                  setAuthToken(savedToken);
                  setCurrentUser(res.user);
                } else {
                  localStorage.removeItem(TOKEN_STORAGE_KEY);
                }
                resolve();
              }
            );
          });
        }
      } catch {
        // Offline or initial connection failed; user can retry via form
      } finally {
        if (active) setBooting(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [ensureSocket, targetUsername]);

  const handleAuthEvent = async (
    eventName: "auth:login" | "auth:signup" | "auth:guest",
    payload: Record<string, string>
  ) => {
    setError(null);
    setIsSubmitting(true);
    try {
      const s = await ensureSocket();
      const ack = await new Promise<{
        ok?: boolean;
        error?: string;
        token?: string;
        user?: PublicUser;
      }>((resolve) => {
        s.emit(eventName, payload, (res: Record<string, unknown>) =>
          resolve(res)
        );
      });

      if (!ack?.ok || !ack.user || !ack.token) {
        setError(ack?.error || "Could not sign in.");
        return;
      }

      localStorage.setItem(TOKEN_STORAGE_KEY, ack.token);
      setSocket(s);
      setAuthToken(ack.token);
      setCurrentUser(ack.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Connection failed.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLogout = () => {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    socketRef.current?.disconnect();
    socketRef.current = null;
    setSocket(null);
    setAuthToken("");
    setCurrentUser(null);
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-black flex items-center justify-center text-xs text-neutral-500">
        Loading Kavach...
      </div>
    );
  }

  if (socket && currentUser) {
    return (
      <MessengerApp
        socket={socket}
        authToken={authToken}
        currentUser={currentUser}
        initialDmUsername={targetUsername || null}
        onLogout={handleLogout}
      />
    );
  }

  return (
    <AuthScreen
      targetProfile={targetProfile}
      targetUsernameLabel={targetUsername}
      isSubmitting={isSubmitting}
      error={error}
      onLogin={(username, password) =>
        void handleAuthEvent("auth:login", { username, password })
      }
      onSignup={(username, displayName, password) =>
        void handleAuthEvent("auth:signup", {
          username,
          displayName,
          password,
        })
      }
      onGuest={(displayName) =>
        void handleAuthEvent("auth:guest", { displayName })
      }
    />
  );
}
