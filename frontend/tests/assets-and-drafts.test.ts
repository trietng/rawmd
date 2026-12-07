import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { DraftBuffer } from "@/core/drafts/draft-buffer";
import { AssetBlobCache } from "@/core/vfs/asset-cache";
import { IndexedDbProvider } from "@/core/vfs/indexeddb/indexeddb-provider";
import {
  createProvider,
  getAvailableProviderKinds,
} from "@/core/vfs/registry";
import { VfsError } from "@/core/vfs/types";
import {
  computeRelativeAssetPath,
  formatImageMarkup,
} from "@/editor/extensions/image-drop";

describe("runtime capability isolation", () => {
  it("exposes IndexedDB only on Web and Offline only on Desktop", () => {
    const webKinds = getAvailableProviderKinds("web");
    expect(webKinds).toContain("indexeddb");
    expect(webKinds).not.toContain("offline");

    const desktopKinds = getAvailableProviderKinds("desktop");
    expect(desktopKinds).toContain("offline");
    expect(desktopKinds).not.toContain("indexeddb");
  });

  it("rejects creating disallowed provider for the active runtime", async () => {
    await expect(
      createProvider(
        {
          id: "bad-offline",
          kind: "offline",
          label: "Disk",
          rootPath: "/tmp",
          assetsDir: "/assets",
        },
        "web"
      )
    ).rejects.toThrow(VfsError);

    await expect(
      createProvider(
        {
          id: "bad-idb",
          kind: "indexeddb",
          label: "Browser",
          dbName: "db",
          assetsDir: "/assets",
        },
        "desktop"
      )
    ).rejects.toThrow(VfsError);
  });
});

describe("AssetBlobCache and image insertion helpers", () => {
  it("resolves relative VFS images to cached revocable blob URLs and blocks unsafe URIs", async () => {
    const dbName = `rawmd-asset-test-${Date.now()}`;
    const provider = new IndexedDbProvider({
      id: "mount-a",
      kind: "indexeddb",
      label: "Mount A",
      dbName,
      assetsDir: "/assets",
    });

    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;

    URL.createObjectURL = vi.fn(() => {
      const url = `blob:mock-${createdUrls.length + 1}`;
      createdUrls.push(url);
      return url;
    });
    URL.revokeObjectURL = vi.fn((url: string) => {
      revokedUrls.push(url);
    });

    try {
      await provider.writeBytes(
        "/assets/map.png",
        new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
        "image/png"
      );

      const cache = new AssetBlobCache();
      const first = await cache.resolveImageSrc(
        provider,
        "/chapters/ch1.md",
        "../assets/map.png"
      );
      const second = await cache.resolveImageSrc(
        provider,
        "/chapters/ch1.md",
        "../assets/map.png"
      );

      expect(first).toBe("blob:mock-1");
      expect(second).toBe("blob:mock-1");
      expect(createdUrls).toHaveLength(1);

      expect(
        await cache.resolveImageSrc(
          provider,
          "/chapters/ch1.md",
          "https://example.com/pic.png"
        )
      ).toBe("https://example.com/pic.png");

      expect(
        await cache.resolveImageSrc(
          provider,
          "/chapters/ch1.md",
          "javascript:alert(1)"
        )
      ).toBeNull();

      cache.invalidate("mount-a", "/assets/map.png");
      expect(revokedUrls).toEqual(["blob:mock-1"]);
      cache.dispose();
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      await provider.close();
      indexedDB.deleteDatabase(dbName);
    }
  });

  it("formats relative paths and dialect-aware image markup", () => {
    expect(computeRelativeAssetPath("/", "/assets/map.png")).toBe("./assets/map.png");
    expect(computeRelativeAssetPath("/chapters", "/assets/map.png")).toBe(
      "../assets/map.png"
    );
    expect(formatImageMarkup("commonmark", "./assets/map.png", "World Map")).toBe(
      "![World Map](./assets/map.png)"
    );
    expect(formatImageMarkup("royalroad", "./assets/map.png", "World Map")).toBe(
      '<img src="./assets/map.png" alt="World Map" />'
    );
  });
});

describe("DraftBuffer crash recovery", () => {
  it("persists, retrieves, lists, and clears unsaved drafts", async () => {
    const dbName = `rawmd-drafts-test-${Date.now()}`;
    const buffer = new DraftBuffer(dbName);

    try {
      await buffer.saveDraft({
        mountId: "m1",
        path: "/ch1.md",
        content: "Unsaved typing...",
        baseVersion: "rev-1",
      });

      const found = await buffer.getDraft("m1", "/ch1.md");
      expect(found?.content).toBe("Unsaved typing...");
      expect(found?.baseVersion).toBe("rev-1");

      const all = await buffer.listDrafts();
      expect(all).toHaveLength(1);

      await buffer.clearDraft("m1", "/ch1.md");
      expect(await buffer.getDraft("m1", "/ch1.md")).toBeNull();
    } finally {
      await buffer.close();
      indexedDB.deleteDatabase(dbName);
    }
  });
});
