import {
  isExternalUrl,
  isUnsafeUri,
  resolveRelativePath,
} from "./path-utils";
import type { DirectoryProvider } from "./types";

export class AssetBlobCache {
  private readonly cache = new Map<string, string>();
  private readonly inflight = new Map<string, Promise<string | null>>();

  async resolveImageSrc(
    provider: DirectoryProvider,
    documentPath: string,
    rawSrc: string
  ): Promise<string | null> {
    const trimmed = rawSrc.trim();
    if (!trimmed || isUnsafeUri(trimmed)) {
      return null;
    }
    if (isExternalUrl(trimmed)) {
      return trimmed;
    }

    let resolvedPath: string;
    try {
      resolvedPath = resolveRelativePath(documentPath, trimmed);
    } catch {
      return null;
    }

    const key = this.makeKey(provider.id, resolvedPath);
    const existing = this.cache.get(key);
    if (existing) {
      return existing;
    }

    const pending = this.inflight.get(key);
    if (pending) {
      return pending;
    }

    const loadPromise = (async () => {
      try {
        const res = await provider.readBytes(resolvedPath);
        const copy = new Uint8Array(res.data.byteLength);
        copy.set(res.data);
        const blob = new Blob([copy], { type: res.mimeType });
        const blobUrl = URL.createObjectURL(blob);
        this.cache.set(key, blobUrl);
        return blobUrl;
      } catch {
        return null;
      } finally {
        this.inflight.delete(key);
      }
    })();

    this.inflight.set(key, loadPromise);
    return loadPromise;
  }

  invalidate(mountId: string, filePath: string): void {
    const key = this.makeKey(mountId, filePath);
    const blobUrl = this.cache.get(key);
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      this.cache.delete(key);
    }
  }

  revokeMount(mountId: string): void {
    const prefix = `${mountId}::`;
    for (const [key, blobUrl] of this.cache.entries()) {
      if (key.startsWith(prefix)) {
        URL.revokeObjectURL(blobUrl);
        this.cache.delete(key);
      }
    }
  }

  dispose(): void {
    for (const blobUrl of this.cache.values()) {
      URL.revokeObjectURL(blobUrl);
    }
    this.cache.clear();
    this.inflight.clear();
  }

  private makeKey(mountId: string, filePath: string): string {
    return `${mountId}::${filePath}`;
  }
}
