import { describe, expect, it } from "vitest";
import {
  buildClipboardPayload,
  lintDialectSource,
  renderDialectPreview,
} from "@/core/dialects/engine";
import { normalizeForOldReddit } from "@/core/dialects/reddit/reddit-dialect";

describe("CommonMark dialect", () => {
  it("renders standard markdown and strips script tags", async () => {
    const html = await renderDialectPreview(
      "commonmark",
      "# Title\n\nHello **world**.<script>alert(1)</script>"
    );
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("<strong>world</strong>");
    expect(html).not.toContain("<script");
  });

  it("lints undefined reference links", async () => {
    const diags = await lintDialectSource("commonmark", "See [the map][missing-ref].");
    expect(diags.some((d) => d.code === "undefined-link-ref")).toBe(true);
  });
});

describe("GitHub Flavored Markdown dialect", () => {
  it("renders GitHub alerts and tables cleanly", async () => {
    const md = `> [!NOTE]
> Remember to commit assets.

| A | B |
| - | - |
| 1 | 2 |`;

    const html = await renderDialectPreview("github", md);
    expect(html).toContain('class="markdown-alert markdown-alert-note"');
    expect(html).toContain("<table>");
  });

  it("flags stripped tags, inline styles, missing footnotes, and table column mismatches", async () => {
    const md = `<script>x()</script>
<span style="color:red">hi</span>
Footnote[^missing]

| A | B | C |
| - | - |
| 1 | 2 |`;

    const codes = (await lintDialectSource("github", md)).map((d) => d.code);
    expect(codes).toContain("gfm-disallowed-tag");
    expect(codes).toContain("gfm-inline-style");
    expect(codes).toContain("gfm-missing-footnote");
    expect(codes).toContain("gfm-table-mismatch");
  });
});

describe("Reddit Markdown dialect", () => {
  it("renders spoilers, superscripts, and r/ u/ links while escaping raw HTML", async () => {
    const md = "Check r/worldbuilding and u/author: >!hidden!< ^(up high) <b>raw</b>";
    const html = await renderDialectPreview("reddit", md);

    expect(html).toContain('class="reddit-spoiler"');
    expect(html).toContain("<sup>up high</sup>");
    expect(html).toContain("https://www.reddit.com/r/worldbuilding");
    expect(html).toContain("https://www.reddit.com/u/author");
    expect(html).not.toContain("<b>raw</b>");
  });

  it("flags Old Reddit spoiler spaces, code fences, raw HTML, images, and char limits", async () => {
    const md = ">! broken spoiler !<\n```ts\nconst x = 1;\n```\n<div>nope</div>\n![pic](./a.png)";
    const codes = (await lintDialectSource("reddit", md)).map((d) => d.code);

    expect(codes).toContain("reddit-spoiler-spaces");
    expect(codes).toContain("reddit-fenced-code");
    expect(codes).toContain("reddit-raw-html");
    expect(codes).toContain("reddit-markdown-image");

    const longPost = "a".repeat(40_005);
    expect(
      (await lintDialectSource("reddit", longPost)).some(
        (d) => d.code === "reddit-post-limit"
      )
    ).toBe(true);
  });

  it("normalizes fenced code blocks and spoiler whitespace for Old Reddit", () => {
    const normalized = normalizeForOldReddit(
      "Intro >! padded !< text\n\n```js\nlet a = 1;\n```\n"
    );
    expect(normalized).toContain(">!padded!<");
    expect(normalized).toContain("    let a = 1;");
    expect(normalized).not.toContain("```");
  });
});

describe("Royal Road HTML dialect", () => {
  it("preserves safe LitRPG table inline styles and strips scripts, classes, and unsafe CSS", async () => {
    const raw = `<table class="litrpg" style="width: 100%; background-color: #1e3a8a; color: #fff; background: url(javascript:alert(1))">
  <tbody><tr><td style="padding: 12px;">[Level Up]</td></tr></tbody>
</table>
<script>evil()</script>`;

    const html = await renderDialectPreview("royalroad", raw);
    expect(html).toContain("background-color: #1e3a8a");
    expect(html).toContain("[Level Up]");
    expect(html).not.toContain("<script");
    expect(html).not.toContain("class=");
    expect(html).not.toContain("javascript:");
  });

  it("detects disallowed tags, ignored classes, dark-mode contrast bugs, rigid table widths, and unclosed tags", async () => {
    const bad = `<style>body{}</style>
<div class="box"><p style="color: #000;">Dark text only</p></div>
<table style="width: 720px;"><tr><td>Wide</td></tr></table>
<p>Unclosed`;

    const codes = (await lintDialectSource("royalroad", bad)).map((d) => d.code);
    expect(codes).toContain("rr-disallowed-tag");
    expect(codes).toContain("rr-ignored-class");
    expect(codes).toContain("rr-dark-mode-contrast");
    expect(codes).toContain("rr-mobile-table-width");
    expect(codes).toContain("unclosed-tag");
  });

  it("warns on Copy-for-Platform when relative local images are present", async () => {
    const payload = await buildClipboardPayload(
      "royalroad",
      '<p>Map:</p><img src="./assets/map.png" alt="Map" />',
      "royalroad-rich"
    );
    expect(payload.html).toContain("<img");
    expect(payload.relativeImages).toHaveLength(1);
    expect(payload.exportWarning).toContain("./assets/map.png");
  });
});

