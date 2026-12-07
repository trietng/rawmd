import type { DesktopPaths } from "../../../bindings/rawmd/internal/config/models";
import {
  DEFAULT_EDITOR_SETTINGS,
  type EditorSettings,
} from "@/editor/types";
import { normalizeEditorSettings } from "@/core/config/settings-schema";
import { getRuntimeKind, type RuntimeKind } from "@/platform/runtime";
import {
  createDefaultDesktopMount,
  createDefaultWebMount,
  isProviderAllowedForRuntime,
  loadPersistedMounts,
  savePersistedMounts,
} from "@/core/vfs/registry";
import type { MountConfig } from "@/core/vfs/types";

export type { DesktopPaths };

export interface DesktopConfigBridge {
  getPaths(): Promise<DesktopPaths>;
  loadSettings(): Promise<string>;
  saveSettings(rawJson: string): Promise<void>;
  loadMounts(): Promise<string>;
  saveMounts(rawJson: string): Promise<void>;
  writeExport(exportDir: string, fileName: string, dataBase64: string): Promise<string>;
}

const SETTINGS_STORAGE_KEY = "rawmd.editor.settings.v1";

async function loadConfigBindings() {
  return import("../../../bindings/rawmd/internal/config/service");
}

const defaultDesktopBridge: DesktopConfigBridge = {
  getPaths: async () => (await loadConfigBindings()).GetPaths(),
  loadSettings: async () => (await loadConfigBindings()).LoadSettings(),
  saveSettings: async (rawJson) => (await loadConfigBindings()).SaveSettings(rawJson),
  loadMounts: async () => (await loadConfigBindings()).LoadMounts(),
  saveMounts: async (rawJson) => (await loadConfigBindings()).SaveMounts(rawJson),
  writeExport: async (exportDir, fileName, dataBase64) =>
    (await loadConfigBindings()).WriteExport(exportDir, fileName, dataBase64),
};

export function loadWebSettingsSync(): EditorSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) {
      return DEFAULT_EDITOR_SETTINGS;
    }
    return normalizeEditorSettings(JSON.parse(raw));
  } catch {
    return DEFAULT_EDITOR_SETTINGS;
  }
}

export async function getDesktopPaths(
  runtime: RuntimeKind = getRuntimeKind(),
  bridge: DesktopConfigBridge = defaultDesktopBridge
): Promise<DesktopPaths | null> {
  if (runtime !== "desktop") {
    return null;
  }
  return bridge.getPaths();
}

export async function loadSettingsAsync(
  runtime: RuntimeKind = getRuntimeKind(),
  bridge: DesktopConfigBridge = defaultDesktopBridge
): Promise<EditorSettings> {
  if (runtime === "desktop") {
    try {
      const raw = await bridge.loadSettings();
      if (!raw.trim()) {
        return DEFAULT_EDITOR_SETTINGS;
      }
      return normalizeEditorSettings(JSON.parse(raw));
    } catch {
      return DEFAULT_EDITOR_SETTINGS;
    }
  }
  return loadWebSettingsSync();
}

export async function saveSettingsAsync(
  settings: EditorSettings,
  runtime: RuntimeKind = getRuntimeKind(),
  bridge: DesktopConfigBridge = defaultDesktopBridge
): Promise<void> {
  if (runtime === "desktop") {
    await bridge.saveSettings(JSON.stringify(settings));
    return;
  }
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota failures on Web.
  }
}

export async function loadMountsAsync(
  runtime: RuntimeKind = getRuntimeKind(),
  bridge: DesktopConfigBridge = defaultDesktopBridge
): Promise<{
  mounts: MountConfig[];
  defaultStorageDir: string | null;
  defaultExportDir: string | null;
  desktopPaths: DesktopPaths | null;
}> {
  if (runtime === "desktop") {
    const paths = await bridge.getPaths();
    try {
      const raw = await bridge.loadMounts();
      if (raw.trim()) {
        const parsed = JSON.parse(raw) as MountConfig[];
        const allowed = parsed.filter((m) =>
          isProviderAllowedForRuntime(m.kind, "desktop")
        );
        if (allowed.length > 0) {
          return {
            mounts: allowed,
            defaultStorageDir: paths.storageDir,
            defaultExportDir: paths.exportsDir,
            desktopPaths: paths,
          };
        }
      }
    } catch {
      // Fall through to default ~/.rawmd/storage/ mount.
    }

    const defaultMount = createDefaultDesktopMount(paths.storageDir);
    await bridge.saveMounts(JSON.stringify([defaultMount]));
    return {
      mounts: [defaultMount],
      defaultStorageDir: paths.storageDir,
      defaultExportDir: paths.exportsDir,
      desktopPaths: paths,
    };
  }

  const webMounts = loadPersistedMounts("web");
  return {
    mounts: webMounts.length > 0 ? webMounts : [createDefaultWebMount()],
    defaultStorageDir: null,
    defaultExportDir: null,
    desktopPaths: null,
  };
}

export async function saveMountsAsync(
  mounts: MountConfig[],
  runtime: RuntimeKind = getRuntimeKind(),
  bridge: DesktopConfigBridge = defaultDesktopBridge
): Promise<void> {
  if (runtime === "desktop") {
    await bridge.saveMounts(JSON.stringify(mounts));
    return;
  }
  savePersistedMounts(mounts);
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export async function writeDesktopExport(
  exportDir: string,
  fileName: string,
  bytes: Uint8Array,
  runtime: RuntimeKind = getRuntimeKind(),
  bridge: DesktopConfigBridge = defaultDesktopBridge
): Promise<string> {
  if (runtime !== "desktop") {
    throw new Error("Desktop export writer is only available in the desktop runtime.");
  }
  return bridge.writeExport(exportDir, fileName, bytesToBase64(bytes));
}
