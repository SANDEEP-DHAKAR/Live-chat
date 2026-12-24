export interface TextSegment {
  type: "text" | "link";
  value: string;
}

const URL_REGEX = /(https?:\/\/[^\s<>"{}|\\^`[\]]+)/gi;

export function splitTextWithLinks(text: string): TextSegment[] {
  const segments: TextSegment[] = [];
  let lastIndex = 0;
  for (const match of text.matchAll(URL_REGEX)) {
    if (match.index > lastIndex) {
      segments.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    segments.push({ type: "link", value: match[0] });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    segments.push({ type: "text", value: text.slice(lastIndex) });
  }
  return segments;
}

const SHORTENERS = ["bit.ly", "tinyurl.com", "t.co", "rb.gy", "is.gd", "cutt.ly"];

export function inspectExternalLink(rawUrl: string): {
  host: string;
  warnings: string[];
} {
  try {
    const url = new URL(rawUrl);
    const warnings: string[] = [];
    if (url.protocol !== "https:") warnings.push("The connection isn't secure.");
    if (url.hostname.includes("xn--")) {
      warnings.push("The address may be imitating another site.");
    }
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(url.hostname)) {
      warnings.push("It points to a raw IP address, not a named site.");
    }
    if (SHORTENERS.includes(url.hostname.toLowerCase())) {
      warnings.push("It's a short link that hides the real destination.");
    }
    if (url.username || url.password) {
      warnings.push("It's written to look like a different site.");
    }
    return { host: url.hostname, warnings };
  } catch {
    return { host: rawUrl, warnings: ["The address is malformed."] };
  }
}
