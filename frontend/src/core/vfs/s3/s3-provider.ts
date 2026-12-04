import type { AwsClient } from "aws4fetch";
import {
  sharedCredentialVault,
  type CredentialVault,
  type S3Credentials,
} from "@/core/security/credential-vault";
import {
  createFetchForTransport,
  getDefaultHttpTransport,
  HttpTransportError,
  type HttpTransport,
} from "@/core/vfs/http-adapter";
import {
  basename,
  guessMimeType,
  normalizePath,
} from "@/core/vfs/path-utils";
import {
  VfsError,
  type ConnectionTestResult,
  type DirectoryProvider,
  type FileEntry,
  type ProviderCapabilities,
  type ReadBytesResult,
  type ReadTextResult,
  type S3MountConfig,
  type WriteResult,
} from "@/core/vfs/types";

const FOLDER_MARKER = ".keep";
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function encodeS3Key(key: string): string {
  return key
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function cleanETag(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  return raw.replace(/^W\//i, "").replace(/^"+|"+$/g, "");
}

/**
 * S3-compatible object storage provider (AWS S3, Cloudflare R2, Backblaze B2, MinIO, Wasabi, Spaces).
 * Signs requests with `aws4fetch` over our unified HttpTransport (browser fetch on Web; Go net/http on Desktop).
 */
export class S3Provider implements DirectoryProvider {
  readonly id: string;
  readonly kind = "s3" as const;
  readonly label: string;
  readonly capabilities: ProviderCapabilities = {
    watchable: false,
    offlineCapable: false,
    supportsAtomicRename: false,
    supportsETag: true,
    requiresCORS: true,
  };

  private readonly config: S3MountConfig;
  private readonly vault: CredentialVault;
  private readonly transportFetch: typeof fetch;
  private readonly directCreds?: S3Credentials;

  constructor(
    config: S3MountConfig,
    options?: {
      vault?: CredentialVault;
      transport?: HttpTransport;
      credentials?: S3Credentials;
    }
  ) {
    this.id = config.id;
    this.label = config.label;
    this.config = {
      ...config,
      endpoint: config.endpoint.replace(/\/+$/, ""),
      prefix: config.prefix.replace(/^\/+|\/+$/g, ""),
      region: config.region.trim() || "auto",
    };
    this.vault = options?.vault ?? sharedCredentialVault;
    this.transportFetch = createFetchForTransport(
      options?.transport ?? getDefaultHttpTransport()
    );
    this.directCreds = options?.credentials;
  }

  private async getClient(): Promise<AwsClient> {
    const creds =
      this.directCreds ?? (await this.vault.getSecret<S3Credentials>(this.id));
    if (!creds || !creds.accessKeyId || !creds.secretAccessKey) {
      throw new VfsError(
        "FORBIDDEN",
        `Missing credentials for S3 mount "${this.label}". Unlock the credential vault or re-enter your S3 keys.`
      );
    }
    const { AwsClient } = await import("aws4fetch");
    return new AwsClient({
      accessKeyId: creds.accessKeyId,
      secretAccessKey: creds.secretAccessKey,
      sessionToken: creds.sessionToken,
      region: this.config.region,
      service: "s3",
    });
  }

  private async signedFetch(url: string, init?: RequestInit): Promise<Response> {
    const client = await this.getClient();
    const signed = await client.sign(url, init);
    try {
      return await this.transportFetch(signed);
    } catch (err) {
      if (err instanceof HttpTransportError) {
        throw new VfsError("NETWORK", err.message);
      }
      throw err;
    }
  }

  private bucketBaseUrl(): string {
    const forcePathStyle = this.config.forcePathStyle ?? true;
    if (forcePathStyle) {
      return `${this.config.endpoint}/${encodeURIComponent(this.config.bucket)}`;
    }
    const parsed = new URL(this.config.endpoint);
    return `${parsed.protocol}//${this.config.bucket}.${parsed.host}${parsed.pathname.replace(/\/+$/, "")}`;
  }

  private virtualToKey(virtualPath: string): string {
    const norm = normalizePath(virtualPath).replace(/^\/+/, "");
    if (!this.config.prefix) {
      return norm;
    }
    return norm ? `${this.config.prefix}/${norm}` : this.config.prefix;
  }

  private keyToVirtual(key: string): string {
    let rel = key;
    if (this.config.prefix) {
      const p = `${this.config.prefix}/`;
      if (rel.startsWith(p)) {
        rel = rel.slice(p.length);
      }
    }
    rel = rel.replace(/^\/+|\/+$/g, "");
    return rel ? `/${rel}` : "/";
  }

  private objectUrl(key: string): string {
    return `${this.bucketBaseUrl()}/${encodeS3Key(key)}`;
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      const prefix = this.config.prefix ? `${this.config.prefix}/` : "";
      const url = `${this.bucketBaseUrl()}?list-type=2&max-keys=1${
        prefix ? `&prefix=${encodeURIComponent(prefix)}` : ""
      }`;
      const resp = await this.signedFetch(url, { method: "GET" });
      if (resp.ok) {
        return {
          ok: true,
          message: `Connected to S3 bucket "${this.config.bucket}"`,
        };
      }
      if (resp.status === 401 || resp.status === 403) {
        return {
          ok: false,
          message: `Authentication failed (HTTP ${resp.status}). Verify Access Key, Secret Key, Region, and bucket permissions.`,
        };
      }
      if (resp.status === 404) {
        return {
          ok: false,
          message: `Bucket "${this.config.bucket}" not found at ${this.config.endpoint} (HTTP 404).`,
        };
      }
      return {
        ok: false,
        message: `S3 endpoint returned HTTP ${resp.status} ${resp.statusText}.`,
      };
    } catch (err) {
      const corsIssue =
        err instanceof HttpTransportError
          ? err.corsLikely
          : err instanceof VfsError && /cors/i.test(err.message);
      return {
        ok: false,
        message: err instanceof Error ? err.message : "Failed to connect to S3 endpoint",
        corsIssue,
      };
    }
  }

  async list(dirPath: string): Promise<FileEntry[]> {
    const norm = normalizePath(dirPath);
    const keyBase = this.virtualToKey(norm);
    const prefix = keyBase ? `${keyBase}/` : "";

    const url = `${this.bucketBaseUrl()}?list-type=2&delimiter=${encodeURIComponent("/")}${
      prefix ? `&prefix=${encodeURIComponent(prefix)}` : ""
    }`;

    const resp = await this.signedFetch(url, { method: "GET" });
    if (!resp.ok) {
      throw this.httpStatusToVfsError(resp.status, `Failed to list ${norm}`);
    }

    const xml = await resp.text();
    const { getXmlProp, parseXml, toXmlArray, xmlText } = await import(
      "@/core/vfs/xml-utils"
    );
    const doc = parseXml(xml);
    const listResult = getXmlProp(doc, "ListBucketResult") ?? doc;
    const entries: FileEntry[] = [];
    const seen = new Set<string>();

    // Subdirectories from <CommonPrefixes><Prefix>
    for (const block of toXmlArray(getXmlProp(listResult, "CommonPrefixes"))) {
      const subPrefix = xmlText(getXmlProp(block, "Prefix"));
      if (!subPrefix) continue;
      const vPath = this.keyToVirtual(subPrefix);
      if (vPath === "/" || vPath === norm || seen.has(vPath)) continue;
      seen.add(vPath);
      entries.push({
        path: vPath,
        name: basename(vPath),
        kind: "directory",
        size: 0,
        mtime: 0,
      });
    }

    // Files from <Contents>
    for (const block of toXmlArray(getXmlProp(listResult, "Contents"))) {
      const key = xmlText(getXmlProp(block, "Key"));
      if (!key || key === prefix || key.endsWith("/")) continue;
      const vPath = this.keyToVirtual(key);
      const name = basename(vPath);
      if (name === FOLDER_MARKER || seen.has(vPath)) continue;
      seen.add(vPath);

      const sizeStr = xmlText(getXmlProp(block, "Size"));
      const lastModStr = xmlText(getXmlProp(block, "LastModified"));
      const etag = cleanETag(xmlText(getXmlProp(block, "ETag")));

      entries.push({
        path: vPath,
        name,
        kind: "file",
        size: sizeStr ? Number(sizeStr) : 0,
        mtime: lastModStr ? Date.parse(lastModStr) || 0 : 0,
        version: etag,
        mimeType: guessMimeType(name),
      });
    }

    return entries.sort((a, b) => {
      if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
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
        mtime: 0,
      };
    }

    const key = this.virtualToKey(norm);
    const resp = await this.signedFetch(this.objectUrl(key), { method: "HEAD" });
    if (resp.ok) {
      const size = Number(resp.headers.get("content-length") ?? "0") || 0;
      const lastMod = resp.headers.get("last-modified");
      return {
        path: norm,
        name: basename(norm),
        kind: "file",
        size,
        mtime: lastMod ? Date.parse(lastMod) || 0 : 0,
        version: cleanETag(resp.headers.get("etag")),
        mimeType: resp.headers.get("content-type") || guessMimeType(norm),
      };
    }

    if (resp.status !== 404) {
      throw this.httpStatusToVfsError(resp.status, `Failed to stat ${norm}`);
    }

    // Check if it exists as a virtual directory prefix.
    const prefixUrl = `${this.bucketBaseUrl()}?list-type=2&max-keys=1&prefix=${encodeURIComponent(
      `${key}/`
    )}`;
    const listResp = await this.signedFetch(prefixUrl, { method: "GET" });
    if (listResp.ok) {
      const xml = await listResp.text();
      const { getXmlProp, parseXml, toXmlArray } = await import(
        "@/core/vfs/xml-utils"
      );
      const doc = parseXml(xml);
      const listResult = getXmlProp(doc, "ListBucketResult") ?? doc;
      if (toXmlArray(getXmlProp(listResult, "Contents")).length > 0) {
        return {
          path: norm,
          name: basename(norm),
          kind: "directory",
          size: 0,
          mtime: 0,
        };
      }
    }

    return null;
  }

  async read(filePath: string): Promise<ReadTextResult> {
    const bytes = await this.readBytes(filePath);
    return {
      content: textDecoder.decode(bytes.data),
      version: bytes.version,
      mtime: bytes.mtime,
    };
  }

  async write(
    filePath: string,
    content: string,
    expectedVersion?: string
  ): Promise<WriteResult> {
    return this.writeBytes(
      filePath,
      textEncoder.encode(content),
      guessMimeType(filePath),
      expectedVersion
    );
  }

  async readBytes(filePath: string): Promise<ReadBytesResult> {
    const norm = normalizePath(filePath);
    if (norm === "/") {
      throw new VfsError("INVALID_PATH", "Cannot read mount root as file.");
    }
    const key = this.virtualToKey(norm);
    const resp = await this.signedFetch(this.objectUrl(key), { method: "GET" });
    if (!resp.ok) {
      throw this.httpStatusToVfsError(resp.status, `Failed to read ${norm}`);
    }

    const buf = new Uint8Array(await resp.arrayBuffer());
    const lastMod = resp.headers.get("last-modified");
    return {
      data: buf,
      mimeType: resp.headers.get("content-type") || guessMimeType(norm),
      version: cleanETag(resp.headers.get("etag")),
      mtime: lastMod ? Date.parse(lastMod) || Date.now() : Date.now(),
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
      throw new VfsError("INVALID_PATH", "Cannot write to mount root.");
    }
    const key = this.virtualToKey(norm);

    // Pre-write ETag check for broad compatibility across AWS S3, R2, B2, and MinIO.
    if (expectedVersion) {
      const headResp = await this.signedFetch(this.objectUrl(key), { method: "HEAD" });
      if (headResp.ok) {
        const currentETag = cleanETag(headResp.headers.get("etag"));
        if (currentETag && currentETag !== cleanETag(expectedVersion)) {
          throw new VfsError(
            "CONFLICT",
            `ETag mismatch on ${norm} (expected ${expectedVersion}, remote ${currentETag})`
          );
        }
      }
    }

    const copy = new Uint8Array(data.byteLength);
    copy.set(data);

    const resp = await this.signedFetch(this.objectUrl(key), {
      method: "PUT",
      headers: {
        "Content-Type": mimeType || guessMimeType(norm),
      },
      body: copy,
    });

    if (resp.status === 412) {
      throw new VfsError("CONFLICT", `Remote file ${norm} changed before write.`);
    }
    if (!resp.ok) {
      throw this.httpStatusToVfsError(resp.status, `Failed to write ${norm}`);
    }

    return {
      version: cleanETag(resp.headers.get("etag")),
      mtime: Date.now(),
    };
  }

  async mkdir(dirPath: string): Promise<void> {
    const norm = normalizePath(dirPath);
    if (norm === "/") return;
    const markerKey = `${this.virtualToKey(norm)}/${FOLDER_MARKER}`;
    const resp = await this.signedFetch(this.objectUrl(markerKey), {
      method: "PUT",
      headers: { "Content-Type": "text/plain" },
      body: new Uint8Array(0),
    });
    if (!resp.ok) {
      throw this.httpStatusToVfsError(resp.status, `Failed to create folder ${norm}`);
    }
  }

  async delete(targetPath: string, recursive = false): Promise<void> {
    const norm = normalizePath(targetPath);
    if (norm === "/") {
      throw new VfsError("FORBIDDEN", "Cannot delete mount root.");
    }

    const key = this.virtualToKey(norm);
    const childKeys = await this.listAllKeysWithPrefix(`${key}/`);

    if (childKeys.length > 0) {
      const realChildren = childKeys.filter((k) => !k.endsWith(`/${FOLDER_MARKER}`));
      if (!recursive && realChildren.length > 0) {
        throw new VfsError("CONFLICT", `Directory is not empty: ${norm}`);
      }
      for (const childKey of childKeys) {
        const delResp = await this.signedFetch(this.objectUrl(childKey), {
          method: "DELETE",
        });
        if (!delResp.ok && delResp.status !== 404) {
          throw this.httpStatusToVfsError(delResp.status, `Failed to delete ${childKey}`);
        }
      }
      return;
    }

    const resp = await this.signedFetch(this.objectUrl(key), { method: "DELETE" });
    if (!resp.ok && resp.status !== 404) {
      throw this.httpStatusToVfsError(resp.status, `Failed to delete ${norm}`);
    }
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const srcNorm = normalizePath(oldPath);
    const dstNorm = normalizePath(newPath);
    if (srcNorm === "/" || dstNorm === "/") {
      throw new VfsError("FORBIDDEN", "Cannot rename mount root.");
    }
    if (srcNorm === dstNorm) return;

    const srcKey = this.virtualToKey(srcNorm);
    const dstKey = this.virtualToKey(dstNorm);

    // Check if renaming a directory prefix.
    const childKeys = await this.listAllKeysWithPrefix(`${srcKey}/`);
    if (childKeys.length > 0) {
      for (const oldChild of childKeys) {
        const suffix = oldChild.slice(srcKey.length);
        const newChild = `${dstKey}${suffix}`;
        await this.copyAndDeleteKey(oldChild, newChild);
      }
      return;
    }

    await this.copyAndDeleteKey(srcKey, dstKey);
  }

  private async copyAndDeleteKey(srcKey: string, dstKey: string): Promise<void> {
    const copySource = `/${encodeURIComponent(this.config.bucket)}/${encodeS3Key(srcKey)}`;
    const copyResp = await this.signedFetch(this.objectUrl(dstKey), {
      method: "PUT",
      headers: {
        "x-amz-copy-source": copySource,
      },
    });
    if (!copyResp.ok) {
      throw this.httpStatusToVfsError(copyResp.status, `Failed to copy ${srcKey} to ${dstKey}`);
    }
    const delResp = await this.signedFetch(this.objectUrl(srcKey), {
      method: "DELETE",
    });
    if (!delResp.ok && delResp.status !== 404) {
      throw this.httpStatusToVfsError(delResp.status, `Failed to delete ${srcKey} after copy`);
    }
  }

  private async listAllKeysWithPrefix(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | null = null;

    do {
      const url = `${this.bucketBaseUrl()}?list-type=2&prefix=${encodeURIComponent(prefix)}${
        token ? `&continuation-token=${encodeURIComponent(token)}` : ""
      }`;
      const resp = await this.signedFetch(url, { method: "GET" });
      if (!resp.ok) {
        throw this.httpStatusToVfsError(resp.status, `Failed to list prefix ${prefix}`);
      }
      const xml = await resp.text();
      const { getXmlProp, parseXml, toXmlArray, xmlText } = await import(
        "@/core/vfs/xml-utils"
      );
      const doc = parseXml(xml);
      const listResult = getXmlProp(doc, "ListBucketResult") ?? doc;
      for (const block of toXmlArray(getXmlProp(listResult, "Contents"))) {
        const k = xmlText(getXmlProp(block, "Key"));
        if (k) keys.push(k);
      }
      const truncated = xmlText(getXmlProp(listResult, "IsTruncated")) === "true";
      token = truncated ? xmlText(getXmlProp(listResult, "NextContinuationToken")) : null;
    } while (token);

    return keys;
  }

  private httpStatusToVfsError(status: number, fallbackMsg: string): VfsError {
    if (status === 404) return new VfsError("NOT_FOUND", fallbackMsg);
    if (status === 401 || status === 403) {
      return new VfsError("FORBIDDEN", `${fallbackMsg} (HTTP ${status})`);
    }
    if (status === 412) return new VfsError("CONFLICT", fallbackMsg);
    return new VfsError("NETWORK", `${fallbackMsg} (HTTP ${status})`);
  }
}
