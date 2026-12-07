import {
  assertNever,
  extractIrInlineText,
  type DialectCapabilities,
  type EmitContext,
  type IrBlock,
  type IrDocument,
  type IrHtmlTagInfo,
  type IrInline,
  type IrSourceStyle,
  type IrTableAlign,
  type IrTableRow,
} from "@/core/dialects/ir/ir-types";

const GITHUB_DANGEROUS_HTML_TAGS = new Set(["script", "style", "iframe", "form"]);

/**
 * Emits Markdown from the canonical `IrDocument`, automatically downgrading
 * unsupported constructs and recording exact line-numbered warnings based on
 * `capabilities`.
 */
export function emitMarkdownFromIr(
  doc: IrDocument,
  capabilities: DialectCapabilities,
  ctx: EmitContext
): string {
  const sections: string[] = [];

  if (doc.frontmatter) {
    if (capabilities.frontmatter) {
      sections.push(doc.frontmatter.raw.trimEnd());
    } else {
      ctx.warnings.add({
        severity: "error",
        line: doc.frontmatter.line,
        feature: "YAML Frontmatter",
        message: `YAML frontmatter is not supported in ${formatTargetName(ctx.to)} and was stripped.`,
      });
    }
  }

  const body = emitBlocks(doc.children, capabilities, ctx);
  if (body) {
    sections.push(body);
  }

  if (doc.footnotes.length > 0) {
    const fnLines: string[] = [];
    for (const fn of doc.footnotes) {
      const rendered = emitBlocks(fn.children, capabilities, ctx);
      if (capabilities.footnotes) {
        const indented = rendered
          .split("\n")
          .map((line, idx) => (idx === 0 ? line : line ? `  ${line}` : ""))
          .join("\n");
        fnLines.push(`[^${fn.id}]: ${indented}`);
      } else {
        const inlineText = rendered.replace(/\n+/g, " ").trim();
        fnLines.push(`**[${fn.id}]:** ${inlineText}`);
      }
    }
    sections.push(fnLines.join("\n\n"));
  }

  const joined = sections.filter(Boolean).join("\n\n").trim();
  return joined ? `${joined}\n` : "";
}

function emitBlocks(
  blocks: IrBlock[],
  cap: DialectCapabilities,
  ctx: EmitContext
): string {
  const parts: string[] = [];
  for (const block of blocks) {
    const rendered = emitBlock(block, cap, ctx);
    if (rendered !== "") {
      parts.push(rendered);
    }
  }
  return parts.join("\n\n");
}

