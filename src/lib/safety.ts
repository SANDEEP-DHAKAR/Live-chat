const FLAGGED_PATTERNS = [
  /\b(fuck|shit|bitch|asshole|bastard|slut|whore|cunt|idiot|moron)\b/gi,
  /\b(chutiya|madarchod|behenchod|bhosdike|harami|kamina|gandu|randi)\b/gi,
];

export function filterHarassmentText(text: string, enabled: boolean): {
  display: string;
  wasFiltered: boolean;
} {
  if (!enabled) {
    return { display: text, wasFiltered: false };
  }
  let wasFiltered = false;
  let result = text;
  for (const pattern of FLAGGED_PATTERNS) {
    result = result.replace(pattern, (match) => {
      wasFiltered = true;
      return match[0] + "•".repeat(Math.max(2, match.length - 1));
    });
  }
  return { display: result, wasFiltered };
}

export interface TextSegment {
  type: "text" | "link";
  value: string;
}

const URL_REGEX = /(https?:\/\/[^\s<>"{}|\\^`[\]]+)/gi;

export function splitTextWithLinks(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(URL_REGEX)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      segments.push({ type: "text", value: text.slice(lastIndex, idx) });
    }
    segments.push({ type: "link", value: match[0] });
    lastIndex = idx + match[0].length;
  }

  if (lastIndex < text.length) {
    segments.push({ type: "text", value: text.slice(lastIndex) });
  }

  return segments;
}

export interface LinkRiskAssessment {
  url: string;
  warnings: string[];
  isHighRisk: boolean;
}

export function inspectExternalLink(rawUrl: string): LinkRiskAssessment {
  const warnings: string[] = [];
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:") {
      warnings.push("Connection is not HTTPS (unencrypted HTTP).");
    }
    if (parsed.hostname.includes("xn--")) {
      warnings.push("Domain uses Punycode (possible lookalike/homograph domain).");
    }
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(parsed.hostname)) {
      warnings.push("Link points directly to a raw IP address instead of a domain.");
    }
    const shorteners = ["bit.ly", "tinyurl.com", "t.co", "rb.gy", "is.gd", "cutt.ly"];
    if (shorteners.includes(parsed.hostname.toLowerCase())) {
      warnings.push("Shortened URL hides the real destination.");
    }
    if (parsed.username || parsed.password) {
      warnings.push("URL contains embedded credentials (common phishing trick).");
    }
  } catch {
    warnings.push("Malformed URL.");
  }
  return {
    url: rawUrl,
    warnings,
    isHighRisk: warnings.length > 0,
  };
}

let audioCtx: AudioContext | null = null;

export function playGentleChime(): void {
  if (typeof window === "undefined") return;
  try {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioContextClass) return;

    if (!audioCtx) {
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === "suspended") {
      void audioCtx.resume();
    }

    const now = audioCtx.currentTime;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.09);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(0.05, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);

    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + 0.24);
  } catch {
    // Ignore audio errors if blocked by browser autoplay policy
  }
}
