import fuzzysort from "fuzzysort";
import { isDesktopRuntime } from "@/platform/runtime";
import { normalizePath } from "@/core/vfs/path-utils";
import type { DirectoryProvider, MountConfig } from "@/core/vfs/types";
import { compileSearchRegex, scanTextMatches } from "./search-matcher";
import type {
  WorkerSearchFileInput,
  WorkerSearchHit,
  WorkerSearchRequest,
  WorkerSearchResponse,
} from "./search-worker";

export interface WorkspaceFileItem {
  mountId: string;
  mountLabel: string;
  path: string;
  name: string;
  isText: boolean;
}

export interface SearchableOpenTab {
  tabId: string;
  mountId: string | null;
  mountLabel: string;
  path: string;
  name: string;
  content: string;
}

export interface WorkspaceSearchHit {
  /** Non-null when the match belongs to a mounted file; null for scratch buffers. */
  mountId: string | null;
  /** Non-null when the match came from an open editor tab (scratch or dirty). */
  tabId?: string;
  mountLabel: string;
  path: string;
  name: string;
  line: number;
  col: number;
  preview: string;
  matchStart: number;
  matchEnd: number;
}

export interface WorkspaceSearchOptions {
  regex?: boolean;
  caseSensitive?: boolean;
  maxHits?: number;
  openTabs?: SearchableOpenTab[];
  signal?: AbortSignal;
  onHits?: (batch: WorkspaceSearchHit[]) => void;
}

export interface WorkspaceSearchResult {
  hits: WorkspaceSearchHit[];
  skippedRemoteMounts: string[];
  error?: string;
  aborted?: boolean;
}

const BINARY_EXT_RE =
  /\.(png|jpe?g|gif|webp|avif|ico|zip|pdf|woff2?|ttf|mp3|mp4|exe|dll|so|dylib)$/i;

export function isSearchableTextFile(name: string): boolean {
  return !BINARY_EXT_RE.test(name);
}

// Per-mount file list cache invalidated by refreshSignal / mount changes.
interface MountFileCacheEntry {
  cacheKey: string;
  files: WorkspaceFileItem[];
}
const fileListCache = new Map<string, MountFileCacheEntry>();

export function clearWorkspaceFileCache(mountId?: string): void {
  if (mountId) {
    fileListCache.delete(mountId);
  } else {
    fileListCache.clear();
  }
}

async function collectFilesForMount(
  mount: MountConfig,
  provider: DirectoryProvider,
  maxFilesPerMount: number,
  signal?: AbortSignal
): Promise<WorkspaceFileItem[]> {
  const results: WorkspaceFileItem[] = [];
  const queue: string[] = ["/"];
  let mountCount = 0;

  while (queue.length > 0 && mountCount < maxFilesPerMount) {
    if (signal?.aborted) break;
    const dir = queue.shift()!;
    let entries;
    try {
      entries = await provider.list(dir);
    } catch {
      continue;
    }

    for (const entry of entries) {
      if (entry.kind === "directory") {
        queue.push(entry.path);
      } else {
        results.push({
          mountId: mount.id,
          mountLabel: mount.label,
          path: normalizePath(entry.path),
          name: entry.name,
          isText: isSearchableTextFile(entry.name),
        });
        mountCount++;
        if (mountCount >= maxFilesPerMount) break;
      }
    }
  }

  return results;
}

/**
 * Recursively collects files across all mounted directories for Quick Open and Search.
 * When `cacheVersion` is provided, reuses cached listings per mount until the version bumps.
 */
export async function collectWorkspaceFiles(
  mounts: MountConfig[],
  providers: Map<string, DirectoryProvider>,
  maxFilesPerMount = 500,
  cacheVersion?: number
): Promise<WorkspaceFileItem[]> {
  const results: WorkspaceFileItem[] = [];

  for (const mount of mounts) {
    const provider = providers.get(mount.id);
    if (!provider) continue;

    if (cacheVersion !== undefined) {
      const key = `${mount.id}::${mount.label}::${cacheVersion}`;
      const cached = fileListCache.get(mount.id);
      if (cached && cached.cacheKey === key) {
        results.push(...cached.files);
        continue;
      }
      const files = await collectFilesForMount(mount, provider, maxFilesPerMount);
      fileListCache.set(mount.id, { cacheKey: key, files });
      results.push(...files);
    } else {
      const files = await collectFilesForMount(mount, provider, maxFilesPerMount);
      results.push(...files);
    }
  }

  return results;
}

