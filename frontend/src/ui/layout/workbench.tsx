import { Menu } from "@base-ui/react/menu";
import { Toggle } from "@base-ui/react/toggle";
import { Tooltip } from "@base-ui/react/tooltip";
import {
  ArrowLeftRight,
  Columns2,
  FileCode2,
  FileText,
  FolderSearch,
  FolderTree,
  ListTree,
  Lock,
  LockOpen,
  Maximize2,
  Minimize2,
  Plus,
  Save,
  Search,
  Settings,
  Terminal,
  X,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  loadMountsAsync,
  loadSettingsAsync,
  loadWebSettingsSync,
  saveMountsAsync,
  saveSettingsAsync,
  type DesktopPaths,
} from "@/core/config/desktop-config";
import {
  DIALECT_LIST,
  DIALECT_META,
  resolveDialect,
  splitDialectExtension,
  stripDialectExtension,
  type DialectId,
} from "@/core/dialects/types";
import { DraftBuffer } from "@/core/drafts/draft-buffer";
import type { OutlineSymbol } from "@/core/navigation/outline";
import { clearWorkspaceFileCache } from "@/core/navigation/workspace-file-cache";
import type {
  SearchableOpenTab,
  WorkspaceSearchHit,
} from "@/core/navigation/workspace-index";
import { sharedCredentialVault } from "@/core/security/credential-vault";
import { AssetBlobCache } from "@/core/vfs/asset-cache";
import {
  basename,
  dirname,
  joinPath,
  sanitizeAssetFilename,
} from "@/core/vfs/path-utils";
import {
  createProvider,
  isDefaultMount,
  loadPersistedMounts,
} from "@/core/vfs/registry";
import {
  VfsError,
  type DirectoryProvider,
  type FileEntry,
  type MountConfig,
} from "@/core/vfs/types";
import {
  CodeEditor,
  type CodeEditorHandle,
  type DiagnosticCounts,
} from "@/editor/code-editor";
import {
  computeRelativeAssetPath,
  formatImageMarkup,
} from "@/editor/extensions/image-drop";
import {
  type DocumentStats,
  type EditorSettings,
} from "@/editor/types";
import { isDesktopRuntime, modKeyLabel } from "@/platform/runtime";
import { AppIcon } from "@/ui/common/app-icon";
import { AppTooltip } from "@/ui/common/app-tooltip";
import { FileExplorer } from "@/ui/explorer/file-explorer";
import type { ConflictState } from "@/ui/modals/conflict-modal";
import type { MountSubmission } from "@/ui/modals/mount-modal";
import type {
  BrowserVaultState,
  SettingsSectionId,
} from "@/ui/modals/settings-modal";
import type {
  PaletteCommand,
  PaletteMode,
} from "@/ui/overlays/command-palette";
import { OutlinePanel } from "@/ui/overlays/outline-panel";
import type { PreviewPaneHandle } from "@/ui/preview/preview-pane";
import {
  createScratchStarterTabs,
  getStarterFiles,
  type EditorTab,
} from "@/ui/workspace/starter-tabs";
import { AppMenu } from "./app-menu";
import { StatusBar } from "./status-bar";
import styles from "./workbench.module.css";

const MountModal = lazy(() =>
  import("@/ui/modals/mount-modal").then((m) => ({ default: m.MountModal }))
);
const SaveAsModal = lazy(() =>
  import("@/ui/modals/save-as-modal").then((m) => ({ default: m.SaveAsModal }))
);
const ConverterModal = lazy(() =>
  import("@/ui/modals/converter-modal").then((m) => ({
    default: m.ConverterModal,
  }))
);
const ConflictModal = lazy(() =>
  import("@/ui/modals/conflict-modal").then((m) => ({
    default: m.ConflictModal,
  }))
);
const VaultUnlockModal = lazy(() =>
  import("@/ui/modals/vault-unlock-modal").then((m) => ({
    default: m.VaultUnlockModal,
  }))
);
const SettingsModal = lazy(() =>
  import("@/ui/modals/settings-modal").then((m) => ({
    default: m.SettingsModal,
  }))
);
const AboutModal = lazy(() =>
  import("@/ui/modals/about-modal").then((m) => ({
    default: m.AboutModal,
  }))
);
const CommandPalette = lazy(() =>
  import("@/ui/overlays/command-palette").then((m) => ({
    default: m.CommandPalette,
  }))
);
const WorkspaceSearchModal = lazy(() =>
  import("@/ui/overlays/workspace-search-modal").then((m) => ({
    default: m.WorkspaceSearchModal,
  }))
);
const PreviewPane = lazy(() =>
  import("@/ui/preview/preview-pane").then((m) => ({
    default: m.PreviewPane,
  }))
);

function useHasOpened(open: boolean): boolean {
  const [opened, setOpened] = useState(open);
  useEffect(() => {
    if (open && !opened) {
      setOpened(true);
    }
  }, [open, opened]);
  return opened || open;
}

const SIDEBAR_MIN_WIDTH = 220;
const SIDEBAR_MAX_WIDTH = 560;
const SIDEBAR_DEFAULT_WIDTH = 336;

function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.round(
    Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, width))
  );
}

function makeFileTabId(mountId: string, filePath: string): string {
  return `file::${mountId}::${filePath}`;
}

function isTabUnsaved(tab: EditorTab): boolean {
  return tab.mountId === null || tab.content !== tab.savedContent;
}

interface ToolbarActionProps {
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  children: React.ReactNode;
}

function ToolbarAction({
  label,
  onClick,
  active,
  disabled = false,
  children,
}: ToolbarActionProps) {
  return (
    <AppTooltip content={label} disabled={disabled}>
      <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className={`${styles.iconButton} ${active ? styles.iconButtonActive : ""}`}
        aria-label={label}
      >
        {children}
      </button>
    </AppTooltip>
  );
}

