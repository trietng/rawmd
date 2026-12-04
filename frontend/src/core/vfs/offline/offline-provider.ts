import type { FileEntry as BindingFileEntry } from "../../../../bindings/rawmd/internal/offlinefs/models";
import { isDesktopRuntime } from "@/platform/runtime";
import { normalizePath } from "@/core/vfs/path-utils";
import {
  VfsError,
  type ConnectionTestResult,
  type DirectoryProvider,
  type FileEntry,
  type OfflineMountConfig,
  type ProviderCapabilities,
  type ReadBytesResult,
  type ReadTextResult,
  type WriteResult,
} from "@/core/vfs/types";

export interface OfflineFsBridge {
  pickDirectory(title: string, initialDir?: string): Promise<string>;
  testDirectory(rootDir: string): Promise<void>;
  list(rootDir: string, relDir: string): Promise<FileEntry[]>;
  stat(rootDir: string, relPath: string): Promise<FileEntry | null>;
  readText(rootDir: string, relPath: string): Promise<ReadTextResult>;
  writeText(
    rootDir: string,
    relPath: string,
    content: string,
    expectedVersion: string
  ): Promise<WriteResult>;
  readBytes(
    rootDir: string,
    relPath: string
  ): Promise<{ dataBase64: string; mimeType: string; version?: string; mtime?: number }>;
  writeBytes(
    rootDir: string,
    relPath: string,
    dataBase64: string,
    expectedVersion: string
  ): Promise<WriteResult>;
  delete(rootDir: string, relPath: string, recursive: boolean): Promise<void>;
  rename(rootDir: string, oldRelPath: string, newRelPath: string): Promise<void>;
  mkdir(rootDir: string, relPath: string): Promise<void>;
}

async function loadOfflineBindings() {
  if (!isDesktopRuntime()) {
    throw new VfsError(
      "UNAVAILABLE",
      "Offline local filesystem is only available in the Wails desktop app."
    );
  }
  return import("../../../../bindings/rawmd/internal/offlinefs/service");
}

function toVfsFileEntry(entry: BindingFileEntry): FileEntry {
  return {
    path: entry.path,
    name: entry.name,
    kind: entry.kind === "directory" ? "directory" : "file",
    size: entry.size,
    mtime: entry.mtime,
    version: entry.version,
    mimeType: entry.mimeType,
  };
}

function mapBridgeError(err: unknown): VfsError {
  if (err instanceof VfsError) {
    return err;
  }
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("CONFLICT:")) {
    return new VfsError("CONFLICT", msg);
  }
  if (/forbidden|traversal/i.test(msg)) {
    return new VfsError("FORBIDDEN", msg);
  }
  if (/no such file|cannot find the file|not exist/i.test(msg)) {
    return new VfsError("NOT_FOUND", msg);
  }
  return new VfsError("UNKNOWN", msg);
}

const defaultWailsBridge: OfflineFsBridge = {
  pickDirectory: async (title, initialDir = "") => {
    try {
      return await (await loadOfflineBindings()).PickDirectory(title, initialDir);
    } catch (err) {
      throw mapBridgeError(err);
    }
  },
  testDirectory: async (rootDir) => {
    try {
      await (await loadOfflineBindings()).TestDirectory(rootDir);
    } catch (err) {
      throw mapBridgeError(err);
    }
  },
  list: async (rootDir, relDir) => {
    try {
      const entries = await (await loadOfflineBindings()).List(rootDir, relDir);
      return (entries ?? []).map(toVfsFileEntry);
    } catch (err) {
      throw mapBridgeError(err);
    }
  },
  stat: async (rootDir, relPath) => {
    try {
      const entry = await (await loadOfflineBindings()).Stat(rootDir, relPath);
      return entry ? toVfsFileEntry(entry) : null;
    } catch (err) {
      throw mapBridgeError(err);
    }
  },
  readText: async (rootDir, relPath) => {
    try {
      return await (await loadOfflineBindings()).ReadText(rootDir, relPath);
    } catch (err) {
      throw mapBridgeError(err);
    }
  },
  writeText: async (rootDir, relPath, content, expectedVersion) => {
    try {
      return await (await loadOfflineBindings()).WriteText(
        rootDir,
        relPath,
        content,
        expectedVersion
      );
    } catch (err) {
      throw mapBridgeError(err);
    }
  },
  readBytes: async (rootDir, relPath) => {
    try {
      return await (await loadOfflineBindings()).ReadBytes(rootDir, relPath);
    } catch (err) {
      throw mapBridgeError(err);
    }
  },
  writeBytes: async (rootDir, relPath, dataBase64, expectedVersion) => {
    try {
      return await (await loadOfflineBindings()).WriteBytes(
        rootDir,
        relPath,
        dataBase64,
        expectedVersion
      );
    } catch (err) {
      throw mapBridgeError(err);
    }
  },
  delete: async (rootDir, relPath, recursive) => {
    try {
      await (await loadOfflineBindings()).Delete(rootDir, relPath, recursive);
    } catch (err) {
      throw mapBridgeError(err);
    }
  },
  rename: async (rootDir, oldRelPath, newRelPath) => {
    try {
      await (await loadOfflineBindings()).Rename(rootDir, oldRelPath, newRelPath);
    } catch (err) {
      throw mapBridgeError(err);
    }
  },
  mkdir: async (rootDir, relPath) => {
    try {
      await (await loadOfflineBindings()).Mkdir(rootDir, relPath);
    } catch (err) {
      throw mapBridgeError(err);
    }
  },
};

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Prompts the native OS folder chooser on Wails desktop builds.
 */