function emitBlock(
  block: IrBlock,
  cap: DialectCapabilities,
  ctx: EmitContext
): string {
  switch (block.type) {
    case "heading": {
      warnSourceStyle(block.sourceStyle, block.line, cap, ctx);
      const inner = emitInlines(block.children, cap, ctx).trim();
      let depth: number = block.depth;
      if (cap.maxHeadingDepth && depth > cap.maxHeadingDepth) {
        ctx.warnings.add({
          severity: "warning",
          line: block.line,
          feature: `Heading H${block.depth}`,
          message: `${formatTargetName(ctx.to)} only supports headings up to H${cap.maxHeadingDepth}; clamped to H${cap.maxHeadingDepth}.`,
        });
        depth = cap.maxHeadingDepth;
      }
      return `${"#".repeat(depth)} ${inner}`;
    }

    case "paragraph": {
      warnSourceStyle(block.sourceStyle, block.line, cap, ctx);
      return emitInlines(block.children, cap, ctx).trim();
    }

    case "blockquote": {
      warnSourceStyle(block.sourceStyle, block.line, cap, ctx);
      const inner = emitBlocks(block.children, cap, ctx);
      return prefixBlockquote(inner);
    }

    case "callout": {
      const kindUpper = block.kind.toUpperCase();
      const body = emitBlocks(block.children, cap, ctx);

      if (cap.callouts === "github-alerts") {
        const header = `> [!${kindUpper}]`;
        const titlePrefix = block.title ? `**${block.title}**\n\n` : "";
        return body || titlePrefix
          ? `${header}\n${prefixBlockquote(`${titlePrefix}${body}`.trim())}`
          : header;
      }

      if (cap.callouts === "obsidian") {
        const fold =
          block.foldable === "open" ? "+" : block.foldable === "closed" ? "-" : "";
        const titlePart = block.title ? ` ${block.title}` : "";
        const header = `> [!${block.kind.toLowerCase()}]${fold}${titlePart}`;
        return body ? `${header}\n${prefixBlockquote(body)}` : header;
      }

      const targetLabel =
        ctx.to === "reddit"
          ? "a standard Reddit blockquote with bold label"
          : `a plain ${formatTargetName(ctx.to)} blockquote`;

      ctx.warnings.add({
        severity: "warning",
        line: block.line,
        feature: `GitHub Alert [!${kindUpper}]`,
        message: `GitHub Alert downgraded to ${targetLabel}.`,
      });

      const label =
        block.title ||
        (ctx.to === "reddit"
          ? `${kindUpper.charAt(0)}${kindUpper.slice(1).toLowerCase()}`
          : kindUpper);
      const combined = body ? `**${label}:**\n\n${body}` : `**${label}:**`;
      return prefixBlockquote(combined);
    }

    case "subtext": {
      const inner = emitInlines(block.children, cap, ctx).trim();
      if (cap.subtext) {
        return `-# ${inner}`;
      }
      ctx.warnings.add({
        severity: "warning",
        line: block.line,
        feature: "Discord Subtext (-#)",
        message: `Discord subtext (-#) is not supported in ${formatTargetName(ctx.to)}; converted to italicized text.`,
      });
      return `*${inner}*`;
    }

    case "list": {
      warnSourceStyle(block.sourceStyle, block.line, cap, ctx);
      const startNum = block.start ?? 1;
      const renderedItems = block.items.map((item, idx) => {
        const bullet = block.ordered ? `${startNum + idx}. ` : "- ";
        let taskPrefix = "";
        if (item.checked !== null && item.checked !== undefined) {
          if (cap.taskLists) {
            taskPrefix = item.checked ? "[x] " : "[ ] ";
          } else {
            ctx.warnings.add({
              severity: "warning",
              line: item.line,
              feature: "Task List",
              message:
                ctx.to === "reddit"
                  ? "GFM task list checkboxes are unsupported on Reddit; converted to ☑ / ☐."
                  : `Task list checkboxes are not part of pure ${formatTargetName(ctx.to)}.`,
            });
            taskPrefix = item.checked ? "☑ " : "☐ ";
          }
        }

        const itemContent = emitBlocks(item.children, cap, ctx);
        const indent = " ".repeat(bullet.length);
        const lines = itemContent.split("\n");
        return lines
          .map((l, lineIdx) => {
            if (lineIdx === 0) return `${bullet}${taskPrefix}${l}`;
            return l ? `${indent}${l}` : "";
          })
          .join("\n");
      });
      return renderedItems.join("\n");
    }

    case "definitionList": {
      if (cap.definitionLists) {
        return block.items
          .map((item) => {
            const term = emitInlines(item.term, cap, ctx).trim();
            const desc = emitBlocks(item.descriptions, cap, ctx)
              .split("\n")
              .map((l, i) => (i === 0 ? `:   ${l}` : l ? `    ${l}` : ""))
              .join("\n");
            return `${term}\n${desc}`;
          })
          .join("\n\n");
      }

      ctx.warnings.add({
        severity: "warning",
        line: block.line,
        feature: "Definition List",
        message: `Definition lists are not supported in ${formatTargetName(ctx.to)}; flattened to bold terms.`,
      });
      return block.items
        .map((item) => {
          const term = emitInlines(item.term, cap, ctx).trim();
          const desc = emitBlocks(item.descriptions, cap, ctx);
          return `**${term}**\n\n${desc}`;
        })
        .join("\n\n");
    }

    case "codeBlock": {
      warnSourceStyle(block.sourceStyle, block.line, cap, ctx);

      if (!cap.fencedCodeSafe && block.fenced) {
        ctx.warnings.add({
          severity: "warning",
          line: block.line,
          feature: "Fenced Code Block",
          message: block.lang
            ? `Code language "${block.lang}" is ignored on Reddit, and triple-backtick fences break on Old Reddit.`
            : "Triple-backtick fences break on Old Reddit (enable Old Reddit normalization for 4-space indentation).",
        });

        if (ctx.options.normalizeOldRedditFences) {
          return block.value
            .split("\n")
            .map((l) => `    ${l}`)
            .join("\n");
        }
      }

      let lang = block.lang ?? "";
      if (lang && !cap.codeFenceLang && cap.fencedCodeSafe) {
        ctx.warnings.add({
          severity: "warning",
          line: block.line,
          feature: "Code Syntax Highlighting",
          message: `Code fence language "${lang}" is not supported in ${formatTargetName(ctx.to)}.`,
        });
        lang = "";
      }

      if (!block.fenced && !lang) {
        return block.value
          .split("\n")
          .map((l) => `    ${l}`)
          .join("\n");
      }

      const fence = computeBacktickFence(block.value);
      const info = lang ? (block.meta ? `${lang} ${block.meta}` : lang) : "";
      return `${fence}${info}\n${block.value}\n${fence}`;
    }

    case "table": {
      warnSourceStyle(block.sourceStyle, block.line, cap, ctx);
      for (const row of block.rows) {
        warnSourceStyle(row.sourceStyle, row.line, cap, ctx);
        for (const cell of row.cells) {
          warnSourceStyle(cell.sourceStyle, cell.line, cap, ctx);
          if ((cell.colSpan && cell.colSpan > 1) || (cell.rowSpan && cell.rowSpan > 1)) {
            ctx.warnings.add({
              severity: "error",
              line: cell.line,
              feature: "Table colspan/rowspan",
              message:
                "Merged cells (colspan/rowspan) cannot be represented in Markdown pipe tables.",
            });
          }
        }
      }

      if (cap.tables) {
        return emitGfmTable(block.rows, block.align, cap, ctx);
      }

      ctx.warnings.add({
        severity: "warning",
        line: block.line,
        feature: ctx.from === "royalroad" ? "HTML Table" : "GFM/Reddit Table",
        message:
          ctx.from === "royalroad"
            ? "Pure CommonMark has no pipe table syntax; table cells will flatten."
            : "Pure CommonMark does not define pipe tables; table syntax flattened to plain text.",
      });

      const flattenedRows: string[] = [];
      for (const row of block.rows) {
        if (row.cells.length === 1 && row.cells[0].children.length > 1) {
          flattenedRows.push(emitBlocks(row.cells[0].children, cap, ctx));
        } else if (row.cells.length > 0) {
          const renderedCells = row.cells.map((cell) =>
            emitBlocks(cell.children, cap, ctx).replace(/\n+/g, " ").trim()
          );
          flattenedRows.push(renderedCells.join(" | "));
        }
      }
      return flattenedRows.join("\n\n");
    }

    case "details": {
      const summary = emitInlines(block.summary, cap, ctx).trim() || "Details";
      const inner = emitBlocks(block.children, cap, ctx);

      if (cap.details) {
        return `<details>\n<summary>${summary}</summary>\n\n${inner}\n</details>`;
      }

      ctx.warnings.add({
        severity: "error",
        line: block.line,
        feature: "HTML <details>",
        message:
          ctx.to === "reddit"
            ? "Reddit does not support raw HTML (<details>); tag stripped."
            : `<details> is not supported in ${formatTargetName(ctx.to)}; unwrapped to plain text.`,
      });

      return inner ? `**${summary}**\n\n${inner}` : `**${summary}**`;
    }

    case "mathBlock": {
      if (cap.math) {
        return `$$\n${block.value}\n$$`;
      }
      ctx.warnings.add({
        severity: "warning",
        line: block.line,
        feature: "Math Block ($$)",
        message: `Display math ($$) is not supported in ${formatTargetName(ctx.to)}; converted to a code block.`,
      });
      return `\`\`\`\n${block.value}\n\`\`\``;
    }

    case "thematicBreak":
      return "---";

    case "container": {
      warnSourceStyle(block.sourceStyle, block.line, cap, ctx);
      ctx.warnings.add({
        severity: "warning",
        line: block.line,
        feature: `Wrapper <${block.tagName}>`,
        message: `HTML container <${block.tagName}> flattened into plain Markdown text/blocks.`,
      });
      return emitBlocks(block.children, cap, ctx);
    }

    case "rawHtmlBlock":
      return emitRawHtml(block.html, block.tags, cap, ctx);

    default:
      return assertNever(block);
  }
}

