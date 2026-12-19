const IMAGE_EXTS = new Set([
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "bmp",
  "svg",
  "avif",
  "ico",
  "heic",
  "heif",
  "jfif",
]);

const VIDEO_EXTS = new Set([
  "mp4",
  "webm",
  "mov",
  "m4v",
  "mkv",
  "avi",
  "3gp",
  "ogv",
  "ogg",
  "mpeg",
  "mpg",
]);

const EXT_MIME_MAP: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  jfif: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  avif: "image/avif",
  ico: "image/x-icon",
  heic: "image/heic",
  heif: "image/heif",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  "3gp": "video/3gpp",
  ogv: "video/ogg",
  ogg: "video/ogg",
  mpeg: "video/mpeg",
  mpg: "video/mpeg",
};

export function detectMediaType(file: File): {
  kind: "image" | "video";
  mimeType: string;
} | null {
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  if (file.type.startsWith("image/") || IMAGE_EXTS.has(ext)) {
    return {
      kind: "image",
      mimeType: file.type || EXT_MIME_MAP[ext] || "image/jpeg",
    };
  }
  if (file.type.startsWith("video/") || VIDEO_EXTS.has(ext)) {
    return {
      kind: "video",
      mimeType: file.type || EXT_MIME_MAP[ext] || "video/mp4",
    };
  }
  return null;
}

async function compressLargeRasterImage(
  file: Blob,
  mimeType: string,
  maxDim = 1280,
  quality = 0.82
): Promise<Blob> {
  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Decode failed"));
      el.src = bitmapUrl;
    });

    let { width, height } = img;
    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, width);
    canvas.height = Math.max(1, height);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    const outMime =
      mimeType === "image/png" || mimeType === "image/webp"
        ? mimeType
        : "image/jpeg";

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, outMime, quality)
    );
    return blob && blob.size < file.size ? blob : file;
  } catch {
    return file;
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}

export async function uploadMediaFile(
  file: File,
  authToken: string
): Promise<{ kind: "image" | "video"; url: string }> {
  const detected = detectMediaType(file);
  if (!detected) {
    throw new Error("Unsupported file. Please pick any image or video.");
  }

  const maxBytes = 25 * 1024 * 1024;
  if (file.size > maxBytes) {
    throw new Error("File is too large (max 25 MB).");
  }

  let bodyBlob: Blob = file;
  let mimeType = detected.mimeType.toLowerCase();

  // Convert iPhone HEIC/HEIF photos to standard JPEG so all browsers preview them
  if (
    detected.kind === "image" &&
    (mimeType === "image/heic" || mimeType === "image/heif")
  ) {
    try {
      const heic2any = (await import("heic2any")).default;
      const converted = await heic2any({
        blob: file,
        toType: "image/jpeg",
        quality: 0.85,
      });
      const single = Array.isArray(converted) ? converted[0] : converted;
      if (single instanceof Blob) {
        bodyBlob = single;
        mimeType = "image/jpeg";
      }
    } catch {
      // Fallback: upload original if conversion fails
    }
  }

  // Compress large non-animated raster images (> 2 MB) to keep chats snappy
  if (
    detected.kind === "image" &&
    bodyBlob.size > 2 * 1024 * 1024 &&
    mimeType !== "image/gif" &&
    mimeType !== "image/svg+xml"
  ) {
    const compressed = await compressLargeRasterImage(bodyBlob, mimeType);
    bodyBlob = compressed;
    if (compressed.type) mimeType = compressed.type;
  }

  const res = await fetch("/api/media", {
    method: "POST",
    headers: {
      "Content-Type": mimeType,
      "x-auth-token": authToken,
    },
    body: bodyBlob,
  });

  const json = (await res.json()) as {
    ok?: boolean;
    url?: string;
    error?: string;
  };
  if (!res.ok || !json.ok || !json.url) {
    throw new Error(json.error || "Upload failed.");
  }

  return { kind: detected.kind, url: json.url };
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") {
        resolve(reader.result);
      } else {
        reject(new Error("Failed to read audio recording."));
      }
    };
    reader.onerror = () => reject(new Error("Failed to read audio recording."));
    reader.readAsDataURL(blob);
  });
}
