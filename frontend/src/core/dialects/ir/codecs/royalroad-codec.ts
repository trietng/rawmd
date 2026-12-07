import type {
  Element,
  ElementContent,
  Root as HastRoot,
  RootContent as HastRootContent,
} from "hast";
import rehypeParse from "rehype-parse";
import rehypeStringify from "rehype-stringify";
import { unified } from "unified";
import {
  assertNever,
  type DialectCapabilities,
  type DialectCodec,
  type EmitContext,
  type IrBlock,
  type IrDocument,
  type IrInline,
  type IrListItem,
  type IrSourceStyle,
  type IrTableCell,
  type IrTableRow,
} from "@/core/dialects/ir/ir-types";
import { extractHtmlTagInfos } from "@/core/dialects/ir/markdown-ir-parser";
import {
  renderRoyalRoadPreview,
  ROYAL_ROAD_ALLOWED_TAGS,
} from "@/core/dialects/royalroad/royalroad-dialect";

export const ROYAL_ROAD_CAPABILITIES: DialectCapabilities = {
  syntaxFamily: "html",
  tables: true,
  strikethrough: true,
  taskLists: false,
  footnotes: false,
  callouts: "styled-table",
  subtext: false,
  definitionLists: false,
  spoilers: "none",
  superscript: "html-sup",
  subscript: "html-sub",
  underline: "html-u",
  highlight: "none",
  wikilinks: false,
  embeds: false,
  math: false,
  citations: false,
  details: false,
  frontmatter: false,
  codeFenceLang: false,
  fencedCodeSafe: true,
  inlineImages: true,
  inlineStyles: true,
  redditHandles: false,
  rawHtml: "royalroad-allowlist",
};

const htmlParser = unified().use(rehypeParse, { fragment: true });
const htmlStringifier = unified().use(rehypeStringify);

const BLOCK_HTML_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "p",
  "blockquote",
  "ul",
  "ol",
  "pre",
  "table",
  "hr",
  "div",
  "details",
  "section",
  "article",
  "header",
  "footer",
  "nav",
  "aside",
  "main",
]);

export const royalRoadCodec: DialectCodec = {
  id: "royalroad",
  capabilities: ROYAL_ROAD_CAPABILITIES,
  parse(source) {
    const hast = htmlParser.parse(source) as HastRoot;
    return {
      children: convertHastBlocks(hast.children, 1),
      footnotes: [],
    };
  },
  async emit(doc, ctx) {
    return emitRoyalRoadHtmlFromIr(doc, ctx);
  },
};

function convertHastBlocks(
  nodes: Array<HastRootContent | ElementContent>,
  fallbackLine: number
): IrBlock[] {
  const blocks: IrBlock[] = [];
  let inlineBuffer: ElementContent[] = [];

  const flushInlineBuffer = () => {
    if (inlineBuffer.length === 0) return;
    const line = inlineBuffer[0].position?.start.line ?? fallbackLine;
    const inlines = convertHastInlines(inlineBuffer, line);
    inlineBuffer = [];

    const hasMeaningfulContent = inlines.some(
      (n) => n.type !== "text" || n.value.trim().length > 0
    );
    if (hasMeaningfulContent) {
      blocks.push({
        type: "paragraph",
        children: trimEdgeWhitespace(inlines),
        line,
      });
    }
  };

  for (const node of nodes) {
    if (node.type === "comment" || node.type === "doctype") continue;

    if (node.type === "element" && BLOCK_HTML_TAGS.has(node.tagName.toLowerCase())) {
      flushInlineBuffer();
      const block = convertHastBlockElement(node);
      if (block) blocks.push(block);
    } else if (node.type === "element" && !ROYAL_ROAD_ALLOWED_TAGS.has(node.tagName.toLowerCase()) && !isInlineHtmlTag(node.tagName.toLowerCase())) {
      flushInlineBuffer();
      const line = node.position?.start.line ?? fallbackLine;
      const html = stringifyHastNode(node);
      blocks.push({
        type: "rawHtmlBlock",
        html,
        tags: extractHtmlTagInfos(html, line),
        line,
      });
    } else {
      inlineBuffer.push(node);
    }
  }

  flushInlineBuffer();
  return blocks;
}

