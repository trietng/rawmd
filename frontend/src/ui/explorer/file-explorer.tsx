import { Collapsible } from "@base-ui/react/collapsible";
import { Field } from "@base-ui/react/field";
import {
  ChevronRight,
  Download,
  FileCode2,
  FileImage,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  Lock,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Unplug,
  Upload,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { DIALECT_META, inferDialectFromPath } from "@/core/dialects/types";
import { dirname, joinPath, normalizePath } from "@/core/vfs/path-utils";
import { isDefaultMount } from "@/core/vfs/registry";
import type { DirectoryProvider, FileEntry, MountConfig } from "@/core/vfs/types";
import { isDesktopRuntime } from "@/platform/runtime";
import {
  AppAlertModal,
  AppAlertModalClose,
  AppAlertModalDescription,
  AppModal,
  AppModalClose,
  AppModalDescription,
  modalClasses,
} from "@/ui/common/app-modal";
import { AppTooltip } from "@/ui/common/app-tooltip";
import styles from "./file-explorer.module.css";

interface FileExplorerProps {
  mounts: MountConfig[];
  providers: Map<string, DirectoryProvider>;
  activeMountId: string | null;
  activePath: string | null;
  exportDir: string;
  refreshSignal: number;
  lockedMountIds?: Set<string>;
  onUnlockVault?: () => void;
  onOpenMountModal: () => void;
  onUnmount: (mountId: string) => void;
  onOpenFile: (mountId: string, filePath: string) => void;
  onCreateFile: (mountId: string, dirPath: string, name: string) => Promise<void>;
  onCreateFolder: (mountId: string, dirPath: string, name: string) => Promise<void>;
  onRenameEntry: (mountId: string, oldPath: string, newPath: string) => Promise<void>;
  onDeleteEntry: (mountId: string, entry: FileEntry) => Promise<void>;
  onNotify: (message: string) => void;
}

type PromptAction =
  | { kind: "create-file"; mountId: string; dirPath: string }
  | { kind: "create-folder"; mountId: string; dirPath: string }
  | { kind: "rename"; mountId: string; entry: FileEntry };

interface DeleteTarget {
  mountId: string;
  entry: FileEntry;
}

interface ZipCapableProvider extends DirectoryProvider {
  exportZip(): Promise<Uint8Array>;
  importZip(bytes: Uint8Array): Promise<number>;
}

function isZipCapableProvider(
  provider: DirectoryProvider | undefined
): provider is ZipCapableProvider {
  return Boolean(
    provider &&
      "exportZip" in provider &&
      typeof (provider as Partial<ZipCapableProvider>).exportZip === "function" &&
      "importZip" in provider &&
      typeof (provider as Partial<ZipCapableProvider>).importZip === "function"
  );
}

const IMAGE_EXT_RE = /\.(png|jpe?g|gif|webp|svg|avif)$/i;

function slugifyLabel(label: string): string {
  return (
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "") || "rawmd"
  );
}

const MOUNT_KIND_LABELS: Record<MountConfig["kind"], string> = {
  offline: "Local",
  indexeddb: "IndexedDB",
  s3: "S3",
  webdav: "WebDAV",
};

