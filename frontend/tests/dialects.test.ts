import { describe, expect, it } from "vitest";
import {
  detectDialectHint,
  inferDialectFromPath,
  resolveDialect,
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

  it("treats all .html and .htm files as royalroad", () => {
    expect(inferDialectFromPath("chapter-01.html")).toBe("royalroad");
    expect(inferDialectFromPath("chapter-01.rr.html")).toBe("royalroad");
    expect(inferDialectFromPath("INTERLUDE.HTML")).toBe("royalroad");
    expect(inferDialectFromPath("draft.htm")).toBe("royalroad");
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
    expect(resolveDialect("chapter.html", "<p>Hi</p>", null)).toBe("royalroad");
  });
});