function convertHastBlockElement(el: Element): IrBlock | null {
  const tag = el.tagName.toLowerCase();
  const line = el.position?.start.line ?? 1;
  const sourceStyle = extractSourceStyle(el, tag);

  if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4" || tag === "h5" || tag === "h6") {
    const depth = Number(tag.slice(1)) as 1 | 2 | 3 | 4 | 5 | 6;
    return {
      type: "heading",
      depth,
      children: convertHastInlines(el.children, line),
      sourceStyle,
      line,
    };
  }

  if (tag === "p") {
    return {
      type: "paragraph",
      children: convertHastInlines(el.children, line),
      sourceStyle,
      line,
    };
  }

  if (tag === "blockquote") {
    return {
      type: "blockquote",
      children: convertHastBlocks(el.children, line),
      sourceStyle,
      line,
    };
  }

  if (tag === "ul" || tag === "ol") {
    const items: IrListItem[] = [];
    for (const child of el.children) {
      if (child.type === "element" && child.tagName.toLowerCase() === "li") {
        const itemLine = child.position?.start.line ?? line;
        items.push({
          checked: null,
          children: convertHastBlocks(child.children, itemLine),
          line: itemLine,
        });
      }
    }
    const rawStart = el.properties?.start;
    const start =
      typeof rawStart === "number"
        ? rawStart
        : typeof rawStart === "string" && /^\d+$/.test(rawStart)
          ? Number(rawStart)
          : undefined;
    return {
      type: "list",
      ordered: tag === "ol",
      start,
      items,
      sourceStyle,
      line,
    };
  }

  if (tag === "pre") {
    const codeChild = el.children.find(
      (c): c is Element => c.type === "element" && c.tagName.toLowerCase() === "code"
    );
    const value = extractHastPlainText(codeChild ?? el).replace(/\n$/, "");
    let lang: string | undefined;
    const classNames = codeChild?.properties?.className;
    if (Array.isArray(classNames)) {
      const langClass = classNames.find(
        (c): c is string => typeof c === "string" && c.startsWith("language-")
      );
      if (langClass) lang = langClass.slice("language-".length);
    }
    return {
      type: "codeBlock",
      lang,
      value,
      fenced: true,
      sourceStyle,
      line,
    };
  }

  if (tag === "table") {
    const trNodes = collectHastTableRows(el);
    const rows: IrTableRow[] = trNodes.map((tr) => {
      const rowLine = tr.position?.start.line ?? line;
      const cells: IrTableCell[] = [];
      for (const child of tr.children) {
        if (child.type !== "element") continue;
        const cellTag = child.tagName.toLowerCase();
        if (cellTag !== "th" && cellTag !== "td") continue;
        const cellLine = child.position?.start.line ?? rowLine;
        const colSpan = parseSpanProp(child.properties?.colSpan);
        const rowSpan = parseSpanProp(child.properties?.rowSpan);
        cells.push({
          header: cellTag === "th",
          colSpan,
          rowSpan,
          children: convertHastBlocks(child.children, cellLine),
          sourceStyle: extractSourceStyle(child, cellTag),
          line: cellLine,
        });
      }
      return {
        cells,
        sourceStyle: extractSourceStyle(tr, "tr"),
        line: rowLine,
      };
    });
    const colCount = Math.max(...rows.map((r) => r.cells.length), 0);
    return {
      type: "table",
      align: new Array(colCount).fill(null),
      rows,
      sourceStyle,
      line,
    };
  }

  if (tag === "hr") {
    return {
      type: "thematicBreak",
      line,
    };
  }

  if (tag === "details") {
    const summaryEl = el.children.find(
      (c): c is Element => c.type === "element" && c.tagName.toLowerCase() === "summary"
    );
    const rest = el.children.filter((c) => c !== summaryEl);
    return {
      type: "details",
      summary: summaryEl ? convertHastInlines(summaryEl.children, line) : [],
      children: convertHastBlocks(rest, line),
      line,
    };
  }

  if (tag === "div") {
    return {
      type: "container",
      tagName: "div",
      children: convertHastBlocks(el.children, line),
      sourceStyle,
      line,
    };
  }

  // Fallback for semantic sectioning tags (`section`, `article`, etc.).
  const html = stringifyHastNode(el);
  return {
    type: "rawHtmlBlock",
    html,
    tags: extractHtmlTagInfos(html, line),
    line,
  };
}

