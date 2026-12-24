import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import crypto from "node:crypto";
import next from "next";
import {
  dbCreateUser,
  dbGetMediaMeta,
  dbGetMediaRange,
  dbGetUserByEmail,
  dbGetUserByGoogleId,
  dbGetUserByUsername,
  dbGetUserByUsernameOrEmail,
  dbLinkGoogleAccount,
  dbSaveMedia,
  getOrCreateAuthSecret,
  initDb,
  toPublicUser,
  type StoredUser,
} from "./src/lib/db";
import { attachRealtime } from "./src/server/realtime";
import {
  clientNetwork,
  loginLimits,
  newAccountLimits,
  refundAttempt,
  takeAttempt,
  waitMessage,
} from "./src/server/limits";
import {
  createOAuthState,
  GOOGLE_ONLY,
  hashPassword,
  passwordProblem,
  readOAuthState,
  safeNextPath,
  sanitizeColor,
  sanitizeDisplayName,
  sanitizeUsername,
  setAuthSecret,
  signMediaId,
  unusablePassword,
  verifyMediaRequest,
  verifyPassword,
} from "./src/server/security";
import { issueToken, resolveSession } from "./src/server/session";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOSTNAME || "localhost";
const port = Number.parseInt(process.env.PORT || "3000", 10);

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

function sendJson(
  res: ServerResponse,
  status: number,
  body: Record<string, unknown>
): void {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function sendTooMany(res: ServerResponse, waitMs: number): void {
  res.setHeader("Retry-After", Math.ceil(waitMs / 1000));
  sendJson(res, 429, { ok: false, error: waitMessage(waitMs) });
}

const OAUTH_COOKIE = "kavach_oauth";

function oauthCookie(origin: string, value: string, maxAge: number): string {
  const secure = origin.startsWith("https:") ? "; Secure" : "";
  return `${OAUTH_COOKIE}=${value}; Path=/api/auth/google; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`;
}

function readCookie(req: IncomingMessage, name: string): string {
  const pair = (req.headers.cookie || "")
    .split(";")
    .map((p) => p.trim())
    .find((p) => p.startsWith(`${name}=`));
  return pair ? pair.slice(name.length + 1) : "";
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > 32 * 1024) {
      throw new Error("Request body too large.");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text) as Record<string, unknown>;
}

function getRequestOrigin(req: IncomingMessage): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) return configured.replace(/\/+$/, "");
  const protoHeader = req.headers["x-forwarded-proto"];
  const proto =
    typeof protoHeader === "string"
      ? protoHeader.split(",")[0].trim()
      : "http";
  const hostHeader = req.headers["x-forwarded-host"] || req.headers.host || `localhost:${port}`;
  const host =
    typeof hostHeader === "string"
      ? hostHeader.split(",")[0].trim()
      : `localhost:${port}`;
  return `${proto}://${host}`;
}

async function generateUniqueUsername(rawSeed: string): Promise<string> {
  const base =
    rawSeed
      .toLowerCase()
      .replace(/[^a-z0-9_.]/g, "")
      .slice(0, 16) || "user";
  const padded = base.length >= 3 ? base : `${base}_user`;
  const existing = await dbGetUserByUsername(padded);
  if (!existing) return padded;
  for (let i = 0; i < 6; i += 1) {
    const candidate = `${padded.slice(0, 17)}_${crypto
      .randomInt(100, 9999)}`;
    if (!(await dbGetUserByUsername(candidate))) {
      return candidate;
    }
  }
  return `user_${crypto.randomBytes(3).toString("hex")}`;
}

