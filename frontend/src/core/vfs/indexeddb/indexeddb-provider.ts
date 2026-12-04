import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import {
  basename,
  dirname,
  guessMimeType,
  normalizePath,
} from "@/core/vfs/path-utils";
import {
  VfsError,
  type ConnectionTestResult,
  type DirectoryProvider,
  type FileEntry,
  type FileKind,
  type IndexedDbMountConfig,
  type ProviderCapabilities,
  type ReadBytesResult,
  type ReadTextResult,
  type WriteResult,
} from "@/core/vfs/types";

interface StoredNode {
  path: string;
  parentPath: string;
  name: string;
  kind: FileKind;
  textContent?: string;
  binaryContent?: Uint8Array;
  mimeType: string;
  size: number;
  mtime: number;
  revision: number;
}

interface IndexedDbVfsSchema extends DBSchema {
  nodes: {
    key: string;
    value: StoredNode;
    indexes: { "by-parent": string };
  };
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

/**
 * Requests durable browser storage so IndexedDB manuscripts resist eviction.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.storage?.persist) {
      return await navigator.storage.persist();
    }
  } catch {
    // Best-effort only.
  }
  return false;
}

/**
 * Web-only virtual directory provider backed by browser IndexedDB,
 * with binary image support and full ZIP import/export backup.
 */
export class IndexedDbProvider implements DirectoryProvider {
  readonly id: string;
  readonly kind = "indexeddb" as const;
  readonly label: string;
  readonly dbName: string;
  readonly capabilities: ProviderCapabilities = {
    watchable: false,
    offlineCapable: true,
    supportsAtomicRename: true,
    supportsETag: true,
    requiresCORS: false,
    supportsZipBackup: true,
  };

  private dbPromise: Promise<IDBPDatabase<IndexedDbVfsSchema>> | null = null;

  constructor(config: IndexedDbMountConfig) {
    this.id = config.id;
    this.label = config.label;
    this.dbName = config.dbName;
  }