describe("Obsidian Markdown dialect", () => {
  it("renders callouts, wikilinks, embeds, highlights, and math while stripping frontmatter and scripts", async () => {
    const md = `---
tags: [worldbuilding]
---

> [!tip]+ Vault Tip
> Link [[World-Lore|Lore]], embed ![[Map.png]], ==highlight==, and $E=mc^2$.

$$
\\sum_{i=1}^n i
$$
<script>evil()</script>`;

    const html = await renderDialectPreview("obsidian", md);
    expect(html).not.toContain("tags:");
    expect(html).toContain('class="markdown-alert markdown-alert-tip"');
    expect(html).toContain("Vault Tip");
    expect(html).toContain('class="obsidian-wikilink"');
    expect(html).toContain('class="obsidian-embed"');
    expect(html).toContain("<mark>highlight</mark>");
    expect(html).toContain('class="math-inline"');
    expect(html).toContain('class="math-block"');
    expect(html).not.toContain("<script");
  });

  it("flags unclosed wikilinks, unclosed math blocks, and missing footnotes", async () => {
    const md = "Broken [[wikilink\n\n$$\nE = mc^2\n\nRef[^missing]";
    const codes = (await lintDialectSource("obsidian", md)).map((d) => d.code);
    expect(codes).toContain("obsidian-unclosed-wikilink");
    expect(codes).toContain("obsidian-unclosed-math");
    expect(codes).toContain("obsidian-missing-footnote");
  });
});

describe("Discord Markdown dialect", () => {
  it("renders ||spoilers||, __underline__, **bold**, and -# subtext while escaping HTML", async () => {
    const md = "**Bold** and __Underlined__ with ||secret|| <b>raw</b>\n\n-# Small footer";
    const html = await renderDialectPreview("discord", md);

    expect(html).toContain("<strong>Bold</strong>");
    expect(html).toContain("<u>Underlined</u>");
    expect(html).toContain('class="discord-spoiler"');
    expect(html).toContain('class="discord-subtext"');
    expect(html).not.toContain("<b>raw</b>");
  });

  it("flags H4+ headings, pipe tables, raw HTML, inline images, and 2k/4k char limits", async () => {
    const md = "#### Too deep\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\n<div>no</div>\n![img](./x.png)";
    const codes = (await lintDialectSource("discord", md)).map((d) => d.code);
    expect(codes).toContain("discord-heading-depth");
    expect(codes).toContain("discord-table");
    expect(codes).toContain("discord-raw-html");
    expect(codes).toContain("discord-markdown-image");

    const overStandard = "x".repeat(2_050);
    expect(
      (await lintDialectSource("discord", overStandard)).some(
        (d) => d.code === "discord-message-limit"
      )
    ).toBe(true);

    const payload = await buildClipboardPayload("discord", overStandard);
    expect(payload.exportWarning).toContain("2,000-char");

    const overNitro = "x".repeat(4_050);
    expect(
      (await lintDialectSource("discord", overNitro)).some(
        (d) => d.code === "discord-nitro-limit"
      )
    ).toBe(true);
  });
});

describe("Pandoc Markdown dialect", () => {
  it("renders definition lists, superscripts, subscripts, citations, and math", async () => {
    const md = `---
title: Paper
---

Water is H~2~O and 2^10^ = 1024 [@smith2020] with $a^2 + b^2 = c^2$.

Mana
:   Magical energy`;

    const html = await renderDialectPreview("pandoc", md);
    expect(html).not.toContain("title: Paper");
    expect(html).toContain("<sub>2</sub>");
    expect(html).toContain("<sup>10</sup>");
    expect(html).toContain('class="pandoc-citation"');
    expect(html).toContain('class="math-inline"');
    expect(html).toContain("<dl>");
    expect(html).toContain("<dt>Mana</dt>");
    expect(html).toContain("<dd>Magical energy</dd>");
  });

  it("flags unclosed frontmatter, unclosed display math, and missing footnotes", async () => {
    const md = "---\ntitle: Unclosed\n\n$$\nx = 1\n\nNote[^1]";
    const codes = (await lintDialectSource("pandoc", md)).map((d) => d.code);
    expect(codes).toContain("pandoc-unclosed-frontmatter");
    expect(codes).toContain("pandoc-unclosed-math");
    expect(codes).toContain("pandoc-missing-footnote");
  });
});
