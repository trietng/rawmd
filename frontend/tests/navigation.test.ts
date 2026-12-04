import "fake-indexeddb/auto";
import { describe, expect, it, vi } from "vitest";
import { extractDocumentOutline } from "@/core/navigation/outline";
import {
  clearWorkspaceFileCache,
  collectWorkspaceFiles,
  fuzzyScore,
  searchAcrossWorkspace,
  type WorkspaceSearchHit,
} from "@/core/navigation/workspace-index";
import { IndexedDbProvider } from "@/core/vfs/indexeddb/indexeddb-provider";
import type { DirectoryProvider, MountConfig } from "@/core/vfs/types";

describe("Document Outline extraction", () => {
  it("extracts Markdown headings and scene breaks while ignoring fenced code blocks", () => {
    const md = [
      "# Chapter 1: Awakening",
      "",
      "```bash",
      "# Not a real heading",
      "---",
      "```",
      "",
      "## The Tavern",
      "",
      "***",
      "",
      "### Epilogue ###",
    ].join("\n");

    const symbols = extractDocumentOutline(md, "commonmark");
    expect(symbols).toHaveLength(4);
    expect(symbols[0]).toMatchObject({
      kind: "heading",
      level: 1,
      label: "Chapter 1: Awakening",
      line: 1,
    });
    expect(symbols[1]).toMatchObject({
      kind: "heading",
      level: 2,
      label: "The Tavern",
      line: 8,
    });
    expect(symbols[2]).toMatchObject({
      kind: "scene-break",
      label: "Scene Break #1",
      line: 10,
    });
    expect(symbols[3]).toMatchObject({
      kind: "heading",
      level: 3,
      label: "Epilogue",
      line: 12,
    });
  });

  it("extracts Royal Road HTML headings, <hr> scene breaks, and LitRPG <table> titles", () => {
    const html = [
      "<h1>Chapter 42: <em>Boss Room</em></h1>",
      "<p>Status check.</p>",
      "<table><tr><td><strong>System Notification</strong>: Level Up!</td></tr></table>",
      "<hr />",
      "<h2>Aftermath</h2>",
      "<table><tr><th>Skill</th><th>Rank</th></tr><tr><td>Blink</td><td>S</td></tr></table>",
    ].join("\n");

    const symbols = extractDocumentOutline(html, "royalroad");
    expect(symbols).toHaveLength(5);
    expect(symbols[0]).toMatchObject({
      kind: "heading",
      level: 1,
      label: "Chapter 42: Boss Room",
      line: 1,
    });
    expect(symbols[1]).toMatchObject({
      kind: "table",
      label: "Table: System Notification",
      line: 3,
    });
    expect(symbols[2]).toMatchObject({
      kind: "scene-break",
      label: "Scene Break #1",
      line: 4,
    });
    expect(symbols[3]).toMatchObject({
      kind: "heading",
      level: 2,
      label: "Aftermath",
      line: 5,
    });
    expect(symbols[4]).toMatchObject({
      kind: "table",
      label: "Table: Skill",
      line: 6,
    });
  });
});