function convertHastInlines(
  nodes: ElementContent[],
  fallbackLine: number
): IrInline[] {
  const out: IrInline[] = [];

  for (const node of nodes) {
    if (node.type === "comment") continue;
    const line = node.position?.start.line ?? fallbackLine;

    if (node.type === "text") {
      // Collapse pure indentation newlines from formatted HTML while keeping inline spaces.
      const normalized = node.value.replace(/\r?\n\s*/g, " ");
      if (normalized) {
        out.push({ type: "text", value: normalized, line });
      }
      continue;
    }

    if (node.type !== "element") continue;

    const tag = node.tagName.toLowerCase();
    const sourceStyle = extractSourceStyle(node, tag);

    switch (tag) {
      case "strong":
      case "b":
        out.push({
          type: "strong",
          children: convertHastInlines(node.children, line),
          sourceStyle,
          line,
        });
        break;

      case "em":
      case "i":
        out.push({
          type: "emphasis",
          children: convertHastInlines(node.children, line),
          sourceStyle,
          line,
        });
        break;

      case "s":
      case "del":
        out.push({
          type: "strikethrough",
          sourceTag: tag,
          children: convertHastInlines(node.children, line),
          sourceStyle,
          line,
        });
        break;

      case "u":
        out.push({
          type: "underline",
          children: convertHastInlines(node.children, line),
          sourceStyle,
          line,
        });
        break;

      case "mark":
        out.push({
          type: "highlight",
          children: convertHastInlines(node.children, line),
          line,
        });
        break;

      case "sup":
        out.push({
          type: "superscript",
          children: convertHastInlines(node.children, line),
          sourceStyle,
          line,
        });
        break;

      case "sub":
        out.push({
          type: "subscript",
          children: convertHastInlines(node.children, line),
          sourceStyle,
          line,
        });
        break;

      case "code":
        out.push({
          type: "inlineCode",
          value: extractHastPlainText(node),
          line,
        });
        break;

      case "a": {
        const href = String(node.properties?.href ?? "");
        const title =
          typeof node.properties?.title === "string"
            ? node.properties.title
            : undefined;
        out.push({
          type: "link",
          kind: "standard",
          url: href,
          title,
          children: convertHastInlines(node.children, line),
          sourceStyle,
          line,
        });
        break;
      }

      case "img": {
        const src = String(node.properties?.src ?? "");
        const alt = String(node.properties?.alt ?? "");
        const title =
          typeof node.properties?.title === "string"
            ? node.properties.title
            : undefined;
        const width =
          node.properties?.width !== undefined
            ? String(node.properties.width)
            : undefined;
        const height =
          node.properties?.height !== undefined
            ? String(node.properties.height)
            : undefined;
        out.push({
          type: "image",
          url: src,
          alt,
          title,
          width,
          height,
          sourceStyle,
          line,
        });
        break;
      }

      case "br":
        out.push({ type: "hardBreak", line });
        break;

      case "span":
        out.push({
          type: "span",
          children: convertHastInlines(node.children, line),
          sourceStyle,
          line,
        });
        break;

      default: {
        const html = stringifyHastNode(node);
        out.push({
          type: "rawHtmlInline",
          html,
          tags: extractHtmlTagInfos(html, line),
          line,
        });
        break;
      }
    }
  }

  return out;
}