// Lazy singleton Web Worker for off-main-thread text/regex scanning (vscode.dev pattern).
let sharedSearchWorker: Worker | null | undefined;
let workerRequestCounter = 1;
const pendingWorkerRequests = new Map<
  number,
  {
    resolve: (res: WorkerSearchResponse) => void;
    reject: (err: unknown) => void;
  }
>();

function getSearchWorker(): Worker | null {
  if (sharedSearchWorker !== undefined) {
    return sharedSearchWorker;
  }
  if (typeof Worker === "undefined") {
    sharedSearchWorker = null;
    return null;
  }
  try {
    const worker = new Worker(new URL("./search-worker.ts", import.meta.url), {
      type: "module",
    });
    worker.onmessage = (ev: MessageEvent<WorkerSearchResponse>) => {
      const pending = pendingWorkerRequests.get(ev.data.id);
      if (pending) {
        pendingWorkerRequests.delete(ev.data.id);
        pending.resolve(ev.data);
      }
    };
    worker.onerror = (err) => {
      for (const pending of pendingWorkerRequests.values()) {
        pending.reject(err);
      }
      pendingWorkerRequests.clear();
      sharedSearchWorker = null;
    };
    sharedSearchWorker = worker;
    return worker;
  } catch {
    sharedSearchWorker = null;
    return null;
  }
}

async function scanBatchOffThread(
  files: WorkerSearchFileInput[],
  query: string,
  regex: boolean,
  caseSensitive: boolean,
  limit: number,
  fallbackMatcher: RegExp
): Promise<WorkerSearchHit[]> {
  if (files.length === 0 || limit <= 0) return [];

  const worker = getSearchWorker();
  if (worker) {
    const id = workerRequestCounter++;
    try {
      const response = await new Promise<WorkerSearchResponse>((resolve, reject) => {
        pendingWorkerRequests.set(id, { resolve, reject });
        const req: WorkerSearchRequest = {
          id,
          query,
          regex,
          caseSensitive,
          limit,
          files,
        };
        worker.postMessage(req);
      });
      return response.hits;
    } catch {
      // Fall through to synchronous main-thread scan if worker fails.
    }
  }

  const hits: WorkerSearchHit[] = [];
  for (const file of files) {
    const remaining = limit - hits.length;
    if (remaining <= 0) break;
    const matches = scanTextMatches(file.content, fallbackMatcher, remaining);
    for (const m of matches) {
      hits.push({
        mountId: file.mountId,
        mountLabel: file.mountLabel,
        path: file.path,
        name: file.name,
        ...m,
      });
    }
  }
  return hits;
}

/**
 * vscode.dev-inspired streaming, cancellable workspace search:
 * 1. Searches open/unsaved editor buffers first in memory (including scratch & open remote tabs).
 * 2. Skips unopened files in S3/WebDAV remote mounts and reports them in `skippedRemoteMounts`.
 * 3. Uses concurrent native Go `SearchDirectory` on Desktop Offline mounts.
 * 4. Reads IndexedDB files in concurrent batches and scans them in a Web Worker.
 */