function emitGfmTable(
  rows: IrTableRow[],
  align: IrTableAlign[],
  cap: DialectCapabilities,
  ctx: EmitContext
): string {
  if (rows.length === 0) return "";
  const colCount = Math.max(...rows.map((r) => r.cells.length), 1);

  const renderRow = (row: IrTableRow): string => {
    const padded: string[] = [];
    for (let c = 0; c < colCount; c++) {
      const cell = row.cells[c];
      const text = cell
        ? emitBlocks(cell.children, cap, ctx)
            .replace(/\r?\n+/g, " ")
            .replace(/\|/g, "\\|")
            .trim()
        : "";
      padded.push(text);
    }
    return `| ${padded.join(" | ")} |`;
  };

  const sepCells: string[] = [];
  for (let c = 0; c < colCount; c++) {
    const a = align[c] ?? null;
    if (a === "center") sepCells.push(":---:");
    else if (a === "left") sepCells.push(":---");
    else if (a === "right") sepCells.push("---:");
    else sepCells.push("---");
  }
  const separator = `| ${sepCells.join(" | ")} |`;

  const lines: string[] = [renderRow(rows[0]), separator];
  for (let r = 1; r < rows.length; r++) {
    lines.push(renderRow(rows[r]));
  }
  return lines.join("\n");
}

