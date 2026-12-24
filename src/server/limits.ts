import type { IncomingMessage } from "node:http";

const MINUTE = 60_000;
const attempts = new Map<string, { count: number; resetAt: number }>();

setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of attempts) {
    if (now >= entry.resetAt) attempts.delete(key);
  }
}, MINUTE).unref();

export interface Limit {
  key: string;
  max: number;
  windowMs: number;
}

/**
 * Counts one attempt against every limit, or none if any of them is used up.
 * Returns how long to wait in ms; 0 means go ahead. Count before the slow
 * check, so that parallel guesses cannot slip through together.
 */
export function takeAttempt(limits: Limit[]): number {
  const now = Date.now();
  let wait = 0;
  for (const { key, max } of limits) {
    const entry = attempts.get(key);
    if (entry && now < entry.resetAt && entry.count >= max) {
      wait = Math.max(wait, entry.resetAt - now);
    }
  }
  if (wait > 0) return wait;
  for (const { key, windowMs } of limits) {
    const entry = attempts.get(key);
    if (entry && now < entry.resetAt) entry.count += 1;
    else attempts.set(key, { count: 1, resetAt: now + windowMs });
  }
  return 0;
}

/** Takes the attempt back, so successful logins never add up to a lockout. */
export function refundAttempt(limits: Limit[]): void {
  for (const { key } of limits) {
    const entry = attempts.get(key);
    if (entry && entry.count > 0) entry.count -= 1;
  }
}

export function waitMessage(waitMs: number): string {
  const minutes = Math.ceil(waitMs / MINUTE);
  return `Too many attempts. Try again in ${minutes} ${
    minutes === 1 ? "minute" : "minutes"
  }.`;
}

/**
 * The strict limit is per account and network, so a stranger guessing from
 * elsewhere does not quickly lock the owner out. The wider ones stop guessing
 * spread over many accounts or many networks. Mobile carriers put many people
 * behind one address, which is why the per-network limit is generous.
 */
export const loginLimits = (account: string, ip: string): Limit[] => [
  { key: `login:${account}:${ip}`, max: 8, windowMs: 15 * MINUTE },
  { key: `login-ip:${ip}`, max: 60, windowMs: 15 * MINUTE },
  { key: `login-account:${account}`, max: 100, windowMs: 60 * MINUTE },
];

export const newAccountLimits = (ip: string): Limit[] => [
  { key: `new-account:${ip}`, max: 60, windowMs: 60 * MINUTE },
];

export const passwordChangeLimits = (userId: string): Limit[] => [
  { key: `password:${userId}`, max: 8, windowMs: 15 * MINUTE },
];

/** One IPv6 customer usually controls a whole /64, so treat it as one address. */
function networkOf(address: string): string {
  const ip = address.replace(/^::ffff:/i, "");
  if (!ip.includes(":")) return ip;
  const [head, tail] = ip.split("::");
  const first = head ? head.split(":") : [];
  const last = tail ? tail.split(":") : [];
  const zeros = Array(Math.max(0, 8 - first.length - last.length)).fill("0");
  return [...first, ...zeros, ...last].slice(0, 4).join(":");
}

/**
 * Proxies append the address they saw, so only entries counted from the right
 * can be trusted. TRUST_PROXY_HOPS is the number of proxies in front of the
 * app: 1 by default, 0 when it is reachable directly.
 */
export function clientNetwork(req: IncomingMessage): string {
  const hops = Number.parseInt(process.env.TRUST_PROXY_HOPS || "1", 10);
  const forwarded = String(req.headers["x-forwarded-for"] || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  const address =
    (hops > 0 && forwarded[Math.max(0, forwarded.length - hops)]) ||
    req.socket.remoteAddress ||
    "unknown";
  return networkOf(address);
}
