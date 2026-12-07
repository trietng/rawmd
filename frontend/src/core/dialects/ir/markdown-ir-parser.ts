import type {
  Blockquote,
  Code,
  Delete,
  Emphasis,
  Heading,
  Html,
  Image,
  InlineCode,
  Link,
  List,
  ListItem,
  Paragraph,
  PhrasingContent,
  Root as MdastRoot,
  RootContent,
  Strong,
  Table,
  TableCell,
  TableRow,
  Text,
} from "mdast";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { offsetToLine, scanHtmlTags } from "@/core/dialects/diagnostics";
import type {
  IrBlock,
  IrDocument,
  IrFootnoteDef,
  IrHtmlTagInfo,
  IrInline,
  IrListItem,
  IrTableCell,
  IrTableRow,
} from "@/core/dialects/ir/ir-types";

export interface MarkdownParseOptions {
  gfm: boolean;
  parseGithubAlerts?: boolean;
  parseRedditSyntax?: boolean;
  parseDetailsHtml?: boolean;
  parseFrontmatter?: boolean;
  /** Ready for upcoming Obsidian dialect. */
  parseObsidianSyntax?: boolean;
  /** Ready for upcoming Discord dialect. */
  parseDiscordSyntax?: boolean;
  /** Ready for upcoming Pandoc / Obsidian math. */
  parseMath?: boolean;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const GITHUB_ALERT_RE =
  /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\r?\n|[ \t]*$)/i;
const OBSIDIAN_CALLOUT_RE =
  /^\[!([a-zA-Z0-9_-]+)\]([+-])?(?:[ \t]+([^\r\n]*))?(?:\r?\n|$)/;

