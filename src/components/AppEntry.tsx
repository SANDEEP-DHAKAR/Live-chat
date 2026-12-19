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
  const [googleEnabled, setGoogleEnabled] = useState(false);
  const [googleRedirectUri, setGoogleRedirectUri] = useState("");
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
        () => reject(new Error("Live server connection timed out.")),
        10000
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
        // Check OAuth providers
        fetch("/api/auth/providers")
          .then((r) => r.json())
          .then(
            (d: {
              googleEnabled?: boolean;
              redirectUri?: string;
            }) => {
              if (active) {
                setGoogleEnabled(Boolean(d.googleEnabled));
                if (d.redirectUri) setGoogleRedirectUri(d.redirectUri);
              }
            }
          )
          .catch(() => {});

        // Read Google OAuth callback hash or error
        if (typeof window !== "undefined") {
          const url = new URL(window.location.href);
          const authErr = url.searchParams.get("auth_error");
          if (authErr && active) {
            setError(authErr);
            url.searchParams.delete("auth_error");
            window.history.replaceState(null, "", url.pathname + url.search);
          }

          if (window.location.hash.startsWith("#auth_token=")) {
            const oauthToken = decodeURIComponent(
              window.location.hash.slice("#auth_token=".length)
            );
            if (oauthToken) {
              localStorage.setItem(TOKEN_STORAGE_KEY, oauthToken);
            }
            window.history.replaceState(
              null,
              "",
              window.location.pathname + window.location.search
            );
          }
        }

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
        // Initial connection failed; user can still submit form
      } finally {
        if (active) setBooting(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [ensureSocket, targetUsername]);

  const handleHttpAuth = async (
    endpoint: "/api/auth/login" | "/api/auth/signup" | "/api/auth/guest",
    payload: Record<string, string>
  ) => {
    setError(null);
    setIsSubmitting(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as {
        ok?: boolean;
        error?: string;
        token?: string;
        user?: PublicUser;
      };

      if (!res.ok || !data.ok || !data.token || !data.user) {
        setError(data.error || "Authentication failed.");
        return;
      }

      const s = await ensureSocket();
      const resumeAck = await new Promise<{ ok?: boolean; error?: string }>(
        (resolve) => {
          s.emit(
            "auth:resume",
            { token: data.token },
            (ack: { ok?: boolean; error?: string }) => resolve(ack)
          );
        }
      );

      if (!resumeAck?.ok) {
        setError(resumeAck?.error || "Could not connect live chat session.");
        return;
      }

      localStorage.setItem(TOKEN_STORAGE_KEY, data.token);
      setSocket(s);
      setAuthToken(data.token);
      setCurrentUser(data.user);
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
      <div className="min-h-screen bg-[#050507] flex items-center justify-center text-xs text-zinc-500">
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
      googleEnabled={googleEnabled}
      googleRedirectUri={googleRedirectUri}
      isSubmitting={isSubmitting}
      error={error}
      onClearError={() => setError(null)}
      onLogin={(username, password) =>
        void handleHttpAuth("/api/auth/login", { username, password })
      }
      onSignup={(username, displayName, password) =>
        void handleHttpAuth("/api/auth/signup", {
          username,
          displayName,
          password,
        })
      }
      onGuest={(displayName) =>
        void handleHttpAuth("/api/auth/guest", { displayName })
      }
    />
  );
}
