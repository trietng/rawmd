import { describe, expect, it } from "vitest";
import { convertDialect } from "@/core/dialects/converter/convert-dialect";
import { inferDialectFromPath, type DialectId } from "@/core/dialects/types";
import { getStarterFiles } from "@/ui/workspace/starter-tabs";

describe("Cross-Dialect Converter: Markdown -> Royal Road HTML", () => {
  it("reports data-loss warnings for frontmatter, disallowed HTML, code lang, tasks, footnotes, and alerts", async () => {
    const gfm = `---
title: Chapter 1
---

> [!NOTE]
> Read carefully.

- [x] Finished outline
- [ ] Draft scene

Text with footnote[^1].

<details><summary>Hidden</summary>Secret</details>

\`\`\`ts
const hp = 100;
\`\`\`

[^1]: Endnote details.`;

    const res = await convertDialect(gfm, "github", "royalroad");
    const features = res.warnings.map((w) => w.feature);

    expect(res.isIrreversible).toBe(true);
    expect(features).toContain("YAML Frontmatter");
    expect(features).toContain("HTML <details>");
    expect(features).toContain("Code Syntax Highlighting");
    expect(features).toContain("Task List");
    expect(features).toContain("GFM Footnote");
    expect(features).toContain("GitHub Alert [!NOTE]");

    expect(res.output).not.toContain("<details");
    expect(res.output).toContain("☑");
    expect(res.output).toContain("<table");
  });

  it("warns on Reddit spoilers while converting superscripts and r/ links", async () => {
    const reddit = "Visit r/ProgressionFantasy: >!secret twist!< ^(note)";
    const res = await convertDialect(reddit, "reddit", "royalroad");

    expect(res.warnings.some((w) => w.feature === "Reddit Spoiler")).toBe(true);
    expect(res.output).toContain("<sup>note</sup>");
    expect(res.output).toContain("https://www.reddit.com/r/ProgressionFantasy");
  });
});

describe("Cross-Dialect Converter: Royal Road HTML -> Markdown", () => {
  it("warns on stripped inline LitRPG styles, <u>, colspan, and Reddit images while preserving <sup>", async () => {
    const rrHtml = `<table style="width: 100%; background-color: #1e3a8a; color: #fff;">
  <tbody>
    <tr><td colspan="2"><u>Level Up</u><sup>2</sup></td></tr>
  </tbody>
</table>
<img src="https://example.com/map.png" alt="Map" width="400" />`;

    const toReddit = await convertDialect(rrHtml, "royalroad", "reddit");
    const redditFeatures = toReddit.warnings.map((w) => w.feature);

    expect(toReddit.isIrreversible).toBe(true);
    expect(redditFeatures).toContain("Inline Style on <table>");
    expect(redditFeatures).toContain("Underline <u>");
    expect(redditFeatures).toContain("Table colspan/rowspan");
    expect(redditFeatures).toContain("Image <img>");
    expect(toReddit.output).toContain("^(2)");

    const toGithub = await convertDialect(rrHtml, "royalroad", "github");
    expect(toGithub.output).toContain("<sup>2</sup>");
  });
});

describe("Cross-Dialect Converter: Markdown <-> Markdown", () => {
  it("converts GitHub -> Reddit with warnings and maps <sup> to ^()", async () => {
    const gfm = `> [!WARNING]
> Watch out<sup>1</sup>

- [x] Done
<details><summary>More</summary>Text</details>
![Map](https://example.com/a.png)`;

    const res = await convertDialect(gfm, "github", "reddit");
    const features = res.warnings.map((w) => w.feature);

    expect(features).toContain("GitHub Alert [!WARNING]");
    expect(features).toContain("Task List");
    expect(features).toContain("HTML <details>");
    expect(features).toContain("Markdown Image");
    expect(res.output).toContain("^(1)");
    expect(res.output).toContain("**Warning:**");
  });

  it("converts Reddit -> GitHub mapping superscripts/links cleanly and degrading spoilers to <details>", async () => {
    const reddit = "See r/writing: >!plot twist!< ^(tiny)";
    const res = await convertDialect(reddit, "reddit", "github");

    expect(res.warnings.some((w) => w.feature === "Reddit Spoiler")).toBe(true);
    expect(res.output).toContain("<details>");
    expect(res.output).toContain("<sup>tiny</sup>");
    expect(res.output).toContain("[r/writing](https://www.reddit.com/r/writing)");
  });

  it("warns when downgrading GitHub/Reddit extensions to pure CommonMark", async () => {
    const gfm = "~~old~~\n\n| A | B |\n| - | - |\n| 1 | 2 |";
    const res = await convertDialect(gfm, "github", "commonmark");
    const features = res.warnings.map((w) => w.feature);

    expect(features).toContain("Strikethrough (~~)");
    expect(features).toContain("GFM/Reddit Table");
  });

  it("warns once for multi-line disallowed tags and aggregates repeated line warnings with count", async () => {
    const multiLine = "<details>\n<summary>Info</summary>\nBody\n</details>";
    const rrRes = await convertDialect(multiLine, "github", "royalroad");
    const detailsWarnings = rrRes.warnings.filter((w) => w.feature === "HTML <details>");
    expect(detailsWarnings).toHaveLength(1);
    expect(detailsWarnings[0].line).toBe(1);
    expect(detailsWarnings[0].count).toBe(1);

    const twoSpoilers = "Line with >!first!< and >!second!< spoilers.";
    const mdRes = await convertDialect(twoSpoilers, "reddit", "github");
    const spoilerWarnings = mdRes.warnings.filter((w) => w.feature === "Reddit Spoiler");
    expect(spoilerWarnings).toHaveLength(1);
    expect(spoilerWarnings[0].count).toBe(2);
  });

  it("converts every starter document to every other dialect without throwing", async () => {
    const allDialects: DialectId[] = ["commonmark", "github", "reddit", "royalroad"];
    for (const file of getStarterFiles()) {
      const from = inferDialectFromPath(file.path);
      for (const to of allDialects) {
        if (to === from) continue;
        const res = await convertDialect(file.content, from, to);
        expect(res.output.trim().length, `${file.name}: ${from} -> ${to}`).toBeGreaterThan(0);
      }
    }
  });

  it("flattens HTML tables and strikethrough cleanly when converting Royal Road HTML to pure CommonMark", async () => {
    const html = `<table><tbody><tr><th>Stat</th><th>Value</th></tr><tr><td>HP</td><td><s>90</s> 100</td></tr></tbody></table>`;
    const res = await convertDialect(html, "royalroad", "commonmark");
    const features = res.warnings.map((w) => w.feature);

    expect(features).toContain("HTML Table");
    expect(features).toContain("Strikethrough <s>");
    expect(res.output).toContain("Stat | Value");
    expect(res.output).toContain("HP | 90 100");
  });
});