export function Workbench() {
  const [mounts, setMounts] = useState<MountConfig[]>(() =>
    isDesktopRuntime() ? [] : loadPersistedMounts("web")
  );
  const [defaultStorageDir, setDefaultStorageDir] = useState<string | null>(null);
  const [desktopPaths, setDesktopPaths] = useState<DesktopPaths | null>(null);
  const [tabs, setTabs] = useState<EditorTab[]>(() => createScratchStarterTabs());
  const [activeTabId, setActiveTabId] = useState<string>(() => tabs[0]?.id ?? "");
  const [settings, setSettings] = useState<EditorSettings>(() => loadWebSettingsSync());
  const settingsHydratedRef = useRef(!isDesktopRuntime());
  const [stats, setStats] = useState<DocumentStats>({
    words: 0,
    chars: 0,
    lines: 1,
    readingTimeMinutes: 0,
    selectionWords: 0,
    selectionChars: 0,
    cursorLine: 1,
    cursorCol: 1,
  });

  const [showSidebar, setShowSidebar] = useState(true);
  const [sidebarTab, setSidebarTab] = useState<"directories" | "outline">("directories");
  const [dragSidebarWidth, setDragSidebarWidth] = useState<number | null>(null);
  const sidebarResizeRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const [showPreview, setShowPreview] = useState(true);
  const [showMountModal, setShowMountModal] = useState(false);
  const [showSaveAsModal, setShowSaveAsModal] = useState(false);
  const [showConverterModal, setShowConverterModal] = useState(false);
  const [showVaultUnlock, setShowVaultUnlock] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [settingsSection, setSettingsSection] =
    useState<SettingsSectionId>("appearance");
  const [showAboutModal, setShowAboutModal] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteMode, setPaletteMode] = useState<PaletteMode>("commands");
  const [showWorkspaceSearch, setShowWorkspaceSearch] = useState(false);
  const [conflictState, setConflictState] = useState<ConflictState | null>(null);

  const mountModalLoaded = useHasOpened(showMountModal);
  const saveAsModalLoaded = useHasOpened(showSaveAsModal);
  const converterModalLoaded = useHasOpened(showConverterModal);
  const conflictModalLoaded = useHasOpened(conflictState !== null);
  const vaultUnlockLoaded = useHasOpened(showVaultUnlock);
  const settingsModalLoaded = useHasOpened(showSettingsModal);
  const aboutModalLoaded = useHasOpened(showAboutModal);
  const paletteLoaded = useHasOpened(paletteOpen);
  const workspaceSearchLoaded = useHasOpened(showWorkspaceSearch);
  const [diagnostics, setDiagnostics] = useState<DiagnosticCounts>({
    errors: 0,
    warnings: 0,
    info: 0,
  });
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const editorRef = useRef<CodeEditorHandle | null>(null);
  const previewRef = useRef<PreviewPaneHandle | null>(null);
  const draftBufferRef = useRef<DraftBuffer>(new DraftBuffer());
  const assetCacheRef = useRef<AssetBlobCache>(new AssetBlobCache());
  const draftTimersRef = useRef<Map<string, number>>(new Map());
  const statusTimerRef = useRef<number | null>(null);
  const newTabCounterRef = useRef(1);
  const seededDefaultRef = useRef(false);
  const tabsRef = useRef<EditorTab[]>(tabs);
  const activeTabIdRef = useRef<string>(activeTabId);
  const providersRef = useRef<Map<string, DirectoryProvider>>(new Map());
  tabsRef.current = tabs;
  activeTabIdRef.current = activeTabId;

  const [providers, setProviders] = useState<Map<string, DirectoryProvider>>(
    () => new Map()
  );
  const [encryptedMountIds, setEncryptedMountIds] = useState<Set<string>>(
    () => new Set()
  );
  const [vaultUnlocked, setVaultUnlocked] = useState<boolean>(() =>
    isDesktopRuntime() ? true : sharedCredentialVault.isUnlocked()
  );
  const [vaultHydrated, setVaultHydrated] = useState<boolean>(() =>
    isDesktopRuntime()
  );

  const refreshVaultState = useCallback(async () => {
    if (isDesktopRuntime()) return;
    const ids = await sharedCredentialVault.getEncryptedMountIds();
    setEncryptedMountIds(ids);
    setVaultUnlocked(sharedCredentialVault.isUnlocked());
    setVaultHydrated(true);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next = new Map<string, DirectoryProvider>();
      for (const mount of mounts) {
        if (
          !vaultHydrated &&
          (mount.kind === "s3" || mount.kind === "webdav")
        ) {
          continue;
        }
        const existing = providersRef.current.get(mount.id);
        if (existing) {
          next.set(mount.id, existing);
          continue;
        }
        try {
          next.set(mount.id, await createProvider(mount));
        } catch {
          // Ignore providers unavailable in the active runtime.
        }
      }
      if (!cancelled) {
        setProviders(next);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mounts, vaultHydrated]);
  providersRef.current = providers;

  const notify = useCallback((message: string) => {
    setStatusMessage(message);
    if (statusTimerRef.current !== null) {
      window.clearTimeout(statusTimerRef.current);
    }
    statusTimerRef.current = window.setTimeout(() => {
      setStatusMessage(null);
    }, 3500);
  }, []);

  useEffect(() => {
    const cache = assetCacheRef.current;
    const timers = draftTimersRef.current;
    return () => {
      cache.dispose();
      for (const timerId of timers.values()) {
        window.clearTimeout(timerId);
      }
      if (statusTimerRef.current !== null) {
        window.clearTimeout(statusTimerRef.current);
      }
    };
  }, []);

  // Track encrypted Web vault state without auto-prompting on page load.
  useEffect(() => {
    if (isDesktopRuntime()) return;
    void refreshVaultState();
  }, [mounts, refreshVaultState]);

  const lockedMountIds = useMemo<Set<string>>(() => {
    if (isDesktopRuntime() || vaultUnlocked || encryptedMountIds.size === 0) {
      return new Set();
    }
    return new Set(encryptedMountIds);
  }, [vaultUnlocked, encryptedMountIds]);

  const vaultState: BrowserVaultState = useMemo(() => {
    if (isDesktopRuntime() || encryptedMountIds.size === 0) {
      return "none";
    }
    return vaultUnlocked ? "unlocked" : "locked";
  }, [vaultUnlocked, encryptedMountIds]);

  const unlockedMounts = useMemo(
    () => mounts.filter((m) => !lockedMountIds.has(m.id)),
    [mounts, lockedMountIds]
  );

  const handleUnlockVault = useCallback(
    async (passphrase: string) => {
      const count = await sharedCredentialVault.unlockWithPassphrase(passphrase);
      await refreshVaultState();
      setRefreshSignal((n) => n + 1);
      notify(`Unlocked ${count} encrypted remote credential(s)`);
    },
    [refreshVaultState, notify]
  );

  const handleLockVault = useCallback(() => {
    sharedCredentialVault.lock();
    for (const mountId of encryptedMountIds) {
      clearWorkspaceFileCache(mountId);
    }
    setVaultUnlocked(false);
    setRefreshSignal((n) => n + 1);
    notify("Locked browser credential vault");
  }, [encryptedMountIds, notify]);

  const handleResetVault = useCallback(async () => {
    const affectedIds = Array.from(encryptedMountIds);
    await sharedCredentialVault.resetVault();
    for (const mountId of affectedIds) {
      clearWorkspaceFileCache(mountId);
    }
    await refreshVaultState();
    setRefreshSignal((n) => n + 1);
    notify("Cleared browser credential vault");
  }, [encryptedMountIds, refreshVaultState, notify]);

  // Hydrate desktop ~/.rawmd/settings.json and ~/.rawmd/mounts.json (defaulting to ~/.rawmd/storage/).
  useEffect(() => {
    if (!isDesktopRuntime()) {
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const [loadedSettings, mountRes] = await Promise.all([
          loadSettingsAsync("desktop"),
          loadMountsAsync("desktop"),
        ]);
        if (cancelled) return;
        settingsHydratedRef.current = true;
        setSettings(loadedSettings);
        setMounts(mountRes.mounts);
        setDefaultStorageDir(mountRes.defaultStorageDir);
        setDesktopPaths(mountRes.desktopPaths);
      } catch {
        settingsHydratedRef.current = true;
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Seed default workspace (IndexedDB on Web; ~/.rawmd/storage/ on Desktop) on first run.
  useEffect(() => {
    if (seededDefaultRef.current) {
      return;
    }
    const defaultMount = mounts.find(
      (m) => m.id === "mount-browser-default" || m.id === "mount-desktop-default"
    );
    if (!defaultMount) {
      return;
    }
    const provider = providers.get(defaultMount.id);
    if (!provider) {
      return;
    }
    seededDefaultRef.current = true;

    void (async () => {
      try {
        await provider.testConnection();
        const existing = await provider.list("/");
        if (existing.length === 0) {
          for (const starter of getStarterFiles()) {
            await provider.write(starter.path, starter.content);
          }
          setRefreshSignal((n) => n + 1);
        }

        const rootEntries = await provider.list("/");
        const firstTextFiles = rootEntries
          .filter((e) => e.kind === "file" && /\.(md|rr\.html?|txt)$/i.test(e.name))
          .slice(0, 3);

        if (firstTextFiles.length > 0) {
          const loadedTabs: EditorTab[] = [];
          for (const entry of firstTextFiles) {
            const readRes = await provider.read(entry.path);
            const draft = await draftBufferRef.current.getDraft(
              defaultMount.id,
              entry.path
            );
            const hasRecoveredDraft =
              draft !== null && draft.content !== readRes.content;
            loadedTabs.push({
              id: makeFileTabId(defaultMount.id, entry.path),
              mountId: defaultMount.id,
              name: entry.name,
              path: entry.path,
              content: hasRecoveredDraft ? draft.content : readRes.content,
              savedContent: readRes.content,
              version: readRes.version,
              dialectOverride: null,
            });
          }
          setTabs(loadedTabs);
          setActiveTabId(loadedTabs[0].id);
        }
      } catch {
        // Keep scratch tabs if default mount initialization fails.
      }
    })();
  }, [mounts, providers]);

  // Watch mounted Offline directories via Go fsnotify and react to external changes.
  useEffect(() => {
    if (!isDesktopRuntime()) return;
    const offlineMounts = mounts.filter(
      (m): m is Extract<MountConfig, { kind: "offline" }> => m.kind === "offline"
    );
    if (offlineMounts.length === 0) return;

    let disposed = false;
    void import("../../../bindings/rawmd/internal/offlinefs/service")
      .then((svc) => {
        if (disposed) return;
        for (const m of offlineMounts) {
          void svc.WatchDirectory(m.id, m.rootPath).catch(() => {});
        }
      })
      .catch(() => {});

    return () => {
      disposed = true;
      void import("../../../bindings/rawmd/internal/offlinefs/service")
        .then((svc) => {
          for (const m of offlineMounts) {
            void svc.UnwatchDirectory(m.id).catch(() => {});
          }
        })
        .catch(() => {});
    };
  }, [mounts]);

  useEffect(() => {
    if (!isDesktopRuntime()) return;
    let unsub: (() => void) | null = null;
    let cancelled = false;

    void import("@wailsio/runtime")
      .then(({ Events }) => {
        if (cancelled) return;
        unsub = Events.On("offlinefs:changed", (ev) => {
          const payload = ev.data as
            | { mountId?: string; path?: string; op?: string }
            | undefined;
          if (!payload?.mountId || !payload?.path) return;
          const { mountId, path, op } = payload;

          assetCacheRef.current.invalidate(mountId, path);
          setRefreshSignal((n) => n + 1);

          const openTab = tabsRef.current.find(
            (t) => t.mountId === mountId && t.path === path
          );
          if (!openTab) return;

          if (op === "remove") {
            notify(`${openTab.name} was deleted externally on disk`);
            return;
          }

          const provider = providersRef.current.get(mountId);
          if (!provider) return;

          void provider
            .read(path)
            .then((latest) => {
              if (latest.version === openTab.version) {
                return; // Change came from our own save.
              }
              const isDirty = openTab.content !== openTab.savedContent;
              if (isDirty) {
                notify(
                  `${openTab.name} changed externally on disk — Save to review diff`
                );
                return;
              }
              if (activeTabIdRef.current === openTab.id) {
                editorRef.current?.replaceDocumentContent(latest.content);
              } else {
                editorRef.current?.evictTabState(openTab.id);
              }
              setTabs((prev) =>
                prev.map((t) =>
                  t.id === openTab.id
                    ? {
                        ...t,
                        content: latest.content,
                        savedContent: latest.content,
                        version: latest.version,
                      }
                    : t
                )
              );
              notify(`Reloaded ${openTab.name} (updated on disk)`);
            })
            .catch(() => {});
        });
      })
      .catch(() => {});

    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [notify]);

  const activeTab = useMemo<EditorTab | null>(
    () => tabs.find((t) => t.id === activeTabId) ?? tabs[0] ?? null,
    [tabs, activeTabId]
  );

  const activeDialect = useMemo<DialectId>(
    () =>
      activeTab
        ? resolveDialect(
            activeTab.path,
            activeTab.content,
            activeTab.dialectOverride
          )
        : "commonmark",
    [activeTab]
  );

  const [documentOutline, setDocumentOutline] = useState<OutlineSymbol[]>([]);

  const needsOutline =
    (!settings.zenMode && showSidebar && sidebarTab === "outline") || paletteOpen;

  useEffect(() => {
    if (!activeTab) {
      setDocumentOutline([]);
      return;
    }
    if (!needsOutline) {
      return;
    }
    let cancelled = false;
    void import("@/core/navigation/outline").then(({ extractDocumentOutline }) => {
      if (!cancelled) {
        setDocumentOutline(extractDocumentOutline(activeTab.content, activeDialect));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [activeTab, activeDialect, needsOutline]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", settings.theme);
    if (!settingsHydratedRef.current) {
      return;
    }
    void saveSettingsAsync(settings);
  }, [settings]);

  const handleSaveActiveTab = useCallback(async () => {
    const tab = activeTab;
    if (!tab) {
      return;
    }

    if (!tab.mountId) {
      if (mounts.length === 0) {
        notify("Mount a directory first to save this file.");
        setShowMountModal(true);
        return;
      }
      setShowSaveAsModal(true);
      return;
    }

    const provider = providers.get(tab.mountId);
    if (!provider) {
      notify("Mounted directory is unavailable.");
      return;
    }

    try {
      const res = await provider.write(tab.path, tab.content, tab.version);
      await draftBufferRef.current.clearDraft(tab.mountId, tab.path);
      setTabs((prev) =>
        prev.map((t) =>
          t.id === tab.id
            ? { ...t, savedContent: tab.content, version: res.version }
            : t
        )
      );
      setRefreshSignal((n) => n + 1);
      notify(`Saved ${tab.name}`);
    } catch (err) {
      if (err instanceof VfsError && err.code === "CONFLICT") {
        try {
          const latest = await provider.read(tab.path);
          setConflictState({
            tabId: tab.id,
            mountId: tab.mountId,
            filePath: tab.path,
            fileName: tab.name,
            localContent: tab.content,
            remoteContent: latest.content,
            remoteVersion: latest.version,
          });
        } catch {
          notify(`Conflict: ${tab.name} changed externally. Save aborted.`);
        }
      } else {
        notify(err instanceof Error ? err.message : "Save failed");
      }
    }
  }, [activeTab, mounts, providers, notify]);

  const handleConfirmSaveAs = useCallback(
    async (mountId: string, filePath: string) => {
      const tab = activeTab;
      if (!tab) return;
      const mount = mounts.find((m) => m.id === mountId);
      const provider = providers.get(mountId);
      if (!mount || !provider) {
        throw new Error("Selected directory is unavailable.");
      }

      const res = await provider.write(filePath, tab.content);
      const newTabId = makeFileTabId(mountId, filePath);
      const newName = basename(filePath);
      editorRef.current?.evictTabState(tab.id);
      setTabs((prev) =>
        prev
          .filter((t) => t.id !== newTabId || t.id === tab.id)
          .map((t) =>
            t.id === tab.id
              ? {
                  ...t,
                  id: newTabId,
                  mountId,
                  name: newName,
                  path: filePath,
                  savedContent: tab.content,
                  version: res.version,
                }
              : t
          )
      );
      setActiveTabId(newTabId);
      setRefreshSignal((n) => n + 1);
      notify(`Saved ${newName} to ${mount.label}`);
    },
    [activeTab, mounts, providers, notify]
  );

  const openPalette = useCallback((mode: PaletteMode) => {
    setPaletteMode(mode);
    setPaletteOpen(true);
  }, []);

  const openSettingsModal = useCallback(
    (section: SettingsSectionId = "appearance") => {
      setSettingsSection(section);
      setShowSettingsModal(true);
    },
    []
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const modPressed = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();

      if (modPressed && !e.shiftKey && !e.altKey && key === "s") {
        e.preventDefault();
        void handleSaveActiveTab();
        return;
      }
      if (modPressed && e.shiftKey && !e.altKey && key === "p") {
        e.preventDefault();
        openPalette("commands");
        return;
      }
      if (modPressed && !e.shiftKey && !e.altKey && key === "p") {
        e.preventDefault();
        openPalette("files");
        return;
      }
      if (modPressed && e.shiftKey && !e.altKey && key === "o") {
        e.preventDefault();
        openPalette("outline");
        return;
      }
      if (modPressed && e.shiftKey && !e.altKey && key === "f") {
        e.preventDefault();
        setShowWorkspaceSearch(true);
        return;
      }
      if (
        modPressed &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key === "\\" || e.code === "Backslash")
      ) {
        e.preventDefault();
        setSettings((prev) => ({ ...prev, zenMode: !prev.zenMode }));
        return;
      }
      if (
        modPressed &&
        !e.shiftKey &&
        !e.altKey &&
        (e.key === "," || e.code === "Comma")
      ) {
        e.preventDefault();
        setShowSettingsModal((prev) => !prev);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [handleSaveActiveTab, openPalette]);

  const updateSettings = useCallback((patch: Partial<EditorSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  }, []);

  const replaceSettings = useCallback((next: EditorSettings) => {
    setSettings(next);
  }, []);

  const handleContentChange = useCallback((tabId: string, nextContent: string) => {
    setTabs((prev) => {
      const target = prev.find((t) => t.id === tabId);
      if (target?.mountId) {
        const existingTimer = draftTimersRef.current.get(tabId);
        if (existingTimer !== undefined) {
          window.clearTimeout(existingTimer);
        }
        const mountId = target.mountId;
        const filePath = target.path;
        const baseVersion = target.version;
        const timerId = window.setTimeout(() => {
          void draftBufferRef.current.saveDraft({
            mountId,
            path: filePath,
            content: nextContent,
            baseVersion,
          });
          draftTimersRef.current.delete(tabId);
        }, 800);
        draftTimersRef.current.set(tabId, timerId);
      }

      return prev.map((tab) =>
        tab.id === tabId ? { ...tab, content: nextContent } : tab
      );
    });
  }, []);

  const handleOpenFile = useCallback(
    async (mountId: string, filePath: string) => {
      const existingId = makeFileTabId(mountId, filePath);
      const alreadyOpen = tabs.find((t) => t.id === existingId);
      if (alreadyOpen) {
        setActiveTabId(existingId);
        return;
      }

      const provider = providers.get(mountId);
      if (!provider) {
        notify("Mounted directory is unavailable.");
        return;
      }

      if (/\.(png|jpe?g|gif|webp|avif)$/i.test(filePath)) {
        notify("Binary image asset — drop/link it inside a Markdown or HTML file.");
        return;
      }

      try {
        const readRes = await provider.read(filePath);
        const draft = await draftBufferRef.current.getDraft(mountId, filePath);
        const recovered = draft !== null && draft.content !== readRes.content;

        const nextTab: EditorTab = {
          id: existingId,
          mountId,
          name: basename(filePath),
          path: filePath,
          content: recovered ? draft.content : readRes.content,
          savedContent: readRes.content,
          version: readRes.version,
          dialectOverride: null,
        };

        setTabs((prev) => [...prev, nextTab]);
        setActiveTabId(existingId);
        if (recovered) {
          notify(`Recovered unsaved draft for ${nextTab.name}`);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : `Failed to open ${filePath}`);
      }
    },
    [tabs, providers, notify]
  );

  const handleCreateFileInMount = useCallback(
    async (mountId: string, dirPath: string, name: string) => {
      const provider = providers.get(mountId);
      if (!provider) {
        return;
      }
      const fullPath = joinPath(dirPath, name);
      const dialect = resolveDialect(fullPath, "");
      const titleStem = stripDialectExtension(name);
      const starter =
        dialect === "royalroad"
          ? `<h1>${titleStem}</h1>\n\n<p></p>\n`
          : `# ${titleStem}\n\n`;

      await provider.write(fullPath, starter);
      setRefreshSignal((n) => n + 1);
      await handleOpenFile(mountId, fullPath);
    },
    [providers, handleOpenFile]
  );

  const handleCreateFolderInMount = useCallback(
    async (mountId: string, dirPath: string, name: string) => {
      const provider = providers.get(mountId);
      if (!provider) {
        return;
      }
      await provider.mkdir(joinPath(dirPath, name));
      setRefreshSignal((n) => n + 1);
    },
    [providers]
  );

  const handleRenameEntry = useCallback(
    async (mountId: string, oldPath: string, newPath: string) => {
      const provider = providers.get(mountId);
      if (!provider) {
        return;
      }
      await provider.rename(oldPath, newPath);
      assetCacheRef.current.invalidate(mountId, oldPath);
      await draftBufferRef.current.clearDraft(mountId, oldPath);

      const oldTabId = makeFileTabId(mountId, oldPath);
      const newTabId = makeFileTabId(mountId, newPath);
      setTabs((prev) =>
        prev.map((t) =>
          t.id === oldTabId
            ? { ...t, id: newTabId, path: newPath, name: basename(newPath) }
            : t
        )
      );
      if (activeTabId === oldTabId) {
        setActiveTabId(newTabId);
      }
      setRefreshSignal((n) => n + 1);
      notify(`Moved to ${newPath}`);
    },
    [providers, activeTabId, notify]
  );

  const handleDeleteEntry = useCallback(
    async (mountId: string, entry: FileEntry) => {
      const provider = providers.get(mountId);
      if (!provider) {
        return;
      }
      await provider.delete(entry.path, entry.kind === "directory");
      assetCacheRef.current.invalidate(mountId, entry.path);
      clearWorkspaceFileCache(mountId);
      await draftBufferRef.current.clearDraft(mountId, entry.path);

      const dirPrefix = entry.path === "/" ? "/" : `${entry.path}/`;
      const isAffectedTab = (tab: EditorTab) => {
        if (tab.mountId !== mountId) return false;
        if (entry.kind === "directory") {
          return tab.path === entry.path || tab.path.startsWith(dirPrefix);
        }
        return tab.path === entry.path;
      };

      const deletedTabs = tabsRef.current.filter(isAffectedTab);
      if (deletedTabs.length > 0) {
        const deletedIds = new Set(deletedTabs.map((t) => t.id));
        for (const tab of deletedTabs) {
          const timer = draftTimersRef.current.get(tab.id);
          if (timer !== undefined) {
            window.clearTimeout(timer);
            draftTimersRef.current.delete(tab.id);
          }
          editorRef.current?.evictTabState(tab.id);
          void draftBufferRef.current.clearDraft(mountId, tab.path);
        }

        setTabs((prev) => {
          const activeIdx = prev.findIndex((t) => t.id === activeTabIdRef.current);
          const remaining = prev.filter((t) => !deletedIds.has(t.id));
          if (remaining.length === 0) {
            setActiveTabId("");
            setShowConverterModal(false);
            setShowSaveAsModal(false);
          } else if (deletedIds.has(activeTabIdRef.current)) {
            const fallback =
              remaining[Math.min(Math.max(0, activeIdx - 1), remaining.length - 1)] ??
              remaining[0];
            setActiveTabId(fallback.id);
          }
          return remaining;
        });

        setConflictState((prev) =>
          prev && deletedIds.has(prev.tabId) ? null : prev
        );
      }

      setRefreshSignal((n) => n + 1);
      notify(`Deleted ${entry.name}`);
    },
    [providers, notify]
  );

  const handleAddMount = useCallback(
    async (submission: MountSubmission) => {
      const { config, secret, webPersistence, passphrase } = submission;
      if (secret) {
        await sharedCredentialVault.setSecret(config.id, secret, {
          persistence: webPersistence,
          passphrase,
        });
      }
      const provider = await createProvider(config);
      const test = await provider.testConnection();
      if (!test.ok) {
        if (secret) {
          await sharedCredentialVault.deleteSecret(config.id);
        }
        await refreshVaultState();
        throw new Error(test.message);
      }
      await refreshVaultState();
      setMounts((prev) => {
        const next = [...prev, config];
        void saveMountsAsync(next);
        return next;
      });
      notify(test.message);
    },
    [notify, refreshVaultState]
  );

  const handleUnmount = useCallback(
    (mountId: string) => {
      if (isDefaultMount(mountId)) {
        return;
      }
      assetCacheRef.current.revokeMount(mountId);
      clearWorkspaceFileCache(mountId);
      void sharedCredentialVault
        .deleteSecret(mountId)
        .finally(() => void refreshVaultState());
      setMounts((prev) => {
        const next = prev.filter((m) => m.id !== mountId);
        void saveMountsAsync(next);
        return next;
      });
      notify("Unmounted directory");
    },
    [notify, refreshVaultState]
  );

  const handleResolveKeepLocal = useCallback(
    async (conflict: ConflictState) => {
      const provider = providers.get(conflict.mountId);
      if (!provider) return;
      const res = await provider.write(
        conflict.filePath,
        conflict.localContent,
        conflict.remoteVersion
      );
      await draftBufferRef.current.clearDraft(conflict.mountId, conflict.filePath);
      setTabs((prev) =>
        prev.map((t) =>
          t.id === conflict.tabId
            ? { ...t, savedContent: conflict.localContent, version: res.version }
            : t
        )
      );
      setConflictState(null);
      setRefreshSignal((n) => n + 1);
      notify(`Overwrote remote ${conflict.fileName} with local edits`);
    },
    [providers, notify]
  );

  const handleResolveTakeRemote = useCallback(
    async (conflict: ConflictState) => {
      await draftBufferRef.current.clearDraft(conflict.mountId, conflict.filePath);
      if (activeTab?.id === conflict.tabId) {
        editorRef.current?.replaceDocumentContent(conflict.remoteContent);
      } else {
        editorRef.current?.evictTabState(conflict.tabId);
      }
      setTabs((prev) =>
        prev.map((t) =>
          t.id === conflict.tabId
            ? {
                ...t,
                content: conflict.remoteContent,
                savedContent: conflict.remoteContent,
                version: conflict.remoteVersion,
              }
            : t
        )
      );
      setConflictState(null);
      notify(`Loaded latest remote version of ${conflict.fileName}`);
    },
    [activeTab?.id, notify]
  );

  const handleResolveSaveCopy = useCallback(
    async (conflict: ConflictState) => {
      const provider = providers.get(conflict.mountId);
      if (!provider) return;
      const { stem, ext } = splitDialectExtension(conflict.fileName);
      const copyName = ext
        ? `${stem}.conflict-copy${ext}`
        : `${conflict.fileName}.conflict-copy`;
      const copyPath = joinPath(dirname(conflict.filePath), copyName);
      await provider.write(copyPath, conflict.localContent);
      setConflictState(null);
      setRefreshSignal((n) => n + 1);
      await handleOpenFile(conflict.mountId, copyPath);
      notify(`Saved local edits as ${copyName}`);
    },
    [providers, handleOpenFile, notify]
  );

  const handleCreateTab = useCallback((dialect: DialectId) => {
    const meta = DIALECT_META[dialect];
    const ext = meta.defaultExtension;
    const existingNames = new Set(
      tabsRef.current.map((t) => t.name.toLowerCase())
    );
    let name = `untitled${ext}`;
    let suffix = 2;
    while (existingNames.has(name.toLowerCase())) {
      name = `untitled-${suffix}${ext}`;
      suffix++;
    }
    const index = newTabCounterRef.current++;
    const id = `tab-new-${Date.now()}-${index}`;
    const starterContent =
      dialect === "royalroad"
        ? "<h1>Untitled Chapter</h1>\n\n<p></p>\n"
        : "# Untitled\n\n";

    const newTab: EditorTab = {
      id,
      mountId: null,
      name,
      path: `/${name}`,
      content: starterContent,
      savedContent: starterContent,
      dialectOverride: null,
    };

    setTabs((prev) => [...prev, newTab]);
    setActiveTabId(id);
    requestAnimationFrame(() => editorRef.current?.focus());
  }, []);

  const handleCloseTab = useCallback(
    (tabId: string) => {
      editorRef.current?.evictTabState(tabId);
      setTabs((prev) => {
        const idx = prev.findIndex((t) => t.id === tabId);
        const remaining = prev.filter((t) => t.id !== tabId);
        if (remaining.length === 0) {
          setActiveTabId("");
          setShowConverterModal(false);
          setShowSaveAsModal(false);
        } else if (tabId === activeTabId) {
          const fallback = remaining[Math.max(0, idx - 1)] ?? remaining[0];
          setActiveTabId(fallback.id);
        }
        return remaining;
      });
    },
    [activeTabId]
  );

  const handleSelectDialect = useCallback(
    (nextDialect: DialectId) => {
      if (!activeTab) return;
      const targetId = activeTab.id;
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === targetId
            ? { ...tab, dialectOverride: nextDialect }
            : tab
        )
      );
    },
    [activeTab]
  );

  const handleImageFile = useCallback(
    async (file: File) => {
      if (!activeTab) return;
      const targetMountId = activeTab.mountId ?? mounts[0]?.id ?? null;
      if (!targetMountId) {
        notify("Mount a directory first to save pasted or dropped images.");
        return;
      }
      const mount = mounts.find((m) => m.id === targetMountId);
      const provider = providers.get(targetMountId);
      if (!mount || !provider) {
        return;
      }

      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const filename = sanitizeAssetFilename(file.name || "image", file.type);
        const assetPath = joinPath(mount.assetsDir || "/assets", filename);
        await provider.writeBytes(assetPath, bytes, file.type || "image/png");
        assetCacheRef.current.invalidate(mount.id, assetPath);

        const relPath = computeRelativeAssetPath(dirname(activeTab.path), assetPath);
        const alt = (file.name || "image").replace(/\.[^.]+$/, "");
        const markup = formatImageMarkup(activeDialect, relPath, alt);
        editorRef.current?.insertTextAtCursor(markup);
        setRefreshSignal((n) => n + 1);
        notify(`Saved image to ${assetPath}`);
      } catch (err) {
        notify(err instanceof Error ? err.message : "Failed to save image");
      }
    },
    [activeTab, activeDialect, mounts, providers, notify]
  );

  const handleSaveConvertedAsNewFile = useCallback(
    async (targetDialect: DialectId, suggestedName: string, content: string) => {
      const targetMountId = activeTab?.mountId ?? mounts[0]?.id ?? null;
      if (targetMountId) {
        const provider = providers.get(targetMountId);
        if (provider) {
          const targetPath = joinPath(
            dirname(activeTab?.path ?? "/"),
            suggestedName
          );
          await provider.write(targetPath, content);
          setRefreshSignal((n) => n + 1);
          await handleOpenFile(targetMountId, targetPath);
          notify(`Saved converted copy to ${targetPath}`);
          return;
        }
      }

      const id = `tab-conv-${Date.now()}`;
      const newTab: EditorTab = {
        id,
        mountId: null,
        name: suggestedName,
        path: `/${suggestedName}`,
        content,
        savedContent: content,
        dialectOverride: targetDialect,
      };
      setTabs((prev) => [...prev, newTab]);
      setActiveTabId(id);
      notify(`Opened converted copy (${suggestedName})`);
    },
    [activeTab, mounts, providers, handleOpenFile, notify]
  );

  const handleReplaceWithConverted = useCallback(
    async (targetDialect: DialectId, content: string) => {
      if (!activeTab) return;
      const targetId = activeTab.id;
      editorRef.current?.replaceDocumentContent(content);
      setTabs((prev) =>
        prev.map((tab) =>
          tab.id === targetId
            ? { ...tab, content, dialectOverride: targetDialect }
            : tab
        )
      );
      notify(`Converted buffer to ${DIALECT_META[targetDialect].shortLabel} (Ctrl+Z to undo)`);
    },
    [activeTab, notify]
  );

  const handleJumpToLine = useCallback((line: number, col = 1) => {
    editorRef.current?.goToLine(line, col);
  }, []);

  const searchableOpenTabs = useMemo<SearchableOpenTab[]>(() => {
    const mountLabels = new Map(mounts.map((m) => [m.id, m.label]));
    return tabs.map((t) => ({
      tabId: t.id,
      mountId: t.mountId,
      mountLabel: t.mountId ? (mountLabels.get(t.mountId) ?? "Mounted") : "Scratch",
      path: t.path,
      name: t.name,
      content: t.content,
    }));
  }, [tabs, mounts]);

  const handleSelectSearchHit = useCallback(
    async (hit: WorkspaceSearchHit) => {
      if (hit.mountId) {
        await handleOpenFile(hit.mountId, hit.path);
      } else if (hit.tabId) {
        setActiveTabId(hit.tabId);
      }
      requestAnimationFrame(() => {
        editorRef.current?.goToLine(hit.line, hit.col);
      });
    },
    [handleOpenFile]
  );

  const mod = modKeyLabel();
  const paletteCommands = useMemo<PaletteCommand[]>(
    () => [
      {
        id: "file-save",
        label: "Save Active File",
        category: "File",
        shortcut: `${mod}+S`,
        run: () => void handleSaveActiveTab(),
      },
      {
        id: "file-mount",
        label: "Mount Directory...",
        category: "Directories",
        run: () => setShowMountModal(true),
      },
      {
        id: "nav-quick-open",
        label: "Quick Open File...",
        category: "Navigation",
        shortcut: `${mod}+P`,
        run: () => openPalette("files"),
      },
      {
        id: "nav-outline",
        label: "Go to Heading / Symbol in Document...",
        category: "Navigation",
        shortcut: `${mod}+Shift+O`,
        run: () => openPalette("outline"),
      },
      {
        id: "nav-workspace-search",
        label: "Search Across Mounted Directories...",
        category: "Navigation",
        shortcut: `${mod}+Shift+F`,
        run: () => setShowWorkspaceSearch(true),
      },
      {
        id: "dialect-convert",
        label: "Convert Document Dialect...",
        category: "Dialect",
        run: () => {
          if (tabsRef.current.length === 0) {
            notify("Open a document first to convert its dialect.");
            return;
          }
          setShowConverterModal(true);
        },
      },
      {
        id: "view-sidebar",
        label: "Toggle Sidebar (Directories / Outline)",
        category: "View",
        run: () => setShowSidebar((v) => !v),
      },
      {
        id: "view-outline-tab",
        label: "Focus Document Outline Sidebar",
        category: "View",
        run: () => {
          setShowSidebar(true);
          setSidebarTab("outline");
        },
      },
      {
        id: "view-preview",
        label: "Toggle Split Live Preview",
        category: "View",
        run: () => setShowPreview((v) => !v),
      },
      {
        id: "view-zen",
        label: "Toggle Zen Mode",
        category: "View",
        shortcut: `${mod}+\\`,
        run: () => setSettings((prev) => ({ ...prev, zenMode: !prev.zenMode })),
      },
      {
        id: "settings-open",
        label: "Open Settings...",
        category: "Settings",
        shortcut: `${mod}+,`,
        run: () => openSettingsModal("appearance"),
      },
      {
        id: "settings-json",
        label: "Edit settings.json...",
        category: "Settings",
        run: () => openSettingsModal("json"),
      },
      ...(!isDesktopRuntime() && vaultState === "locked"
        ? [
            {
              id: "vault-unlock",
              label: "Unlock Browser Credential Vault...",
              category: "Vault",
              run: () => setShowVaultUnlock(true),
            },
          ]
        : []),
      ...(!isDesktopRuntime() && vaultState === "unlocked"
        ? [
            {
              id: "vault-lock",
              label: "Lock Browser Credential Vault",
              category: "Vault",
              run: () => handleLockVault(),
            },
          ]
        : []),
      {
        id: "help-about",
        label: "About rawmd",
        category: "Help",
        run: () => setShowAboutModal(true),
      },
      {
        id: "view-typewriter",
        label: "Toggle Typewriter Scroll",
        category: "View",
        run: () =>
          setSettings((prev) => ({
            ...prev,
            typewriterMode: !prev.typewriterMode,
          })),
      },
      {
        id: "editor-fold-all",
        label: "Fold All Sections",
        category: "Editor",
        run: () => editorRef.current?.foldAllSections(),
      },
      {
        id: "editor-unfold-all",
        label: "Unfold All Sections",
        category: "Editor",
        run: () => editorRef.current?.unfoldAllSections(),
      },
      ...DIALECT_LIST.map((d) => ({
        id: `dialect-switch-${d.id}`,
        label: `Switch Active Dialect to ${d.label}`,
        category: "Dialect",
        run: () => handleSelectDialect(d.id),
      })),
      ...DIALECT_LIST.map((d) => ({
        id: `buffer-new-${d.id}`,
        label: `New ${d.shortLabel} Buffer (${d.defaultExtension})`,
        category: "File",
        run: () => handleCreateTab(d.id),
      })),
      {
        id: "theme-dark",
        label: "Switch Theme: Midnight (Dark)",
        category: "Theme",
        run: () => updateSettings({ theme: "dark" }),
      },
      {
        id: "theme-light",
        label: "Switch Theme: Paper (Light)",
        category: "Theme",
        run: () => updateSettings({ theme: "light" }),
      },
      {
        id: "theme-sepia",
        label: "Switch Theme: Warm Sepia",
        category: "Theme",
        run: () => updateSettings({ theme: "sepia" }),
      },
      {
        id: "theme-true-black",
        label: "Switch Theme: True Black (OLED)",
        category: "Theme",
        run: () => updateSettings({ theme: "true-black" }),
      },
    ],
    [
      mod,
      handleSaveActiveTab,
      openPalette,
      handleSelectDialect,
      handleCreateTab,
      updateSettings,
      openSettingsModal,
      notify,
      vaultState,
      handleLockVault,
    ]
  );

  const activeIsDirty = Boolean(activeTab && isTabUnsaved(activeTab));
  const activeProvider = activeTab?.mountId
    ? providers.get(activeTab.mountId) ?? null
    : null;

  const effectiveSidebarWidth = clampSidebarWidth(
    dragSidebarWidth ?? settings.sidebarWidth
  );
  const isSidebarVisible = !settings.zenMode && showSidebar;

  const handleSidebarResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    sidebarResizeRef.current = {
      startX: e.clientX,
      startWidth: effectiveSidebarWidth,
    };
    setDragSidebarWidth(effectiveSidebarWidth);
  };

  const handleSidebarResizeMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = sidebarResizeRef.current;
    if (!drag) return;
    const nextWidth = clampSidebarWidth(drag.startWidth + (e.clientX - drag.startX));
    setDragSidebarWidth(nextWidth);
  };

  const finishSidebarResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = sidebarResizeRef.current;
    if (!drag) return;
    sidebarResizeRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    const finalWidth = clampSidebarWidth(drag.startWidth + (e.clientX - drag.startX));
    setDragSidebarWidth(null);
    updateSettings({ sidebarWidth: finalWidth });
  };

  const handleSidebarResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "ArrowLeft") {
      e.preventDefault();
      updateSettings({ sidebarWidth: clampSidebarWidth(effectiveSidebarWidth - 16) });
    } else if (e.key === "ArrowRight") {
      e.preventDefault();
      updateSettings({ sidebarWidth: clampSidebarWidth(effectiveSidebarWidth + 16) });
    } else if (e.key === "Home") {
      e.preventDefault();
      updateSettings({ sidebarWidth: SIDEBAR_DEFAULT_WIDTH });
    }
  };

  const handleActivitySidebarClick = useCallback(
    (tab: "directories" | "outline") => {
      if (showSidebar && sidebarTab === tab) {
        setShowSidebar(false);
        return;
      }
      setShowSidebar(true);
      setSidebarTab(tab);
    },
    [showSidebar, sidebarTab]
  );

  const handleFocusSidebarTab = useCallback(
    (tab: "directories" | "outline") => {
      setShowSidebar(true);
      setSidebarTab(tab);
    },
    []
  );

  return (
    <Tooltip.Provider delay={300}>
      <div className={styles.workbench}>
        {!settings.zenMode ? (
          <header className={styles.header}>
            <div className={styles.tabStrip}>
              <AppMenu
                hasActiveTab={activeTab !== null}
                activeDialect={activeDialect}
                showSidebar={showSidebar}
                showPreview={showPreview}
                settings={settings}
                onCreateTab={handleCreateTab}
                onSave={() => void handleSaveActiveTab()}
                onSaveAs={() => {
                  if (!activeTab) return;
                  if (mounts.length === 0) {
                    notify("Mount a directory first to save this file.");
                    setShowMountModal(true);
                    return;
                  }
                  setShowSaveAsModal(true);
                }}
                onMountDirectory={() => setShowMountModal(true)}
                onQuickOpen={() => openPalette("files")}
                onCloseActiveTab={() => {
                  if (activeTab) handleCloseTab(activeTab.id);
                }}
                onFindReplace={() => editorRef.current?.openFindReplace()}
                onSearchWorkspace={() => setShowWorkspaceSearch(true)}
                onFoldAll={() => editorRef.current?.foldAllSections()}
                onUnfoldAll={() => editorRef.current?.unfoldAllSections()}
                onSetShowSidebar={setShowSidebar}
                onFocusSidebarTab={handleFocusSidebarTab}
                onSetShowPreview={setShowPreview}
                onUpdateSettings={updateSettings}
                onSelectDialect={handleSelectDialect}
                onOpenConverter={() => setShowConverterModal(true)}
                onOpenCommandPalette={() => openPalette("commands")}
                onOpenSettings={openSettingsModal}
                onOpenAbout={() => setShowAboutModal(true)}
              />

              {tabs.map((tab) => {
                const isActive = tab.id === activeTab?.id;
                const isDirty = isTabUnsaved(tab);
                const tabDialect = resolveDialect(
                  tab.path,
                  tab.content,
                  tab.dialectOverride
                );
                const isHtml = DIALECT_META[tabDialect].isHtml;

                return (
                  <div
                    key={tab.id}
                    onClick={() => setActiveTabId(tab.id)}
                    role="tab"
                    aria-selected={isActive}
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        setActiveTabId(tab.id);
                      }
                    }}
                    className={`${styles.tab} ${isActive ? styles.tabActive : ""}`}
                  >
                    {isHtml ? (
                      <FileCode2 className={styles.tabIconHtml} />
                    ) : (
                      <FileText className={styles.tabIconMd} />
                    )}
                    <span className={styles.tabTitle}>{tab.name}</span>
                    {isDirty && (
                      <AppTooltip content="Unsaved changes">
                        <span className={styles.dirtyDot} aria-label="Unsaved changes" />
                      </AppTooltip>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleCloseTab(tab.id);
                      }}
                      aria-label={`Close ${tab.name}`}
                      className={styles.tabCloseButton}
                    >
                      <X className={styles.closeIcon} />
                    </button>
                  </div>
                );
              })}

              <Menu.Root>
                <AppTooltip content="New tab">
                  <Menu.Trigger
                    className={styles.iconButton}
                    aria-label="New tab"
                  >
                    <Plus className={styles.plusIcon} />
                  </Menu.Trigger>
                </AppTooltip>
                <Menu.Portal>
                  <Menu.Positioner
                    side="bottom"
                    align="start"
                    sideOffset={6}
                    className={styles.menuPositioner}
                  >
                    <Menu.Popup className={styles.menuPopup}>
                      <Menu.Group>
                        <Menu.GroupLabel className={styles.menuHeader}>
                          New Tab by Dialect
                        </Menu.GroupLabel>
                        {DIALECT_LIST.map((d) => (
                          <Menu.Item
                            key={d.id}
                            className={styles.menuItem}
                            onClick={() => handleCreateTab(d.id)}
                          >
                            <span>{d.shortLabel}</span>
                            <span className={styles.extensionTag}>
                              {d.defaultExtension}
                            </span>
                          </Menu.Item>
                        ))}
                      </Menu.Group>
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.Root>
            </div>

            <div className={styles.toolbar}>
              <ToolbarAction
                label={`Save (${mod}+S)`}
                onClick={() => void handleSaveActiveTab()}
                active={activeIsDirty}
                disabled={!activeTab}
              >
                <Save className={styles.actionIcon} />
                <span className={styles.toolbarLabel}>Save</span>
              </ToolbarAction>

              <ToolbarAction
                label="Convert Dialect (with data-loss check)"
                onClick={() => setShowConverterModal(true)}
                disabled={!activeTab}
              >
                <ArrowLeftRight className={styles.actionIcon} />
                <span className={styles.toolbarLabel}>Convert</span>
              </ToolbarAction>

              <AppTooltip content="Toggle Split Live Preview">
                <Toggle
                  pressed={showPreview}
                  onPressedChange={setShowPreview}
                  className={styles.iconButton}
                  aria-label="Toggle Split Live Preview"
                >
                  <Columns2 className={styles.actionIcon} />
                  <span className={styles.toolbarLabel}>Preview</span>
                </Toggle>
              </AppTooltip>

              <ToolbarAction
                label={`Find & Replace (${mod}+F)`}
                onClick={() => editorRef.current?.openFindReplace()}
                disabled={!activeTab}
              >
                <Search className={styles.actionIcon} />
              </ToolbarAction>

              <ToolbarAction
                label={`Enter Zen Mode (${mod}+\\)`}
                onClick={() => updateSettings({ zenMode: true })}
              >
                <Maximize2 className={styles.actionIcon} />
              </ToolbarAction>
            </div>
          </header>
        ) : (
          <AppTooltip content={`Exit Zen Mode (${mod}+\\)`} side="bottom" align="end">
            <button
              type="button"
              onClick={() => updateSettings({ zenMode: false })}
              className={styles.zenExitButton}
            >
              <Minimize2 className={styles.actionIcon} />
              <span>Exit Zen</span>
            </button>
          </AppTooltip>
        )}

        <div className={styles.workspaceBody}>
          {!settings.zenMode && (
            <nav className={styles.activityRail} aria-label="Workspace navigation">
              <div className={styles.railGroup}>
                <AppTooltip content="Directories" side="right">
                  <button
                    type="button"
                    className={`${styles.railButton} ${
                      isSidebarVisible && sidebarTab === "directories"
                        ? styles.railButtonActive
                        : ""
                    }`}
                    onClick={() => handleActivitySidebarClick("directories")}
                    aria-label="Directories"
                    aria-pressed={isSidebarVisible && sidebarTab === "directories"}
                  >
                    <FolderTree className={styles.railIcon} />
                  </button>
                </AppTooltip>

                <AppTooltip content="Document Outline" side="right">
                  <button
                    type="button"
                    className={`${styles.railButton} ${
                      isSidebarVisible && sidebarTab === "outline"
                        ? styles.railButtonActive
                        : ""
                    }`}
                    onClick={() => handleActivitySidebarClick("outline")}
                    aria-label="Document Outline"
                    aria-pressed={isSidebarVisible && sidebarTab === "outline"}
                  >
                    <ListTree className={styles.railIcon} />
                  </button>
                </AppTooltip>

                <AppTooltip
                  content={`Search Across Directories (${mod}+Shift+F)`}
                  side="right"
                >
                  <button
                    type="button"
                    className={`${styles.railButton} ${
                      showWorkspaceSearch ? styles.railButtonActive : ""
                    }`}
                    onClick={() => setShowWorkspaceSearch(true)}
                    aria-label="Search Across Directories"
                  >
                    <FolderSearch className={styles.railIcon} />
                  </button>
                </AppTooltip>

                <AppTooltip
                  content={`Command Palette (${mod}+Shift+P)`}
                  side="right"
                >
                  <button
                    type="button"
                    className={`${styles.railButton} ${
                      paletteOpen ? styles.railButtonActive : ""
                    }`}
                    onClick={() => openPalette("commands")}
                    aria-label="Command Palette"
                  >
                    <Terminal className={styles.railIcon} />
                  </button>
                </AppTooltip>
              </div>

              <div className={styles.railBottom}>
                {!isDesktopRuntime() && vaultState !== "none" && (
                  <AppTooltip
                    content={
                      vaultState === "locked"
                        ? "Unlock Browser Vault"
                        : "Lock Browser Vault"
                    }
                    side="right"
                  >
                    <button
                      type="button"
                      className={`${styles.railButton} ${
                        vaultState === "locked"
                          ? styles.railButtonWarn
                          : styles.railButtonUnlocked
                      }`}
                      onClick={() => {
                        if (vaultState === "locked") {
                          setShowVaultUnlock(true);
                        } else {
                          handleLockVault();
                        }
                      }}
                      aria-label={
                        vaultState === "locked"
                          ? "Unlock Browser Vault"
                          : "Lock Browser Vault"
                      }
                    >
                      {vaultState === "locked" ? (
                        <Lock className={styles.railIcon} />
                      ) : (
                        <LockOpen className={styles.railIcon} />
                      )}
                    </button>
                  </AppTooltip>
                )}

                <AppTooltip content={`Settings (${mod}+,)`} side="right">
                  <button
                    type="button"
                    className={`${styles.railButton} ${
                      showSettingsModal ? styles.railButtonActive : ""
                    }`}
                    onClick={() => openSettingsModal("appearance")}
                    aria-label="Settings"
                    aria-pressed={showSettingsModal}
                  >
                    <Settings className={styles.railIcon} />
                  </button>
                </AppTooltip>
              </div>
            </nav>
          )}

          <div
            className={`${styles.sidebarShell} ${
              !isSidebarVisible ? styles.sidebarShellCollapsed : ""
            } ${dragSidebarWidth !== null ? styles.sidebarShellResizing : ""}`}
            style={{ "--sidebar-width": `${effectiveSidebarWidth}px` } as React.CSSProperties}
            inert={!isSidebarVisible ? true : undefined}
            aria-hidden={!isSidebarVisible}
          >
            <div className={styles.sidebarInner}>
              <div
                className={styles.sidebarPanel}
                hidden={sidebarTab !== "directories"}
              >
                <FileExplorer
                  mounts={mounts}
                  providers={providers}
                  lockedMountIds={lockedMountIds}
                  activeMountId={activeTab?.mountId ?? null}
                  activePath={activeTab?.path ?? null}
                  exportDir={settings.exportDir}
                  refreshSignal={refreshSignal}
                  onOpenMountModal={() => setShowMountModal(true)}
                  onUnlockVault={() => setShowVaultUnlock(true)}
                  onUnmount={handleUnmount}
                  onOpenFile={(mId, p) => void handleOpenFile(mId, p)}
                  onCreateFile={handleCreateFileInMount}
                  onCreateFolder={handleCreateFolderInMount}
                  onRenameEntry={handleRenameEntry}
                  onDeleteEntry={handleDeleteEntry}
                  onNotify={notify}
                />
              </div>

              <div
                className={styles.sidebarPanel}
                hidden={sidebarTab !== "outline"}
              >
                <div className={styles.sidebarPanelHeader}>
                  <span className={styles.sidebarPanelTitle}>Outline</span>
                </div>
                <OutlinePanel
                  symbols={documentOutline}
                  onSelectLine={(line) => handleJumpToLine(line)}
                />
              </div>
            </div>
          </div>

          {isSidebarVisible && (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              aria-valuemin={SIDEBAR_MIN_WIDTH}
              aria-valuemax={SIDEBAR_MAX_WIDTH}
              aria-valuenow={effectiveSidebarWidth}
              tabIndex={0}
              className={`${styles.sidebarResizer} ${
                dragSidebarWidth !== null ? styles.sidebarResizerActive : ""
              }`}
              onPointerDown={handleSidebarResizeStart}
              onPointerMove={handleSidebarResizeMove}
              onPointerUp={finishSidebarResize}
              onPointerCancel={finishSidebarResize}
              onDoubleClick={() => updateSettings({ sidebarWidth: SIDEBAR_DEFAULT_WIDTH })}
              onKeyDown={handleSidebarResizeKeyDown}
            />
          )}

          <main className={styles.editorArea}>
            {activeTab ? (
              <CodeEditor
                ref={editorRef}
                tabId={activeTab.id}
                initialContent={activeTab.content}
                dialect={activeDialect}
                settings={settings}
                onChange={handleContentChange}
                onStatsChange={setStats}
                onDiagnosticsChange={setDiagnostics}
                onScrollRatio={(ratio) => previewRef.current?.scrollToRatio(ratio)}
                onImageFile={handleImageFile}
              />
            ) : (
              <div className={styles.emptyWorkspace}>
                <AppIcon size={48} className={styles.emptyLogo} />
                <h2 className={styles.emptyTitle}>No open documents</h2>
                <p className={styles.emptySubtitle}>
                  Create a new tab or pick a file from Directories to start writing.
                </p>
                <div className={styles.emptyActions}>
                  <button
                    type="button"
                    className={styles.emptyActionButton}
                    onClick={() => handleCreateTab("commonmark")}
                  >
                    <span className={styles.emptyActionLeft}>
                      <Plus size={14} />
                      <span>New Tab</span>
                    </span>
                    <span className={styles.emptyShortcut}>.md</span>
                  </button>
                  <button
                    type="button"
                    className={styles.emptyActionButton}
                    onClick={() => openPalette("files")}
                  >
                    <span className={styles.emptyActionLeft}>
                      <FileText size={14} />
                      <span>Quick Open File</span>
                    </span>
                    <span className={styles.emptyShortcut}>{mod}+P</span>
                  </button>
                  <button
                    type="button"
                    className={styles.emptyActionButton}
                    onClick={() => setShowWorkspaceSearch(true)}
                  >
                    <span className={styles.emptyActionLeft}>
                      <FolderSearch size={14} />
                      <span>Search Workspace</span>
                    </span>
                    <span className={styles.emptyShortcut}>{mod}+Shift+F</span>
                  </button>
                  <button
                    type="button"
                    className={styles.emptyActionButton}
                    onClick={() => setShowMountModal(true)}
                  >
                    <span className={styles.emptyActionLeft}>
                      <FolderTree size={14} />
                      <span>Mount Directory</span>
                    </span>
                  </button>
                </div>
              </div>
            )}
          </main>

          {!settings.zenMode && showPreview && activeTab && (
            <div className={styles.previewArea}>
              <Suspense fallback={null}>
                <PreviewPane
                  ref={previewRef}
                  source={activeTab.content}
                  dialect={activeDialect}
                  documentPath={activeTab.path}
                  provider={activeProvider}
                  assetCache={assetCacheRef.current}
                  appTheme={settings.theme}
                  onScrollRatio={(ratio) => editorRef.current?.scrollToRatio(ratio)}
                  onNotify={notify}
                />
              </Suspense>
            </div>
          )}
        </div>

        {!settings.zenMode && (
          <StatusBar
            hasDocument={activeTab !== null}
            dialect={activeDialect}
            isDialectOverridden={Boolean(activeTab && activeTab.dialectOverride !== null)}
            stats={stats}
            diagnostics={diagnostics}
            settings={settings}
            statusMessage={statusMessage}
            onSelectDialect={handleSelectDialect}
            onToggleSetting={(key) =>
              updateSettings({ [key]: !settings[key] } as Partial<EditorSettings>)
            }
          />
        )}

        <Suspense fallback={null}>
          {mountModalLoaded && (
            <MountModal
              open={showMountModal}
              onOpenChange={setShowMountModal}
              defaultStorageDir={defaultStorageDir}
              onAddMount={handleAddMount}
            />
          )}

          {saveAsModalLoaded && activeTab && (
            <SaveAsModal
              open={showSaveAsModal}
              onOpenChange={setShowSaveAsModal}
              initialFileName={activeTab.name}
              mounts={mounts}
              onConfirm={handleConfirmSaveAs}
            />
          )}

          {converterModalLoaded && activeTab && (
            <ConverterModal
              open={showConverterModal}
              onOpenChange={setShowConverterModal}
              source={activeTab.content}
              fileName={activeTab.name}
              fromDialect={activeDialect}
              onSaveAsNewFile={handleSaveConvertedAsNewFile}
              onReplaceCurrent={handleReplaceWithConverted}
              onNotify={notify}
            />
          )}

          {conflictModalLoaded && (
            <ConflictModal
              conflict={conflictState}
              theme={settings.theme}
              onClose={() => setConflictState(null)}
              onKeepLocal={handleResolveKeepLocal}
              onTakeRemote={handleResolveTakeRemote}
              onSaveLocalAsCopy={handleResolveSaveCopy}
            />
          )}

          {vaultUnlockLoaded && (
            <VaultUnlockModal
              open={showVaultUnlock}
              onOpenChange={setShowVaultUnlock}
              onUnlock={handleUnlockVault}
              onOpenVaultSettings={() => openSettingsModal("storage")}
            />
          )}

          {settingsModalLoaded && (
            <SettingsModal
              open={showSettingsModal}
              initialSection={settingsSection}
              onOpenChange={setShowSettingsModal}
              settings={settings}
              desktopPaths={desktopPaths}
              vaultState={vaultState}
              vaultMountCount={encryptedMountIds.size}
              onUnlockVault={() => setShowVaultUnlock(true)}
              onLockVault={handleLockVault}
              onResetVault={handleResetVault}
              onChange={updateSettings}
              onReplaceSettings={replaceSettings}
              onNotify={notify}
            />
          )}

          {aboutModalLoaded && (
            <AboutModal
              open={showAboutModal}
              onOpenChange={setShowAboutModal}
            />
          )}

          {paletteLoaded && (
            <CommandPalette
              open={paletteOpen}
              initialMode={paletteMode}
              onOpenChange={setPaletteOpen}
              commands={paletteCommands}
              outline={documentOutline}
              mounts={unlockedMounts}
              providers={providers}
              cacheVersion={refreshSignal}
              onOpenFile={(mId, p) => void handleOpenFile(mId, p)}
              onJumpToLine={(line) => handleJumpToLine(line)}
            />
          )}

          {workspaceSearchLoaded && (
            <WorkspaceSearchModal
              open={showWorkspaceSearch}
              onOpenChange={setShowWorkspaceSearch}
              mounts={unlockedMounts}
              providers={providers}
              openTabs={searchableOpenTabs}
              onSelectHit={(hit) => void handleSelectSearchHit(hit)}
            />
          )}
        </Suspense>
      </div>
    </Tooltip.Provider>
  );
}