describe("Workspace indexing and vscode.dev-style search", () => {
  it("uses fuzzysort scoring: exact > fuzzy > miss", () => {
    const exact = fuzzyScore("chapters/chapter-01.rr.html", "chapter-01");
    const fuzzy = fuzzyScore("chapters/chapter-01.rr.html", "ch01");
    const miss = fuzzyScore("chapters/chapter-01.rr.html", "zzzz");

    expect(exact).toBeGreaterThan(fuzzy);
    expect(fuzzy).toBeGreaterThan(0);
    expect(miss).toBe(0);
  });

  it("collects nested files, caches by cacheVersion, finds multiple matches per line, and skips binaries", async () => {
    clearWorkspaceFileCache();
    const mount: MountConfig = {
      id: `mount-nav-test-${Date.now()}`,
      kind: "indexeddb",
      label: "Novel Drafts",
      dbName: `rawmd-nav-test-${Date.now()}`,
      assetsDir: "/assets",
    };
    const provider = new IndexedDbProvider(mount);
    await provider.mkdir("/arc-1");
    await provider.write(
      "/arc-1/ch01.md",
      "# Chapter 1\nThe Obsidian Spire and obsidian blade.\n"
    );
    await provider.write(
      "/arc-1/ch02.rr.html",
      "<h1>Chapter 2</h1>\n<p>obsidian shards fell from the sky.</p>\n"
    );
    await provider.writeBytes(
      "/assets/cover.png",
      new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
      "image/png"
    );

    const listSpy = vi.spyOn(provider, "list");
    const providers = new Map<string, DirectoryProvider>([[mount.id, provider]]);

    const files = await collectWorkspaceFiles([mount], providers, 500, 1);
    const listCallsAfterFirst = listSpy.mock.calls.length;
    // Second call with same cacheVersion hits cache without listing again.
    await collectWorkspaceFiles([mount], providers, 500, 1);
    expect(listSpy.mock.calls.length).toBe(listCallsAfterFirst);

    expect(files.map((f) => f.path).sort()).toEqual([
      "/arc-1/ch01.md",
      "/arc-1/ch02.rr.html",
      "/assets/cover.png",
    ]);
    expect(files.find((f) => f.path === "/assets/cover.png")?.isText).toBe(false);

    // Case-insensitive search streams ALL matches per line (2 on ch01 + 1 on ch02)
    const streamed: WorkspaceSearchHit[] = [];
    const ciRes = await searchAcrossWorkspace([mount], providers, "obsidian", {
      onHits: (batch) => streamed.push(...batch),
    });
    expect(ciRes.error).toBeUndefined();
    expect(ciRes.hits).toHaveLength(3);
    expect(streamed).toHaveLength(3);

    // Case-sensitive search only matches capitalized Obsidian
    const csRes = await searchAcrossWorkspace([mount], providers, "Obsidian", {
      caseSensitive: true,
    });
    expect(csRes.hits).toHaveLength(1);
    expect(csRes.hits[0]).toMatchObject({
      path: "/arc-1/ch01.md",
      line: 2,
      col: 5,
    });

    // Regex search matches Chapter 1 and Chapter 2
    const rxRes = await searchAcrossWorkspace([mount], providers, "Chapter \\d+", {
      regex: true,
    });
    expect(rxRes.hits).toHaveLength(2);

    // Invalid regex returns an error message cleanly instead of throwing
    const badRes = await searchAcrossWorkspace([mount], providers, "[unclosed", {
      regex: true,
    });
    expect(badRes.hits).toHaveLength(0);
    expect(badRes.error).toBeTruthy();
  });

  it("searches open unsaved tabs first (overriding VFS) and skips unopened S3/WebDAV mounts", async () => {
    const localMount: MountConfig = {
      id: `mount-local-${Date.now()}`,
      kind: "indexeddb",
      label: "Local Drafts",
      dbName: `rawmd-open-override-${Date.now()}`,
      assetsDir: "/assets",
    };
    const s3Mount: MountConfig = {
      id: "mount-s3-cloud",
      kind: "s3",
      label: "Cloudflare R2",
      endpoint: "https://example.r2.cloudflarestorage.com",
      region: "auto",
      bucket: "novels",
      prefix: "",
      forcePathStyle: true,
      assetsDir: "/assets",
    };

    const localProvider = new IndexedDbProvider(localMount);
    await localProvider.write("/ch01.md", "Old saved dragon text.\n");

    const remoteListSpy = vi.fn();
    const remoteReadSpy = vi.fn();
    const fakeRemoteProvider = {
      mountId: s3Mount.id,
      kind: "s3",
      list: remoteListSpy,
      read: remoteReadSpy,
    } as unknown as DirectoryProvider;

    const providers = new Map<string, DirectoryProvider>([
      [localMount.id, localProvider],
      [s3Mount.id, fakeRemoteProvider],
    ]);

    const res = await searchAcrossWorkspace(
      [localMount, s3Mount],
      providers,
      "phoenix",
      {
        openTabs: [
          {
            tabId: `file::${localMount.id}::/ch01.md`,
            mountId: localMount.id,
            mountLabel: localMount.label,
            path: "/ch01.md",
            name: "ch01.md",
            content: "Unsaved phoenix edit replaces old dragon text.\n",
          },
          {
            tabId: `file::${s3Mount.id}::/remote-ch.md`,
            mountId: s3Mount.id,
            mountLabel: s3Mount.label,
            path: "/remote-ch.md",
            name: "remote-ch.md",
            content: "Open S3 tab containing phoenix feather.\n",
          },
        ],
      }
    );

    // Both open tabs matched (including the open S3 tab!)
    expect(res.hits).toHaveLength(2);
    expect(res.skippedRemoteMounts).toEqual(["Cloudflare R2"]);
    // Zero network calls were made to the S3 provider!
    expect(remoteListSpy).not.toHaveBeenCalled();
    expect(remoteReadSpy).not.toHaveBeenCalled();

    // Verify stale saved "dragon" text was overridden by the unsaved open tab
    const staleRes = await searchAcrossWorkspace(
      [localMount, s3Mount],
      providers,
      "dragon",
      {
        openTabs: [
          {
            tabId: `file::${localMount.id}::/ch01.md`,
            mountId: localMount.id,
            mountLabel: localMount.label,
            path: "/ch01.md",
            name: "ch01.md",
            content: "Unsaved phoenix edit replaces old text.\n",
          },
        ],
      }
    );
    expect(staleRes.hits).toHaveLength(0);
  });
});
