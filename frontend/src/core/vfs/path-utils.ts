import { VfsError } from "./types";

/**
 * Normalizes a virtual POSIX path to always start with `/` and have no trailing slash
 * (except for root `/`), rejecting null bytes and `..` escapes above root.
 */
export function normalizePath(rawPath: string): string {
  if (rawPath.includes("\0")) {
    throw new VfsError("INVALID_PATH", "Path cannot contain null bytes.");
  }

  const normalizedSlashes = rawPath.trim().replaceAll("\\", "/");
  const segments = normalizedSlashes.split("/");
  const stack: string[] = [];

  for (const segment of segments) {
    if (!segment || segment === ".") {
      continue;
    }
    if (segment === "..") {
      if (stack.length === 0) {
        throw new VfsError(
          "FORBIDDEN",
          `Path traversal outside mount root is forbidden: ${rawPath}`
        );
      }
      stack.pop();
      continue;
    }
    stack.push(segment);
  }

  return stack.length === 0 ? "/" : `/${stack.join("/")}`;
}

export function dirname(filePath: string): string {
  const norm = normalizePath(filePath);
  if (norm === "/") {
    return "/";
  }
  const idx = norm.lastIndexOf("/");
  return idx <= 0 ? "/" : norm.slice(0, idx);
}

export function basename(filePath: string): string {
  const norm = normalizePath(filePath);
  if (norm === "/") {
    return "/";
  }
  const idx = norm.lastIndexOf("/");
  return norm.slice(idx + 1);
}

export function joinPath(base: string, ...parts: string[]): string {
  return normalizePath([base, ...parts].join("/"));
}

/**
 * Resolves a relative link/image path (e.g. `./assets/map.png` or `../img.jpg`)
 * against the directory containing `documentPath`.
 */
export function resolveRelativePath(
  documentPath: string,
  relativeRef: string
): string {
  const trimmed = relativeRef.trim();
  if (trimmed.startsWith("/")) {
    return normalizePath(trimmed);
  }
  const baseDir = dirname(documentPath);
  return normalizePath(`${baseDir}/${trimmed}`);
}

export function isExternalUrl(src: string): boolean {
  return /^https?:\/\//i.test(src.trim());
}

export function isUnsafeUri(src: string): boolean {
  const trimmed = src.trim().toLowerCase();
  return (
    trimmed.startsWith("javascript:") ||
    trimmed.startsWith("vbscript:") ||
    trimmed.startsWith("data:")
  );
}

export function guessMimeType(filePath: string): string {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".md")) return "text/markdown; charset=utf-8";
  if (lower.endsWith(".html") || lower.endsWith(".htm")) {
    return "text/html; charset=utf-8";
  }
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
  if (lower.endsWith(".gif")) return "image/gif";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".svg")) return "image/svg+xml";
  if (lower.endsWith(".avif")) return "image/avif";
  if (lower.endsWith(".json")) return "application/json";
  if (lower.endsWith(".txt")) return "text/plain; charset=utf-8";
  return "application/octet-stream";
}

export function extensionFromMimeType(mimeType: string): string {
  const clean = mimeType.split(";")[0].trim().toLowerCase();
  switch (clean) {
    case "image/png":
      return ".png";
    case "image/jpeg":
      return ".jpg";
    case "image/gif":
      return ".gif";
    case "image/webp":
      return ".webp";
    case "image/svg+xml":
      return ".svg";
    case "image/avif":
      return ".avif";
    default:
      return ".bin";
  }
}

export function sanitizeAssetFilename(name: string, mimeType: string): string {
  const ext = extensionFromMimeType(mimeType);
  const rawBase = name
    .replace(/\.[^.]+$/, "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const base = rawBase || "image";
  const stamp = new Date()
    .toISOString()
    .replace(/[-:T.Z]/g, "")
    .slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${base}-${stamp}-${rand}${ext}`;
}
