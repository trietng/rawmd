export type ProviderKind = "indexeddb" | "offline" | "s3" | "webdav";

export type FileKind = "file" | "directory";

export interface FileEntry {
  path: string;
  name: string;
  kind: FileKind;
  size: number;
  mtime: number;
  version?: string;
  mimeType?: string;
}

export interface ProviderCapabilities {
  watchable: boolean;
  offlineCapable: boolean;
  supportsAtomicRename: boolean;
  supportsETag: boolean;
  requiresCORS: boolean;
  supportsZipBackup?: boolean;
}

export interface ConnectionTestResult {
  ok: boolean;
  message: string;
  corsIssue?: boolean;
}

export interface ReadTextResult {
  content: string;
  version?: string;
  mtime?: number;
}

export interface ReadBytesResult {
  data: Uint8Array;
  mimeType: string;
  version?: string;
  mtime?: number;
}

export interface WriteResult {
  version?: string;
  mtime?: number;
}

export type VfsErrorCode =
  | "NOT_FOUND"
  | "CONFLICT"
  | "FORBIDDEN"
  | "INVALID_PATH"
  | "UNAVAILABLE"
  | "NETWORK"
  | "UNKNOWN";

export class VfsError extends Error {
  readonly code: VfsErrorCode;

  constructor(code: VfsErrorCode, message: string) {
    super(message);
    this.name = "VfsError";
    this.code = code;
  }
}

export interface DirectoryProvider {
  readonly id: string;
  readonly kind: ProviderKind;
  readonly label: string;
  readonly capabilities: ProviderCapabilities;

  testConnection(): Promise<ConnectionTestResult>;
  list(dirPath: string): Promise<FileEntry[]>;
  stat(filePath: string): Promise<FileEntry | null>;
  read(filePath: string): Promise<ReadTextResult>;
  write(
    filePath: string,
    content: string,
    expectedVersion?: string
  ): Promise<WriteResult>;
  readBytes(filePath: string): Promise<ReadBytesResult>;
  writeBytes(
    filePath: string,
    data: Uint8Array,
    mimeType: string,
    expectedVersion?: string
  ): Promise<WriteResult>;
  delete(path: string, recursive?: boolean): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  mkdir(dirPath: string): Promise<void>;
}

export interface IndexedDbMountConfig {
  id: string;
  kind: "indexeddb";
  label: string;
  dbName: string;
  assetsDir: string;
}

export interface OfflineMountConfig {
  id: string;
  kind: "offline";
  label: string;
  rootPath: string;
  assetsDir: string;
}

export interface S3MountConfig {
  id: string;
  kind: "s3";
  label: string;
  endpoint: string;
  region: string;
  bucket: string;
  prefix: string;
  forcePathStyle?: boolean;
  assetsDir: string;
}

export interface WebDavMountConfig {
  id: string;
  kind: "webdav";
  label: string;
  baseUrl: string;
  assetsDir: string;
}

export type MountConfig =
  | IndexedDbMountConfig
  | OfflineMountConfig
  | S3MountConfig
  | WebDavMountConfig;
