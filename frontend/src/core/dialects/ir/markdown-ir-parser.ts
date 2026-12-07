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
  IrDefinitionItem,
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
  parseObsidianSyntax?: boolean;
  parseDiscordSyntax?: boolean;
  parsePandocSyntax?: boolean;
  parseMath?: boolean;
}

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const GITHUB_ALERT_RE =
  /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]*\r?\n|[ \t]*$)/i;
const OBSIDIAN_CALLOUT_RE =
  /^\[!([a-zA-Z0-9_-]+)\]([+-])?(?:[ \t]+([^\r\n]*))?(?:\r?\n|$)/;

const REDDIT_INLINE_RE =
  /(>!([^!\n]+?)!<)|(\^\(([^)\n]+)\))|(\^([^\s^()]+))|((?:^|[\s(])\/?([ru]\/[A-Za-z0-9_-]{2,21}))/g;
const OBSIDIAN_INLINE_RE =
  /(!\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\])|(\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\])|(==([^=\n]+?)==)/g;
const DISCORD_SPOILER_RE = /\|\|([^|\n]+?)\|\|/g;
const PANDOC_INLINE_RE =
  /(\[((?:-?@[A-Za-z0-9_][A-Za-z0-9_:.#$%&\-+?<>~/]*)(?:[^[\]]*))\])|(\^([^\s^\n]+?)\^)|((?<!~)~([^\s~\n]+?)~(?!~))/g;
const INLINE_MATH_RE = /(?<!\$)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$)/g;
const DISPLAY_MATH_PARAGRAPH_RE = /^\$\$([\s\S]+?)\$\$$/;
const PANDOC_DEF_LINE_RE = /^:[ \t]+/;

const INLINE_HTML_OPEN_RE = /^<(sup|sub|u|s|del|mark)(?:\s[^>]*)?>$/i;
const INLINE_HTML_CLOSE_RE = /^<\/(sup|sub|u|s|del|mark)\s*>$/i;
const INLINE_HTML_BR_RE = /^<br\s*\/?>$/i;

const DETAILS_OPEN_RE = /^<details(?:\s[^>]*)?>/i;
const DETAILS_CLOSE_RE = /<\/details>/i;
const SUMMARY_RE = /<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>/i;

const commonMarkParser = unified().use(remarkParse);
const gfmParser = unified().use(remarkParse).use(remarkGfm);
const pandocGfmParser = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false });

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

  const parser = opts.gfm
    ? opts.parsePandocSyntax
      ? pandocGfmParser
      : gfmParser
    : commonMarkParser;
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

    // Handle Pandoc definition lists (loose `Term\n\n:   Desc` or tight `Term\n:   Desc`).
    if (opts.parsePandocSyntax && node.type === "paragraph") {
      const defResult = tryParsePandocDefinitionList(
        nodes,
        i,
        workingSource,
        lineOffset,
        opts
      );
      if (defResult) {
        blocks.push(defResult.block);
        i = defResult.lastIdx;
        continue;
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
        children: convertInlines(h.children, line, workingSource, lineOffset, opts),
        line,
      };
    }

    case "paragraph": {
      const p = node as Paragraph;
      // Display math block (`$$...$$`) for Obsidian / Pandoc.
      if (opts.parseMath && p.children.length === 1 && p.children[0].type === "text") {
        const trimmed = p.children[0].value.trim();
        const mathMatch = trimmed.match(DISPLAY_MATH_PARAGRAPH_RE);
        if (mathMatch) {
          return {
            type: "mathBlock",
            value: mathMatch[1].trim(),
            line,
          };
        }
      }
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
            children: convertInlines(stripped, line, workingSource, lineOffset, opts),
            line,
          };
        }
      }
      return {
        type: "paragraph",
        children: convertInlines(p.children, line, workingSource, lineOffset, opts),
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
                children: convertInlines(
                  cell.children,
                  cellLine,
                  workingSource,
                  lineOffset,
                  opts
                ),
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
  workingSource: string,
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
            workingSource,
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
        result.push(...splitDialectInlineText(textNode.value, line, opts, insideLink));
        break;
      }

      case "emphasis": {
        const em = node as Emphasis;
        result.push({
          type: "emphasis",
          children: convertInlines(
            em.children,
            line,
            workingSource,
            lineOffset,
            opts,
            insideLink
          ),
          line,
        });
        break;
      }

      case "strong": {
        const strong = node as Strong;
        const startOffset = strong.position?.start.offset;
        const isDunder =
          opts.parseDiscordSyntax &&
          typeof startOffset === "number" &&
          workingSource.slice(startOffset, startOffset + 2) === "__";
        const children = convertInlines(
          strong.children,
          line,
          workingSource,
          lineOffset,
          opts,
          insideLink
        );
        if (isDunder) {
          result.push({
            type: "underline",
            children,
            line,
          });
        } else {
          result.push({
            type: "strong",
            children,
            line,
          });
        }
        break;
      }

      case "delete": {
        const del = node as Delete;
        result.push({
          type: "strikethrough",
          sourceTag: "tilde",
          children: convertInlines(
            del.children,
            line,
            workingSource,
            lineOffset,
            opts,
            insideLink
          ),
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
          children: convertInlines(
            link.children,
            line,
            workingSource,
            lineOffset,
            opts,
            true
          ),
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

function tryParsePandocDefinitionList(
  nodes: RootContent[],
  startIdx: number,
  workingSource: string,
  lineOffset: number,
  opts: MarkdownParseOptions
): { block: IrBlock; lastIdx: number } | null {
  const firstNode = nodes[startIdx];
  if (!firstNode || firstNode.type !== "paragraph") return null;

  const firstRaw = sliceNodeSource(workingSource, firstNode);
  const firstLine = (firstNode.position?.start.line ?? 1) + lineOffset;

  // Case A: Tight definition list inside a single paragraph (`Term\n:   Description`).
  if (/\r?\n:[ \t]+/.test(firstRaw)) {
    const items = parseTightDefinitionLines(firstRaw, firstLine, opts);
    if (items.length > 0) {
      return {
        block: { type: "definitionList", items, line: firstLine },
        lastIdx: startIdx,
      };
    }
  }

  // Case B: Loose definition list (`Term` paragraph followed by `:   Desc` paragraph).
  const nextNode = nodes[startIdx + 1];
  if (!nextNode || nextNode.type !== "paragraph") return null;
  const nextRaw = sliceNodeSource(workingSource, nextNode);
  if (!PANDOC_DEF_LINE_RE.test(nextRaw)) return null;

  const items: IrDefinitionItem[] = [];
  let idx = startIdx;

  while (idx < nodes.length - 1) {
    const termNode = nodes[idx];
    const descNode = nodes[idx + 1];
    if (termNode.type !== "paragraph" || descNode.type !== "paragraph") break;
    const descRaw = sliceNodeSource(workingSource, descNode);
    if (!PANDOC_DEF_LINE_RE.test(descRaw)) break;

    const termLine = (termNode.position?.start.line ?? 1) + lineOffset;
    const descLine = (descNode.position?.start.line ?? 1) + lineOffset;
    const termInlines = convertInlines(
      (termNode as Paragraph).children,
      termLine,
      workingSource,
      lineOffset,
      opts
    );

    const descriptions: IrBlock[] = [];
    let scan = idx + 1;
    while (scan < nodes.length && nodes[scan].type === "paragraph") {
      const raw = sliceNodeSource(workingSource, nodes[scan]);
      if (!PANDOC_DEF_LINE_RE.test(raw)) break;
      const cleaned = raw.replace(PANDOC_DEF_LINE_RE, "").trim();
      const subDoc = parseMarkdownToIr(cleaned, {
        ...opts,
        parseFrontmatter: false,
        parsePandocSyntax: false,
      });
      const subOffset = (nodes[scan].position?.start.line ?? 1) + lineOffset - 1;
      descriptions.push(...shiftBlockLines(subDoc.children, subOffset));
      scan++;
    }

    items.push({
      term: termInlines,
      descriptions,
      line: descLine,
    });
    idx = scan;
  }

  if (items.length === 0) return null;
  return {
    block: { type: "definitionList", items, line: firstLine },
    lastIdx: idx - 1,
  };
}

function parseTightDefinitionLines(
  raw: string,
  baseLine: number,
  opts: MarkdownParseOptions
): IrDefinitionItem[] {
  const lines = raw.split(/\r?\n/);
  const items: IrDefinitionItem[] = [];
  let i = 0;

  while (i < lines.length) {
    const termLineText = lines[i].trim();
    if (!termLineText || PANDOC_DEF_LINE_RE.test(termLineText)) {
      i++;
      continue;
    }
    if (i + 1 >= lines.length || !PANDOC_DEF_LINE_RE.test(lines[i + 1])) {
      return [];
    }
    const itemLine = baseLine + i;
    const termDoc = parseMarkdownToIr(termLineText, {
      ...opts,
      parseFrontmatter: false,
      parsePandocSyntax: false,
    });
    const term =
      termDoc.children[0]?.type === "paragraph"
        ? shiftInlineLines(termDoc.children[0].children, itemLine - 1)
        : [{ type: "text" as const, value: termLineText, line: itemLine }];

    const descriptions: IrBlock[] = [];
    i++;
    while (i < lines.length && PANDOC_DEF_LINE_RE.test(lines[i])) {
      const descText = lines[i].replace(PANDOC_DEF_LINE_RE, "").trim();
      const descLine = baseLine + i;
      const descDoc = parseMarkdownToIr(descText, {
        ...opts,
        parseFrontmatter: false,
        parsePandocSyntax: false,
      });
      descriptions.push(...shiftBlockLines(descDoc.children, descLine - 1));
      i++;
    }

    items.push({ term, descriptions, line: itemLine });
  }

  return items;
}

function sliceNodeSource(source: string, node: RootContent): string {
  const start = node.position?.start.offset;
  const end = node.position?.end.offset;
  if (typeof start === "number" && typeof end === "number") {
    return source.slice(start, end);
  }
  return "";
}

function splitDialectInlineText(
  text: string,
  baseLine: number,
  opts: MarkdownParseOptions,
  insideLink: boolean
): IrInline[] {
  let nodes: IrInline[] = [{ type: "text", value: text, line: baseLine }];

  if (opts.parseMath) {
    nodes = mapTextNodes(nodes, (t, l) => splitInlineMathText(t, l));
  }
  if (opts.parseRedditSyntax && !insideLink) {
    nodes = mapTextNodes(nodes, (t, l) => splitRedditInlineText(t, l));
  }
  if (opts.parseObsidianSyntax && !insideLink) {
    nodes = mapTextNodes(nodes, (t, l) => splitObsidianInlineText(t, l));
  }
  if (opts.parseDiscordSyntax) {
    nodes = mapTextNodes(nodes, (t, l) => splitDiscordInlineText(t, l));
  }
  if (opts.parsePandocSyntax) {
    nodes = mapTextNodes(nodes, (t, l) => splitPandocInlineText(t, l));
  }

  return nodes;
}

function mapTextNodes(
  nodes: IrInline[],
  fn: (value: string, line: number) => IrInline[]
): IrInline[] {
  const out: IrInline[] = [];
  for (const n of nodes) {
    if (n.type === "text") {
      out.push(...fn(n.value, n.line));
    } else {
      out.push(n);
    }
  }
  return out;
}

function splitInlineMathText(text: string, baseLine: number): IrInline[] {
  INLINE_MATH_RE.lastIndex = 0;
  let match = INLINE_MATH_RE.exec(text);
  if (!match) return [{ type: "text", value: text, line: baseLine }];

  const out: IrInline[] = [];
  let cursor = 0;
  while (match !== null) {
    const start = match.index;
    const tokenLine = baseLine + offsetToLine(text, start) - 1;
    if (start > cursor) {
      out.push({
        type: "text",
        value: text.slice(cursor, start),
        line: baseLine + offsetToLine(text, cursor) - 1,
      });
    }
    out.push({ type: "mathInline", value: match[1], line: tokenLine });
    cursor = start + match[0].length;
    match = INLINE_MATH_RE.exec(text);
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

function splitObsidianInlineText(text: string, baseLine: number): IrInline[] {
  OBSIDIAN_INLINE_RE.lastIndex = 0;
  let match = OBSIDIAN_INLINE_RE.exec(text);
  if (!match) return [{ type: "text", value: text, line: baseLine }];

  const out: IrInline[] = [];
  let cursor = 0;
  while (match !== null) {
    const start = match.index;
    const tokenLine = baseLine + offsetToLine(text, start) - 1;
    if (start > cursor) {
      out.push({
        type: "text",
        value: text.slice(cursor, start),
        line: baseLine + offsetToLine(text, cursor) - 1,
      });
    }

    if (match[1]) {
      // ![[target|alias]]
      const target = match[2].trim();
      const alias = match[3]?.trim() || undefined;
      out.push({ type: "embed", target, alias, line: tokenLine });
    } else if (match[4]) {
      // [[target|alias]]
      const target = match[5].trim();
      const label = match[6]?.trim() || target;
      out.push({
        type: "link",
        kind: "wikilink",
        target,
        url: wikilinkTargetToUrl(target),
        children: [{ type: "text", value: label, line: tokenLine }],
        line: tokenLine,
      });
    } else if (match[7]) {
      // ==highlight==
      out.push({
        type: "highlight",
        children: [{ type: "text", value: match[8], line: tokenLine }],
        line: tokenLine,
      });
    }

    cursor = start + match[0].length;
    match = OBSIDIAN_INLINE_RE.exec(text);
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

function wikilinkTargetToUrl(target: string): string {
  const [page, heading] = target.split("#");
  const slug = page.trim().replace(/\s+/g, "-");
  const base = slug
    ? /\.[a-z0-9]{1,6}$/i.test(slug)
      ? slug
      : `${slug}.md`
    : "";
  if (heading) {
    const anchor = heading
      .trim()
      .toLowerCase()
      .replace(/[^\w\s-]/g, "")
      .replace(/\s+/g, "-");
    return `${base}#${anchor}`;
  }
  return base || target;
}

function splitDiscordInlineText(text: string, baseLine: number): IrInline[] {
  DISCORD_SPOILER_RE.lastIndex = 0;
  let match = DISCORD_SPOILER_RE.exec(text);
  if (!match) return [{ type: "text", value: text, line: baseLine }];

  const out: IrInline[] = [];
  let cursor = 0;
  while (match !== null) {
    const start = match.index;
    const tokenLine = baseLine + offsetToLine(text, start) - 1;
    if (start > cursor) {
      out.push({
        type: "text",
        value: text.slice(cursor, start),
        line: baseLine + offsetToLine(text, cursor) - 1,
      });
    }
    out.push({
      type: "spoiler",
      children: [{ type: "text", value: match[1], line: tokenLine }],
      line: tokenLine,
    });
    cursor = start + match[0].length;
    match = DISCORD_SPOILER_RE.exec(text);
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

function splitPandocInlineText(text: string, baseLine: number): IrInline[] {
  PANDOC_INLINE_RE.lastIndex = 0;
  let match = PANDOC_INLINE_RE.exec(text);
  if (!match) return [{ type: "text", value: text, line: baseLine }];

  const out: IrInline[] = [];
  let cursor = 0;
  while (match !== null) {
    const start = match.index;
    const tokenLine = baseLine + offsetToLine(text, start) - 1;
    if (start > cursor) {
      out.push({
        type: "text",
        value: text.slice(cursor, start),
        line: baseLine + offsetToLine(text, cursor) - 1,
      });
    }

    if (match[1]) {
      // [@smith2020; @jones2021]
      const raw = match[1];
      const keys = Array.from(
        raw.matchAll(/@([A-Za-z0-9_][A-Za-z0-9_:.#$%&\-+?<>~/]*)/g),
        (m) => m[1]
      );
      out.push({ type: "citation", keys, raw, line: tokenLine });
    } else if (match[3]) {
      // ^sup^
      out.push({
        type: "superscript",
        children: [{ type: "text", value: match[4], line: tokenLine }],
        line: tokenLine,
      });
    } else if (match[5]) {
      // ~sub~
      out.push({
        type: "subscript",
        children: [{ type: "text", value: match[6], line: tokenLine }],
        line: tokenLine,
      });
    }

    cursor = start + match[0].length;
    match = PANDOC_INLINE_RE.exec(text);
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
