# Kavach SafeChat — Zero-Footprint E2EE Live Messenger

A self-hosted Next.js + Socket.io real-time messenger designed so users feel completely safe and in control.

## Safety & Privacy Architecture

- **Real Browser AES-256-GCM E2EE**: Encryption keys are derived locally via PBKDF2 (`120,000` iterations, SHA-256) from the Vault Code + Secret Passphrase. The server only receives a domain-separated `authHash` and unreadable ciphertext (`iv` + `ciphertext`).
- **Safety Fingerprint**: Every vault computes a deterministic 5-emoji + 8-hex key verification tag so participants can verify they share the exact same key.
- **Disappearing Messages & Zero-Trace Mode**: Set per-room or per-message auto-destruct timers (`30s`, `5m`, `1h`, or `Off`), or turn on **Zero-Trace Mode** so the server relays messages live with zero in-memory buffer.
- **Privacy Blur Shield**:
  - Auto-blurs chat when switching tabs or losing window focus.
  - Toggle manually anytime with `Ctrl+Shift+X`.
  - Blocks printing (`@media print` & `Ctrl/Cmd+P`) and broadcasts a room alert if `PrintScreen` is pressed.
  - Optional Anti-Copy / Right-Click Lock and Safe Language Filter.
- **Instant Panic Exit**: Press `Esc` twice (or click **Panic Exit**) to wipe in-memory state, leave the socket room, and immediately redirect to a neutral page.
- **External Link Safety Guard**: Links are never auto-fetched for previews (no IP leaks) and prompt a risk inspection warning before opening.

## Running Locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000` in two browser tabs (or incognito + normal window) to test real-time E2EE chat.