export async function pickOfflineDirectory(
  title = "Select local folder to mount in rawmd",
  initialDir = "",
  bridge: OfflineFsBridge = defaultWailsBridge
): Promise<string> {
  return bridge.pickDirectory(title, initialDir);
}

/**
 * Desktop-only local directory provider backed by the Wails v3 Go OfflineFSService.
 */
export class OfflineFsProvider implements DirectoryProvider {
  readonly id: string;
  readonly kind = "offline" as const;
  readonly label: string;
  readonly rootPath: string;
  readonly capabilities: ProviderCapabilities = {
    watchable: true,
    offlineCapable: true,
    supportsAtomicRename: true,
    supportsETag: true,
    requiresCORS: false,
  };

  private readonly bridge: OfflineFsBridge;

  constructor(
    config: OfflineMountConfig,
    bridge: OfflineFsBridge = defaultWailsBridge
  ) {
    this.id = config.id;
    this.label = config.label;
    this.rootPath = config.rootPath;
    this.bridge = bridge;
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      await this.bridge.testDirectory(this.rootPath);
      return { ok: true, message: `Mounted local folder: ${this.rootPath}` };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Failed to access local directory",
      };
    }
  }

  async list(dirPath: string): Promise<FileEntry[]> {
    const norm = normalizePath(dirPath);
    try {
      return await this.bridge.list(this.rootPath, norm);
    } catch (err) {
      throw mapBridgeError(err);
    }
  }

  async stat(filePath: string): Promise<FileEntry | null> {
    const norm = normalizePath(filePath);
    try {
      return await this.bridge.stat(this.rootPath, norm);
    } catch (err) {
      throw mapBridgeError(err);
    }
  }

  async read(filePath: string): Promise<ReadTextResult> {
    const norm = normalizePath(filePath);
    try {
      return await this.bridge.readText(this.rootPath, norm);
    } catch (err) {
      throw mapBridgeError(err);
    }
  }

  async write(
    filePath: string,
    content: string,
    expectedVersion = ""
  ): Promise<WriteResult> {
    const norm = normalizePath(filePath);
    try {
      return await this.bridge.writeText(this.rootPath, norm, content, expectedVersion);
    } catch (err) {
      throw mapBridgeError(err);
    }
  }

  async readBytes(filePath: string): Promise<ReadBytesResult> {
    const norm = normalizePath(filePath);
    try {
      const res = await this.bridge.readBytes(this.rootPath, norm);
      return {
        data: base64ToUint8Array(res.dataBase64),
        mimeType: res.mimeType,
        version: res.version,
        mtime: res.mtime,
      };
    } catch (err) {
      throw mapBridgeError(err);
    }
  }

  async writeBytes(
    filePath: string,
    data: Uint8Array,
    _mimeType: string,
    expectedVersion = ""
  ): Promise<WriteResult> {
    const norm = normalizePath(filePath);
    try {
      return await this.bridge.writeBytes(
        this.rootPath,
        norm,
        uint8ArrayToBase64(data),
        expectedVersion
      );
    } catch (err) {
      throw mapBridgeError(err);
    }
  }

  async delete(path: string, recursive = false): Promise<void> {
    const norm = normalizePath(path);
    try {
      await this.bridge.delete(this.rootPath, norm, recursive);
    } catch (err) {
      throw mapBridgeError(err);
    }
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const src = normalizePath(oldPath);
    const dst = normalizePath(newPath);
    try {
      await this.bridge.rename(this.rootPath, src, dst);
    } catch (err) {
      throw mapBridgeError(err);
    }
  }

  async mkdir(dirPath: string): Promise<void> {
    const norm = normalizePath(dirPath);
    try {
      await this.bridge.mkdir(this.rootPath, norm);
    } catch (err) {
      throw mapBridgeError(err);
    }
  }
}
