import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import { getRuntimeKind, type RuntimeKind } from "@/platform/runtime";
import {
  base64ToUint8Array,
  uint8ArrayToBase64,
} from "@/core/vfs/offline/offline-provider";

export interface S3Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

export interface WebDavCredentials {
  authType: "none" | "basic" | "digest" | "bearer";
  username?: string;
  password?: string;
  token?: string;
}

export type MountSecret = S3Credentials | WebDavCredentials;
export type WebSecretPersistence = "session" | "encrypted";

export interface DesktopVaultBridge {
  setSecret(key: string, value: string): Promise<void>;
  getSecret(key: string): Promise<string>;
  deleteSecret(key: string): Promise<void>;
}

/**
 * Self-describing Argon2id KDF parameters stored alongside the encrypted vault
 * (OWASP Password Storage Cheat Sheet baseline: m=19456 KiB / 19 MiB, t=2, p=1).
 */
export interface Argon2idParams {
  algorithm: "argon2id";
  memorySize: number;
  iterations: number;
  parallelism: number;
  hashLength: 32;
  saltBase64: string;
}

interface VaultMetaRecord {
  id: "vault-kdf";
  kdf: Argon2idParams;
  createdAt: number;
}

interface EncryptedSecretRecord {
  mountId: string;
  ivBase64: string;
  ciphertextBase64: string;
  updatedAt: number;
}

interface VaultDbSchema extends DBSchema {
  meta: {
    key: string;
    value: VaultMetaRecord;
  };
  secrets: {
    key: string;
    value: EncryptedSecretRecord;
  };
}

const DEFAULT_VAULT_DB = "rawmd-secret-vault-v1";
const VAULT_META_KEY = "vault-kdf";

export const OWASP_ARGON2ID_DEFAULTS = {
  memorySize: 19456, // 19 MiB (OWASP minimum baseline for t=2, p=1)
  iterations: 2,
  parallelism: 1,
  hashLength: 32 as const,
};

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

async function loadVaultBindings() {
  return import("../../../bindings/rawmd/internal/vault/service");
}

const defaultDesktopVaultBridge: DesktopVaultBridge = {
  setSecret: async (key, value) => (await loadVaultBindings()).SetSecret(key, value),
  getSecret: async (key) => (await loadVaultBindings()).GetSecret(key),
  deleteSecret: async (key) => (await loadVaultBindings()).DeleteSecret(key),
};

async function deriveNonExtractableAesKey(
  passphrase: string,
  kdf: Argon2idParams
): Promise<CryptoKey> {
  const { argon2id } = await import("hash-wasm");
  const salt = base64ToUint8Array(kdf.saltBase64);
  const rawKey = await argon2id({
    password: passphrase,
    salt,
    parallelism: kdf.parallelism,
    iterations: kdf.iterations,
    memorySize: kdf.memorySize,
    hashLength: kdf.hashLength,
    outputType: "binary",
  });

  try {
    const keyCopy = new Uint8Array(rawKey.byteLength);
    keyCopy.set(rawKey);
    return await crypto.subtle.importKey(
      "raw",
      keyCopy,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
  } finally {
    // Wipe derived raw key material from JS heap immediately after importing into CryptoKey.
    rawKey.fill(0);
  }
}

async function encryptWithAad(
  key: CryptoKey,
  mountId: string,
  plainJson: string
): Promise<{ ivBase64: string; ciphertextBase64: string }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = textEncoder.encode(mountId);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: aad },
    key,
    textEncoder.encode(plainJson)
  );
  return {
    ivBase64: uint8ArrayToBase64(iv),
    ciphertextBase64: uint8ArrayToBase64(new Uint8Array(cipherBuf)),
  };
}

async function decryptWithAad(
  key: CryptoKey,
  record: EncryptedSecretRecord
): Promise<string> {
  const iv = base64ToUint8Array(record.ivBase64);
  const ivCopy = new Uint8Array(iv.byteLength);
  ivCopy.set(iv);

  const ciphertext = base64ToUint8Array(record.ciphertextBase64);
  const cipherCopy = new Uint8Array(ciphertext.byteLength);
  cipherCopy.set(ciphertext);

  const aad = textEncoder.encode(record.mountId);
  const plainBuf = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: ivCopy, additionalData: aad },
    key,
    cipherCopy
  );
  return textDecoder.decode(plainBuf);
}

/**
 * Runtime-aware credential vault:
 * - Desktop (Wails v3): stores secrets in the OS native credential manager via Go go-keyring.
 * - Web (Cloudflare Pages): session-only (RAM) or Argon2id (OWASP 19 MiB / t=2 / p=1)
 *   + non-extractable AES-256-GCM CryptoKey + mountId AAD stored in IndexedDB.
 */
export class CredentialVault {
  private readonly runtime: RuntimeKind;
  private readonly desktopBridge: DesktopVaultBridge;
  private readonly dbName: string;
  private readonly memoryCache = new Map<string, MountSecret>();
  private vaultKey: CryptoKey | null = null;
  private dbPromise: Promise<IDBPDatabase<VaultDbSchema> | null> | null = null;

  constructor(options?: {
    runtime?: RuntimeKind;
    desktopBridge?: DesktopVaultBridge;
    dbName?: string;
  }) {
    this.runtime = options?.runtime ?? getRuntimeKind();
    this.desktopBridge = options?.desktopBridge ?? defaultDesktopVaultBridge;
    this.dbName = options?.dbName ?? DEFAULT_VAULT_DB;
  }

