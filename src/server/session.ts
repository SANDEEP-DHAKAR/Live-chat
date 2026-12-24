import { dbGetUserById, type StoredUser } from "../lib/db";
import { credentialMark, readToken, signToken } from "./security";

const DAY = 24 * 60 * 60 * 1000;
/** Sessions end after this long without use. */
const ACCOUNT_IDLE_MS = 30 * DAY;
// Guests have no way to log back in, so an ended session loses their chats
const GUEST_IDLE_MS = 180 * DAY;
const RENEW_AFTER_MS = DAY;

export const issueToken = (user: StoredUser): string =>
  signToken(user.id, credentialMark(user.id, user.passwordHash));

export interface Session {
  user: StoredUser;
  /** A replacement to store, present when the current token is getting old. */
  newToken?: string;
}

export async function resolveSession(token: string): Promise<Session | null> {
  const claims = readToken(token);
  if (!claims) return null;
  const user = await dbGetUserById(claims.userId);
  if (!user) return null;

  const age = Date.now() - claims.issuedAt;
  if (age > (user.isGuest ? GUEST_IDLE_MS : ACCOUNT_IDLE_MS)) return null;

  // Changing the password changes the mark, which ends all earlier sessions.
  // Tokens from before marks existed are accepted only for guests, because
  // everyone else can simply log in again.
  const isCurrent = claims.mark
    ? claims.mark === credentialMark(user.id, user.passwordHash)
    : user.isGuest;
  if (!isCurrent) return null;

  return age > RENEW_AFTER_MS || !claims.mark
    ? { user, newToken: issueToken(user) }
    : { user };
}
