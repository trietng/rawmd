import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import {
  CredentialVault,
  type DesktopVaultBridge,
  type S3Credentials,
} from "@/core/security/credential-vault";
import type { HttpRequest, HttpResponse, HttpTransport } from "@/core/vfs/http-adapter";
import { S3Provider } from "@/core/vfs/s3/s3-provider";
import { WebDavProvider } from "@/core/vfs/webdav/webdav-provider";

const enc = new TextEncoder();
const dec = new TextDecoder();

function createMockS3Transport(): {
  transport: HttpTransport;
  sawSigV4: () => boolean;
} {
  const objects = new Map<
    string,
    { bytes: Uint8Array; contentType: string; etag: string; mtime: string }
  >();
  let etagCounter = 1;
  let signedSeen = false;

  const transport: HttpTransport = {
    async send(req: HttpRequest): Promise<HttpResponse> {
      const auth =
        req.headers?.["authorization"] ?? req.headers?.["Authorization"] ?? "";
      if (auth.startsWith("AWS4-HMAC-SHA256")) {
        signedSeen = true;
      }

      const url = new URL(req.url);
      const pathParts = url.pathname.replace(/^\/+/, "").split("/");
      // Path-style: /<bucket>/<key...>
      const key = pathParts
        .slice(1)
        .map((s) => decodeURIComponent(s))
        .join("/");

      if (req.method === "GET" && url.searchParams.get("list-type") === "2") {
        const prefix = url.searchParams.get("prefix") ?? "";
        const delimiter = url.searchParams.get("delimiter") ?? "";

        const contentsXml: string[] = [];
        const prefixes = new Set<string>();

        for (const [k, obj] of objects.entries()) {
          if (!k.startsWith(prefix)) continue;
          const rest = k.slice(prefix.length);
          if (delimiter && rest.includes(delimiter)) {
            const sub = `${prefix}${rest.slice(0, rest.indexOf(delimiter) + 1)}`;
            prefixes.add(sub);
          } else {
            contentsXml.push(
              `<Contents><Key>${k}</Key><Size>${obj.bytes.byteLength}</Size><LastModified>${obj.mtime}</LastModified><ETag>"${obj.etag}"</ETag></Contents>`
            );
          }
        }

        const commonPrefixesXml = Array.from(prefixes)
          .map((p) => `<CommonPrefixes><Prefix>${p}</Prefix></CommonPrefixes>`)
          .join("");

        const xml = `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>false</IsTruncated>${contentsXml.join("")}${commonPrefixesXml}</ListBucketResult>`;
        return {
          status: 200,
          statusText: "OK",
          headers: { "content-type": "application/xml" },
          body: enc.encode(xml),
        };
      }

      if (req.method === "HEAD") {
        const obj = objects.get(key);
        if (!obj) {
          return { status: 404, statusText: "Not Found", headers: {}, body: new Uint8Array(0) };
        }
        return {
          status: 200,
          statusText: "OK",
          headers: {
            etag: `"${obj.etag}"`,
            "content-type": obj.contentType,
            "content-length": String(obj.bytes.byteLength),
            "last-modified": obj.mtime,
          },
          body: new Uint8Array(0),
        };
      }

      if (req.method === "GET") {
        const obj = objects.get(key);
        if (!obj) {
          return { status: 404, statusText: "Not Found", headers: {}, body: new Uint8Array(0) };
        }
        return {
          status: 200,
          statusText: "OK",
          headers: {
            etag: `"${obj.etag}"`,
            "content-type": obj.contentType,
            "last-modified": obj.mtime,
          },
          body: obj.bytes,
        };
      }

      if (req.method === "PUT") {
        const copySrc =
          req.headers?.["x-amz-copy-source"] ?? req.headers?.["X-Amz-Copy-Source"];
        if (copySrc) {
          const srcParts = copySrc.replace(/^\/+/, "").split("/");
          const srcKey = srcParts
            .slice(1)
            .map((s) => decodeURIComponent(s))
            .join("/");
          const srcObj = objects.get(srcKey);
          if (!srcObj) {
            return { status: 404, statusText: "Not Found", headers: {}, body: new Uint8Array(0) };
          }
          const nextEtag = `etag-${etagCounter++}`;
          objects.set(key, {
            ...srcObj,
            etag: nextEtag,
            mtime: new Date().toUTCString(),
          });
          return {
            status: 200,
            statusText: "OK",
            headers: { etag: `"${nextEtag}"` },
            body: enc.encode("<CopyObjectResult/>"),
          };
        }

        const bytes =
          typeof req.body === "string"
            ? enc.encode(req.body)
            : req.body ?? new Uint8Array(0);
        const nextEtag = `etag-${etagCounter++}`;
        objects.set(key, {
          bytes: new Uint8Array(bytes),
          contentType:
            req.headers?.["content-type"] ??
            req.headers?.["Content-Type"] ??
            "application/octet-stream",
          etag: nextEtag,
          mtime: new Date().toUTCString(),
        });
        return {
          status: 200,
          statusText: "OK",
          headers: { etag: `"${nextEtag}"` },
          body: new Uint8Array(0),
        };
      }

      if (req.method === "DELETE") {
        objects.delete(key);
        return { status: 204, statusText: "No Content", headers: {}, body: new Uint8Array(0) };
      }

      return { status: 405, statusText: "Method Not Allowed", headers: {}, body: new Uint8Array(0) };
    },
  };

  return { transport, sawSigV4: () => signedSeen };
}