function emitInlines(
  nodes: IrInline[],
  cap: DialectCapabilities,
  ctx: EmitContext
): string {
  let out = "";
  for (const node of nodes) {
    out += emitInline(node, cap, ctx);
  }
  return out;
}

function emitInline(
  node: IrInline,
  cap: DialectCapabilities,
  ctx: EmitContext
): string {
  switch (node.type) {
    case "text":
      return node.value;

    case "emphasis": {
      warnSourceStyle(node.sourceStyle, node.line, cap, ctx);
      return `*${emitInlines(node.children, cap, ctx)}*`;
    }

    case "strong": {
      warnSourceStyle(node.sourceStyle, node.line, cap, ctx);
      return `**${emitInlines(node.children, cap, ctx)}**`;
    }

    case "strikethrough": {
      warnSourceStyle(node.sourceStyle, node.line, cap, ctx);
      const inner = emitInlines(node.children, cap, ctx);
      if (cap.strikethrough) {
        return `~~${inner}~~`;
      }
      const feature =
        node.sourceTag === "s"
          ? "Strikethrough <s>"
          : node.sourceTag === "del"
            ? "Strikethrough <del>"
            : "Strikethrough (~~)";
      ctx.warnings.add({
        severity: "warning",
        line: node.line,
        feature,
        message: `Strikethrough is not part of pure ${formatTargetName(ctx.to)} and will flatten to plain text.`,
      });
      return inner;
    }

    case "underline": {
      warnSourceStyle(node.sourceStyle, node.line, cap, ctx);
      const inner = emitInlines(node.children, cap, ctx);
      if (cap.underline === "dunder") {
        return `__${inner}__`;
      }
      if (cap.underline === "html-u") {
        return `<u>${inner}</u>`;
      }
      ctx.warnings.add({
        severity: "error",
        line: node.line,
        feature: "Underline <u>",
        message: "Underline (<u>) has no native Markdown equivalent and will be lost.",
      });
      return inner;
    }

    case "highlight": {
      const inner = emitInlines(node.children, cap, ctx);
      if (cap.highlight === "equals") {
        return `==${inner}==`;
      }
      if (cap.highlight === "html-mark") {
        return `<mark>${inner}</mark>`;
      }
      ctx.warnings.add({
        severity: "warning",
        line: node.line,
        feature: "Highlight (==)",
        message: `Highlight syntax is not supported in ${formatTargetName(ctx.to)}; flattened to plain text.`,
      });
      return inner;
    }

    case "inlineCode":
      return formatInlineCode(node.value);

    case "superscript": {
      warnSourceStyle(node.sourceStyle, node.line, cap, ctx);
      const inner = emitInlines(node.children, cap, ctx);
      if (cap.superscript === "caret") {
        return `^(${inner})`;
      }
      if (cap.superscript === "pandoc-caret") {
        return `^${inner}^`;
      }
      if (cap.superscript === "html-sup") {
        return `<sup>${inner}</sup>`;
      }
      ctx.warnings.add({
        severity: "warning",
        line: node.line,
        feature: ctx.from === "reddit" ? "Reddit Superscript" : "Superscript <sup>",
        message:
          ctx.from === "reddit"
            ? "Reddit superscript (^...) is not part of CommonMark; flattened to plain text."
            : "Superscript (<sup>) is not native CommonMark and will flatten to plain text.",
      });
      return inner;
    }

    case "subscript": {
      warnSourceStyle(node.sourceStyle, node.line, cap, ctx);
      const inner = emitInlines(node.children, cap, ctx);
      if (cap.subscript === "pandoc-tilde") {
        return `~${inner}~`;
      }
      if (cap.subscript === "html-sub") {
        return `<sub>${inner}</sub>`;
      }
      ctx.warnings.add({
        severity: "error",
        line: node.line,
        feature: "Subscript <sub>",
        message: `Subscript (<sub>) is not supported in ${formatTargetName(ctx.to)}.`,
      });
      return inner;
    }

    case "spoiler": {
      const inner = emitInlines(node.children, cap, ctx);
      if (cap.spoilers === "reddit") {
        return `>!${inner.trim()}!<`;
      }
      if (cap.spoilers === "discord") {
        return `||${inner}||`;
      }
      if (cap.spoilers === "details") {
        ctx.warnings.add({
          severity: "warning",
          line: node.line,
          feature: ctx.from === "reddit" ? "Reddit Spoiler" : "Spoiler",
          message:
            "Inline Reddit spoiler (>!...!<) has no inline GFM equivalent; converted to block-level <details>.",
        });
        return `\n<details>\n<summary>Spoiler</summary>\n\n${inner.trim()}\n</details>\n`;
      }
      ctx.warnings.add({
        severity: "error",
        line: node.line,
        feature: ctx.from === "reddit" ? "Reddit Spoiler" : "Spoiler",
        message: `Reddit spoilers (>!...!<) are not supported in ${formatTargetName(ctx.to)}; unwrapped to plain text.`,
      });
      return inner;
    }

    case "link": {
      warnSourceStyle(node.sourceStyle, node.line, cap, ctx);
      const label = emitInlines(node.children, cap, ctx);

      if (node.kind === "reddit-handle" && cap.redditHandles) {
        return label;
      }

      if (node.kind === "wikilink") {
        const target = node.target || node.url;
        if (cap.wikilinks) {
          return label && label !== target
            ? `[[${target}|${label}]]`
            : `[[${target}]]`;
        }
        ctx.warnings.add({
          severity: "warning",
          line: node.line,
          feature: "Wikilink [[...]]",
          message: `Wikilinks are not native to ${formatTargetName(ctx.to)}; converted to standard Markdown link.`,
        });
      }

      const titlePart = node.title ? ` "${node.title.replace(/"/g, '\\"')}"` : "";
      return `[${label}](${node.url}${titlePart})`;
    }

    case "embed": {
      if (cap.embeds) {
        return node.alias
          ? `![[${node.target}|${node.alias}]]`
          : `![[${node.target}]]`;
      }
      ctx.warnings.add({
        severity: "warning",
        line: node.line,
        feature: "Obsidian Embed ![[...]]",
        message: `Obsidian embeds (![[...]]) are not supported in ${formatTargetName(ctx.to)}; converted to a link.`,
      });
      return `[${node.alias || node.target}](${node.target})`;
    }

    case "image": {
      warnSourceStyle(node.sourceStyle, node.line, cap, ctx);
      if (!cap.inlineImages) {
        ctx.warnings.add({
          severity: "error",
          line: node.line,
          feature: ctx.from === "royalroad" ? "Image <img>" : "Markdown Image",
          message:
            "Reddit Markdown does not render inline ![alt](url) images in standard posts/comments.",
        });
      } else if (node.width || node.height) {
        ctx.warnings.add({
          severity: "warning",
          line: node.line,
          feature: "Image Dimensions",
          message: "Image width/height attributes are stripped in Markdown image syntax.",
        });
      }
      const titlePart = node.title ? ` "${node.title.replace(/"/g, '\\"')}"` : "";
      return `![${node.alt}](${node.url}${titlePart})`;
    }

    case "footnoteRef": {
      if (cap.footnotes) {
        return `[^${node.id}]`;
      }
      ctx.warnings.add({
        severity: "warning",
        line: node.line,
        feature: "GFM Footnote",
        message:
          ctx.to === "reddit"
            ? `Footnote [^${node.id}] is unsupported on Reddit; flattened to superscript ^(${node.id}).`
            : `Footnotes are not part of pure ${formatTargetName(ctx.to)}.`,
      });
      return cap.superscript === "caret" ? `^(${node.id})` : `[${node.id}]`;
    }

    case "citation": {
      if (cap.citations) {
        return node.raw;
      }
      ctx.warnings.add({
        severity: "warning",
        line: node.line,
        feature: "Pandoc Citation",
        message: `Pandoc citation ${node.raw} is not supported in ${formatTargetName(ctx.to)}; kept as plain text.`,
      });
      return node.raw;
    }

    case "mathInline": {
      if (cap.math) {
        return `$${node.value}$`;
      }
      ctx.warnings.add({
        severity: "warning",
        line: node.line,
        feature: "Inline Math ($)",
        message: `Inline math ($) is not supported in ${formatTargetName(ctx.to)}; converted to inline code.`,
      });
      return formatInlineCode(node.value);
    }

    case "hardBreak":
      return "  \n";

    case "span": {
      warnSourceStyle(node.sourceStyle, node.line, cap, ctx);
      ctx.warnings.add({
        severity: "warning",
        line: node.line,
        feature: "Wrapper <span>",
        message: "HTML container <span> flattened into plain Markdown text/blocks.",
      });
      return emitInlines(node.children, cap, ctx);
    }

    case "rawHtmlInline":
      return emitRawHtml(node.html, node.tags, cap, ctx);

    default:
      return assertNever(node);
  }
}