async function emitRoyalRoadHtmlFromIr(
  doc: IrDocument,
  ctx: EmitContext
): Promise<string> {
  if (doc.frontmatter) {
    ctx.warnings.add({
      severity: "error",
      line: doc.frontmatter.line,
      feature: "YAML Frontmatter",
      message: "YAML frontmatter is stripped when converting to Royal Road HTML.",
    });
  }

  const parts: string[] = [];
  for (const block of doc.children) {
    const html = emitHtmlBlock(block, ctx);
    if (html) parts.push(html);
  }

  const rawHtml = parts.join("\n");
  let output = await renderRoyalRoadPreview(rawHtml);

  if (doc.footnotes.length > 0 && !output.includes("Footnotes")) {
    const items = doc.footnotes
      .map((fn) => {
        const body = fn.children
          .map((b) => emitHtmlBlock(b, ctx))
          .join(" ")
          .replace(/^<p>|<\/p>$/g, "")
          .trim();
        return `<li><strong>[${escapeHtml(fn.id)}]</strong> ${body}</li>`;
      })
      .join("\n");
    output += `\n<hr />\n<p><strong>Notes</strong></p>\n<ul>\n${items}\n</ul>`;
  }

  return `${output.trim()}\n`;
}

function emitHtmlBlock(block: IrBlock, ctx: EmitContext): string {
  switch (block.type) {
    case "heading": {
      const style = formatStyleAttr(block.sourceStyle);
      return `<h${block.depth}${style}>${emitHtmlInlines(block.children, ctx)}</h${block.depth}>`;
    }

    case "paragraph": {
      const style = formatStyleAttr(block.sourceStyle);
      return `<p${style}>${emitHtmlInlines(block.children, ctx)}</p>`;
    }

    case "blockquote": {
      const style = formatStyleAttr(block.sourceStyle);
      const inner = block.children.map((b) => emitHtmlBlock(b, ctx)).join("\n");
      return `<blockquote${style}>\n${inner}\n</blockquote>`;
    }

    case "callout": {
      const kind = block.kind.toUpperCase();
      const alertsAsTable = ctx.options.githubAlertsAsRoyalRoadTable ?? true;
      ctx.warnings.add({
        severity: "warning",
        line: block.line,
        feature: `GitHub Alert [!${kind}]`,
        message: alertsAsTable
          ? `GitHub [!${kind}] alert converted into a Royal Road styled callout table.`
          : `GitHub [!${kind}] alert downgraded into a plain blockquote.`,
      });

      const headingLabel = block.title ? `[${kind}] ${block.title}` : `[${kind}]`;
      const headingHtml = `<p><strong>${escapeHtml(headingLabel)}</strong></p>`;
      const bodyHtml = block.children.map((b) => emitHtmlBlock(b, ctx)).join("\n");
      const inner = bodyHtml ? `${headingHtml}\n${bodyHtml}` : headingHtml;

      if (alertsAsTable) {
        return `<table style="width: 100%; border-collapse: collapse; border: 2px solid #3b82f6; background-color: #1e3a8a; color: #f8fafc;"><tbody><tr><td style="padding: 12px 16px;">${inner}</td></tr></tbody></table>`;
      }
      return `<blockquote>\n${inner}\n</blockquote>`;
    }

    case "subtext": {
      ctx.warnings.add({
        severity: "warning",
        line: block.line,
        feature: "Discord Subtext (-#)",
        message: "Discord subtext (-#) converted to small styled paragraph on Royal Road.",
      });
      return `<p style="font-size: 0.85em;">${emitHtmlInlines(block.children, ctx)}</p>`;
    }

    case "list": {
      const tag = block.ordered ? "ol" : "ul";
      const style = formatStyleAttr(block.sourceStyle);
      const startAttr =
        block.ordered && block.start && block.start !== 1
          ? ` start="${block.start}"`
          : "";
      const itemsHtml = block.items
        .map((item) => {
          let prefix = "";
          if (item.checked !== null && item.checked !== undefined) {
            ctx.warnings.add({
              severity: "warning",
              line: item.line,
              feature: "Task List",
              message: "Task list checkbox converted to Unicode ☑ / ☐ symbol.",
            });
            prefix = item.checked ? "☑ " : "☐ ";
          }

          if (item.children.length === 1 && item.children[0].type === "paragraph") {
            return `<li>${prefix}${emitHtmlInlines(item.children[0].children, ctx)}</li>`;
          }

          const renderedChildren = item.children
            .map((child, idx) => {
              if (idx === 0 && prefix && child.type === "paragraph") {
                return `<p>${prefix}${emitHtmlInlines(child.children, ctx)}</p>`;
              }
              return emitHtmlBlock(child, ctx);
            })
            .join("\n");
          return `<li>${renderedChildren}</li>`;
        })
        .join("\n");
      return `<${tag}${startAttr}${style}>\n${itemsHtml}\n</${tag}>`;
    }

    case "definitionList": {
      ctx.warnings.add({
        severity: "warning",
        line: block.line,
        feature: "Definition List",
        message: "Definition lists are flattened to bold paragraphs on Royal Road.",
      });
      return block.items
        .map((item) => {
          const term = `<p><strong>${emitHtmlInlines(item.term, ctx)}</strong></p>`;
          const desc = item.descriptions.map((d) => emitHtmlBlock(d, ctx)).join("\n");
          return `${term}\n${desc}`;
        })
        .join("\n");
    }

    case "codeBlock": {
      if (block.lang) {
        ctx.warnings.add({
          severity: "error",
          line: block.line,
          feature: "Code Syntax Highlighting",
          message: `Fenced code language "${block.lang}" is stripped on Royal Road (renders as plain <pre><code>).`,
        });
      }
      const style = formatStyleAttr(block.sourceStyle);
      return `<pre${style}><code>${escapeHtml(block.value)}</code></pre>`;
    }

    case "table": {
      if (ctx.from !== "royalroad") {
        ctx.warnings.add({
          severity: "warning",
          line: block.line,
          feature: "Markdown Table",
          message: "Table styled with Royal Road-safe responsive inline table CSS.",
        });
      }

      const tableStyle =
        block.sourceStyle?.value ||
        "width: 100%; border-collapse: collapse; border: 1px solid #475569;";

      const rowsHtml = block.rows
        .map((row) => {
          const cellsHtml = row.cells
            .map((cell) => {
              const cellTag = cell.header ? "th" : "td";
              const cellStyle =
                cell.sourceStyle?.value ||
                "padding: 8px 12px; border: 1px solid #475569;";
              const spanAttrs = [
                cell.colSpan && cell.colSpan > 1 ? ` colspan="${cell.colSpan}"` : "",
                cell.rowSpan && cell.rowSpan > 1 ? ` rowspan="${cell.rowSpan}"` : "",
              ].join("");
              const inner =
                cell.children.length === 1 && cell.children[0].type === "paragraph"
                  ? emitHtmlInlines(cell.children[0].children, ctx)
                  : cell.children.map((b) => emitHtmlBlock(b, ctx)).join("\n");
              return `<${cellTag}${spanAttrs} style="${escapeAttr(cellStyle)}">${inner}</${cellTag}>`;
            })
            .join("");
          return `<tr>${cellsHtml}</tr>`;
        })
        .join("\n");

      return `<table style="${escapeAttr(tableStyle)}">\n<tbody>\n${rowsHtml}\n</tbody>\n</table>`;
    }

    case "details": {
      ctx.warnings.add({
        severity: "error",
        line: block.line,
        feature: "HTML <details>",
        message: "Tag <details> is not allowed on Royal Road and will be stripped.",
      });
      const summary = emitHtmlInlines(block.summary, ctx);
      const body = block.children.map((b) => emitHtmlBlock(b, ctx)).join("\n");
      const summaryHtml = summary ? `<p><strong>${summary}</strong></p>` : "";
      return [summaryHtml, body].filter(Boolean).join("\n");
    }

    case "mathBlock": {
      ctx.warnings.add({
        severity: "warning",
        line: block.line,
        feature: "Math Block ($$)",
        message: "Display math ($$) is not supported on Royal Road; rendered as plain code block.",
      });
      return `<pre><code>${escapeHtml(block.value)}</code></pre>`;
    }

    case "thematicBreak":
      return "<hr />";

    case "container": {
      const style = formatStyleAttr(block.sourceStyle);
      const inner = block.children.map((b) => emitHtmlBlock(b, ctx)).join("\n");
      return `<div${style}>\n${inner}\n</div>`;
    }

    case "rawHtmlBlock": {
      warnDisallowedRoyalRoadTags(block.tags, ctx);
      return block.html;
    }

    default:
      return assertNever(block);
  }
}