app.prepare().then(async () => {
  await initDb();
  setAuthSecret(await getOrCreateAuthSecret());

  const httpServer = createServer(async (req, res) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");

    const reqUrl = new URL(
      req.url || "/",
      `http://${req.headers.host || "localhost"}`
    );

    if (reqUrl.pathname === "/api/auth/providers" && req.method === "GET") {
      const googleEnabled = Boolean(
        process.env.GOOGLE_CLIENT_ID?.trim() &&
          process.env.GOOGLE_CLIENT_SECRET?.trim()
      );
      sendJson(res, 200, {
        ok: true,
        googleEnabled,
        redirectUri: `${getRequestOrigin(req)}/api/auth/google/callback`,
      });
      return;
    }

    if (reqUrl.pathname === "/api/auth/signup" && req.method === "POST") {
      try {
        const body = await readJsonBody(req);
        const username = sanitizeUsername(body.username);
        const password = typeof body.password === "string" ? body.password : "";
        if (username.length < 3) {
          sendJson(res, 400, {
            ok: false,
            error: "Username must be at least 3 letters or numbers.",
          });
          return;
        }
        const problem = passwordProblem(password, username);
        if (problem) {
          sendJson(res, 400, { ok: false, error: problem });
          return;
        }
        const existing = await dbGetUserByUsername(username);
        if (existing) {
          sendJson(res, 409, {
            ok: false,
            error: "Username is already taken. Try logging in instead.",
          });
          return;
        }
        const wait = takeAttempt(newAccountLimits(clientNetwork(req)));
        if (wait > 0) {
          sendTooMany(res, wait);
          return;
        }
        const user: StoredUser = {
          id: crypto.randomUUID(),
          username,
          displayName: sanitizeDisplayName(body.displayName, username),
          passwordHash: await hashPassword(password),
          avatarColor: sanitizeColor(body.avatarColor),
          bio: "",
          isGuest: false,
          createdAt: Date.now(),
        };
        await dbCreateUser(user);
        sendJson(res, 200, {
          ok: true,
          token: issueToken(user),
          user: toPublicUser(user, true),
        });
      } catch (err) {
        console.error("Signup error:", err);
        sendJson(res, 500, {
          ok: false,
          error: "Could not create account. Please try again.",
        });
      }
      return;
    }

    if (reqUrl.pathname === "/api/auth/login" && req.method === "POST") {
      try {
        const body = await readJsonBody(req);
        const identifier =
          typeof body.username === "string" ? body.username.trim() : "";
        const password = typeof body.password === "string" ? body.password : "";
        if (!identifier || !password) {
          sendJson(res, 400, {
            ok: false,
            error: "Enter both username/email and password.",
          });
          return;
        }
        const user = await dbGetUserByUsernameOrEmail(identifier);
        const limits = loginLimits(
          user?.id ?? identifier.toLowerCase().slice(0, 160),
          clientNetwork(req)
        );
        const wait = takeAttempt(limits);
        if (wait > 0) {
          sendTooMany(res, wait);
          return;
        }
        const matches = await verifyPassword(password, user?.passwordHash);
        if (!user || user.isGuest || !matches) {
          // The same answer in every case, so it doesn't confirm who has an
          // account or how they sign in
          sendJson(res, 401, {
            ok: false,
            error: `Wrong username or password.${
              process.env.GOOGLE_CLIENT_ID?.trim()
                ? " If you joined with Google, use Continue with Google."
                : ""
            }`,
          });
          return;
        }
        refundAttempt(limits);
        sendJson(res, 200, {
          ok: true,
          token: issueToken(user),
          user: toPublicUser(user, true),
        });
      } catch (err) {
        console.error("Login error:", err);
        sendJson(res, 500, {
          ok: false,
          error: "Login failed due to a server error.",
        });
      }
      return;
    }

    if (reqUrl.pathname === "/api/auth/guest" && req.method === "POST") {
      try {
        const body = await readJsonBody(req);
        const wait = takeAttempt(newAccountLimits(clientNetwork(req)));
        if (wait > 0) {
          sendTooMany(res, wait);
          return;
        }
        const suffix = crypto.randomBytes(3).toString("hex");
        const username = `guest_${suffix}`;
        const displayName = sanitizeDisplayName(
          body.displayName,
          `Guest ${suffix.slice(0, 4)}`
        );
        const user: StoredUser = {
          id: crypto.randomUUID(),
          username,
          displayName,
          passwordHash: unusablePassword(),
          avatarColor: sanitizeColor(body.avatarColor),
          bio: "",
          isGuest: true,
          createdAt: Date.now(),
        };
        await dbCreateUser(user);
        sendJson(res, 200, {
          ok: true,
          token: issueToken(user),
          user: toPublicUser(user, true),
        });
      } catch (err) {
        console.error("Guest error:", err);
        sendJson(res, 500, { ok: false, error: "Could not start guest chat." });
      }
      return;
    }

    if (reqUrl.pathname === "/api/auth/google" && req.method === "GET") {
      const clientId = process.env.GOOGLE_CLIENT_ID?.trim();
      const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim();
      const nextPath = safeNextPath(reqUrl.searchParams.get("next"));

      if (!clientId || !clientSecret) {
        res.writeHead(302, {
          Location: `${nextPath}?auth_error=${encodeURIComponent(
            "Google Login is not configured yet (add GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET)."
          )}`,
        });
        res.end();
        return;
      }

      const origin = getRequestOrigin(req);
      // Google always returns to the configured address, so start there too:
      // the cookie set below is only sent back to the same host
      const here = req.headers["x-forwarded-host"] || req.headers.host;
      if (new URL(origin).host !== here && !reqUrl.searchParams.has("moved")) {
        res.writeHead(302, {
          Location: `${origin}/api/auth/google?moved=1&next=${encodeURIComponent(nextPath)}`,
        });
        res.end();
        return;
      }

      const redirectUri = `${origin}/api/auth/google/callback`;
      const { state, nonce } = createOAuthState(nextPath);
      res.setHeader("Set-Cookie", oauthCookie(origin, nonce, 600));
      const authUrl = new URL("https://accounts.google.com/o/oauth2/v2/auth");
      authUrl.searchParams.set("client_id", clientId);
      authUrl.searchParams.set("redirect_uri", redirectUri);
      authUrl.searchParams.set("response_type", "code");
      authUrl.searchParams.set("scope", "openid email profile");
      authUrl.searchParams.set("state", state);
      authUrl.searchParams.set("prompt", "select_account");

      res.writeHead(302, { Location: authUrl.toString() });
      res.end();
      return;
    }

    if (
      reqUrl.pathname === "/api/auth/google/callback" &&
      req.method === "GET"
    ) {
      const stateParam = reqUrl.searchParams.get("state") || "";
      const { next: nextPath, valid } = readOAuthState(
        stateParam,
        readCookie(req, OAUTH_COOKIE)
      );
      res.setHeader("Set-Cookie", oauthCookie(getRequestOrigin(req), "", 0));

      const errorParam = reqUrl.searchParams.get("error");
      const code = reqUrl.searchParams.get("code");
      if (errorParam || !code || !valid) {
        res.writeHead(302, {
          Location: `${nextPath}?auth_error=${encodeURIComponent(
            "Google sign-in didn't finish. Please try again."
          )}`,
        });
        res.end();
        return;
      }

      try {
        const clientId = process.env.GOOGLE_CLIENT_ID?.trim() || "";
        const clientSecret = process.env.GOOGLE_CLIENT_SECRET?.trim() || "";
        const redirectUri = `${getRequestOrigin(req)}/api/auth/google/callback`;

        const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: redirectUri,
            grant_type: "authorization_code",
          }).toString(),
        });

        const tokenJson = (await tokenRes.json()) as {
          access_token?: string;
          error?: string;
          error_description?: string;
        };
        if (!tokenRes.ok || !tokenJson.access_token) {
          throw new Error(
            [tokenJson.error, tokenJson.error_description]
              .filter(Boolean)
              .join(": ") || "Google token exchange failed"
          );
        }

        const profileRes = await fetch(
          "https://openidconnect.googleapis.com/v1/userinfo",
          {
            headers: {
              Authorization: `Bearer ${tokenJson.access_token}`,
            },
          }
        );
        const profile = (await profileRes.json()) as {
          sub?: string;
          email?: string;
          email_verified?: boolean;
          name?: string;
        };
        if (!profileRes.ok || !profile.sub) {
          throw new Error("Could not fetch Google profile");
        }

        // An unverified address could belong to someone else
        const email =
          profile.email && profile.email_verified === true
            ? profile.email.trim().toLowerCase()
            : null;
        let user = await dbGetUserByGoogleId(profile.sub);
        const sameEmail = !user && email ? await dbGetUserByEmail(email) : null;
        if (sameEmail && !sameEmail.googleId) {
          await dbLinkGoogleAccount(sameEmail.id, profile.sub, email);
          user = sameEmail;
        }
        if (!user) {
          const emailPrefix = email
            ? email.split("@")[0]
            : profile.name || "user";
          const username = await generateUniqueUsername(emailPrefix);
          user = {
            id: crypto.randomUUID(),
            username,
            displayName: sanitizeDisplayName(profile.name, username),
            passwordHash: GOOGLE_ONLY,
            avatarColor: sanitizeColor(undefined),
            bio: "",
            isGuest: false,
            email: sameEmail ? null : email,
            googleId: profile.sub,
            createdAt: Date.now(),
          };
          await dbCreateUser(user);
        }

        const sessionToken = issueToken(user);
        res.writeHead(302, {
          Location: `${nextPath}#auth_token=${encodeURIComponent(
            sessionToken
          )}`,
        });
        res.end();
      } catch (err) {
        console.error("Google callback error:", err);
        const reason =
          err instanceof Error ? err.message.slice(0, 120) : "unknown error";
        res.writeHead(302, {
          Location: `${nextPath}?auth_error=${encodeURIComponent(
            `Google sign-in failed (${reason}).`
          )}`,
        });
        res.end();
      }
      return;
    }

    if (reqUrl.pathname === "/api/media" && req.method === "POST") {
      try {
        const token =
          typeof req.headers["x-auth-token"] === "string"
            ? req.headers["x-auth-token"]
            : "";
        const session = await resolveSession(token);
        if (!session) {
          res.writeHead(401, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: false, error: "Unauthorized." }));
          return;
        }

        const contentType = String(req.headers["content-type"] || "")
          .split(";")[0]
          .trim()
          .toLowerCase();

        if (
          !contentType.startsWith("image/") &&
          !contentType.startsWith("video/")
        ) {
          res.writeHead(400, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              ok: false,
              error: "Only image and video files are allowed.",
            })
          );
          return;
        }

        const maxBytes = 25 * 1024 * 1024;
        const chunks: Buffer[] = [];
        let total = 0;
        let tooLarge = false;

        for await (const chunk of req) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.length;
          if (total > maxBytes) {
            tooLarge = true;
            break;
          }
          chunks.push(buf);
        }

        if (tooLarge || total === 0) {
          res.writeHead(tooLarge ? 413 : 400, {
            "Content-Type": "application/json",
          });
          res.end(
            JSON.stringify({
              ok: false,
              error: tooLarge
                ? "File exceeds 25 MB limit."
                : "Empty file upload.",
            })
          );
          return;
        }

        const mediaId = crypto.randomUUID();
        const buffer = Buffer.concat(chunks);
        await dbSaveMedia(mediaId, session.user.id, contentType, buffer);
        const sig = signMediaId(mediaId);

        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            ok: true,
            url: `/api/media/${mediaId}?sig=${encodeURIComponent(sig)}`,
          })
        );
      } catch (err) {
        console.error("Media upload error:", err);
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "Upload failed." }));
      }
      return;
    }

    if (reqUrl.pathname.startsWith("/api/media/") && req.method === "GET") {
      try {
        const mediaId = reqUrl.pathname.slice("/api/media/".length);
        if (!mediaId || !verifyMediaRequest(mediaId, reqUrl.searchParams)) {
          res.writeHead(403);
          res.end("Forbidden");
          return;
        }

        const meta = await dbGetMediaMeta(mediaId);
        if (!meta || meta.totalSize <= 0) {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }

        const safeHeaders: Record<string, string> = {
          "Content-Type": meta.mimeType,
          "Accept-Ranges": "bytes",
          "Cache-Control": reqUrl.searchParams.has("exp")
            ? "no-store"
            : "private, max-age=86400",
        };
        if (meta.mimeType.includes("svg")) {
          safeHeaders["Content-Security-Policy"] = "sandbox";
        }

        const rangeHeader = req.headers.range;
        if (rangeHeader) {
          const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
          if (!match) {
            res.writeHead(416, {
              "Content-Range": `bytes */${meta.totalSize}`,
            });
            res.end();
            return;
          }
          const start = match[1] ? Number.parseInt(match[1], 10) : 0;
          const end = match[2]
            ? Math.min(meta.totalSize - 1, Number.parseInt(match[2], 10))
            : meta.totalSize - 1;

          if (start < 0 || start >= meta.totalSize || end < start) {
            res.writeHead(416, {
              "Content-Range": `bytes */${meta.totalSize}`,
            });
            res.end();
            return;
          }

          const slice = await dbGetMediaRange(mediaId, start, end);
          if (!slice) {
            res.writeHead(404);
            res.end("Not Found");
            return;
          }

          res.writeHead(206, {
            ...safeHeaders,
            "Content-Range": `bytes ${start}-${end}/${meta.totalSize}`,
            "Content-Length": String(slice.length),
          });
          res.end(slice);
          return;
        }

        const full = await dbGetMediaRange(mediaId, 0, meta.totalSize - 1);
        if (!full) {
          res.writeHead(404);
          res.end("Not Found");
          return;
        }
        res.writeHead(200, {
          ...safeHeaders,
          "Content-Length": String(full.length),
        });
        res.end(full);
      } catch (err) {
        console.error("Media stream error:", err);
        res.writeHead(500);
        res.end("Server Error");
      }
      return;
    }

    handle(req, res);
  });

  attachRealtime(httpServer, dev);

  httpServer.listen(port, () => {
    console.log(`> Kavach SafeChat listening on http://${hostname}:${port}`);
  });
});