function emitRawHtml(
  html: string,
  tags: IrHtmlTagInfo[],
  cap: DialectCapabilities,
  ctx: EmitContext
): string {
  if (cap.rawHtml === "none") {
    for (const tag of tags) {
      if (tag.kind === "close") continue;
      ctx.warnings.add({
        severity: "error",
        line: tag.line,
        feature: `HTML <${tag.tagName}>`,
        message: `${formatTargetName(ctx.to)} does not support raw HTML (<${tag.tagName}>); tag stripped.`,
      });
    }
    return html.replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+[^<>]*)?\/?>/g, "");
  }

  if (cap.rawHtml === "github-safe") {
    for (const tag of tags) {
      if (tag.kind === "close") continue;
      if (GITHUB_DANGEROUS_HTML_TAGS.has(tag.tagName)) {
        ctx.warnings.add({
          severity: "error",
          line: tag.line,
          feature: `HTML <${tag.tagName}>`,
          message: `GitHub strips <${tag.tagName}> tags.`,
        });
      }
      if (tag.hasInlineStyle) {
        ctx.warnings.add({
          severity: "warning",
          line: tag.line,
          feature: "Inline style",
          message: "GitHub strips inline style attributes.",
        });
      }
    }
    return html;
  }

  return html;
}

function warnSourceStyle(
  style: IrSourceStyle | undefined,
  line: number,
  cap: DialectCapabilities,
  ctx: EmitContext
): void {
  if (!style || cap.inlineStyles) return;
  ctx.warnings.add({
    severity: "error",
    line,
    feature: `Inline Style on <${style.tagName}>`,
    message:
      style.tagName === "table"
        ? "LitRPG/table inline CSS (colors, borders, backgrounds) is stripped when converting to Markdown."
        : `Inline style on <${style.tagName}> is stripped when converting to Markdown.`,
  });
}