function emitHtmlInlines(nodes: IrInline[], ctx: EmitContext): string {
  let out = "";
  for (const node of nodes) {
    out += emitHtmlInline(node, ctx);
  }
  return out;
}

function emitHtmlInline(node: IrInline, ctx: EmitContext): string {
  switch (node.type) {
    case "text":
      return escapeHtml(node.value);

    case "emphasis":
      return `<em${formatStyleAttr(node.sourceStyle)}>${emitHtmlInlines(node.children, ctx)}</em>`;

    case "strong":
      return `<strong${formatStyleAttr(node.sourceStyle)}>${emitHtmlInlines(node.children, ctx)}</strong>`;

    case "strikethrough": {
      const tag = node.sourceTag === "s" ? "s" : "del";
      return `<${tag}${formatStyleAttr(node.sourceStyle)}>${emitHtmlInlines(node.children, ctx)}</${tag}>`;
    }

    case "underline":
      return `<u${formatStyleAttr(node.sourceStyle)}>${emitHtmlInlines(node.children, ctx)}</u>`;

    case "highlight":
      return `<span style="background-color: #fde047; color: #0f172a;">${emitHtmlInlines(node.children, ctx)}</span>`;

    case "inlineCode":
      return `<code>${escapeHtml(node.value)}</code>`;

    case "superscript":
      return `<sup${formatStyleAttr(node.sourceStyle)}>${emitHtmlInlines(node.children, ctx)}</sup>`;

    case "subscript":
      return `<sub${formatStyleAttr(node.sourceStyle)}>${emitHtmlInlines(node.children, ctx)}</sub>`;

    case "spoiler": {
      ctx.warnings.add({
        severity: "error",
        line: node.line,
        feature: ctx.from === "reddit" ? "Reddit Spoiler" : "Spoiler",
        message:
          "Reddit inline spoiler (>!...!<) has no native Royal Road HTML equivalent; converted to plain visible text.",
      });
      return emitHtmlInlines(node.children, ctx);
    }

    case "link": {
      if (node.kind === "reddit-handle") {
        ctx.warnings.add({
          severity: "warning",
          line: 1,
          feature: "Reddit Auto-Links",
          message:
            "r/subreddit and u/username mentions expanded into explicit https://www.reddit.com links.",
        });
      } else if (node.kind === "wikilink") {
        ctx.warnings.add({
          severity: "warning",
          line: node.line,
          feature: "Wikilink [[...]]",
          message: "Wikilinks are converted to standard anchor links on Royal Road.",
        });
      }
      const titleAttr = node.title ? ` title="${escapeAttr(node.title)}"` : "";
      const style = formatStyleAttr(node.sourceStyle);
      return `<a href="${escapeAttr(node.url)}"${titleAttr}${style}>${emitHtmlInlines(node.children, ctx)}</a>`;
    }

    case "embed": {
      ctx.warnings.add({
        severity: "warning",
        line: node.line,
        feature: "Obsidian Embed ![[...]]",
        message: "Obsidian embeds (![[...]]) are converted to anchor links on Royal Road.",
      });
      return `<a href="${escapeAttr(node.target)}">${escapeHtml(node.alias || node.target)}</a>`;
    }

    case "image": {
      const attrs = [
        `src="${escapeAttr(node.url)}"`,
        `alt="${escapeAttr(node.alt)}"`,
        node.title ? `title="${escapeAttr(node.title)}"` : "",
        node.width ? `width="${escapeAttr(node.width)}"` : "",
        node.height ? `height="${escapeAttr(node.height)}"` : "",
        node.sourceStyle ? `style="${escapeAttr(node.sourceStyle.value)}"` : "",
      ].filter(Boolean);
      return `<img ${attrs.join(" ")} />`;
    }

    case "footnoteRef": {
      ctx.warnings.add({
        severity: "warning",
        line: node.line,
        feature: "GFM Footnote",
        message: `Footnote [^${node.id}] flattened to superscript marker + endnote list.`,
      });
      return `<sup>[${escapeHtml(node.id)}]</sup>`;
    }

    case "citation": {
      ctx.warnings.add({
        severity: "warning",
        line: node.line,
        feature: "Pandoc Citation",
        message: `Pandoc citation ${node.raw} kept as plain text on Royal Road.`,
      });
      return escapeHtml(node.raw);
    }

    case "mathInline": {
      ctx.warnings.add({
        severity: "warning",
        line: node.line,
        feature: "Inline Math ($)",
        message: "Inline math ($) is not supported on Royal Road; rendered as inline code.",
      });
      return `<code>${escapeHtml(node.value)}</code>`;
    }

    case "hardBreak":
      return "<br />";

    case "span":
      return `<span${formatStyleAttr(node.sourceStyle)}>${emitHtmlInlines(node.children, ctx)}</span>`;

    case "rawHtmlInline": {
      warnDisallowedRoyalRoadTags(node.tags, ctx);
      return node.html;
    }

    default:
      return assertNever(node);
  }
}

