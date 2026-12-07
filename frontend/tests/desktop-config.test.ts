import "fake-indexeddb/auto";
import { strFromU8, unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  loadMountsAsync,
  loadSettingsAsync,
  saveSettingsAsync,
  writeDesktopExport,
  type DesktopConfigBridge,
} from "@/core/config/desktop-config";
import { buildDirectoryZip } from "@/core/vfs/export-utils";
import { IndexedDbProvider } from "@/core/vfs/indexeddb/indexeddb-provider";
import { DEFAULT_EDITOR_SETTINGS } from "@/editor/types";

function createMockDesktopBridge(storageDir = "/home/writer/.rawmd/storage"): {
  bridge: DesktopConfigBridge;
  store: {
    settings: string;
    mounts: string;
    exports: Array<{ dir: string; fileName: string; dataBase64: string }>;
  };
} {
  const store = {
    settings: "",
    mounts: "",
    exports: [] as Array<{ dir: string; fileName: string; dataBase64: string }>,
  };
  const bridge: DesktopConfigBridge = {
    async getPaths() {
      return {
        baseDir: "/home/writer/.rawmd",
        storageDir,
        exportsDir: "/home/writer/.rawmd/exports",
        settingsFile: "/home/writer/.rawmd/settings.json",
        mountsFile: "/home/writer/.rawmd/mounts.json",
      };
    },
    async loadSettings() {
      return store.settings;
    },
    async saveSettings(rawJson) {
      store.settings = rawJson;
    },
    async loadMounts() {
      return store.mounts;
    },
    async saveMounts(rawJson) {
      store.mounts = rawJson;
    },
    async writeExport(exportDir, fileName, dataBase64) {
      store.exports.push({ dir: exportDir, fileName, dataBase64 });
      const dir = exportDir || "/home/writer/.rawmd/exports";
      return `${dir}/${fileName}`;
    },
  };
  return { bridge, store };
}

describe("Desktop ~/.rawmd/ configuration & default ~/.rawmd/storage/ mount", () => {
  it("auto-provisions initial Offline mount at ~/.rawmd/storage/ when mounts.json is empty", async () => {
    const { bridge, store } = createMockDesktopBridge();
    const res = await loadMountsAsync("desktop", bridge);

    expect(res.defaultStorageDir).toBe("/home/writer/.rawmd/storage");
    expect(res.defaultExportDir).toBe("/home/writer/.rawmd/exports");
    expect(res.desktopPaths?.settingsFile).toBe("/home/writer/.rawmd/settings.json");
    expect(res.mounts).toHaveLength(1);
    expect(res.mounts[0]).toMatchObject({
      id: "mount-desktop-default",
      kind: "offline",
      label: "Local Workspace",
      rootPath: "/home/writer/.rawmd/storage",
    });
    expect(store.mounts).toContain("/home/writer/.rawmd/storage");
  });

  it("persists and loads editor settings via ~/.rawmd/settings.json", async () => {
    const { bridge } = createMockDesktopBridge();
    await saveSettingsAsync(
      { ...DEFAULT_EDITOR_SETTINGS, theme: "true-black", fontSize: 18 },
      "desktop",
      bridge
    );

    const loaded = await loadSettingsAsync("desktop", bridge);
    expect(loaded.theme).toBe("true-black");
    expect(loaded.fontSize).toBe(18);
  });

  it("filters out disallowed indexeddb mounts if present in desktop mounts.json", async () => {
    const { bridge, store } = createMockDesktopBridge();
    store.mounts = JSON.stringify([
      {
        id: "bad-idb",
        kind: "indexeddb",
        label: "Browser",
        dbName: "db",
        assetsDir: "/assets",
      },
    ]);

    const res = await loadMountsAsync("desktop", bridge);
    expect(res.mounts).toHaveLength(1);
    expect(res.mounts[0].kind).toBe("offline");
  });

  it("writes desktop exports via bridge and archives subdirectories into ZIP", async () => {
    const { bridge, store } = createMockDesktopBridge();
    const provider = new IndexedDbProvider({
      id: "zip-test",
      kind: "indexeddb",
      label: "Zip Test",
      dbName: `rawmd-zip-export-${Date.now()}`,
      assetsDir: "/assets",
    });

    await provider.mkdir("/chapters");
    await provider.mkdir("/chapters/arc-1");
    await provider.write("/chapters/intro.md", "# Intro\n");
    await provider.write("/chapters/arc-1/ch-01.md", "# Chapter 1\n");

    const zipBytes = await buildDirectoryZip(provider, "/chapters");
    const unzipped = unzipSync(zipBytes);
    expect(strFromU8(unzipped["intro.md"])).toBe("# Intro\n");
    expect(strFromU8(unzipped["arc-1/ch-01.md"])).toBe("# Chapter 1\n");

    const saved = await writeDesktopExport("", "chapters.zip", zipBytes, "desktop", bridge);
    expect(saved).toBe("/home/writer/.rawmd/exports/chapters.zip");
    expect(store.exports).toHaveLength(1);
  });
});
