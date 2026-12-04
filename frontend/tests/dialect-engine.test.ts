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

  it("lints undefined reference links", () => {
    const diags = lintDialectSource("commonmark", "See [the map][missing-ref].");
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

  it("flags stripped tags, inline styles, missing footnotes, and table column mismatches", () => {
    const md = `<script>x()</script>
<span style="color:red">hi</span>
Footnote[^missing]

| A | B | C |
| - | - |
| 1 | 2 |`;

    const codes = lintDialectSource("github", md).map((d) => d.code);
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

  it("flags Old Reddit spoiler spaces, code fences, raw HTML, images, and char limits", () => {
    const md = ">! broken spoiler !<\n```ts\nconst x = 1;\n```\n<div>nope</div>\n![pic](./a.png)";
    const codes = lintDialectSource("reddit", md).map((d) => d.code);

    expect(codes).toContain("reddit-spoiler-spaces");
    expect(codes).toContain("reddit-fenced-code");
    expect(codes).toContain("reddit-raw-html");
    expect(codes).toContain("reddit-markdown-image");

    const longPost = "a".repeat(40_005);
    expect(lintDialectSource("reddit", longPost).some((d) => d.code === "reddit-post-limit")).toBe(
      true
    );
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

  it("detects disallowed tags, ignored classes, dark-mode contrast bugs, rigid table widths, and unclosed tags", () => {
    const bad = `<style>body{}</style>
<div class="box"><p style="color: #000;">Dark text only</p></div>
<table style="width: 720px;"><tr><td>Wide</td></tr></table>
<p>Unclosed`;

    const codes = lintDialectSource("royalroad", bad).map((d) => d.code);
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