export function FileExplorer({
  mounts,
  providers,
  activeMountId,
  activePath,
  exportDir,
  refreshSignal,
  lockedMountIds,
  onUnlockVault,
  onOpenMountModal,
  onUnmount,
  onOpenFile,
  onCreateFile,
  onCreateFolder,
  onRenameEntry,
  onDeleteEntry,
  onNotify,
}: FileExplorerProps) {
  const [expandedMounts, setExpandedMounts] = useState<Record<string, boolean>>({});
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});
  const [dirEntries, setDirEntries] = useState<Record<string, FileEntry[]>>({});
  const [mountErrors, setMountErrors] = useState<Record<string, string | null>>({});

  const [promptAction, setPromptAction] = useState<PromptAction | null>(null);
  const [promptValue, setPromptValue] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);

  const zipInputRef = useRef<HTMLInputElement | null>(null);
  const zipTargetMountRef = useRef<string | null>(null);
  const prevLockedRef = useRef<Set<string>>(new Set());

  const dirKey = (mountId: string, dirPath: string) => `${mountId}::${dirPath}`;

  const pruneDirSubtree = useCallback((mountId: string, dirPath: string) => {
    const exactKey = dirKey(mountId, dirPath);
    const prefix = `${exactKey}/`;
    setExpandedDirs((prev) => {
      let changed = false;
      const next: Record<string, boolean> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (k === exactKey || k.startsWith(prefix)) {
          changed = true;
          continue;
        }
        next[k] = v;
      }
      return changed ? next : prev;
    });
    setDirEntries((prev) => {
      let changed = false;
      const next: Record<string, FileEntry[]> = {};
      for (const [k, v] of Object.entries(prev)) {
        if (k === exactKey || k.startsWith(prefix)) {
          changed = true;
          continue;
        }
        next[k] = v;
      }
      return changed ? next : prev;
    });
  }, []);

  const remapDirSubtree = useCallback(
    (mountId: string, oldPath: string, newPath: string) => {
      const oldKey = dirKey(mountId, oldPath);
      const oldPrefix = `${oldKey}/`;
      const newKey = dirKey(mountId, newPath);
      const remapKey = (k: string) =>
        k === oldKey
          ? newKey
          : k.startsWith(oldPrefix)
            ? `${newKey}${k.slice(oldKey.length)}`
            : k;

      setExpandedDirs((prev) => {
        let changed = false;
        const next: Record<string, boolean> = {};
        for (const [k, v] of Object.entries(prev)) {
          const mapped = remapKey(k);
          if (mapped !== k) changed = true;
          next[mapped] = v;
        }
        return changed ? next : prev;
      });
      setDirEntries((prev) => {
        let changed = false;
        const next: Record<string, FileEntry[]> = {};
        for (const [k, v] of Object.entries(prev)) {
          const mapped = remapKey(k);
          if (mapped !== k) changed = true;
          next[mapped] = v;
        }
        return changed ? next : prev;
      });
    },
    []
  );

  const loadDirectory = useCallback(
    async (mountId: string, dirPath: string) => {
      const provider = providers.get(mountId);
      if (!provider) {
        return;
      }
      try {
        const list = await provider.list(dirPath);
        setDirEntries((prev) => ({ ...prev, [dirKey(mountId, dirPath)]: list }));
        if (dirPath === "/") {
          setMountErrors((prev) => ({ ...prev, [mountId]: null }));
        }
      } catch (err) {
        if (dirPath !== "/") {
          // Subdirectory was likely deleted or moved; prune stale tree state without flashing an error.
          pruneDirSubtree(mountId, dirPath);
          return;
        }
        const msg = err instanceof Error ? err.message : "Failed to list directory";
        setMountErrors((prev) => ({ ...prev, [mountId]: msg }));
      }
    },
    [providers, pruneDirSubtree]
  );

  useEffect(() => {
    const prevLocked = prevLockedRef.current;
    const nextLocked = new Set<string>(lockedMountIds ?? []);

    for (const mount of mounts) {
      if (nextLocked.has(mount.id)) {
        setExpandedMounts((prev) =>
          prev[mount.id] === false ? prev : { ...prev, [mount.id]: false }
        );
        setMountErrors((prev) =>
          prev[mount.id] ? { ...prev, [mount.id]: null } : prev
        );
        pruneDirSubtree(mount.id, "/");
        continue;
      }

      const wasLocked = prevLocked.has(mount.id);
      setExpandedMounts((prev) =>
        prev[mount.id] === undefined || wasLocked
          ? { ...prev, [mount.id]: true }
          : prev
      );
      void loadDirectory(mount.id, "/");
    }

    for (const [key, isOpen] of Object.entries(expandedDirs)) {
      if (!isOpen) continue;
      const [mId, dPath] = key.split("::");
      if (mId && dPath && !nextLocked.has(mId) && providers.has(mId)) {
        void loadDirectory(mId, dPath);
      }
    }

    prevLockedRef.current = nextLocked;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounts, providers, refreshSignal, lockedMountIds]);

  const setDirOpen = (mountId: string, dirPath: string, open: boolean) => {
    const key = dirKey(mountId, dirPath);
    setExpandedDirs((prev) => ({ ...prev, [key]: open }));
    if (open) {
      void loadDirectory(mountId, dirPath);
    }
  };

  const openCreateFileDialog = (mountId: string, dirPath: string) => {
    setPromptAction({ kind: "create-file", mountId, dirPath });
    setPromptValue("chapter-02.md");
  };

  const openCreateFolderDialog = (mountId: string, dirPath: string) => {
    setPromptAction({ kind: "create-folder", mountId, dirPath });
    setPromptValue("chapters");
  };

  const openRenameDialog = (mountId: string, entry: FileEntry) => {
    setPromptAction({ kind: "rename", mountId, entry });
    setPromptValue(entry.path);
  };

  const handlePromptSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!promptAction || !promptValue.trim()) {
      return;
    }
    const input = promptValue.trim();
    const action = promptAction;
    setPromptAction(null);

    try {
      if (action.kind === "create-file") {
        await onCreateFile(action.mountId, action.dirPath, input);
        await loadDirectory(action.mountId, action.dirPath);
      } else if (action.kind === "create-folder") {
        await onCreateFolder(action.mountId, action.dirPath, input);
        await loadDirectory(action.mountId, action.dirPath);
      } else {
        const targetPath = normalizePath(
          input.startsWith("/")
            ? input
            : joinPath(dirname(action.entry.path), input)
        );
        if (targetPath !== action.entry.path) {
          if (action.entry.kind === "directory") {
            remapDirSubtree(action.mountId, action.entry.path, targetPath);
          }
          await onRenameEntry(action.mountId, action.entry.path, targetPath);
          await loadDirectory(action.mountId, dirname(action.entry.path));
          await loadDirectory(action.mountId, dirname(targetPath));
        }
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Operation failed");
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) {
      return;
    }
    const target = deleteTarget;
    setDeleteTarget(null);
    try {
      if (target.entry.kind === "directory") {
        pruneDirSubtree(target.mountId, target.entry.path);
      }
      await onDeleteEntry(target.mountId, target.entry);
      await loadDirectory(target.mountId, dirname(target.entry.path));
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const handleExportZip = async (mountId: string, mountLabel: string) => {
    const provider = providers.get(mountId);
    if (!provider) {
      return;
    }
    try {
      const { buildDirectoryZip, exportBytesToDestination } = await import(
        "@/core/vfs/export-utils"
      );
      const zipBytes = isZipCapableProvider(provider)
        ? await provider.exportZip()
        : await buildDirectoryZip(provider, "/");
      const slug = slugifyLabel(mountLabel);
      const unixTimestamp = Math.floor(Date.now() / 1000);
      const res = await exportBytesToDestination({
        fileName: `${slug}_backup_${unixTimestamp}.zip`,
        bytes: zipBytes,
        mimeType: "application/zip",
        exportDir,
      });
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "ZIP export failed");
    }
  };

  const handleDownloadFile = async (mountId: string, entry: FileEntry) => {
    const provider = providers.get(mountId);
    if (!provider) return;
    try {
      const { exportBytesToDestination } = await import("@/core/vfs/export-utils");
      const { data, mimeType } = await provider.readBytes(entry.path);
      const res = await exportBytesToDestination({
        fileName: entry.name,
        bytes: data,
        mimeType: mimeType || entry.mimeType || "application/octet-stream",
        exportDir,
      });
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Download failed");
    }
  };

  const handleDownloadDirectory = async (mountId: string, entry: FileEntry) => {
    const provider = providers.get(mountId);
    if (!provider) return;
    try {
      const { buildDirectoryZip, exportBytesToDestination } = await import(
        "@/core/vfs/export-utils"
      );
      const mountLabel =
        mounts.find((m) => m.id === mountId)?.label ?? provider.label;
      const slug = slugifyLabel(mountLabel);
      const zipBytes = await buildDirectoryZip(provider, entry.path);
      const res = await exportBytesToDestination({
        fileName: `${slug}_${entry.name}.zip`,
        bytes: zipBytes,
        mimeType: "application/zip",
        exportDir,
      });
      onNotify(res.message);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Folder export failed");
    }
  };

  const triggerImportZip = (mountId: string) => {
    zipTargetMountRef.current = mountId;
    zipInputRef.current?.click();
  };

  const handleZipSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    const mountId = zipTargetMountRef.current;
    if (!file || !mountId) {
      return;
    }
    const provider = providers.get(mountId);
    if (!isZipCapableProvider(provider)) {
      return;
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const count = await provider.importZip(bytes);
      await loadDirectory(mountId, "/");
      onNotify(`Imported ${count} file(s) from ${file.name}`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "ZIP import failed");
    }
  };

  const renderEntries = (mountId: string, dirPath: string, depth: number) => {
    const entries = dirEntries[dirKey(mountId, dirPath)];
    if (!entries) {
      return null;
    }
    if (entries.length === 0) {
      return (
        <div
          className={styles.emptyDirNote}
          style={{ paddingLeft: `${depth * 14 + 24}px` }}
        >
          Empty folder
        </div>
      );
    }

    return entries.map((entry) => {
      const isDir = entry.kind === "directory";
      const key = dirKey(mountId, entry.path);
      const isOpen = Boolean(expandedDirs[key]);
      const isActive =
        !isDir && activeMountId === mountId && activePath === entry.path;

      const isImage = !isDir && IMAGE_EXT_RE.test(entry.name);
      const isHtml = !isDir && DIALECT_META[inferDialectFromPath(entry.name)].isHtml;

      if (isDir) {
        return (
          <Collapsible.Root
            key={entry.path}
            open={isOpen}
            onOpenChange={(open) => setDirOpen(mountId, entry.path, open)}
          >
            <div
              className={styles.treeRow}
              style={{ paddingLeft: `${depth * 14 + 8}px` }}
            >
              <AppTooltip content={entry.path} side="right">
                <Collapsible.Trigger className={styles.treeMain}>
                  <ChevronRight size={13} className={styles.chevron} />
                  {isOpen ? <FolderOpen size={14} /> : <Folder size={14} />}
                  <span className={styles.entryName}>{entry.name}</span>
                </Collapsible.Trigger>
              </AppTooltip>

              <div className={styles.rowActions}>
                <AppTooltip content="New file here" side="top">
                  <button
                    type="button"
                    className={styles.smallIconButton}
                    onClick={() => openCreateFileDialog(mountId, entry.path)}
                    aria-label="New file here"
                  >
                    <FilePlus2 size={12} />
                  </button>
                </AppTooltip>
                <AppTooltip content="New subfolder" side="top">
                  <button
                    type="button"
                    className={styles.smallIconButton}
                    onClick={() => openCreateFolderDialog(mountId, entry.path)}
                    aria-label="New subfolder"
                  >
                    <FolderPlus size={12} />
                  </button>
                </AppTooltip>
                <AppTooltip content="Rename / Move" side="top">
                  <button
                    type="button"
                    className={styles.smallIconButton}
                    onClick={() => openRenameDialog(mountId, entry)}
                    aria-label="Rename / Move"
                  >
                    <Pencil size={12} />
                  </button>
                </AppTooltip>
                <AppTooltip
                  content={isDesktopRuntime() ? "Export folder as ZIP" : "Download folder as ZIP"}
                  side="top"
                >
                  <button
                    type="button"
                    className={styles.smallIconButton}
                    onClick={() => void handleDownloadDirectory(mountId, entry)}
                    aria-label={isDesktopRuntime() ? "Export folder as ZIP" : "Download folder as ZIP"}
                  >
                    <Download size={12} />
                  </button>
                </AppTooltip>
                <AppTooltip content="Delete" side="top">
                  <button
                    type="button"
                    className={`${styles.smallIconButton} ${styles.dangerIconButton}`}
                    onClick={() => setDeleteTarget({ mountId, entry })}
                    aria-label="Delete"
                  >
                    <Trash2 size={12} />
                  </button>
                </AppTooltip>
              </div>
            </div>

            <Collapsible.Panel className={styles.collapsiblePanel}>
              {renderEntries(mountId, entry.path, depth + 1)}
            </Collapsible.Panel>
          </Collapsible.Root>
        );
      }

      return (
        <div
          key={entry.path}
          className={`${styles.treeRow} ${isActive ? styles.treeRowActive : ""}`}
          style={{ paddingLeft: `${depth * 14 + 8}px` }}
        >
          <AppTooltip content={entry.path} side="right">
            <button
              type="button"
              className={styles.treeMain}
              onClick={() => onOpenFile(mountId, entry.path)}
            >
              {isImage ? (
                <FileImage size={14} />
              ) : isHtml ? (
                <FileCode2 size={14} className={styles.htmlFileIcon} />
              ) : (
                <FileText size={14} />
              )}
              <span className={styles.entryName}>{entry.name}</span>
            </button>
          </AppTooltip>

          <div className={styles.rowActions}>
            <AppTooltip content="Rename / Move" side="top">
              <button
                type="button"
                className={styles.smallIconButton}
                onClick={() => openRenameDialog(mountId, entry)}
                aria-label="Rename / Move"
              >
                <Pencil size={12} />
              </button>
            </AppTooltip>
            <AppTooltip
              content={isDesktopRuntime() ? "Export file" : "Download file"}
              side="top"
            >
              <button
                type="button"
                className={styles.smallIconButton}
                onClick={() => void handleDownloadFile(mountId, entry)}
                aria-label={isDesktopRuntime() ? "Export file" : "Download file"}
              >
                <Download size={12} />
              </button>
            </AppTooltip>
            <AppTooltip content="Delete" side="top">
              <button
                type="button"
                className={`${styles.smallIconButton} ${styles.dangerIconButton}`}
                onClick={() => setDeleteTarget({ mountId, entry })}
                aria-label="Delete"
              >
                <Trash2 size={12} />
              </button>
            </AppTooltip>
          </div>
        </div>
      );
    });
  };

  const promptTitle =
    promptAction?.kind === "create-file"
      ? "New File"
      : promptAction?.kind === "create-folder"
        ? "New Folder"
        : "Rename or Move";

  const promptDesc =
    promptAction?.kind === "create-file"
      ? `Create a file inside ${promptAction.dirPath} (.md defaults to CommonMark; .rr.html to Royal Road HTML).`
      : promptAction?.kind === "create-folder"
        ? `Create a subfolder inside ${promptAction.dirPath}.`
        : "Enter a new filename or full virtual path inside this mount.";

  return (
    <aside className={styles.sidebar} aria-label="Workspace file explorer">
      <div className={styles.sidebarHeader}>
        <span className={styles.sidebarTitle}>Directories</span>
        <AppTooltip content="Mount a directory">
          <button
            type="button"
            className={styles.headerButton}
            onClick={onOpenMountModal}
          >
            <Plus size={12} />
            <span>Mount</span>
          </button>
        </AppTooltip>
      </div>

      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        className={styles.hiddenInput}
        onChange={handleZipSelected}
      />

      <div className={styles.scrollArea}>
        {mounts.length === 0 ? (
          <div className={styles.emptyState}>
            No directories mounted yet. Click <strong>Mount</strong> to connect a local folder or workspace.
          </div>
        ) : (
          mounts.map((mount) => {
            const isLocked = Boolean(lockedMountIds?.has(mount.id));
            const isExpanded = !isLocked && (expandedMounts[mount.id] ?? true);
            const errMsg = isLocked ? null : mountErrors[mount.id];

            return (
              <Collapsible.Root
                key={mount.id}
                className={styles.mountBlock}
                open={isExpanded}
                onOpenChange={(open) => {
                  if (isLocked) {
                    onUnlockVault?.();
                    return;
                  }
                  setExpandedMounts((prev) => ({ ...prev, [mount.id]: open }));
                }}
              >
                <div className={styles.mountHeader}>
                  <AppTooltip
                    content={
                      isLocked
                        ? `${mount.label} is locked — click to unlock browser vault`
                        : mount.kind === "offline"
                          ? mount.rootPath
                          : mount.label
                    }
                    side="right"
                  >
                    {isLocked ? (
                      <button
                        type="button"
                        className={styles.mountLabelButton}
                        onClick={() => onUnlockVault?.()}
                      >
                        <Lock size={12} className={styles.lockedIcon} />
                        <span className={styles.mountName}>{mount.label}</span>
                        <span className={styles.lockedBadge}>Locked</span>
                      </button>
                    ) : (
                      <Collapsible.Trigger className={styles.mountLabelButton}>
                        <ChevronRight size={13} className={styles.chevron} />
                        <span className={styles.mountName}>{mount.label}</span>
                        <span className={styles.mountKindTag}>
                          {MOUNT_KIND_LABELS[mount.kind]}
                        </span>
                      </Collapsible.Trigger>
                    )}
                  </AppTooltip>

                  <div className={styles.mountActions}>
                    {isLocked ? (
                      <AppTooltip content="Unlock browser credential vault" side="top">
                        <button
                          type="button"
                          className={styles.unlockChip}
                          onClick={() => onUnlockVault?.()}
                        >
                          Unlock
                        </button>
                      </AppTooltip>
                    ) : (
                      <>
                        <AppTooltip content="New file" side="top">
                          <button
                            type="button"
                            className={styles.smallIconButton}
                            onClick={() => openCreateFileDialog(mount.id, "/")}
                            aria-label="New file"
                          >
                            <FilePlus2 size={13} />
                          </button>
                        </AppTooltip>
                        <AppTooltip content="New folder" side="top">
                          <button
                            type="button"
                            className={styles.smallIconButton}
                            onClick={() => openCreateFolderDialog(mount.id, "/")}
                            aria-label="New folder"
                          >
                            <FolderPlus size={13} />
                          </button>
                        </AppTooltip>
                        {(mount.kind === "indexeddb" || mount.kind === "offline") && (
                          <AppTooltip
                            content={
                              isDesktopRuntime()
                                ? "Export directory as ZIP"
                                : "Export ZIP backup"
                            }
                            side="top"
                          >
                            <button
                              type="button"
                              className={styles.smallIconButton}
                              onClick={() => void handleExportZip(mount.id, mount.label)}
                              aria-label={
                                isDesktopRuntime()
                                  ? "Export directory as ZIP"
                                  : "Export ZIP backup"
                              }
                            >
                              <Download size={13} />
                            </button>
                          </AppTooltip>
                        )}
                        {mount.kind === "indexeddb" && (
                          <AppTooltip content="Import ZIP archive" side="top">
                            <button
                              type="button"
                              className={styles.smallIconButton}
                              onClick={() => triggerImportZip(mount.id)}
                              aria-label="Import ZIP archive"
                            >
                              <Upload size={13} />
                            </button>
                          </AppTooltip>
                        )}
                        <AppTooltip content="Refresh directory" side="top">
                          <button
                            type="button"
                            className={styles.smallIconButton}
                            onClick={() => void loadDirectory(mount.id, "/")}
                            aria-label="Refresh directory"
                          >
                            <RefreshCw size={12} />
                          </button>
                        </AppTooltip>
                      </>
                    )}
                    {(() => {
                      const isDefault = isDefaultMount(mount);
                      return (
                        <AppTooltip
                          content={
                            isDefault
                              ? "Default workspace cannot be unmounted"
                              : "Unmount directory"
                          }
                          side="top"
                        >
                          <span className={styles.disabledActionWrap}>
                            <button
                              type="button"
                              disabled={isDefault}
                              className={`${styles.smallIconButton} ${styles.dangerIconButton}`}
                              onClick={() => onUnmount(mount.id)}
                              aria-label={
                                isDefault
                                  ? "Default workspace cannot be unmounted"
                                  : "Unmount directory"
                              }
                            >
                              <Unplug size={12} />
                            </button>
                          </span>
                        </AppTooltip>
                      );
                    })()}
                  </div>
                </div>

                {errMsg && <div className={styles.errorNote}>{errMsg}</div>}
                {!isLocked && (
                  <Collapsible.Panel className={styles.collapsiblePanel}>
                    {renderEntries(mount.id, "/", 0)}
                  </Collapsible.Panel>
                )}
              </Collapsible.Root>
            );
          })
        )}
      </div>

      {/* Create / Rename Dialog */}
      <AppModal
        open={promptAction !== null}
        onOpenChange={(open) => {
          if (!open) setPromptAction(null);
        }}
        title={promptTitle}
        size="sm"
        layer="high"
        onSubmit={handlePromptSubmit}
        footerAlign="end"
        footer={
          <>
            <AppModalClose className={modalClasses.secondaryButton}>
              Cancel
            </AppModalClose>
            <button type="submit" className={modalClasses.primaryButton}>
              Confirm
            </button>
          </>
        }
      >
        <AppModalDescription className={modalClasses.description}>
          {promptDesc}
        </AppModalDescription>
        <Field.Root className={styles.dialogField}>
          <Field.Control
            className={styles.dialogInput}
            value={promptValue}
            onChange={(e) => setPromptValue(e.target.value)}
            autoFocus
          />
        </Field.Root>
      </AppModal>

      {/* Delete Confirmation AlertDialog */}
      <AppAlertModal
        open={deleteTarget !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteTarget(null);
        }}
        title={`Delete ${
          deleteTarget?.entry.kind === "directory" ? "Folder" : "File"
        }?`}
        size="sm"
        layer="high"
        footer={
          <>
            <AppAlertModalClose className={modalClasses.secondaryButton}>
              Cancel
            </AppAlertModalClose>
            <button
              type="button"
              className={modalClasses.dangerButton}
              onClick={() => void handleConfirmDelete()}
            >
              Delete
            </button>
          </>
        }
      >
        <AppAlertModalDescription className={modalClasses.description}>
          {deleteTarget?.entry.kind === "directory"
            ? `This will permanently delete "${deleteTarget.entry.name}" and all files inside it.`
            : `This will permanently delete "${deleteTarget?.entry.name}".`}
        </AppAlertModalDescription>
      </AppAlertModal>
    </aside>
  );
}
