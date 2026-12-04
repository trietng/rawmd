import { getRuntimeKind, type RuntimeKind } from "@/platform/runtime";
import { IndexedDbProvider } from "./indexeddb/indexeddb-provider";
import { OfflineFsProvider } from "./offline/offline-provider";
import { S3Provider } from "./s3/s3-provider";
import { WebDavProvider } from "./webdav/webdav-provider";
import {
  VfsError,
  type DirectoryProvider,
  type IndexedDbMountConfig,
  type MountConfig,
  type OfflineMountConfig,
  type ProviderKind,
} from "./types";

const MOUNTS_STORAGE_KEY = "rawmd.mounts.v1";

/**
 * Enforces the runtime isolation boundary:
 * - Web (Cloudflare Pages): IndexedDB, S3, WebDAV (no Offline OS folder)
 * - Desktop (Wails v3): Offline OS folder, S3, WebDAV (no IndexedDB mount)
 */
export function getAvailableProviderKinds(
  runtime: RuntimeKind = getRuntimeKind()
): ProviderKind[] {
  if (runtime === "desktop") {
    return ["offline", "s3", "webdav"];
  }
  return ["indexeddb", "s3", "webdav"];
}

export function isProviderAllowedForRuntime(
  kind: ProviderKind,
  runtime: RuntimeKind = getRuntimeKind()
): boolean {
  return getAvailableProviderKinds(runtime).includes(kind);
}

export function createProvider(
  config: MountConfig,
  runtime: RuntimeKind = getRuntimeKind()
): DirectoryProvider {
  if (!isProviderAllowedForRuntime(config.kind, runtime)) {
    throw new VfsError(
      "UNAVAILABLE",
      `Provider "${config.kind}" is not available in the ${runtime} runtime.`
    );
  }

  switch (config.kind) {
    case "indexeddb":
      return new IndexedDbProvider(config);
    case "offline":
      return new OfflineFsProvider(config);
    case "s3":
      return new S3Provider(config);
    case "webdav":
      return new WebDavProvider(config);
  }
}

export const DEFAULT_WEB_MOUNT_ID = "mount-browser-default";
export const DEFAULT_DESKTOP_MOUNT_ID = "mount-desktop-default";

export function isDefaultMount(mountOrId: MountConfig | string): boolean {
  const id = typeof mountOrId === "string" ? mountOrId : mountOrId.id;
  return id === DEFAULT_WEB_MOUNT_ID || id === DEFAULT_DESKTOP_MOUNT_ID;
}

export function createDefaultWebMount(): IndexedDbMountConfig {
  return {
    id: DEFAULT_WEB_MOUNT_ID,
    kind: "indexeddb",
    label: "Browser Workspace",
    dbName: "rawmd-vfs-browser-default",
    assetsDir: "/assets",
  };
}

export function createDefaultDesktopMount(storageDir: string): OfflineMountConfig {
  return {
    id: DEFAULT_DESKTOP_MOUNT_ID,
    kind: "offline",
    label: "Local Workspace",
    rootPath: storageDir,
    assetsDir: "/assets",
  };
}

export function loadPersistedMounts(
  runtime: RuntimeKind = getRuntimeKind()
): MountConfig[] {
  try {
    const raw = localStorage.getItem(MOUNTS_STORAGE_KEY);
    if (!raw) {
      return runtime === "web" ? [createDefaultWebMount()] : [];
    }
    const parsed = JSON.parse(raw) as MountConfig[];
    const allowed = parsed.filter((m) => isProviderAllowedForRuntime(m.kind, runtime));
    if (allowed.length === 0 && runtime === "web") {
      return [createDefaultWebMount()];
    }
    return allowed;
  } catch {
    return runtime === "web" ? [createDefaultWebMount()] : [];
  }
}

export function savePersistedMounts(mounts: MountConfig[]): void {
  try {
    localStorage.setItem(MOUNTS_STORAGE_KEY, JSON.stringify(mounts));
  } catch {
    // Ignore private mode / storage quota issues.
  }
}
