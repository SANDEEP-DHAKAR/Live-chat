# Kavach

Private messages, voice and video calls from one link. Share `/u/your-name`, and people can write to you without a phone number.

Built with Next.js, Socket.IO, WebRTC and TiDB (MySQL-compatible).

## What it does

- **Chat link**: anyone who opens your link can write to you right away, as a guest or with an account. Guests can turn into a full account later and keep their chats.
- **Requests**: messages from new people wait until you accept. Only the recipient can accept, and a declined sender cannot reopen the request.
- **Audio and video calls**: with camera switching, screen sharing and automatic reconnection.
- **Messages**: text, photos, videos, voice messages, replies, reactions, edit and unsend. Failed messages can be retried.
- **View once**: content is sent only when it is opened, and erased from the server about 5 minutes later.
- **Vanish mode**: messages sent while it is on are deleted for both people when it is turned off.
- **Block and report**, with a list to unblock.

## Privacy: what to know

- **Not end-to-end encrypted.** Messages and uploads are stored readable on the server. Whoever runs the server or database can read them. Use HTTPS in production.
- Unsending deletes the message and its file from the server. Copies already saved or cached on someone's device cannot be recalled.
- Calls connect devices directly when possible, so participants' IP addresses can be visible to each other.

## Sign-in security

- Wrong passwords are limited per account and per network. The counts live in memory, so they reset when the server restarts. Set `TRUST_PROXY_HOPS` (see `.env.example`) to match your hosting.
- Changing a password needs the current one, and logs out every other device.
- Sessions end after 30 days without use (180 for guests, who cannot log back in).
- There is no "forgot password" yet.

## Running locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in two browsers (or one normal and one private window) to test a chat.

Copy `.env.example` to `.env.local` to use a database. Without it, everything is kept in memory and lost on restart.

## Calls in production

Browsers allow the microphone and camera only over HTTPS. Set the `TURN_*` values in `.env.example` too: without a TURN server, some calls cannot connect.

## Code map

- `server.ts`: HTTP server, sign-in and media routes
- `src/server/realtime.ts`: chat, presence and call events
- `src/server/security.ts`: passwords, tokens and signed links
- `src/server/session.ts` and `limits.ts`: session checks and attempt limits
- `src/lib/db.ts`: storage
- `src/components/`: interface; `CallOverlay.tsx` holds the WebRTC code
