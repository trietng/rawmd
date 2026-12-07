export interface WorkspaceFileItem {
  mountId: string;
  mountLabel: string;
  path: string;
  name: string;
  isText: boolean;
}

interface MountFileCacheEntry {
  cacheKey: string;
  files: WorkspaceFileItem[];
}

const fileListCache = new Map<string, MountFileCacheEntry>();

export function getCachedMountFiles(
  mountId: string,
  cacheKey: string
): WorkspaceFileItem[] | null {
  const cached = fileListCache.get(mountId);
  if (cached && cached.cacheKey === cacheKey) {
    return cached.files;
  }
  return null;
}

export function setCachedMountFiles(
  mountId: string,
  cacheKey: string,
  files: WorkspaceFileItem[]
): void {
  fileListCache.set(mountId, { cacheKey, files });
}

export function clearWorkspaceFileCache(mountId?: string): void {
  if (mountId) {
    fileListCache.delete(mountId);
  } else {
    fileListCache.clear();
  }
}