function prefixBlockquote(text: string): string {
  return text
    .split("\n")
    .map((l) => (l ? `> ${l}` : ">"))
    .join("\n");
}

function computeBacktickFence(value: string): string {
  let maxRun = 0;
  const matches = value.match(/`+/g);
  if (matches) {
    for (const m of matches) {
      if (m.length > maxRun) maxRun = m.length;
    }
  }
  return "`".repeat(Math.max(3, maxRun + 1));
}

function formatInlineCode(value: string): string {
  let maxRun = 0;
  const matches = value.match(/`+/g);
  if (matches) {
    for (const m of matches) {
      if (m.length > maxRun) maxRun = m.length;
    }
  }
  const delim = "`".repeat(maxRun + 1);
  const needsPad =
    value.startsWith("`") ||
    value.endsWith("`") ||
    (value.startsWith(" ") && value.endsWith(" ") && value.trim().length > 0);
  return needsPad ? `${delim} ${value} ${delim}` : `${delim}${value}${delim}`;
}

function formatTargetName(to: EmitContext["to"]): string {
  switch (to) {
    case "commonmark":
      return "CommonMark";
    case "github":
      return "GitHub Markdown";
    case "reddit":
      return "Reddit Markdown";
    case "obsidian":
      return "Obsidian Markdown";
    case "discord":
      return "Discord Markdown";
    case "pandoc":
      return "Pandoc Markdown";
    case "royalroad":
      return "Royal Road HTML";
  }
}

export { extractIrInlineText };
