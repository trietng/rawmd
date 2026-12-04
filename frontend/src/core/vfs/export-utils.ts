import type { Zippable } from "fflate";
import { writeDesktopExport } from "@/core/config/desktop-config";
import { getRuntimeKind, type RuntimeKind } from "@/platform/runtime";
import { normalizePath } from "./path-utils";
import type { DirectoryProvider } from "./types";

const ALREADY_COMPRESSED_RE = /\.(png|jpe?g|gif|webp|avif|zip|gz|br|pdf|mp3|mp4|woff2?)$/i;

/**
 * Recursively archives all files under `dirPath` from any VFS provider into a ZIP buffer.
 */
export async function buildDirectoryZip(
  provider: DirectoryProvider,
  dirPath: string
): Promise<Uint8Array> {
  const root = normalizePath(dirPath);
  const prefix = root === "/" ? "/" : `${root}/`;
  const zipEntries: Zippable = {};

  const walk = async (currentDir: string): Promise<void> => {
    const entries = await provider.list(currentDir);
    for (const entry of entries) {
      if (entry.kind === "directory") {
        await walk(entry.path);
      } else {
        const relPath = entry.path.startsWith(prefix)
          ? entry.path.slice(prefix.length)
          : entry.path.replace(/^\/+/, "");
        if (!relPath) continue;
        const { data } = await provider.readBytes(entry.path);
        const level = ALREADY_COMPRESSED_RE.test(entry.name) ? 0 : 6;
        zipEntries[relPath] = [data, { level }];
      }
    }
  };

  await walk(root);
  const { zipSync } = await import("fflate");
  return zipSync(zipEntries);
}

export interface ExportBytesOptions {
  fileName: string;
  bytes: Uint8Array;
  mimeType: string;
  exportDir?: string;
  runtime?: RuntimeKind;
}

export interface ExportBytesResult {
  savedPath?: string;
  message: string;
}

/**
 * Delivers exported bytes according to the active runtime:
 * - Web: triggers a browser file download.
 * - Desktop: writes atomically to `exportDir` (defaulting to ~/.rawmd/exports).
 */
export async function exportBytesToDestination({
  fileName,
  bytes,
  mimeType,
  exportDir = "",
  runtime = getRuntimeKind(),
}: ExportBytesOptions): Promise<ExportBytesResult> {
  if (runtime === "desktop") {
    const savedPath = await writeDesktopExport(exportDir, fileName, bytes, runtime);
    return {
      savedPath,
      message: `Exported to ${savedPath}`,
    };
  }

  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], {
    type: mimeType || "application/octet-stream",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return {
    message: `Downloaded ${fileName}`,
  };
}
