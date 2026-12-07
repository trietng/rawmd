import { describe, expect, it } from "vitest";
import { convertDialect } from "@/core/dialects/converter/convert-dialect";
import { WarningCollector } from "@/core/dialects/converter/warning-collector";
import { getDialectCodec } from "@/core/dialects/ir/codecs";
import type { IrDocument } from "@/core/dialects/ir/ir-types";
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
    const allDialects: DialectId[] = [
      "commonmark",
      "github",
      "reddit",
      "obsidian",
      "discord",
      "pandoc",
      "royalroad",
    ];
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

describe("Hub-and-Spoke IR: Fast-Path, Full Matrix & Future Dialect Nodes", () => {
  it("preserves original formatting verbatim on lossless Markdown -> Markdown fast-path while still reporting IR warnings", async () => {
    const cm = [
      "Heading",
      "=======",
      "",
      "* Bullet with _underscore_ emphasis",
      "* Reference [docs][1]",
      "",
      '<div style="color: red">Styled</div>',
      "<script>alert(1)</script>",
      "",
      "[1]: https://example.com",
      "",
    ].join("\n");

    const res = await convertDialect(cm, "commonmark", "github");
    expect(res.output).toBe(cm);
    const features = res.warnings.map((w) => w.feature);
    expect(features).toContain("Inline style");
    expect(features).toContain("HTML <script>");
    expect(res.isIrreversible).toBe(true);
  });

  it("preserves pure CommonMark prose untouched on GitHub -> CommonMark with zero warnings", async () => {
    const pureProse = "* Item one\n* Item _two_\n";
    const res = await convertDialect(pureProse, "github", "commonmark");
    expect(res.output).toBe(pureProse);
    expect(res.warnings).toHaveLength(0);
    expect(res.isIrreversible).toBe(false);
  });

  it("rewrites code fences to 4-space indentation when normalizeOldRedditFences is enabled", async () => {
    const gfm = "Intro\n\n```ts\nconst x = 1;\n```\n";
    const normalized = await convertDialect(gfm, "github", "reddit", {
      normalizeOldRedditFences: true,
    });
    expect(normalized.output).not.toContain("```");
    expect(normalized.output).toContain("    const x = 1;");
    expect(normalized.warnings.some((w) => w.feature === "Fenced Code Block")).toBe(true);
  });

  it("converts rich fixtures across all 42 dialect pairs cleanly", async () => {
    const fixtures: Record<DialectId, string> = {
      commonmark: "# Title\n\n* Alpha\n* Beta with **bold** and `code`.\n\n---\n\n> Quoted.\n",
      github:
        "---\ntitle: Spec\n---\n\n> [!TIP]\n> Use IR.\n\n- [x] Done\n\n| K | V |\n| - | - |\n| HP | ~~90~~ 100 |\n\nNote[^1].\n\n[^1]: Ref.",
      reddit:
        "Check r/writing and u/author: >!hidden!< ^(sup) ~~strike~~\n\n| A | B |\n| - | - |\n| 1 | 2 |",
      obsidian:
        "---\ntags: [lore]\n---\n\n> [!tip]+ Vault Tip\n> See [[World Lore|Lore]], ![[Map.png]], ==key==, and $E=mc^2$.\n\n$$\n\\sum i\n$$",
      discord:
        "### Announcement\n\n**Bold** and __underlined__ with ||secret spoiler||.\n\n-# Footer subtext",
      pandoc:
        "---\ntitle: Study\n---\n\nH~2~O and 2^10^ [@smith2020] with $a^2+b^2=c^2$.\n\nMana\n:   Arcane energy",
      royalroad:
        '<h2>Chapter 1</h2><p><u>Alert</u><sup>1</sup><sub>a</sub> <s>old</s></p><table style="width:100%"><tbody><tr><th colspan="2">Status</th></tr><tr><td>MP</td><td>50</td></tr></tbody></table>',
    };

    const dialects: DialectId[] = [
      "commonmark",
      "github",
      "reddit",
      "obsidian",
      "discord",
      "pandoc",
      "royalroad",
    ];
    for (const from of dialects) {
      for (const to of dialects) {
        if (from === to) continue;
        const res = await convertDialect(fixtures[from], from, to);
        expect(res.output.trim().length, `${from} -> ${to}`).toBeGreaterThan(0);
      }
    }
  });

  it("translates Obsidian, Discord, and Pandoc dialect-specific syntax cleanly across the hub", async () => {
    // Discord -> Reddit: ||spoiler|| -> >!spoiler!<, __underline__ warns & flattens
    const dcToReddit = await convertDialect(
      "**Bold** __under__ ||twist||\n\n-# small note",
      "discord",
      "reddit"
    );
    expect(dcToReddit.output).toContain(">!twist!<");
    expect(dcToReddit.output).toContain("**Bold**");
    expect(dcToReddit.warnings.some((w) => w.feature === "Underline <u>")).toBe(true);
    expect(dcToReddit.warnings.some((w) => w.feature === "Discord Subtext (-#)")).toBe(true);

    // Royal Road HTML -> Discord: <u> -> __underline__ and H4 clamped to H3
    const rrToDiscord = await convertDialect(
      "<h4>Deep</h4><p><u>Important</u></p>",
      "royalroad",
      "discord"
    );
    expect(rrToDiscord.output).toContain("### Deep");
    expect(rrToDiscord.output).toContain("__Important__");
    expect(rrToDiscord.warnings.some((w) => w.feature === "Heading H4")).toBe(true);

    // Obsidian -> GitHub: wikilink -> standard link, math preserved, callout -> GFM alert
    const obsToGithub = await convertDialect(
      "> [!tip]+ Custom\n> Read [[World Lore|Lore]] ==marked== $x^2$",
      "obsidian",
      "github"
    );
    expect(obsToGithub.output).toContain("> [!TIP]");
    expect(obsToGithub.output).toContain("[Lore](World-Lore.md)");
    expect(obsToGithub.output).toContain("$x^2$");
    expect(obsToGithub.warnings.some((w) => w.feature === "Wikilink [[...]]")).toBe(true);
    expect(obsToGithub.warnings.some((w) => w.feature === "Highlight (==)")).toBe(true);

    // Pandoc -> Obsidian: ^sup^ -> <sup>, ~sub~ -> <sub>, $math$ preserved
    const pandocToObs = await convertDialect(
      "H~2~O and 2^10^ with $E=mc^2$ [@doe2025]\n\nTerm\n:   Meaning",
      "pandoc",
      "obsidian"
    );
    expect(pandocToObs.output).toContain("<sub>2</sub>");
    expect(pandocToObs.output).toContain("<sup>10</sup>");
    expect(pandocToObs.output).toContain("$E=mc^2$");
    expect(pandocToObs.warnings.some((w) => w.feature === "Pandoc Citation")).toBe(true);
    expect(pandocToObs.warnings.some((w) => w.feature === "Definition List")).toBe(true);

    // Royal Road -> Pandoc: <sup> / <sub> -> ^sup^ / ~sub~
    const rrToPandoc = await convertDialect(
      "<p>H<sub>2</sub>O and x<sup>2</sup></p>",
      "royalroad",
      "pandoc"
    );
    expect(rrToPandoc.output).toContain("H~2~O");
    expect(rrToPandoc.output).toContain("x^2^");
  });

  it("emits every Obsidian, Discord, and Pandoc IR node safely across all 7 registered codecs", async () => {
    const futureDoc: IrDocument = {
      children: [
        {
          type: "callout",
          kind: "tip",
          title: "Obsidian Tip",
          foldable: "open",
          line: 1,
          children: [
            {
              type: "paragraph",
              line: 2,
              children: [
                { type: "highlight", line: 2, children: [{ type: "text", value: "Marked", line: 2 }] },
                { type: "text", value: " ", line: 2 },
                {
                  type: "link",
                  kind: "wikilink",
                  url: "World-Lore.md",
                  target: "World-Lore",
                  line: 2,
                  children: [{ type: "text", value: "Lore", line: 2 }],
                },
                { type: "text", value: " ", line: 2 },
                { type: "embed", target: "Map.png", alias: "World Map", line: 2 },
              ],
            },
          ],
        },
        {
          type: "subtext",
          line: 4,
          children: [
            { type: "underline", line: 4, children: [{ type: "text", value: "Discord note", line: 4 }] },
            { type: "text", value: " ", line: 4 },
            { type: "spoiler", line: 4, children: [{ type: "text", value: "secret", line: 4 }] },
          ],
        },
        {
          type: "definitionList",
          line: 6,
          items: [
            {
              line: 6,
              term: [{ type: "text", value: "Mana", line: 6 }],
              descriptions: [
                {
                  type: "paragraph",
                  line: 7,
                  children: [
                    { type: "mathInline", value: "E = mc^2", line: 7 },
                    { type: "text", value: " ", line: 7 },
                    { type: "citation", keys: ["smith2020"], raw: "[@smith2020]", line: 7 },
                  ],
                },
              ],
            },
          ],
        },
        {
          type: "mathBlock",
          value: "\\sum_{i=1}^n i",
          line: 9,
        },
      ],
      footnotes: [],
    };

    const allDialects: DialectId[] = [
      "commonmark",
      "github",
      "reddit",
      "obsidian",
      "discord",
      "pandoc",
      "royalroad",
    ];
    for (const target of allDialects) {
      const warnings = new WarningCollector();
      const out = await getDialectCodec(target).emit(futureDoc, {
        from: "github",
        to: target,
        options: {},
        warnings,
      });
      expect(out.trim().length, `emit future IR to ${target}`).toBeGreaterThan(0);
      expect(out).toContain("Marked");
      expect(out).toContain("World Map");
      expect(out).toContain("Mana");
      expect(out).toContain("[@smith2020]");
      expect(warnings.hasAny()).toBe(true);
    }
  });
});
