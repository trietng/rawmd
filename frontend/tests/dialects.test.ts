import { describe, expect, it } from "vitest";
import {
  DIALECT_META,
  detectDialectHint,
  inferDialectFromPath,
  resolveDialect,
  splitDialectExtension,
  stripDialectExtension,
} from "@/core/dialects/types";

describe("dialect inference and resolution", () => {
  it("defaults plain .md files to commonmark", () => {
    expect(inferDialectFromPath("chapter-01.md")).toBe("commonmark");
    expect(inferDialectFromPath("/books/arc1/notes.MD")).toBe("commonmark");
  });

  it("maps compound dialect extensions (.gfm.md, .reddit.md, .obsidian.md, .discord.md, .pandoc.md)", () => {
    expect(inferDialectFromPath("README.gfm.md")).toBe("github");
    expect(inferDialectFromPath("post.reddit.md")).toBe("reddit");
    expect(inferDialectFromPath("world.obsidian.md")).toBe("obsidian");
    expect(inferDialectFromPath("announcement.discord.md")).toBe("discord");
    expect(inferDialectFromPath("paper.pandoc.md")).toBe("pandoc");
  });

  it("maps .rr.html and .rr.htm to royalroad and disables plain .html/.htm", () => {
    expect(DIALECT_META.royalroad.defaultExtension).toBe(".rr.html");
    expect(inferDialectFromPath("chapter-01.rr.html")).toBe("royalroad");
    expect(inferDialectFromPath("INTERLUDE.RR.HTML")).toBe("royalroad");
    expect(inferDialectFromPath("draft.rr.htm")).toBe("royalroad");
    expect(inferDialectFromPath("chapter-01.html")).toBe("commonmark");
    expect(inferDialectFromPath("draft.htm")).toBe("commonmark");
  });

  it("splits and strips compound dialect extensions cleanly", () => {
    expect(splitDialectExtension("chapter-01.rr.html")).toEqual({
      stem: "chapter-01",
      ext: ".rr.html",
    });
    expect(splitDialectExtension("notes.gfm.md")).toEqual({
      stem: "notes",
      ext: ".gfm.md",
    });
    expect(splitDialectExtension("vault.obsidian.md")).toEqual({
      stem: "vault",
      ext: ".obsidian.md",
    });
    expect(stripDialectExtension("chapter-01.rr.html")).toBe("chapter-01");
    expect(stripDialectExtension("plain.md")).toBe("plain");
    expect(stripDialectExtension("README")).toBe("README");
  });

  it("reads inline comment dialect hints from document head", () => {
    expect(detectDialectHint("<!-- rawmd:dialect=reddit -->\n# Title")).toBe("reddit");
    expect(detectDialectHint("<!--rawmd:dialect=github-->\nHello")).toBe("github");
    expect(detectDialectHint("<!-- rawmd:dialect=obsidian -->\n# Note")).toBe("obsidian");
    expect(detectDialectHint("<!-- rawmd:dialect=discord -->\nHi")).toBe("discord");
    expect(detectDialectHint("<!-- rawmd:dialect=pandoc -->\n# Paper")).toBe("pandoc");
    expect(detectDialectHint("# No hint here")).toBeNull();
  });

  it("applies precedence: manual override > inline hint > extension", () => {
    const contentWithHint = "<!-- rawmd:dialect=github -->\n# Draft";
    expect(resolveDialect("draft.md", contentWithHint, null)).toBe("github");
    expect(resolveDialect("draft.md", contentWithHint, "reddit")).toBe("reddit");
    expect(resolveDialect("chapter.rr.html", "<p>Hi</p>", null)).toBe("royalroad");
  });
});