function warnDisallowedRoyalRoadTags(
  tags: Array<{ kind: string; tagName: string; line: number }>,
  ctx: EmitContext
): void {
  for (const tag of tags) {
    if (tag.kind === "close") continue;
    if (!ROYAL_ROAD_ALLOWED_TAGS.has(tag.tagName)) {
      ctx.warnings.add({
        severity: "error",
        line: tag.line,
        feature: `HTML <${tag.tagName}>`,
        message: `Tag <${tag.tagName}> is not allowed on Royal Road and will be stripped.`,
      });
    }
  }
}

function extractSourceStyle(
  el: Element,
  tagName: string
): IrSourceStyle | undefined {
  const raw = el.properties?.style;
  if (typeof raw === "string" && raw.trim().length > 0) {
    return { tagName, value: raw.trim() };
  }
  return undefined;
}

function formatStyleAttr(style: IrSourceStyle | undefined): string {
  return style ? ` style="${escapeAttr(style.value)}"` : "";
}

function collectHastTableRows(table: Element): Element[] {
  const rows: Element[] = [];
  const walk = (el: Element) => {
    for (const child of el.children) {
      if (child.type !== "element") continue;
      const tag = child.tagName.toLowerCase();
      if (tag === "tr") {
        rows.push(child);
      } else if (tag === "thead" || tag === "tbody" || tag === "tfoot") {
        walk(child);
      }
    }
  };
  walk(table);
  return rows;
}