function createMockWebDavTransport(): {
  transport: HttpTransport;
  sawBasicAuth: () => boolean;
} {
  const dirs = new Set<string>(["/dav"]);
  const files = new Map<
    string,
    { bytes: Uint8Array; contentType: string; etag: string; mtime: string }
  >();
  let etagCounter = 1;
  let sawAuth = false;

  const normPathname = (rawUrl: string) =>
    decodeURIComponent(new URL(rawUrl).pathname).replace(/\/+$/, "") || "/";

  const getHeader = (
    headers: Record<string, string> | undefined,
    name: string
  ): string | undefined => {
    if (!headers) return undefined;
    const lower = name.toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === lower) return v;
    }
    return undefined;
  };

  const transport: HttpTransport = {
    async send(req: HttpRequest): Promise<HttpResponse> {
      const auth = getHeader(req.headers, "authorization") ?? "";
      if (auth.startsWith("Basic ")) {
        sawAuth = true;
      }

      const p = normPathname(req.url);

      if (req.method === "PROPFIND") {
        const depth = getHeader(req.headers, "depth") ?? "0";
        if (!dirs.has(p) && !files.has(p)) {
          return { status: 404, statusText: "Not Found", headers: {}, body: new Uint8Array(0) };
        }
        const responses: string[] = [];
        const addDir = (d: string) => {
          responses.push(
            `<D:response><D:href>${encodeURI(d)}/</D:href><D:propstat><D:prop><D:resourcetype><D:collection/></D:resourcetype><D:getlastmodified>${new Date().toUTCString()}</D:getlastmodified></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
          );
        };
        const addFile = (fPath: string, f: { bytes: Uint8Array; contentType: string; etag: string; mtime: string }) => {
          responses.push(
            `<D:response><D:href>${encodeURI(fPath)}</D:href><D:propstat><D:prop><D:resourcetype/><D:getcontentlength>${f.bytes.byteLength}</D:getcontentlength><D:getlastmodified>${f.mtime}</D:getlastmodified><D:getetag>"${f.etag}"</D:getetag><D:getcontenttype>${f.contentType}</D:getcontenttype></D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`
          );
        };

        if (dirs.has(p)) {
          addDir(p);
          if (depth === "1") {
            const prefix = `${p}/`;
            for (const d of dirs) {
              if (d.startsWith(prefix) && !d.slice(prefix.length).includes("/")) {
                addDir(d);
              }
            }
            for (const [fPath, f] of files.entries()) {
              if (fPath.startsWith(prefix) && !fPath.slice(prefix.length).includes("/")) {
                addFile(fPath, f);
              }
            }
          }
        } else {
          addFile(p, files.get(p)!);
        }

        const xml = `<?xml version="1.0" encoding="utf-8"?><D:multistatus xmlns:D="DAV:">${responses.join("")}</D:multistatus>`;
        return {
          status: 207,
          statusText: "Multi-Status",
          headers: { "content-type": "application/xml" },
          body: enc.encode(xml),
        };
      }

      if (req.method === "MKCOL") {
        if (dirs.has(p)) {
          return { status: 405, statusText: "Already Exists", headers: {}, body: new Uint8Array(0) };
        }
        dirs.add(p);
        return { status: 201, statusText: "Created", headers: {}, body: new Uint8Array(0) };
      }

      if (req.method === "PUT") {
        const existing = files.get(p);
        const ifMatch = getHeader(req.headers, "if-match");
        if (ifMatch && existing && ifMatch.replace(/"/g, "") !== existing.etag) {
          return {
            status: 412,
            statusText: "Precondition Failed",
            headers: {},
            body: new Uint8Array(0),
          };
        }
        const bytes =
          typeof req.body === "string"
            ? enc.encode(req.body)
            : req.body ?? new Uint8Array(0);
        const nextEtag = `dav-etag-${etagCounter++}`;
        files.set(p, {
          bytes: new Uint8Array(bytes),
          contentType: getHeader(req.headers, "content-type") ?? "application/octet-stream",
          etag: nextEtag,
          mtime: new Date().toUTCString(),
        });
        return {
          status: 201,
          statusText: "Created",
          headers: { etag: `"${nextEtag}"` },
          body: new Uint8Array(0),
        };
      }

      if (req.method === "GET") {
        const f = files.get(p);
        if (!f) {
          return { status: 404, statusText: "Not Found", headers: {}, body: new Uint8Array(0) };
        }
        return {
          status: 200,
          statusText: "OK",
          headers: {
            etag: `"${f.etag}"`,
            "content-type": f.contentType,
            "last-modified": f.mtime,
          },
          body: f.bytes,
        };
      }

      if (req.method === "MOVE") {
        const dst = normPathname(getHeader(req.headers, "destination") ?? "");
        const f = files.get(p);
        if (f) {
          files.delete(p);
          files.set(dst, f);
          return { status: 201, statusText: "Created", headers: {}, body: new Uint8Array(0) };
        }
        return { status: 404, statusText: "Not Found", headers: {}, body: new Uint8Array(0) };
      }

      if (req.method === "DELETE") {
        files.delete(p);
        dirs.delete(p);
        return { status: 204, statusText: "No Content", headers: {}, body: new Uint8Array(0) };
      }

      return { status: 405, statusText: "Method Not Allowed", headers: {}, body: new Uint8Array(0) };
    },
  };

  return { transport, sawBasicAuth: () => sawAuth };
}

describe("S3Provider (SigV4 + XML + ETag conflict)", () => {
  it("supports testConnection, mkdir, text/binary CRUD, ETag conflict, rename, and delete", async () => {
    const { transport, sawSigV4 } = createMockS3Transport();
    const provider = new S3Provider(
      {
        id: "s3-1",
        kind: "s3",
        label: "R2 Novels",
        endpoint: "https://acct.r2.cloudflarestorage.com",
        region: "auto",
        bucket: "novels",
        prefix: "book1",
        forcePathStyle: true,
        assetsDir: "/assets",
      },
      {
        transport,
        credentials: {
          accessKeyId: "AKIA_TEST",
          secretAccessKey: "SECRET_TEST",
        },
      }
    );

    const conn = await provider.testConnection();
    expect(conn.ok).toBe(true);
    expect(sawSigV4()).toBe(true);

    await provider.mkdir("/chapters");
    const w = await provider.write("/chapters/ch1.rr.html", "<p>Hello R2</p>");
    expect(w.version).toBeTruthy();

    const r = await provider.read("/chapters/ch1.rr.html");
    expect(r.content).toBe("<p>Hello R2</p>");

    // Stale ETag raises CONFLICT.
    await expect(
      provider.write("/chapters/ch1.rr.html", "Stale", "wrong-etag")
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Binary image round-trip.
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9]);
    await provider.writeBytes("/assets/sigil.png", png, "image/png");
    const loadedPng = await provider.readBytes("/assets/sigil.png");
    expect(Array.from(loadedPng.data)).toEqual(Array.from(png));

    // Rename & list root.
    await provider.rename("/chapters/ch1.rr.html", "/chapters/ch1-final.rr.html");
    const rootList = await provider.list("/");
    expect(rootList.map((e) => `${e.kind}:${e.name}`)).toEqual([
      "directory:assets",
      "directory:chapters",
    ]);

    const chList = await provider.list("/chapters");
    expect(chList.map((e) => e.name)).toEqual(["ch1-final.rr.html"]);

    await provider.delete("/chapters/ch1-final.rr.html");
    expect(await provider.stat("/chapters/ch1-final.rr.html")).toBeNull();
  });
});

describe("WebDavProvider (PROPFIND + MKCOL + MOVE + 412 conflict)", () => {
  it("supports testConnection, CRUD, binary assets, Basic Auth, and HTTP 412 conflict detection", async () => {
    const { transport, sawBasicAuth } = createMockWebDavTransport();
    const provider = new WebDavProvider(
      {
        id: "dav-1",
        kind: "webdav",
        label: "Nextcloud",
        baseUrl: "https://cloud.example.com/dav",
        assetsDir: "/assets",
      },
      {
        transport,
        credentials: {
          authType: "basic",
          username: "writer",
          password: "app-password",
        },
      }
    );

    const conn = await provider.testConnection();
    expect(conn.ok).toBe(true);
    expect(sawBasicAuth()).toBe(true);

    const w = await provider.write("/arc1/ch1.md", "# Chapter 1");
    expect(w.version).toBeTruthy();

    const r = await provider.read("/arc1/ch1.md");
    expect(r.content).toBe("# Chapter 1");

    // HTTP 412 Precondition Failed maps to VfsError(CONFLICT).
    await expect(
      provider.write("/arc1/ch1.md", "Stale", "bad-etag")
    ).rejects.toMatchObject({ code: "CONFLICT" });

    // Binary image round-trip.
    const bytes = new Uint8Array([10, 20, 30, 40]);
    await provider.writeBytes("/assets/crest.png", bytes, "image/png");
    const loaded = await provider.readBytes("/assets/crest.png");
    expect(Array.from(loaded.data)).toEqual([10, 20, 30, 40]);

    // Server-side MOVE rename.
    await provider.rename("/arc1/ch1.md", "/arc1/ch1-revised.md");
    const list = await provider.list("/arc1");
    expect(list.map((e) => e.name)).toEqual(["ch1-revised.md"]);

    await provider.delete("/arc1/ch1-revised.md");
    expect(await provider.stat("/arc1/ch1-revised.md")).toBeNull();
  });
});

describe("CredentialVault (Argon2id + AES-256-GCM + AAD & Desktop OS Keychain bridge)", () => {
  it("encrypts Web secrets with Argon2id + AES-GCM, locks, rejects bad passphrases & AAD tampering, and unlocks cleanly", async () => {
    const dbName = `rawmd-vault-test-${Date.now()}`;
    const vault = new CredentialVault({ runtime: "web", dbName });

    try {
      const secret: S3Credentials = {
        accessKeyId: "AKIA_ENCRYPTED",
        secretAccessKey: "VERY_SECRET_KEY",
      };

      await vault.setSecret("m-s3", secret, {
        persistence: "encrypted",
        passphrase: "correct-horse-battery-staple",
      });
      expect(await vault.hasEncryptedSecrets()).toBe(true);

      // Lock clears non-extractable CryptoKey and in-memory cache.
      vault.lock();
      expect(vault.isUnlocked()).toBe(false);
      expect(await vault.getSecret("m-s3")).toBeNull();

      // Wrong passphrase fails AES-GCM authentication.
      await expect(
        vault.unlockWithPassphrase("wrong-passphrase")
      ).rejects.toThrow();

      // Correct passphrase derives key via Argon2id and restores secret.
      const count = await vault.unlockWithPassphrase(
        "correct-horse-battery-staple"
      );
      expect(count).toBe(1);
      const restored = await vault.getSecret<S3Credentials>("m-s3");
      expect(restored?.secretAccessKey).toBe("VERY_SECRET_KEY");

      // Verify AAD binding: swapping encrypted blob to a different mountId fails decryption.
      const { openDB } = await import("idb");
      const rawDb = await openDB(dbName, 1);
      const original = await rawDb.get("secrets", "m-s3");
      await rawDb.put("secrets", { ...original, mountId: "m-tampered" });
      rawDb.close();

      vault.lock();
      await expect(
        vault.unlockWithPassphrase("correct-horse-battery-staple")
      ).rejects.toThrow();

      await vault.deleteSecret("m-tampered");
      await vault.deleteSecret("m-s3");
      expect(await vault.hasEncryptedSecrets()).toBe(false);
    } finally {
      await vault.close();
      indexedDB.deleteDatabase(dbName);
    }
  });

  it("lists encrypted mount IDs while locked, rejects wrong passphrase on setSecret without cache pollution, and resets cleanly", async () => {
    const dbName = `rawmd-vault-ux-test-${Date.now()}`;
    const vault = new CredentialVault({ runtime: "web", dbName });

    try {
      await vault.setSecret(
        "mount-a",
        { accessKeyId: "AKIA_A", secretAccessKey: "SEC_A" },
        { persistence: "encrypted", passphrase: "master-passphrase-1" }
      );
      await vault.setSecret(
        "mount-b",
        { accessKeyId: "AKIA_B", secretAccessKey: "SEC_B" },
        { persistence: "encrypted" }
      );

      // Lock vault and verify getEncryptedMountIds still reports stored IDs.
      vault.lock();
      expect(vault.isUnlocked()).toBe(false);
      const lockedIds = await vault.getEncryptedMountIds();
      expect(Array.from(lockedIds).sort()).toEqual(["mount-a", "mount-b"]);

      // Adding mount-c while locked with wrong passphrase must fail cleanly without polluting memoryCache.
      await expect(
        vault.setSecret(
          "mount-c",
          { accessKeyId: "AKIA_C", secretAccessKey: "SEC_C" },
          { persistence: "encrypted", passphrase: "wrong-master-passphrase" }
        )
      ).rejects.toThrow(/Incorrect passphrase/i);
      expect(vault.isUnlocked()).toBe(false);
      expect(await vault.getSecret("mount-c")).toBeNull();
      expect(Array.from(await vault.getEncryptedMountIds()).sort()).toEqual([
        "mount-a",
        "mount-b",
      ]);

      // Adding mount-c with the correct existing passphrase unlocks the vault and stores mount-c.
      await vault.setSecret(
        "mount-c",
        { accessKeyId: "AKIA_C", secretAccessKey: "SEC_C" },
        { persistence: "encrypted", passphrase: "master-passphrase-1" }
      );
      expect(vault.isUnlocked()).toBe(true);
      expect(await vault.getSecret<S3Credentials>("mount-a")).toEqual({
        accessKeyId: "AKIA_A",
        secretAccessKey: "SEC_A",
      });
      expect(await vault.getSecret<S3Credentials>("mount-c")).toEqual({
        accessKeyId: "AKIA_C",
        secretAccessKey: "SEC_C",
      });

      // Reset vault clears memory, secrets, and KDF metadata so a brand-new passphrase can be used.
      await vault.resetVault();
      expect(vault.isUnlocked()).toBe(false);
      expect(await vault.hasEncryptedSecrets()).toBe(false);
      expect((await vault.getEncryptedMountIds()).size).toBe(0);
      expect(await vault.getSecret("mount-a")).toBeNull();

      await vault.setSecret(
        "mount-fresh",
        { accessKeyId: "AKIA_NEW", secretAccessKey: "SEC_NEW" },
        { persistence: "encrypted", passphrase: "brand-new-passphrase" }
      );
      vault.lock();
      expect(await vault.unlockWithPassphrase("brand-new-passphrase")).toBe(1);
      expect(await vault.getSecret<S3Credentials>("mount-fresh")).toEqual({
        accessKeyId: "AKIA_NEW",
        secretAccessKey: "SEC_NEW",
      });
    } finally {
      await vault.close();
      indexedDB.deleteDatabase(dbName);
    }
  });

  it("delegates Desktop secrets to the Go OS keychain bridge", async () => {
    const store = new Map<string, string>();
    const bridge: DesktopVaultBridge = {
      async setSecret(k, v) {
        store.set(k, v);
      },
      async getSecret(k) {
        return store.get(k) ?? "";
      },
      async deleteSecret(k) {
        store.delete(k);
      },
    };

    const vault = new CredentialVault({ runtime: "desktop", desktopBridge: bridge });
    await vault.setSecret("dav-mount", {
      authType: "bearer",
      token: "tok-999",
    });

    // Ensure secret was stored via bridge and survives cache clear.
    vault.lock();
    const got = await vault.getSecret("dav-mount");
    expect(got).toEqual({ authType: "bearer", token: "tok-999" });

    // Confirm raw payload is valid JSON inside bridge.
    expect(dec.decode(enc.encode(store.get("dav-mount") ?? ""))).toContain("tok-999");
  });
});
