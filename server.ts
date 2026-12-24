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
  dbGetUserByGoogleIdOrEmail,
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
  hashPassword,
  safeNextPath,
  sanitizeColor,
  sanitizeDisplayName,
  sanitizeUsername,
  setAuthSecret,
  signMediaId,
  signOAuthState,
  signToken,
  verifyMediaRequest,
  verifyOAuthState,
  verifyPassword,
  verifyToken,
} from "./src/server/security";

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
        if (password.length < 4) {
          sendJson(res, 400, {
            ok: false,
            error: "Password must be at least 4 characters.",
          });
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
        const user: StoredUser = {
          id: crypto.randomUUID(),
          username,
          displayName: sanitizeDisplayName(body.displayName, username),
          passwordHash: hashPassword(password),
          avatarColor: sanitizeColor(body.avatarColor),
          bio: "",
          isGuest: false,
          createdAt: Date.now(),
        };
        await dbCreateUser(user);
        sendJson(res, 200, {
          ok: true,
          token: signToken(user.id),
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
        if (!user || user.isGuest) {
          sendJson(res, 401, {
            ok: false,
            error: "Account not found. Check your username or Sign up.",
          });
          return;
        }
        if (user.passwordHash === "GOOGLE_OAUTH_ONLY") {
          sendJson(res, 401, {
            ok: false,
            error: "This account uses Google Sign-In. Click Continue with Google.",
          });
          return;
        }
        if (!verifyPassword(password, user.passwordHash)) {
          sendJson(res, 401, {
            ok: false,
            error: "Incorrect password. Please try again.",
          });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          token: signToken(user.id),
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
          passwordHash: hashPassword(crypto.randomBytes(16).toString("hex")),
          avatarColor: sanitizeColor(body.avatarColor),
          bio: "",
          isGuest: true,
          createdAt: Date.now(),
        };
        await dbCreateUser(user);
        sendJson(res, 200, {
          ok: true,
          token: signToken(user.id),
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

      const redirectUri = `${getRequestOrigin(req)}/api/auth/google/callback`;
      const state = signOAuthState(nextPath);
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
      const verifiedState = verifyOAuthState(stateParam);
      const nextPath = verifiedState?.next || "/";

      const errorParam = reqUrl.searchParams.get("error");
      const code = reqUrl.searchParams.get("code");
      if (errorParam || !code || !verifiedState) {
        res.writeHead(302, {
          Location: `${nextPath}?auth_error=${encodeURIComponent(
            "Google sign-in was cancelled or invalid."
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
          name?: string;
        };
        if (!profileRes.ok || !profile.sub) {
          throw new Error("Could not fetch Google profile");
        }

        let user = await dbGetUserByGoogleIdOrEmail(
          profile.sub,
          profile.email
        );
        if (user) {
          if (!user.googleId) {
            await dbLinkGoogleAccount(user.id, profile.sub, profile.email);
          }
        } else {
          const emailPrefix = profile.email
            ? profile.email.split("@")[0]
            : profile.name || "user";
          const username = await generateUniqueUsername(emailPrefix);
          user = {
            id: crypto.randomUUID(),
            username,
            displayName: sanitizeDisplayName(profile.name, username),
            passwordHash: "GOOGLE_OAUTH_ONLY",
            avatarColor: sanitizeColor(undefined),
            bio: "",
            isGuest: false,
            email: profile.email || null,
            googleId: profile.sub,
            createdAt: Date.now(),
          };
          await dbCreateUser(user);
        }

        const sessionToken = signToken(user.id);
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
        const userId = verifyToken(token);
        if (!userId) {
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
        await dbSaveMedia(mediaId, userId, contentType, buffer);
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