const REDDIT_INLINE_RE =
  /(>!([^!\n]+?)!<)|(\^\(([^)\n]+)\))|(\^([^\s^()]+))|((?:^|[\s(])\/?([ru]\/[A-Za-z0-9_-]{2,21}))/g;

const INLINE_HTML_OPEN_RE = /^<(sup|sub|u|s|del|mark)(?:\s[^>]*)?>$/i;
const INLINE_HTML_CLOSE_RE = /^<\/(sup|sub|u|s|del|mark)\s*>$/i;
const INLINE_HTML_BR_RE = /^<br\s*\/?>$/i;

const DETAILS_OPEN_RE = /^<details(?:\s[^>]*)?>/i;
const DETAILS_CLOSE_RE = /<\/details>/i;
const SUMMARY_RE = /<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>/i;

const commonMarkParser = unified().use(remarkParse);
const gfmParser = unified().use(remarkParse).use(remarkGfm);

/**
 * Parses a Markdown source string into the canonical `IrDocument` using `remark-parse`
 * (plus `remark-gfm` when enabled) and dialect-specific syntax lifters.
 */
export function parseMarkdownToIr(
  source: string,
  opts: MarkdownParseOptions
): IrDocument {
  let working = source;
  let lineOffset = 0;
  let frontmatter: IrDocument["frontmatter"];

  if (opts.parseFrontmatter !== false) {
    const fmMatch = working.match(FRONTMATTER_RE);
    if (fmMatch) {
      frontmatter = {
        raw: fmMatch[0],
        line: 1,
      };
      lineOffset = countNewlines(fmMatch[0]);
      working = working.slice(fmMatch[0].length);
    }
  }

  const parser = opts.gfm ? gfmParser : commonMarkParser;
  const mdTree = parser.parse(working) as MdastRoot;
  const footnotes: IrFootnoteDef[] = [];

  const children = convertBlocks(
    mdTree.children,
    working,
    lineOffset,
    opts,
    footnotes
  );

  return {
    frontmatter,
    children,
    footnotes,
  };
}

function convertBlocks(
  nodes: RootContent[],
  workingSource: string,
  lineOffset: number,
  opts: MarkdownParseOptions,
  footnotes: IrFootnoteDef[]
): IrBlock[] {
  const blocks: IrBlock[] = [];

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const line = (node.position?.start.line ?? 1) + lineOffset;

    // Handle `<details> ... </details>` blocks (including trailing Markdown lines in the same CommonMark HTML block, or multi-block spans separated by blank lines).
    if (opts.parseDetailsHtml && node.type === "html") {
      const rawHtml = (node as Html).value;
      const trimmedStart = rawHtml.trimStart();
      if (DETAILS_OPEN_RE.test(trimmedStart)) {
        const closeMatch = DETAILS_CLOSE_RE.exec(trimmedStart);
        if (closeMatch) {
          const closeEnd = closeMatch.index + closeMatch[0].length;
          const detailsChunk = trimmedStart.slice(0, closeEnd);
          const trailingChunk = trimmedStart.slice(closeEnd);
          blocks.push(parseSingleDetailsBlock(detailsChunk, line, opts));

          if (trailingChunk.trim().length > 0) {
            const trailingOffset = line - 1 + countNewlines(detailsChunk);
            const trailingDoc = parseMarkdownToIr(trailingChunk, {
              ...opts,
              parseFrontmatter: false,
            });
            blocks.push(
              ...shiftBlockLines(trailingDoc.children, trailingOffset)
            );
            footnotes.push(
              ...trailingDoc.footnotes.map((fn) => ({
                ...fn,
                line: fn.line + trailingOffset,
                children: shiftBlockLines(fn.children, trailingOffset),
              }))
            );
          }
          continue;
        }
        // Look ahead for a matching closing `</details>` block.
        let closeIdx = -1;
        for (let j = i + 1; j < nodes.length; j++) {
          if (
            nodes[j].type === "html" &&
            DETAILS_CLOSE_RE.test((nodes[j] as Html).value)
          ) {
            closeIdx = j;
            break;
          }
        }
        if (closeIdx !== -1) {
          const { summaryText, bodyPrefix } = extractDetailsHeader(trimmedStart);
          const innerBlocks: IrBlock[] = [];
          if (bodyPrefix) {
            innerBlocks.push(
              ...parseMarkdownToIr(bodyPrefix, {
                ...opts,
                parseFrontmatter: false,
              }).children
            );
          }
          innerBlocks.push(
            ...convertBlocks(
              nodes.slice(i + 1, closeIdx),
              workingSource,
              lineOffset,
              opts,
              footnotes
            )
          );
          const closeBlockVal = (nodes[closeIdx] as Html).value;
          const closeBlockLine =
            (nodes[closeIdx].position?.start.line ?? 1) + lineOffset;
          const endMatch = DETAILS_CLOSE_RE.exec(closeBlockVal);
          const beforeClose = endMatch
            ? closeBlockVal.slice(0, endMatch.index).trim()
            : "";
          const afterClose = endMatch
            ? closeBlockVal.slice(endMatch.index + endMatch[0].length)
            : "";
          if (beforeClose) {
            innerBlocks.push(
              ...parseMarkdownToIr(beforeClose, {
                ...opts,
                parseFrontmatter: false,
              }).children
            );
          }
          blocks.push({
            type: "details",
            summary: summaryText
              ? [{ type: "text", value: summaryText, line }]
              : [],
            children: innerBlocks,
            line,
          });
          if (afterClose.trim().length > 0 && endMatch) {
            const afterOffset =
              closeBlockLine -
              1 +
              countNewlines(
                closeBlockVal.slice(0, endMatch.index + endMatch[0].length)
              );
            const trailingDoc = parseMarkdownToIr(afterClose, {
              ...opts,
              parseFrontmatter: false,
            });
            blocks.push(...shiftBlockLines(trailingDoc.children, afterOffset));
          }
          i = closeIdx;
          continue;
        }
      }
    }

    const converted = convertBlock(node, workingSource, lineOffset, opts, footnotes);
    if (converted) {
      blocks.push(converted);
    }
  }

  return blocks;
}