  private getDb(): Promise<IDBPDatabase<IndexedDbVfsSchema>> {
    if (!this.dbPromise) {
      if (typeof indexedDB === "undefined") {
        throw new VfsError("UNAVAILABLE", "IndexedDB is not available in this environment.");
      }
      this.dbPromise = openDB<IndexedDbVfsSchema>(this.dbName, 1, {
        upgrade(db) {
          const store = db.createObjectStore("nodes", { keyPath: "path" });
          store.createIndex("by-parent", "parentPath");
        },
      });
    }
    return this.dbPromise;
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      await this.getDb();
      const persisted = await requestPersistentStorage();
      return {
        ok: true,
        message: persisted
          ? "IndexedDB ready (persistent storage granted)"
          : "IndexedDB ready (browser-managed storage)",
      };
    } catch (err) {
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Failed to open IndexedDB",
      };
    }
  }

  async list(dirPath: string): Promise<FileEntry[]> {
    const normDir = normalizePath(dirPath);
    const db = await this.getDb();

    if (normDir !== "/") {
      const dirNode = await db.get("nodes", normDir);
      if (!dirNode) {
        throw new VfsError("NOT_FOUND", `Directory not found: ${normDir}`);
      }
      if (dirNode.kind !== "directory") {
        throw new VfsError("INVALID_PATH", `Not a directory: ${normDir}`);
      }
    }

    const children = await db.getAllFromIndex("nodes", "by-parent", normDir);
    return children
      .map((node) => this.toFileEntry(node))
      .sort((a, b) => {
        if (a.kind !== b.kind) {
          return a.kind === "directory" ? -1 : 1;
        }
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });
  }

  async stat(filePath: string): Promise<FileEntry | null> {
    const norm = normalizePath(filePath);
    if (norm === "/") {
      return {
        path: "/",
        name: this.label,
        kind: "directory",
        size: 0,
        mtime: Date.now(),
      };
    }
    const db = await this.getDb();
    const node = await db.get("nodes", norm);
    return node ? this.toFileEntry(node) : null;
  }

  async read(filePath: string): Promise<ReadTextResult> {
    const norm = normalizePath(filePath);
    const db = await this.getDb();
    const node = await db.get("nodes", norm);
    if (!node) {
      throw new VfsError("NOT_FOUND", `File not found: ${norm}`);
    }
    if (node.kind !== "file") {
      throw new VfsError("INVALID_PATH", `Cannot read directory as text: ${norm}`);
    }

    const content =
      node.textContent !== undefined
        ? node.textContent
        : node.binaryContent
          ? textDecoder.decode(node.binaryContent)
          : "";

    return {
      content,
      version: this.formatVersion(node.revision),
      mtime: node.mtime,
    };
  }

  async write(
    filePath: string,
    content: string,
    expectedVersion?: string
  ): Promise<WriteResult> {
    const norm = normalizePath(filePath);
    if (norm === "/") {
      throw new VfsError("INVALID_PATH", "Cannot write to mount root.");
    }

    const db = await this.getDb();
    const tx = db.transaction("nodes", "readwrite");
    const store = tx.objectStore("nodes");

    await this.ensureAncestorsTx(store, dirname(norm));
    const existing = await store.get(norm);

    if (existing && existing.kind === "directory") {
      throw new VfsError("INVALID_PATH", `Cannot overwrite directory with file: ${norm}`);
    }
    if (expectedVersion && existing) {
      const actual = this.formatVersion(existing.revision);
      if (actual !== expectedVersion) {
        throw new VfsError(
          "CONFLICT",
          `Version mismatch for ${norm} (expected ${expectedVersion}, actual ${actual})`
        );
      }
    }

    const now = Date.now();
    const nextRevision = (existing?.revision ?? 0) + 1;
    const node: StoredNode = {
      path: norm,
      parentPath: dirname(norm),
      name: basename(norm),
      kind: "file",
      textContent: content,
      mimeType: guessMimeType(norm),
      size: textEncoder.encode(content).byteLength,
      mtime: now,
      revision: nextRevision,
    };

    await store.put(node);
    await tx.done;

    return {
      version: this.formatVersion(nextRevision),
      mtime: now,
    };
  }

  async readBytes(filePath: string): Promise<ReadBytesResult> {
    const norm = normalizePath(filePath);
    const db = await this.getDb();
    const node = await db.get("nodes", norm);
    if (!node) {
      throw new VfsError("NOT_FOUND", `File not found: ${norm}`);
    }
    if (node.kind !== "file") {
      throw new VfsError("INVALID_PATH", `Cannot read directory as bytes: ${norm}`);
    }

    const data =
      node.binaryContent !== undefined
        ? new Uint8Array(node.binaryContent)
        : textEncoder.encode(node.textContent ?? "");

    return {
      data,
      mimeType: node.mimeType || guessMimeType(norm),
      version: this.formatVersion(node.revision),
      mtime: node.mtime,
    };
  }

  async writeBytes(
    filePath: string,
    data: Uint8Array,
    mimeType: string,
    expectedVersion?: string
  ): Promise<WriteResult> {
    const norm = normalizePath(filePath);
    if (norm === "/") {
      throw new VfsError("INVALID_PATH", "Cannot write binary file to mount root.");
    }

    const db = await this.getDb();
    const tx = db.transaction("nodes", "readwrite");
    const store = tx.objectStore("nodes");

    await this.ensureAncestorsTx(store, dirname(norm));
    const existing = await store.get(norm);

    if (existing && existing.kind === "directory") {
      throw new VfsError("INVALID_PATH", `Cannot overwrite directory with file: ${norm}`);
    }
    if (expectedVersion && existing) {
      const actual = this.formatVersion(existing.revision);
      if (actual !== expectedVersion) {
        throw new VfsError(
          "CONFLICT",
          `Version mismatch for ${norm} (expected ${expectedVersion}, actual ${actual})`
        );
      }
    }

    const now = Date.now();
    const nextRevision = (existing?.revision ?? 0) + 1;
    const copy = new Uint8Array(data.byteLength);
    copy.set(data);

    const node: StoredNode = {
      path: norm,
      parentPath: dirname(norm),
      name: basename(norm),
      kind: "file",
      binaryContent: copy,
      mimeType: mimeType || guessMimeType(norm),
      size: copy.byteLength,
      mtime: now,
      revision: nextRevision,
    };

    await store.put(node);
    await tx.done;

    return {
      version: this.formatVersion(nextRevision),
      mtime: now,
    };
  }

  async delete(targetPath: string, recursive = false): Promise<void> {
    const norm = normalizePath(targetPath);
    if (norm === "/") {
      throw new VfsError("FORBIDDEN", "Cannot delete mount root directory.");
    }

    const db = await this.getDb();
    const tx = db.transaction("nodes", "readwrite");
    const store = tx.objectStore("nodes");
    const existing = await store.get(norm);
    if (!existing) {
      throw new VfsError("NOT_FOUND", `Path not found: ${norm}`);
    }

    if (existing.kind === "directory") {
      const prefix = `${norm}/`;
      const all = await store.getAll();
      const descendants = all.filter((n) => n.path.startsWith(prefix));
      if (descendants.length > 0 && !recursive) {
        throw new VfsError("CONFLICT", `Directory is not empty: ${norm}`);
      }
      for (const child of descendants) {
        await store.delete(child.path);
      }
    }

    await store.delete(norm);
    await tx.done;
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const src = normalizePath(oldPath);
    const dst = normalizePath(newPath);
    if (src === "/" || dst === "/") {
      throw new VfsError("FORBIDDEN", "Cannot rename mount root.");
    }
    if (src === dst) {
      return;
    }
    if (dst.startsWith(`${src}/`)) {
      throw new VfsError("INVALID_PATH", "Cannot move a directory inside itself.");
    }

    const db = await this.getDb();
    const tx = db.transaction("nodes", "readwrite");
    const store = tx.objectStore("nodes");

    const sourceNode = await store.get(src);
    if (!sourceNode) {
      throw new VfsError("NOT_FOUND", `Source path not found: ${src}`);
    }

    await this.ensureAncestorsTx(store, dirname(dst));
    const now = Date.now();

    if (sourceNode.kind === "file") {
      const moved: StoredNode = {
        ...sourceNode,
        path: dst,
        parentPath: dirname(dst),
        name: basename(dst),
        mtime: now,
        revision: sourceNode.revision + 1,
      };
      await store.delete(src);
      await store.put(moved);
      await tx.done;
      return;
    }

    // Recursively rewrite directory and all descendants in one transaction.
    const all = await store.getAll();
    const prefix = `${src}/`;
    const descendants = all.filter((n) => n.path.startsWith(prefix));

    await store.delete(src);
    await store.put({
      ...sourceNode,
      path: dst,
      parentPath: dirname(dst),
      name: basename(dst),
      mtime: now,
      revision: sourceNode.revision + 1,
    });

    for (const child of descendants) {
      const nextChildPath = `${dst}/${child.path.slice(prefix.length)}`;
      await store.delete(child.path);
      await store.put({
        ...child,
        path: nextChildPath,
        parentPath: dirname(nextChildPath),
        name: basename(nextChildPath),
        mtime: now,
        revision: child.revision + 1,
      });
    }

    await tx.done;
  }

  async mkdir(dirPath: string): Promise<void> {
    const norm = normalizePath(dirPath);
    if (norm === "/") {
      return;
    }
    const db = await this.getDb();
    const tx = db.transaction("nodes", "readwrite");
    await this.ensureAncestorsTx(tx.objectStore("nodes"), norm);
    await tx.done;
  }

  /**
   * Exports all files (text and binary assets) in this mount to a standard ZIP archive.
   */
  async exportZip(): Promise<Uint8Array> {
    const db = await this.getDb();
    const all = await db.getAll("nodes");
    const files: Record<string, Uint8Array> = {};

    for (const node of all) {
      if (node.kind !== "file") {
        continue;
      }
      const entryName = node.path.replace(/^\/+/, "");
      if (!entryName) {
        continue;
      }
      files[entryName] =
        node.binaryContent !== undefined
          ? new Uint8Array(node.binaryContent)
          : textEncoder.encode(node.textContent ?? "");
    }

    const { zipSync } = await import("fflate");
    return zipSync(files, { level: 6 });
  }

  /**
   * Imports files from a ZIP archive into this mount, rejecting zip-slip traversal paths.
   */
  async importZip(zipBytes: Uint8Array): Promise<number> {
    const { unzipSync } = await import("fflate");
    const unpacked = unzipSync(zipBytes);
    let importedCount = 0;

    for (const [rawName, contentBytes] of Object.entries(unpacked)) {
      if (!rawName || rawName.endsWith("/")) {
        continue;
      }
      let safePath: string;
      try {
        safePath = normalizePath(`/${rawName}`);
      } catch {
        continue;
      }
      if (safePath === "/") {
        continue;
      }

      const mimeType = guessMimeType(safePath);
      if (mimeType.startsWith("text/") || mimeType === "application/json") {
        await this.write(safePath, textDecoder.decode(contentBytes));
      } else {
        await this.writeBytes(safePath, contentBytes, mimeType);
      }
      importedCount++;
    }

    return importedCount;
  }

  async close(): Promise<void> {
    if (this.dbPromise) {
      const db = await this.dbPromise;
      db.close();
      this.dbPromise = null;
    }
  }

  private async ensureAncestorsTx(
    store: {
      get(key: string): Promise<StoredNode | undefined>;
      put(val: StoredNode): Promise<string>;
    },
    dirPath: string
  ): Promise<void> {
    if (dirPath === "/") {
      return;
    }
    const segments = dirPath.split("/").filter(Boolean);
    let current = "";
    const now = Date.now();

    for (const segment of segments) {
      const parent = current || "/";
      current = `${current}/${segment}`;
      const existing = await store.get(current);
      if (existing) {
        if (existing.kind !== "directory") {
          throw new VfsError(
            "INVALID_PATH",
            `Cannot create directory; file exists at ${current}`
          );
        }
        continue;
      }
      await store.put({
        path: current,
        parentPath: parent,
        name: segment,
        kind: "directory",
        mimeType: "",
        size: 0,
        mtime: now,
        revision: 1,
      });
    }
  }

  private toFileEntry(node: StoredNode): FileEntry {
    return {
      path: node.path,
      name: node.name,
      kind: node.kind,
      size: node.size,
      mtime: node.mtime,
      version: this.formatVersion(node.revision),
      mimeType: node.mimeType || undefined,
    };
  }

  private formatVersion(revision: number): string {
    return `rev-${revision}`;
  }
}
