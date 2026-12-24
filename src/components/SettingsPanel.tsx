"use client";

import { useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import type { PublicUser } from "@/lib/types";
import { cleanUsername, PasswordField } from "./AuthScreen";
import { Avatar } from "./Avatar";
import { Modal } from "./Modal";

const COLORS = ["#2563c9", "#c02660", "#7a3aa8", "#0c7a57", "#b4540a", "#0b7490"];

interface UserAck {
  ok?: boolean;
  error?: string;
  user?: PublicUser;
}

export function SettingsPanel({
  socket,
  user,
  onUpdateUser,
  onSignOut,
  onClose,
}: {
  socket: Socket;
  user: PublicUser;
  onUpdateUser: (user: PublicUser) => void;
  onSignOut: () => void;
  onClose: () => void;
}) {
  const [displayName, setDisplayName] = useState(user.displayName);
  const [bio, setBio] = useState(user.bio);
  const [avatarColor, setAvatarColor] = useState(user.avatarColor);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [blocked, setBlocked] = useState<PublicUser[]>([]);
  const [status, setStatus] = useState<{ text: string; bad: boolean } | null>(
    null
  );
  const [confirmSignOut, setConfirmSignOut] = useState(false);

  useEffect(() => {
    socket.emit("safety:blocked-list", {}, (res: { users?: PublicUser[] }) =>
      setBlocked(res?.users ?? [])
    );
  }, [socket]);

  const save = async (event: string, payload: object, done: string) => {
    setStatus(null);
    try {
      const res: UserAck = await socket
        .timeout(10000)
        .emitWithAck(event, payload);
      if (!res.ok || !res.user) throw new Error(res.error);
      onUpdateUser(res.user);
      setBio(res.user.bio);
      setPassword("");
      setStatus({ text: done, bad: false });
    } catch (err) {
      const text =
        err instanceof Error && !/timed out/.test(err.message) && err.message;
      setStatus({ text: text || "Couldn't save. Try again.", bad: true });
    }
  };

  const link =
    typeof window === "undefined"
      ? ""
      : `${window.location.origin}/u/${user.username}`;

  return (
    <Modal title="Settings" onClose={onClose} side>
      {status && (
        <p
          role="status"
          className={`mb-4 font-medium ${status.bad ? "text-danger" : "text-ok"}`}
        >
          {status.text}
        </p>
      )}

      {user.isGuest ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void save(
              "user:claim-account",
              { username, password },
              "Your account is ready."
            );
          }}
          className="space-y-4 border-b border-line pb-6"
        >
          <p>
            You&apos;re a guest. Create an account to keep your chats and get
            your own link.
          </p>
          <label className="block">
            <span className="mb-1.5 block text-sm font-medium">Username</span>
            <input
              value={username}
              onChange={(e) => setUsername(cleanUsername(e.target.value))}
              required
              minLength={3}
              autoComplete="username"
              autoCapitalize="none"
              className="field"
            />
          </label>
          <PasswordField value={password} onChange={setPassword} isNew />
          <button className="btn btn-primary w-full">Create account</button>
        </form>
      ) : (
        <label className="block border-b border-line pb-6">
          <span className="mb-1.5 block text-sm font-medium">
            Your chat link
          </span>
          <input
            readOnly
            value={link}
            onFocus={(e) => e.currentTarget.select()}
            className="field"
          />
          <span className="mt-1.5 block text-sm text-muted">
            Anyone with this link can send you a request.
          </span>
        </label>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save(
            "user:update-profile",
            {
              displayName: displayName.trim() || user.username,
              bio: bio.trim(),
              avatarColor,
              ...(!user.isGuest && password ? { newPassword: password } : {}),
            },
            "Saved."
          );
        }}
        className="space-y-4 border-b border-line py-6"
      >
        <div className="flex items-center gap-4">
          <Avatar
            user={{ ...user, displayName, avatarColor }}
            className="h-16 w-16 text-xl"
          />
          <div className="min-w-0">
            <p className="truncate font-semibold">@{user.username}</p>
            <div className="-ml-1 mt-1 flex" role="group" aria-label="Avatar color">
              {COLORS.map((c, i) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setAvatarColor(c)}
                  aria-label={`Color ${i + 1}`}
                  aria-pressed={avatarColor === c}
                  className="p-1.5"
                >
                  <span
                    className={`block h-6 w-6 rounded-full ${
                      avatarColor === c
                        ? "ring-2 ring-ink ring-offset-2 ring-offset-raised"
                        : ""
                    }`}
                    style={{ backgroundColor: c }}
                  />
                </button>
              ))}
            </div>
          </div>
        </div>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Name</span>
          <input
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            maxLength={32}
            className="field"
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">About</span>
          <input
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            maxLength={140}
            className="field"
          />
        </label>
        {!user.isGuest && (
          <PasswordField
            label="New password (leave empty to keep the current one)"
            value={password}
            onChange={setPassword}
            isNew
            required={false}
          />
        )}
        <button className="btn btn-primary w-full">Save changes</button>
      </form>

      {blocked.length > 0 && (
        <section className="border-b border-line py-6">
          <h3 className="mb-2 font-semibold">Blocked people</h3>
          <ul>
            {blocked.map((b) => (
              <li key={b.id} className="flex items-center gap-3 py-1.5">
                <Avatar user={b} className="h-10 w-10 text-sm" />
                <span className="min-w-0 flex-1 truncate">{b.displayName}</span>
                <button
                  onClick={() =>
                    socket.emit("safety:unblock", { targetUserId: b.id }, () =>
                      setBlocked((prev) => prev.filter((x) => x.id !== b.id))
                    )
                  }
                  className="btn btn-quiet px-3 py-2"
                >
                  Unblock
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="space-y-3 pt-6">
        {user.isGuest && confirmSignOut && (
          <p className="text-danger">
            Guests can&apos;t log back in. You&apos;ll lose these chats.
          </p>
        )}
        <button
          onClick={() =>
            user.isGuest && !confirmSignOut
              ? setConfirmSignOut(true)
              : onSignOut()
          }
          className="btn btn-quiet w-full"
        >
          {confirmSignOut ? "Log out anyway" : "Log out"}
        </button>
        <p className="text-center text-sm text-muted">
          <a href="/privacy" className="hover:underline">
            Privacy policy
          </a>
        </p>
      </div>
    </Modal>
  );
}