  private async getDb(): Promise<IDBPDatabase<VaultDbSchema> | null> {
    if (typeof indexedDB === "undefined") {
      return null;
    }
    if (!this.dbPromise) {
      this.dbPromise = openDB<VaultDbSchema>(this.dbName, 1, {
        upgrade(db) {
          db.createObjectStore("meta", { keyPath: "id" });
          db.createObjectStore("secrets", { keyPath: "mountId" });
        },
      }).catch(() => null);
    }
    return this.dbPromise;
  }

  isUnlocked(): boolean {
    return this.runtime === "desktop" || this.vaultKey !== null;
  }

  async hasEncryptedSecrets(): Promise<boolean> {
    if (this.runtime === "desktop") return false;
    const db = await this.getDb();
    if (!db) return false;
    return (await db.count("secrets")) > 0;
  }

  async getEncryptedMountIds(): Promise<Set<string>> {
    if (this.runtime === "desktop") return new Set();
    const db = await this.getDb();
    if (!db) return new Set();
    const keys = await db.getAllKeys("secrets");
    return new Set(keys.map(String));
  }

  async setSecret(
    mountId: string,
    secret: MountSecret,
    options?: { persistence?: WebSecretPersistence; passphrase?: string }
  ): Promise<void> {
    if (this.runtime === "desktop") {
      this.memoryCache.set(mountId, secret);
      await this.desktopBridge.setSecret(mountId, JSON.stringify(secret));
      return;
    }

    const mode = options?.persistence ?? "session";
    if (mode !== "encrypted") {
      this.memoryCache.set(mountId, secret);
      return;
    }

    const db = await this.getDb();
    if (!db) {
      throw new Error("IndexedDB is unavailable for encrypted vault storage.");
    }

    let key = this.vaultKey;
    if (!key) {
      const passphrase = options?.passphrase;
      if (!passphrase) {
        throw new Error(
          "A passphrase is required to save credentials to the encrypted browser vault."
        );
      }

      let meta = await db.get("meta", VAULT_META_KEY);
      if (!meta) {
        const salt = crypto.getRandomValues(new Uint8Array(16));
        meta = {
          id: VAULT_META_KEY,
          kdf: {
            algorithm: "argon2id",
            ...OWASP_ARGON2ID_DEFAULTS,
            saltBase64: uint8ArrayToBase64(salt),
          },
          createdAt: Date.now(),
        };
        await db.put("meta", meta);
      }

      key = await deriveNonExtractableAesKey(passphrase, meta.kdf);

      // If secrets already exist in this vault, verify the passphrase matches them.
      const existingRecords = await db.getAll("secrets");
      for (const rec of existingRecords) {
        if (rec.mountId !== mountId) {
          try {
            await decryptWithAad(key, rec);
          } catch {
            throw new Error(
              "Incorrect passphrase for your existing browser vault."
            );
          }
          break;
        }
      }

      this.vaultKey = key;
    }

    const encrypted = await encryptWithAad(key, mountId, JSON.stringify(secret));
    await db.put("secrets", {
      mountId,
      ...encrypted,
      updatedAt: Date.now(),
    });
    this.memoryCache.set(mountId, secret);
  }

  async getSecret<T extends MountSecret = MountSecret>(
    mountId: string
  ): Promise<T | null> {
    const cached = this.memoryCache.get(mountId);
    if (cached) {
      return cached as T;
    }

    if (this.runtime === "desktop") {
      const raw = await this.desktopBridge.getSecret(mountId);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as T;
      this.memoryCache.set(mountId, parsed);
      return parsed;
    }

    if (!this.vaultKey) {
      return null;
    }

    const db = await this.getDb();
    if (!db) return null;
    const record = await db.get("secrets", mountId);
    if (!record) return null;

    const plain = await decryptWithAad(this.vaultKey, record);
    const parsed = JSON.parse(plain) as T;
    this.memoryCache.set(mountId, parsed);
    return parsed;
  }

  async unlockWithPassphrase(passphrase: string): Promise<number> {
    const db = await this.getDb();
    if (!db) {
      return 0;
    }

    const meta = await db.get("meta", VAULT_META_KEY);
    if (!meta) {
      return 0;
    }

    const derivedKey = await deriveNonExtractableAesKey(passphrase, meta.kdf);
    const all = await db.getAll("secrets");
    const decryptedEntries: Array<[string, MountSecret]> = [];

    for (const record of all) {
      const plain = await decryptWithAad(derivedKey, record);
      decryptedEntries.push([record.mountId, JSON.parse(plain) as MountSecret]);
    }

    this.vaultKey = derivedKey;
    for (const [id, secret] of decryptedEntries) {
      this.memoryCache.set(id, secret);
    }
    return decryptedEntries.length;
  }

  lock(): void {
    this.vaultKey = null;
    this.memoryCache.clear();
  }

  async resetVault(): Promise<void> {
    this.vaultKey = null;
    this.memoryCache.clear();
    if (this.runtime === "desktop") {
      return;
    }
    const db = await this.getDb();
    if (!db) return;
    await db.clear("secrets");
    await db.clear("meta");
  }

  async deleteSecret(mountId: string): Promise<void> {
    this.memoryCache.delete(mountId);
    if (this.runtime === "desktop") {
      await this.desktopBridge.deleteSecret(mountId);
      return;
    }
    const db = await this.getDb();
    if (db) {
      await db.delete("secrets", mountId);
    }
  }

  async close(): Promise<void> {
    if (this.dbPromise) {
      const db = await this.dbPromise;
      db?.close();
      this.dbPromise = null;
    }
  }
}

export const sharedCredentialVault = new CredentialVault();
