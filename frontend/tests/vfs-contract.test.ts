import "fake-indexeddb/auto";
import { afterEach, describe, expect, it } from "vitest";
import { IndexedDbProvider } from "@/core/vfs/indexeddb/indexeddb-provider";
import {
  OfflineFsProvider,
  type OfflineFsBridge,
} from "@/core/vfs/offline/offline-provider";
import { basename, dirname, guessMimeType, normalizePath } from "@/core/vfs/path-utils";
import {
  VfsError,
  type DirectoryProvider,
  type FileEntry,
} from "@/core/vfs/types";

function createInMemoryOfflineBridge(): OfflineFsBridge {
  const dirs = new Set<string>(["/"]);
  const files = new Map<
    string,
    { bytes: Uint8Array; mimeType: string; version: string; mtime: number }
  >();
  let rev = 1;

  const ensureParents = (p: string) => {
    const parts = dirname(p).split("/").filter(Boolean);
    let cur = "";
    for (const part of parts) {
      cur = `${cur}/${part}`;
      dirs.add(cur);
    }
  };

  return {
    async pickDirectory() {
      return "/mock/book";
    },
    async testDirectory() {
      return;
    },
    async list(_root, relDir) {
      const norm = normalizePath(relDir);
      const entries: FileEntry[] = [];
      for (const d of dirs) {
        if (d !== "/" && dirname(d) === norm) {
          entries.push({
            path: d,
            name: basename(d),
            kind: "directory",
            size: 0,
            mtime: Date.now(),
          });
        }
      }
      for (const [p, f] of files.entries()) {
        if (dirname(p) === norm) {
          entries.push({
            path: p,
            name: basename(p),
            kind: "file",
            size: f.bytes.byteLength,
            mtime: f.mtime,
            version: f.version,
            mimeType: f.mimeType,
          });
        }
      }
      return entries.sort((a, b) => {
        if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
        return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
      });
    },
    async stat(_root, relPath) {
      const norm = normalizePath(relPath);
      if (dirs.has(norm)) {
        return {
          path: norm,
          name: basename(norm),
          kind: "directory",
          size: 0,
          mtime: Date.now(),
        };
      }
      const f = files.get(norm);
      if (!f) return null;
      return {
        path: norm,
        name: basename(norm),
        kind: "file",
        size: f.bytes.byteLength,
        mtime: f.mtime,
        version: f.version,
        mimeType: f.mimeType,
      };
    },
    async readText(_root, relPath) {
      const norm = normalizePath(relPath);
      const f = files.get(norm);
      if (!f) throw new Error("no such file");
      return {
        content: new TextDecoder().decode(f.bytes),
        version: f.version,
        mtime: f.mtime,
      };
    },
    async writeText(_root, relPath, content, expectedVersion) {
      const norm = normalizePath(relPath);
      const existing = files.get(norm);
      if (expectedVersion && existing && existing.version !== expectedVersion) {
        throw new Error("CONFLICT: version mismatch");
      }
      ensureParents(norm);
      const version = `v-${rev++}`;
      const mtime = Date.now();
      files.set(norm, {
        bytes: new TextEncoder().encode(content),
        mimeType: guessMimeType(norm),
        version,
        mtime,
      });
      return { version, mtime };
    },
    async readBytes(_root, relPath) {
      const norm = normalizePath(relPath);
      const f = files.get(norm);
      if (!f) throw new Error("no such file");
      let bin = "";
      for (const b of f.bytes) bin += String.fromCharCode(b);
      return {
        dataBase64: btoa(bin),
        mimeType: f.mimeType,
        version: f.version,
        mtime: f.mtime,
      };
    },
    async writeBytes(_root, relPath, dataBase64, expectedVersion) {
      const norm = normalizePath(relPath);
      const existing = files.get(norm);
      if (expectedVersion && existing && existing.version !== expectedVersion) {
        throw new Error("CONFLICT: version mismatch");
      }
      ensureParents(norm);
      const bin = atob(dataBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const version = `v-${rev++}`;
      const mtime = Date.now();
      files.set(norm, {
        bytes,
        mimeType: guessMimeType(norm),
        version,
        mtime,
      });
      return { version, mtime };
    },
    async delete(_root, relPath, recursive) {
      const norm = normalizePath(relPath);
      if (files.delete(norm)) return;
      if (!dirs.has(norm)) throw new Error("no such file");
      const prefix = `${norm}/`;
      if (recursive) {
        for (const p of Array.from(files.keys())) {
          if (p.startsWith(prefix)) files.delete(p);
        }
        for (const d of Array.from(dirs)) {
          if (d.startsWith(prefix)) dirs.delete(d);
        }
      }
      dirs.delete(norm);
    },
    async rename(_root, oldRelPath, newRelPath) {
      const src = normalizePath(oldRelPath);
      const dst = normalizePath(newRelPath);
      ensureParents(dst);
      const file = files.get(src);
      if (file) {
        files.delete(src);
        files.set(dst, file);
        return;
      }
      if (!dirs.has(src)) throw new Error("no such file");
      const prefix = `${src}/`;
      dirs.delete(src);
      dirs.add(dst);
      for (const d of Array.from(dirs)) {
        if (d.startsWith(prefix)) {
          dirs.delete(d);
          dirs.add(`${dst}/${d.slice(prefix.length)}`);
        }
      }
      for (const [p, f] of Array.from(files.entries())) {
        if (p.startsWith(prefix)) {
          files.delete(p);
          files.set(`${dst}/${p.slice(prefix.length)}`, f);
        }
      }
    },
    async mkdir(_root, relPath) {
      const norm = normalizePath(relPath);
      ensureParents(norm);
      dirs.add(norm);
    },
  };
}

function runProviderContractSuite(
  name: string,
  createSubject: () => { provider: DirectoryProvider; cleanup?: () => Promise<void> }
) {
  describe(`VFS contract: ${name}`, () => {
    const cleanups: Array<() => Promise<void>> = [];

    afterEach(async () => {
      while (cleanups.length > 0) {
        const fn = cleanups.pop();
        if (fn) await fn();
      }
    });

    it("supports mkdir, UTF-8 text CRUD, optimistic concurrency, rename, and delete", async () => {
      const { provider, cleanup } = createSubject();
      if (cleanup) cleanups.push(cleanup);

      await provider.mkdir("/arc-1/chapters");
      const writeRes = await provider.write(
        "/arc-1/chapters/ch-01-élan.md",
        "# Chapter One\nHello world!"
      );
      expect(writeRes.version).toBeTruthy();

      const readRes = await provider.read("/arc-1/chapters/ch-01-élan.md");
      expect(readRes.content).toBe("# Chapter One\nHello world!");

      // Stale version must raise VfsError(CONFLICT).
      await expect(
        provider.write("/arc-1/chapters/ch-01-élan.md", "Stale", "wrong-ver")
      ).rejects.toMatchObject({ code: "CONFLICT" });

      // Matching version succeeds.
      await provider.write(
        "/arc-1/chapters/ch-01-élan.md",
        "# Chapter One\nRevised",
        readRes.version
      );

      // Rename file and verify directory-first sorting in list().
      await provider.rename(
        "/arc-1/chapters/ch-01-élan.md",
        "/arc-1/ch-01-final.md"
      );
      const entries = await provider.list("/arc-1");
      expect(entries.map((e) => `${e.kind}:${e.name}`)).toEqual([
        "directory:chapters",
        "file:ch-01-final.md",
      ]);

      // Delete file & verify stat returns null.
      await provider.delete("/arc-1/ch-01-final.md");
      expect(await provider.stat("/arc-1/ch-01-final.md")).toBeNull();
    });

    it("round-trips binary image bytes with MIME type", async () => {
      const { provider, cleanup } = createSubject();
      if (cleanup) cleanups.push(cleanup);

      const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 42]);
      await provider.writeBytes("/assets/map.png", pngBytes, "image/png");

      const loaded = await provider.readBytes("/assets/map.png");
      expect(Array.from(loaded.data)).toEqual(Array.from(pngBytes));
      expect(loaded.mimeType).toBe("image/png");
    });

    it("rejects path traversal above mount root", async () => {
      const { provider, cleanup } = createSubject();
      if (cleanup) cleanups.push(cleanup);

      await expect(provider.read("../secret.md")).rejects.toBeInstanceOf(VfsError);
      await expect(provider.write("/a/../../escape.md", "nope")).rejects.toBeInstanceOf(
        VfsError
      );
    });
  });
}