export async function searchAcrossWorkspace(
  mounts: MountConfig[],
  providers: Map<string, DirectoryProvider>,
  query: string,
  options: WorkspaceSearchOptions = {}
): Promise<WorkspaceSearchResult> {
  const skippedRemoteMounts = mounts
    .filter((m) => m.kind === "s3" || m.kind === "webdav")
    .map((m) => m.label);

  if (!query) {
    return { hits: [], skippedRemoteMounts };
  }

  const regex = Boolean(options.regex);
  const caseSensitive = Boolean(options.caseSensitive);
  const maxHits = options.maxHits ?? 200;
  const signal = options.signal;
  const onHits = options.onHits;

  const { matcher, error } = compileSearchRegex(query, { regex, caseSensitive });
  if (error || !matcher) {
    return { hits: [], skippedRemoteMounts, error };
  }

  const allHits: WorkspaceSearchHit[] = [];
  const excludedByMount = new Map<string, Set<string>>();

  const emitBatch = (batch: WorkspaceSearchHit[]) => {
    if (batch.length === 0 || signal?.aborted) return;
    allHits.push(...batch);
    onHits?.(batch);
  };

  // 1. Search open / unsaved tabs first so editor state always overrides saved VFS copies.
  const openTabs = options.openTabs ?? [];
  if (openTabs.length > 0) {
    const openHits: WorkspaceSearchHit[] = [];
    for (const tab of openTabs) {
      if (signal?.aborted) {
        return { hits: allHits, skippedRemoteMounts, aborted: true };
      }
      if (tab.mountId) {
        let set = excludedByMount.get(tab.mountId);
        if (!set) {
          set = new Set<string>();
          excludedByMount.set(tab.mountId, set);
        }
        set.add(normalizePath(tab.path));
      }

      const remaining = maxHits - (allHits.length + openHits.length);
      if (remaining <= 0) continue;

      const matches = scanTextMatches(tab.content, matcher, remaining);
      for (const m of matches) {
        openHits.push({
          mountId: tab.mountId,
          tabId: tab.tabId,
          mountLabel: tab.mountLabel,
          path: normalizePath(tab.path),
          name: tab.name,
          ...m,
        });
      }
    }
    emitBatch(openHits);
    if (allHits.length >= maxHits) {
      return { hits: allHits, skippedRemoteMounts };
    }
  }

  // 2. Search local mounts (Offline via concurrent Go backend; IndexedDB via Web Worker).
  for (const mount of mounts) {
    if (signal?.aborted) {
      return { hits: allHits, skippedRemoteMounts, aborted: true };
    }
    if (allHits.length >= maxHits) break;

    // Never scan unopened files over S3/WebDAV networks.
    if (mount.kind === "s3" || mount.kind === "webdav") {
      continue;
    }

    const excludedForMount = excludedByMount.get(mount.id);

    // Desktop Offline mount: use concurrent Go disk search directly.
    if (mount.kind === "offline" && isDesktopRuntime()) {
      try {
        const svc = await import("../../../bindings/rawmd/internal/offlinefs/service");
        if (signal?.aborted) {
          return { hits: allHits, skippedRemoteMounts, aborted: true };
        }
        const remaining = maxHits - allHits.length;
        const goHits = await svc.SearchDirectory(
          mount.rootPath,
          query,
          regex,
          caseSensitive,
          remaining,
          excludedForMount ? Array.from(excludedForMount) : []
        );
        if (signal?.aborted) {
          return { hits: allHits, skippedRemoteMounts, aborted: true };
        }
        if (goHits && goHits.length > 0) {
          emitBatch(
            goHits.map((h) => ({
              mountId: mount.id,
              mountLabel: mount.label,
              path: normalizePath(h.path),
              name: h.name,
              line: h.line,
              col: h.col,
              preview: h.preview,
              matchStart: h.matchStart,
              matchEnd: h.matchEnd,
            }))
          );
        }
      } catch {
        // Ignore mount errors so remaining mounts still search cleanly.
      }
      continue;
    }

    // IndexedDB (or fallback local provider): concurrent batch reads + Web Worker scan.
    const provider = providers.get(mount.id);
    if (!provider) continue;

    const files = await collectFilesForMount(mount, provider, 500, signal);
    const searchableFiles = files.filter(
      (f) => f.isText && !(excludedForMount && excludedForMount.has(f.path))
    );

    const BATCH_SIZE = 6;
    for (let i = 0; i < searchableFiles.length; i += BATCH_SIZE) {
      if (signal?.aborted) {
        return { hits: allHits, skippedRemoteMounts, aborted: true };
      }
      const remaining = maxHits - allHits.length;
      if (remaining <= 0) break;

      const slice = searchableFiles.slice(i, i + BATCH_SIZE);
      const readResults = await Promise.all(
        slice.map(async (file): Promise<WorkerSearchFileInput | null> => {
          try {
            const res = await provider.read(file.path);
            return {
              mountId: file.mountId,
              mountLabel: file.mountLabel,
              path: file.path,
              name: file.name,
              content: res.content,
            };
          } catch {
            return null;
          }
        })
      );

      if (signal?.aborted) {
        return { hits: allHits, skippedRemoteMounts, aborted: true };
      }

      const validFiles = readResults.filter(
        (item): item is WorkerSearchFileInput => item !== null
      );
      const batchHits = await scanBatchOffThread(
        validFiles,
        query,
        regex,
        caseSensitive,
        remaining,
        matcher
      );

      if (signal?.aborted) {
        return { hits: allHits, skippedRemoteMounts, aborted: true };
      }
      emitBatch(batchHits);
    }
  }

  return { hits: allHits, skippedRemoteMounts };
}

/**
 * VS Code / Sublime-style fuzzy matching powered by `fuzzysort`.
 * Returns a score in [0, 1] (0 = no match, 1 = exact match) with boundary/path bonuses.
 */
export function fuzzyScore(text: string, query: string): number {
  const q = query.trim();
  if (!q) return 1;
  const res = fuzzysort.single(q, text);
  return res ? res.score : 0;
}

export { fuzzysort };
