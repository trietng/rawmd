import type {
  BufferLike,
  FileStat,
  ResponseDataDetailed,
  WebDAVClient,
  WebDAVClientError,
  WebDAVClientOptions,
} from "webdav";
import {
  sharedCredentialVault,
  type CredentialVault,
  type WebDavCredentials,
} from "@/core/security/credential-vault";
import {
  createFetchForTransport,
  getDefaultHttpTransport,
  HttpTransportError,
  type HttpTransport,
} from "@/core/vfs/http-adapter";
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
  type ProviderCapabilities,
  type ReadBytesResult,
  type ReadTextResult,
  type WebDavMountConfig,
  type WriteResult,
} from "@/core/vfs/types";

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

function cleanETag(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  return raw.replace(/^W\//i, "").replace(/^"+|"+$/g, "");
}

function bufferLikeToUint8Array(data: BufferLike): Uint8Array {
  if (data instanceof Uint8Array) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  return new Uint8Array(data);
}

function extractHttpStatus(err: unknown): number | null {
  if (typeof err === "object" && err !== null) {
    const candidate = err as WebDAVClientError & { cause?: WebDAVClientError };
    if (typeof candidate.status === "number") return candidate.status;
    if (candidate.response && typeof candidate.response.status === "number") {
      return candidate.response.status;
    }
    if (candidate.cause) return extractHttpStatus(candidate.cause);
  }
  return null;
}

function unwrapTransportError(err: unknown): HttpTransportError | null {
  if (err instanceof HttpTransportError) return err;
  if (typeof err === "object" && err !== null && "cause" in err) {
    return unwrapTransportError((err as { cause?: unknown }).cause);
  }
  return null;
}

function headerLookup(
  headers: Record<string, string> | undefined,
  name: string
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

/**
 * WebDAV directory provider backed by the `webdav` v5 client (Nextcloud, ownCloud,
 * Fastmail, Koofr, Synology, Apache/Nginx/Caddy).
 * Routes all HTTP traffic through our unified HttpTransport (browser fetch on Web;
 * CORS-free Go HTTPBridgeService on Desktop) and supports Basic, Digest, Bearer, and None auth.
 */
export class WebDavProvider implements DirectoryProvider {
  readonly id: string;
  readonly kind = "webdav" as const;
  readonly label: string;
  readonly capabilities: ProviderCapabilities = {
    watchable: false,
    offlineCapable: false,
    supportsAtomicRename: true,
    supportsETag: true,
    requiresCORS: true,
  };

  private readonly baseUrl: string;
  private readonly vault: CredentialVault;
  private readonly directCreds?: WebDavCredentials;
  private readonly fetchImpl: typeof fetch;

  constructor(
    config: WebDavMountConfig,
    options?: {
      vault?: CredentialVault;
      transport?: HttpTransport;
      credentials?: WebDavCredentials;
    }
  ) {
    this.id = config.id;
    this.label = config.label;
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.vault = options?.vault ?? sharedCredentialVault;
    this.directCreds = options?.credentials;
    this.fetchImpl = createFetchForTransport(
      options?.transport ?? getDefaultHttpTransport()
    );
  }

  private async getClient(): Promise<WebDAVClient> {
    const { AuthType, createClient, getPatcher } = await import("webdav");
    const fetchImpl = this.fetchImpl;
    getPatcher().patch("fetch", (input: unknown, init?: unknown) =>
      fetchImpl(input as RequestInfo | URL, init as RequestInit | undefined)
    );

    const creds =
      this.directCreds ?? (await this.vault.getSecret<WebDavCredentials>(this.id));

    const opts: WebDAVClientOptions = {};

    if (!creds || creds.authType === "none") {
      opts.authType = AuthType.None;
    } else if (creds.authType === "bearer" && creds.token) {
      opts.authType = AuthType.Token;
      opts.token = {
        access_token: creds.token,
        token_type: "Bearer",
      };
    } else if (creds.authType === "digest") {
      opts.authType = AuthType.Digest;
      opts.username = creds.username ?? "";
      opts.password = creds.password ?? "";
    } else {
      opts.authType = AuthType.Password;
      opts.username = creds.username ?? "";
      opts.password = creds.password ?? "";
    }

    return createClient(this.baseUrl, opts);
  }

  private fileStatToEntry(stat: FileStat): FileEntry {
    const vPath = normalizePath(stat.filename || "/");
    const isDir = stat.type === "directory";
    const name = vPath === "/" ? this.label : stat.basename || basename(vPath);
    return {
      path: vPath,
      name,
      kind: isDir ? "directory" : "file",
      size: isDir ? 0 : stat.size || 0,
      mtime: stat.lastmod ? Date.parse(stat.lastmod) || 0 : 0,
      version: cleanETag(stat.etag),
      mimeType: isDir ? undefined : stat.mime || guessMimeType(name),
    };
  }

  private mapError(err: unknown, fallbackMsg: string): VfsError {
    if (err instanceof VfsError) return err;
    const transportErr = unwrapTransportError(err);
    if (transportErr) {
      return new VfsError("NETWORK", transportErr.message);
    }
    const status = extractHttpStatus(err);
    if (status === 404) return new VfsError("NOT_FOUND", fallbackMsg);
    if (status === 401 || status === 403) {
      return new VfsError("FORBIDDEN", `${fallbackMsg} (HTTP ${status})`);
    }
    if (status === 412) return new VfsError("CONFLICT", fallbackMsg);
    if (status !== null) {
      return new VfsError("NETWORK", `${fallbackMsg} (HTTP ${status})`);
    }
    return new VfsError(
      "NETWORK",
      err instanceof Error ? err.message : fallbackMsg
    );
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      const client = await this.getClient();
      await client.stat("/");
      return {
        ok: true,
        message: `Connected to WebDAV server (${this.baseUrl})`,
      };
    } catch (err) {
      const status = extractHttpStatus(err);
      if (status === 401 || status === 403) {
        return {
          ok: false,
          message: `WebDAV authentication failed (HTTP ${status}). Verify username/app-password or token.`,
        };
      }
      const transportErr = unwrapTransportError(err);
      const corsIssue = transportErr
        ? transportErr.corsLikely
        : err instanceof Error && /cors|failed to fetch/i.test(err.message);
      return {
        ok: false,
        message:
          transportErr?.message ??
          (err instanceof Error
            ? err.message
            : "Failed to connect to WebDAV server"),
        corsIssue,
      };
    }
  }

  async list(dirPath: string): Promise<FileEntry[]> {
    const norm = normalizePath(dirPath);
    try {
      const client = await this.getClient();
      const items = (await client.getDirectoryContents(norm)) as FileStat[];
      return items
        .map((item) => this.fileStatToEntry(item))
        .filter((entry) => entry.path !== norm)
        .sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === "directory" ? -1 : 1;
          return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
        });
    } catch (err) {
      throw this.mapError(err, `Failed to list ${norm}`);
    }
  }

  async stat(filePath: string): Promise<FileEntry | null> {
    const norm = normalizePath(filePath);
    try {
      const client = await this.getClient();
      const res = (await client.stat(norm)) as FileStat;
      return this.fileStatToEntry(res);
    } catch (err) {
      if (extractHttpStatus(err) === 404) {
        return null;
      }
      throw this.mapError(err, `Failed to stat ${norm}`);
    }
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
    try {
      const client = await this.getClient();
      const detailed = (await client.getFileContents(norm, {
        format: "binary",
        details: true,
      })) as ResponseDataDetailed<BufferLike>;

      const lastMod = headerLookup(detailed.headers, "last-modified");
      return {
        data: bufferLikeToUint8Array(detailed.data),
        mimeType:
          headerLookup(detailed.headers, "content-type") || guessMimeType(norm),
        version: cleanETag(headerLookup(detailed.headers, "etag")),
        mtime: lastMod ? Date.parse(lastMod) || Date.now() : Date.now(),
      };
    } catch (err) {
      throw this.mapError(err, `Failed to read ${norm}`);
    }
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

    const parent = dirname(norm);
    if (parent !== "/") {
      await this.mkdir(parent);
    }

    const headers: Record<string, string> = {
      "Content-Type": mimeType || guessMimeType(norm),
    };
    if (expectedVersion) {
      const cleaned = cleanETag(expectedVersion);
      if (cleaned) {
        headers["If-Match"] = `"${cleaned}"`;
      }
    }

    try {
      const client = await this.getClient();
      // Pass a standalone ArrayBuffer because `webdav`'s `requestDataToFetchBody`
      // JSON-stringifies plain Uint8Arrays instead of sending raw bytes.
      const bodyBuffer = new ArrayBuffer(data.byteLength);
      new Uint8Array(bodyBuffer).set(data);

      // Use customRequest("PUT") so we keep `webdav`'s auth/Digest handling
      // while reading the updated ETag header directly from the HTTP response.
      const resp = await client.customRequest(norm, {
        method: "PUT",
        headers,
        data: bodyBuffer,
      });

      if (resp.status === 412) {
        throw new VfsError(
          "CONFLICT",
          `WebDAV ETag mismatch on ${norm} (HTTP 412 Precondition Failed).`
        );
      }
      if (resp.status < 200 || resp.status >= 300) {
        throw this.mapError(
          { status: resp.status },
          `Failed to write ${norm}`
        );
      }

      let version = cleanETag(resp.headers.get("etag"));
      if (!version) {
        const info = await this.stat(norm).catch(() => null);
        version = info?.version;
      }

      return {
        version,
        mtime: Date.now(),
      };
    } catch (err) {
      throw this.mapError(err, `Failed to write ${norm}`);
    }
  }

  async mkdir(dirPath: string): Promise<void> {
    const norm = normalizePath(dirPath);
    if (norm === "/") return;
    try {
      const client = await this.getClient();
      await client.createDirectory(norm, { recursive: true });
    } catch (err) {
      // 405 Method Not Allowed is standard WebDAV for "directory already exists".
      if (extractHttpStatus(err) === 405) {
        return;
      }
      throw this.mapError(err, `Failed to create folder ${norm}`);
    }
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const src = normalizePath(oldPath);
    const dst = normalizePath(newPath);
    if (src === "/" || dst === "/") {
      throw new VfsError("FORBIDDEN", "Cannot rename mount root.");
    }
    if (src === dst) return;

    const dstParent = dirname(dst);
    if (dstParent !== "/") {
      await this.mkdir(dstParent);
    }

    try {
      const client = await this.getClient();
      await client.moveFile(src, dst, { overwrite: true });
    } catch (err) {
      throw this.mapError(err, `Failed to move ${src} to ${dst}`);
    }
  }

  async delete(targetPath: string, recursive = false): Promise<void> {
    const norm = normalizePath(targetPath);
    if (norm === "/") {
      throw new VfsError("FORBIDDEN", "Cannot delete mount root.");
    }

    if (!recursive) {
      const info = await this.stat(norm);
      if (info?.kind === "directory") {
        const children = await this.list(norm);
        if (children.length > 0) {
          throw new VfsError("CONFLICT", `Directory is not empty: ${norm}`);
        }
      }
    }

    try {
      const client = await this.getClient();
      await client.deleteFile(norm);
    } catch (err) {
      if (extractHttpStatus(err) === 404) {
        return;
      }
      throw this.mapError(err, `Failed to delete ${norm}`);
    }
  }
}