function convertBlock(
  node: RootContent,
  workingSource: string,
  lineOffset: number,
  opts: MarkdownParseOptions,
  footnotes: IrFootnoteDef[]
): IrBlock | null {
  const line = (node.position?.start.line ?? 1) + lineOffset;

  switch (node.type) {
    case "heading": {
      const h = node as Heading;
      return {
        type: "heading",
        depth: h.depth,
        children: convertInlines(h.children, line, lineOffset, opts),
        line,
      };
    }

    case "paragraph": {
      const p = node as Paragraph;
      // Check Discord subtext (`-# ...`) when enabled.
      if (opts.parseDiscordSyntax && p.children.length > 0 && p.children[0].type === "text") {
        const firstVal = p.children[0].value;
        if (/^-#\s+/.test(firstVal)) {
          const stripped: PhrasingContent[] = [
            { ...p.children[0], value: firstVal.replace(/^-#\s+/, "") },
            ...p.children.slice(1),
          ];
          return {
            type: "subtext",
            children: convertInlines(stripped, line, lineOffset, opts),
            line,
          };
        }
      }
      return {
        type: "paragraph",
        children: convertInlines(p.children, line, lineOffset, opts),
        line,
      };
    }

    case "blockquote": {
      const bq = node as Blockquote;
      const callout = tryExtractCallout(bq, workingSource, lineOffset, opts, footnotes);
      if (callout) {
        return callout;
      }
      return {
        type: "blockquote",
        children: convertBlocks(
          bq.children as RootContent[],
          workingSource,
          lineOffset,
          opts,
          footnotes
        ),
        line,
      };
    }

    case "list": {
      const list = node as List;
      const items: IrListItem[] = list.children.map((item: ListItem) => {
        const itemLine = (item.position?.start.line ?? 1) + lineOffset;
        return {
          checked: item.checked ?? null,
          children: convertBlocks(
            item.children as RootContent[],
            workingSource,
            lineOffset,
            opts,
            footnotes
          ),
          line: itemLine,
        };
      });
      return {
        type: "list",
        ordered: Boolean(list.ordered),
        start: list.start ?? undefined,
        items,
        line,
      };
    }

    case "code": {
      const code = node as Code;
      const startOffset = code.position?.start.offset;
      const fenced = isCodeBlockFenced(workingSource, startOffset);
      return {
        type: "codeBlock",
        lang: code.lang ?? undefined,
        meta: code.meta ?? undefined,
        value: code.value,
        fenced,
        line,
      };
    }

    case "table": {
      const table = node as Table;
      const rows: IrTableRow[] = table.children.map((row: TableRow, rowIdx: number) => {
        const rowLine = (row.position?.start.line ?? 1) + lineOffset;
        const cells: IrTableCell[] = row.children.map((cell: TableCell) => {
          const cellLine = (cell.position?.start.line ?? 1) + lineOffset;
          return {
            header: rowIdx === 0,
            children: [
              {
                type: "paragraph",
                children: convertInlines(cell.children, cellLine, lineOffset, opts),
                line: cellLine,
              },
            ],
            line: cellLine,
          };
        });
        return { cells, line: rowLine };
      });
      return {
        type: "table",
        align: (table.align ?? []).map((a) => a ?? null),
        rows,
        line,
      };
    }

    case "thematicBreak":
      return {
        type: "thematicBreak",
        line,
      };

    case "html": {
      const htmlNode = node as Html;
      return {
        type: "rawHtmlBlock",
        html: htmlNode.value,
        tags: extractHtmlTagInfos(htmlNode.value, line),
        line,
      };
    }

    case "footnoteDefinition": {
      const fn = node as unknown as {
        identifier: string;
        children: RootContent[];
      };
      footnotes.push({
        id: fn.identifier,
        children: convertBlocks(
          fn.children,
          workingSource,
          lineOffset,
          opts,
          footnotes
        ),
        line,
      });
      return null;
    }

    default:
      return null;
  }
}

function tryExtractCallout(
  bq: Blockquote,
  workingSource: string,
  lineOffset: number,
  opts: MarkdownParseOptions,
  footnotes: IrFootnoteDef[]
): IrBlock | null {
  if (!opts.parseGithubAlerts && !opts.parseObsidianSyntax) {
    return null;
  }
  const firstChild = bq.children[0];
  if (!firstChild || firstChild.type !== "paragraph") {
    return null;
  }
  const firstInline = firstChild.children[0];
  if (!firstInline || firstInline.type !== "text") {
    return null;
  }

  let kind: string | null = null;
  let title: string | undefined;
  let foldable: "open" | "closed" | undefined;
  let matchLen = 0;

  if (opts.parseObsidianSyntax) {
    const m = firstInline.value.match(OBSIDIAN_CALLOUT_RE);
    if (m) {
      kind = m[1].toUpperCase();
      foldable = m[2] === "+" ? "open" : m[2] === "-" ? "closed" : undefined;
      title = m[3]?.trim() || undefined;
      matchLen = m[0].length;
    }
  } else if (opts.parseGithubAlerts) {
    const m = firstInline.value.match(GITHUB_ALERT_RE);
    if (m) {
      kind = m[1].toUpperCase();
      matchLen = m[0].length;
    }
  }

  if (!kind) {
    return null;
  }

  const line = (bq.position?.start.line ?? 1) + lineOffset;
  const remainingFirstText = firstInline.value.slice(matchLen);
  const nextFirstInlines: PhrasingContent[] = [];
  if (remainingFirstText.length > 0) {
    nextFirstInlines.push({ ...firstInline, value: remainingFirstText });
  }
  nextFirstInlines.push(...firstChild.children.slice(1));

  // If the first paragraph had a hardBreak right after `[!NOTE]`, drop leading break.
  if (nextFirstInlines[0]?.type === "break") {
    nextFirstInlines.shift();
  }

  const nextChildren: RootContent[] = [];
  if (nextFirstInlines.length > 0) {
    nextChildren.push({
      ...firstChild,
      children: nextFirstInlines,
    });
  }
  nextChildren.push(...(bq.children.slice(1) as RootContent[]));

  return {
    type: "callout",
    kind,
    title,
    foldable,
    children: convertBlocks(
      nextChildren,
      workingSource,
      lineOffset,
      opts,
      footnotes
    ),
    line,
  };
}

function parseSingleDetailsBlock(
  rawHtml: string,
  line: number,
  opts: MarkdownParseOptions
): IrBlock {
  const withoutClose = rawHtml.replace(DETAILS_CLOSE_RE, "");
  const { summaryText, bodyPrefix } = extractDetailsHeader(withoutClose);
  const children = bodyPrefix
    ? parseMarkdownToIr(bodyPrefix, { ...opts, parseFrontmatter: false }).children
    : [];

  return {
    type: "details",
    summary: summaryText ? [{ type: "text", value: summaryText, line }] : [],
    children,
    line,
  };
}

function extractDetailsHeader(html: string): {
  summaryText: string;
  bodyPrefix: string;
} {
  let rest = html.replace(DETAILS_OPEN_RE, "").trim();
  let summaryText = "";
  const summaryMatch = rest.match(SUMMARY_RE);
  if (summaryMatch) {
    summaryText = summaryMatch[1].replace(/<[^>]+>/g, "").trim();
    rest = rest.replace(SUMMARY_RE, "").trim();
  }
  return { summaryText, bodyPrefix: rest };
}

function convertInlines(
  nodes: PhrasingContent[],
  fallbackLine: number,
  lineOffset: number,
  opts: MarkdownParseOptions,
  insideLink = false
): IrInline[] {
  const result: IrInline[] = [];

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const line = node.position?.start.line
      ? node.position.start.line + lineOffset
      : fallbackLine;

    // Lift balanced inline HTML tags (`<sup>`, `<sub>`, `<u>`, `<s>`, `<del>`, `<mark>`, `<br>`).
    if (node.type === "html") {
      const raw = (node as Html).value.trim();
      if (INLINE_HTML_BR_RE.test(raw)) {
        result.push({ type: "hardBreak", line });
        continue;
      }

      const openMatch = raw.match(INLINE_HTML_OPEN_RE);
      if (openMatch) {
        const tag = openMatch[1].toLowerCase();
        const closeIdx = findMatchingInlineClose(nodes, i + 1, tag);
        if (closeIdx !== -1) {
          const inner = convertInlines(
            nodes.slice(i + 1, closeIdx),
            line,
            lineOffset,
            opts,
            insideLink
          );
          if (tag === "sup") {
            result.push({ type: "superscript", children: inner, line });
          } else if (tag === "sub") {
            result.push({ type: "subscript", children: inner, line });
          } else if (tag === "u") {
            result.push({ type: "underline", children: inner, line });
          } else if (tag === "s" || tag === "del") {
            result.push({
              type: "strikethrough",
              sourceTag: tag,
              children: inner,
              line,
            });
          } else if (tag === "mark") {
            result.push({ type: "highlight", children: inner, line });
          }
          i = closeIdx;
          continue;
        }
      }

      result.push({
        type: "rawHtmlInline",
        html: (node as Html).value,
        tags: extractHtmlTagInfos((node as Html).value, line),
        line,
      });
      continue;
    }

    switch (node.type) {
      case "text": {
        const textNode = node as Text;
        if (opts.parseRedditSyntax && !insideLink) {
          result.push(...splitRedditInlineText(textNode.value, line));
        } else {
          result.push({ type: "text", value: textNode.value, line });
        }
        break;
      }

      case "emphasis": {
        const em = node as Emphasis;
        result.push({
          type: "emphasis",
          children: convertInlines(em.children, line, lineOffset, opts, insideLink),
          line,
        });
        break;
      }

      case "strong": {
        const strong = node as Strong;
        result.push({
          type: "strong",
          children: convertInlines(strong.children, line, lineOffset, opts, insideLink),
          line,
        });
        break;
      }

      case "delete": {
        const del = node as Delete;
        result.push({
          type: "strikethrough",
          sourceTag: "tilde",
          children: convertInlines(del.children, line, lineOffset, opts, insideLink),
          line,
        });
        break;
      }

      case "inlineCode": {
        const code = node as InlineCode;
        result.push({
          type: "inlineCode",
          value: code.value,
          line,
        });
        break;
      }

      case "link": {
        const link = node as Link;
        result.push({
          type: "link",
          kind: "standard",
          url: link.url,
          title: link.title ?? undefined,
          children: convertInlines(link.children, line, lineOffset, opts, true),
          line,
        });
        break;
      }

      case "image": {
        const img = node as Image;
        result.push({
          type: "image",
          url: img.url,
          alt: img.alt ?? "",
          title: img.title ?? undefined,
          line,
        });
        break;
      }

      case "break":
        result.push({ type: "hardBreak", line });
        break;

      case "footnoteReference": {
        const fnRef = node as unknown as { identifier: string };
        result.push({
          type: "footnoteRef",
          id: fnRef.identifier,
          line,
        });
        break;
      }

      default:
        break;
    }
  }

  return result;
}

function findMatchingInlineClose(
  nodes: PhrasingContent[],
  startIdx: number,
  tag: string
): number {
  let depth = 0;
  for (let j = startIdx; j < nodes.length; j++) {
    if (nodes[j].type !== "html") continue;
    const raw = (nodes[j] as Html).value.trim();
    const openMatch = raw.match(INLINE_HTML_OPEN_RE);
    if (openMatch && openMatch[1].toLowerCase() === tag) {
      depth++;
      continue;
    }
    const closeMatch = raw.match(INLINE_HTML_CLOSE_RE);
    if (closeMatch && closeMatch[1].toLowerCase() === tag) {
      if (depth === 0) return j;
      depth--;
    }
  }
  return -1;
}

function splitRedditInlineText(text: string, baseLine: number): IrInline[] {
  REDDIT_INLINE_RE.lastIndex = 0;
  let match = REDDIT_INLINE_RE.exec(text);
  if (!match) {
    return [{ type: "text", value: text, line: baseLine }];
  }

  const out: IrInline[] = [];
  let cursor = 0;

  while (match !== null) {
    const start = match.index;
    const full = match[0];
    const tokenLine = baseLine + offsetToLine(text, start) - 1;

    if (match[1]) {
      // >!spoiler!<
      if (start > cursor) {
        out.push({
          type: "text",
          value: text.slice(cursor, start),
          line: baseLine + offsetToLine(text, cursor) - 1,
        });
      }
      out.push({
        type: "spoiler",
        children: [{ type: "text", value: match[2], line: tokenLine }],
        line: tokenLine,
      });
    } else if (match[3] || match[5]) {
      // ^(multi word) or ^word
      if (start > cursor) {
        out.push({
          type: "text",
          value: text.slice(cursor, start),
          line: baseLine + offsetToLine(text, cursor) - 1,
        });
      }
      const supText = match[4] ?? match[6];
      out.push({
        type: "superscript",
        children: [{ type: "text", value: supText, line: tokenLine }],
        line: tokenLine,
      });
    } else if (match[7]) {
      // r/subreddit or u/username
      const handle = match[8];
      const handleStart = full.indexOf(handle);
      const prefix = full.slice(0, handleStart);
      if (start > cursor || prefix) {
        out.push({
          type: "text",
          value: text.slice(cursor, start) + prefix,
          line: baseLine + offsetToLine(text, cursor) - 1,
        });
      }
      out.push({
        type: "link",
        kind: "reddit-handle",
        url: `https://www.reddit.com/${handle}`,
        children: [{ type: "text", value: handle, line: tokenLine }],
        line: tokenLine,
      });
    }

    cursor = start + full.length;
    match = REDDIT_INLINE_RE.exec(text);
  }

  if (cursor < text.length) {
    out.push({
      type: "text",
      value: text.slice(cursor),
      line: baseLine + offsetToLine(text, cursor) - 1,
    });
  }

  return out;
}

export function extractHtmlTagInfos(
  html: string,
  baseLine: number
): IrHtmlTagInfo[] {
  return scanHtmlTags(html).map((tag) => ({
    kind: tag.kind,
    tagName: tag.tagName,
    rawAttrs: tag.rawAttrs,
    hasInlineStyle: /\bstyle\s*=/i.test(tag.rawAttrs),
    line: baseLine + tag.line - 1,
  }));
}

function isCodeBlockFenced(source: string, startOffset: number | undefined): boolean {
  if (typeof startOffset !== "number") return true;
  const lineStart = source.lastIndexOf("\n", Math.max(0, startOffset - 1)) + 1;
  const prefix = source.slice(lineStart, startOffset + 4);
  return /^[ \t]{0,3}(?:```|~~~)/.test(prefix);
}

function countNewlines(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) count++;
  }
  return count;
}

function shiftBlockLines(blocks: IrBlock[], offset: number): IrBlock[] {
  if (offset === 0) return blocks;
  return blocks.map((block): IrBlock => {
    const line = block.line + offset;
    switch (block.type) {
      case "heading":
      case "paragraph":
      case "subtext":
        return { ...block, line, children: shiftInlineLines(block.children, offset) };
      case "blockquote":
      case "callout":
      case "container":
        return { ...block, line, children: shiftBlockLines(block.children, offset) };
      case "details":
        return {
          ...block,
          line,
          summary: shiftInlineLines(block.summary, offset),
          children: shiftBlockLines(block.children, offset),
        };
      case "list":
        return {
          ...block,
          line,
          items: block.items.map((item) => ({
            ...item,
            line: item.line + offset,
            children: shiftBlockLines(item.children, offset),
          })),
        };
      case "definitionList":
        return {
          ...block,
          line,
          items: block.items.map((item) => ({
            ...item,
            line: item.line + offset,
            term: shiftInlineLines(item.term, offset),
            descriptions: shiftBlockLines(item.descriptions, offset),
          })),
        };
      case "table":
        return {
          ...block,
          line,
          caption: block.caption ? shiftInlineLines(block.caption, offset) : undefined,
          rows: block.rows.map((row) => ({
            ...row,
            line: row.line + offset,
            cells: row.cells.map((cell) => ({
              ...cell,
              line: cell.line + offset,
              children: shiftBlockLines(cell.children, offset),
            })),
          })),
        };
      case "rawHtmlBlock":
        return {
          ...block,
          line,
          tags: block.tags.map((t) => ({ ...t, line: t.line + offset })),
        };
      case "codeBlock":
      case "mathBlock":
      case "thematicBreak":
        return { ...block, line };
    }
  });
}

function shiftInlineLines(inlines: IrInline[], offset: number): IrInline[] {
  if (offset === 0) return inlines;
  return inlines.map((node): IrInline => {
    const line = node.line + offset;
    switch (node.type) {
      case "emphasis":
      case "strong":
      case "strikethrough":
      case "underline":
      case "highlight":
      case "superscript":
      case "subscript":
      case "spoiler":
      case "link":
      case "span":
        return { ...node, line, children: shiftInlineLines(node.children, offset) };
      case "rawHtmlInline":
        return {
          ...node,
          line,
          tags: node.tags.map((t) => ({ ...t, line: t.line + offset })),
        };
      case "text":
      case "inlineCode":
      case "embed":
      case "image":
      case "footnoteRef":
      case "citation":
      case "mathInline":
      case "hardBreak":
        return { ...node, line };
    }
  });
}