function parseSpanProp(val: unknown): number | undefined {
  if (typeof val === "number" && val > 1) return val;
  if (typeof val === "string" && /^\d+$/.test(val)) {
    const num = Number(val);
    return num > 1 ? num : undefined;
  }
  return undefined;
}

function extractHastPlainText(node: Element): string {
  let out = "";
  for (const child of node.children) {
    if (child.type === "text") {
      out += child.value;
    } else if (child.type === "element") {
      out += extractHastPlainText(child);
    }
  }
  return out;
}

function stringifyHastNode(node: Element): string {
  return String(
    htmlStringifier.stringify({
      type: "root",
      children: [node],
    })
  );
}

function isInlineHtmlTag(tag: string): boolean {
  return new Set([
    "a",
    "b",
    "br",
    "code",
    "del",
    "em",
    "i",
    "img",
    "mark",
    "s",
    "span",
    "strong",
    "sub",
    "sup",
    "u",
  ]).has(tag);
}

function trimEdgeWhitespace(nodes: IrInline[]): IrInline[] {
  const copy = [...nodes];
  while (copy.length > 0 && copy[0].type === "text") {
    const trimmed = copy[0].value.trimStart();
    if (!trimmed) {
      copy.shift();
    } else {
      copy[0] = { ...copy[0], value: trimmed };
      break;
    }
  }
  while (copy.length > 0 && copy[copy.length - 1].type === "text") {
    const last = copy[copy.length - 1];
    if (last.type !== "text") break;
    const trimmed = last.value.trimEnd();
    if (!trimmed) {
      copy.pop();
    } else {
      copy[copy.length - 1] = { ...last, value: trimmed };
      break;
    }
  }
  return copy;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function escapeAttr(text: string): string {
  return escapeHtml(text).replace(/"/g, "&quot;");
}