let dbCounter = 0;

runProviderContractSuite("IndexedDbProvider", () => {
  const dbName = `rawmd-test-idb-${Date.now()}-${dbCounter++}`;
  const provider = new IndexedDbProvider({
    id: `idb-${dbCounter}`,
    kind: "indexeddb",
    label: "Test IDB",
    dbName,
    assetsDir: "/assets",
  });
  return {
    provider,
    cleanup: async () => {
      await provider.close();
      indexedDB.deleteDatabase(dbName);
    },
  };
});

runProviderContractSuite("OfflineFsProvider (bridge adapter)", () => {
  const provider = new OfflineFsProvider(
    {
      id: "offline-test",
      kind: "offline",
      label: "Local Test",
      rootPath: "/mock/book",
      assetsDir: "/assets",
    },
    createInMemoryOfflineBridge()
  );
  return { provider };
});

describe("IndexedDbProvider ZIP export and import", () => {
  it("exports and re-imports text and binary assets cleanly", async () => {
    const srcDb = `rawmd-zip-src-${Date.now()}`;
    const dstDb = `rawmd-zip-dst-${Date.now()}`;

    const src = new IndexedDbProvider({
      id: "src",
      kind: "indexeddb",
      label: "Source",
      dbName: srcDb,
      assetsDir: "/assets",
    });
    const dst = new IndexedDbProvider({
      id: "dst",
      kind: "indexeddb",
      label: "Dest",
      dbName: dstDb,
      assetsDir: "/assets",
    });

    try {
      await src.write("/chapters/ch1.rr.html", "<p>LitRPG Chapter</p>");
      const img = new Uint8Array([1, 2, 3, 4, 5]);
      await src.writeBytes("/assets/crest.png", img, "image/png");

      const archive = await src.exportZip();
      const count = await dst.importZip(archive);
      expect(count).toBe(2);

      const ch = await dst.read("/chapters/ch1.rr.html");
      expect(ch.content).toBe("<p>LitRPG Chapter</p>");

      const loadedImg = await dst.readBytes("/assets/crest.png");
      expect(Array.from(loadedImg.data)).toEqual([1, 2, 3, 4, 5]);
    } finally {
      await src.close();
      await dst.close();
      indexedDB.deleteDatabase(srcDb);
      indexedDB.deleteDatabase(dstDb);
    }
  });
});
