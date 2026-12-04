import { openDB, type DBSchema, type IDBPDatabase } from "idb";

export interface DraftRecord {
  key: string;
  mountId: string;
  path: string;
  content: string;
  baseVersion?: string;
  updatedAt: number;
}

interface DraftDbSchema extends DBSchema {
  drafts: {
    key: string;
    value: DraftRecord;
    indexes: { "by-updated": number };
  };
}

const DEFAULT_DB_NAME = "rawmd-draft-buffer-v1";

export function makeDraftKey(mountId: string, path: string): string {
  return `${mountId}::${path}`;
}

/**
 * Local crash-recovery draft buffer. Persists debounced edits in IndexedDB
 * (with automatic in-memory fallback) so network hiccups or tab crashes
 * never lose a writer's work.
 */
export class DraftBuffer {
  private readonly dbName: string;
  private dbPromise: Promise<IDBPDatabase<DraftDbSchema> | null> | null = null;
  private readonly memoryFallback = new Map<string, DraftRecord>();

  constructor(dbName = DEFAULT_DB_NAME) {
    this.dbName = dbName;
  }

  private async getDb(): Promise<IDBPDatabase<DraftDbSchema> | null> {
    if (typeof indexedDB === "undefined") {
      return null;
    }
    if (!this.dbPromise) {
      this.dbPromise = openDB<DraftDbSchema>(this.dbName, 1, {
        upgrade(db) {
          const store = db.createObjectStore("drafts", { keyPath: "key" });
          store.createIndex("by-updated", "updatedAt");
        },
      }).catch(() => null);
    }
    return this.dbPromise;
  }

  async saveDraft(record: Omit<DraftRecord, "key" | "updatedAt">): Promise<DraftRecord> {
    const full: DraftRecord = {
      ...record,
      key: makeDraftKey(record.mountId, record.path),
      updatedAt: Date.now(),
    };
    const db = await this.getDb();
    if (!db) {
      this.memoryFallback.set(full.key, full);
      return full;
    }
    await db.put("drafts", full);
    return full;
  }

  async getDraft(mountId: string, path: string): Promise<DraftRecord | null> {
    const key = makeDraftKey(mountId, path);
    const db = await this.getDb();
    if (!db) {
      return this.memoryFallback.get(key) ?? null;
    }
    return (await db.get("drafts", key)) ?? null;
  }

  async clearDraft(mountId: string, path: string): Promise<void> {
    const key = makeDraftKey(mountId, path);
    const db = await this.getDb();
    if (!db) {
      this.memoryFallback.delete(key);
      return;
    }
    await db.delete("drafts", key);
  }

  async listDrafts(): Promise<DraftRecord[]> {
    const db = await this.getDb();
    if (!db) {
      return Array.from(this.memoryFallback.values()).sort(
        (a, b) => b.updatedAt - a.updatedAt
      );
    }
    const all = await db.getAll("drafts");
    return all.sort((a, b) => b.updatedAt - a.updatedAt);
  }

  async close(): Promise<void> {
    if (this.dbPromise) {
      const db = await this.dbPromise;
      db?.close();
      this.dbPromise = null;
    }
  }
}
