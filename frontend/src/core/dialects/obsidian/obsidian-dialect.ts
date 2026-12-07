import type { Element, ElementContent, Root, Text } from "hast";
import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import type { Options as SanitizeSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import {
  lintHtmlTagBalance,
  maskMarkdownCode,
  offsetToLine,
  type DialectDiagnostic,
} from "@/core/dialects/diagnostics";

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const OBSIDIAN_CALLOUT_RE =
  /^\[!([a-zA-Z0-9_-]+)\]([+-])?(?:[ \t]+([^\r\n]*))?(?:\r?\n|$)/;
const OBSIDIAN_INLINE_TOKEN_RE =
  /(!\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\])|(\[\[([^\]|]+?)(?:\|([^\]]+?))?\]\])|(==([^=\n]+?)==)|((?<!\$)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$))/g;
const DISPLAY_MATH_RE = /^\$\$([\s\S]+?)\$\$$/;

const CALLOUT_CLASS_MAP: Record<string, string> = {
  note: "markdown-alert-note",
  info: "markdown-alert-note",
  abstract: "markdown-alert-note",
  summary: "markdown-alert-note",
  tip: "markdown-alert-tip",
  hint: "markdown-alert-tip",
  success: "markdown-alert-tip",
  important: "markdown-alert-important",
  example: "markdown-alert-important",
  warning: "markdown-alert-warning",
  question: "markdown-alert-warning",
  caution: "markdown-alert-caution",
  danger: "markdown-alert-caution",
  bug: "markdown-alert-caution",
  failure: "markdown-alert-caution",
};

function rehypeObsidianSyntax() {
  return (tree: Root) => {
    visit(tree, "element", (node: Element) => {
      // 1. Convert Obsidian callouts (`> [!tip]+ Custom Title`) into styled alert blocks.
      if (node.tagName === "blockquote") {
        const firstP = node.children.find(
          (c): c is Element => c.type === "element" && c.tagName === "p"
        );
        const firstText = firstP?.children[0];
        if (firstP && firstText && firstText.type === "text") {
          const m = firstText.value.match(OBSIDIAN_CALLOUT_RE);
          if (m) {
            const rawKind = m[1].toLowerCase();
            const customTitle = m[3]?.trim();
            const displayTitle =
              customTitle ||
              `${rawKind.charAt(0).toUpperCase()}${rawKind.slice(1)}`;
            const variantClass =
              CALLOUT_CLASS_MAP[rawKind] ?? "markdown-alert-note";

            firstText.value = firstText.value.slice(m[0].length);
            if (firstText.value.startsWith("\n")) {
              firstText.value = firstText.value.slice(1);
            }
            const titleEl: Element = {
              type: "element",
              tagName: "p",
              properties: { className: ["markdown-alert-title"] },
              children: [{ type: "text", value: displayTitle }],
            };

            const remainingChildren = node.children.filter((child) => {
              if (child !== firstP) return true;
              return firstP.children.some(
                (c) => c.type !== "text" || c.value.trim().length > 0
              );
            });

            node.tagName = "div";
            node.properties = {
              className: ["markdown-alert", variantClass],
            };
            node.children = [titleEl, ...remainingChildren];
            return;
          }
        }
      }

      // 2. Render display math paragraphs (`$$...$$`).
      if (
        node.tagName === "p" &&
        node.children.length === 1 &&
        node.children[0].type === "text"
      ) {
        const m = node.children[0].value.trim().match(DISPLAY_MATH_RE);
        if (m) {
          node.tagName = "pre";
          node.properties = { className: ["math-block"] };
          node.children = [
            {
              type: "element",
              tagName: "code",
              properties: {},
              children: [{ type: "text", value: m[1].trim() }],
            },
          ];
          return;
        }
      }

      // 3. Transform Obsidian inline tokens (`![[embed]]`, `[[wikilink]]`, `==mark==`, `$math$`).
      if (
        node.tagName === "code" ||
        node.tagName === "pre" ||
        node.tagName === "a" ||
        node.tagName === "mark" ||
        (node.tagName === "span" &&
          Array.isArray(node.properties?.className) &&
          (node.properties.className.includes("obsidian-wikilink") ||
            node.properties.className.includes("obsidian-embed")))
      ) {
        return;
      }

      const nextChildren: ElementContent[] = [];
      let changed = false;

      for (const child of node.children) {
        if (child.type !== "text") {
          nextChildren.push(child);
          continue;
        }
        const pieces = splitObsidianText(child);
        if (pieces.length === 1 && pieces[0] === child) {
          nextChildren.push(child);
        } else {
          changed = true;
          nextChildren.push(...pieces);
        }
      }

      if (changed) {
        node.children = nextChildren;
      }
    });
  };
}

function splitObsidianText(node: Text): ElementContent[] {
  const text = node.value;
  OBSIDIAN_INLINE_TOKEN_RE.lastIndex = 0;
  let match = OBSIDIAN_INLINE_TOKEN_RE.exec(text);
  if (!match) return [node];

  const out: ElementContent[] = [];
  let cursor = 0;

  while (match !== null) {
    const start = match.index;
    if (start > cursor) {
      out.push({ type: "text", value: text.slice(cursor, start) });
    }

    if (match[1]) {
      // ![[embed|alias]]
      const label = match[3]?.trim() || match[2].trim();
      out.push({
        type: "element",
        tagName: "span",
        properties: { className: ["obsidian-embed"] },
        children: [{ type: "text", value: `Embed: ${label}` }],
      });
    } else if (match[4]) {
      // [[wikilink|alias]]
      const label = match[6]?.trim() || match[5].trim();
      out.push({
        type: "element",
        tagName: "span",
        properties: { className: ["obsidian-wikilink"] },
        children: [{ type: "text", value: label }],
      });
    } else if (match[7]) {
      // ==highlight==
      out.push({
        type: "element",
        tagName: "mark",
        properties: {},
        children: [{ type: "text", value: match[8] }],
      });
    } else if (match[9]) {
      // $inline math$
      out.push({
        type: "element",
        tagName: "code",
        properties: { className: ["math-inline"] },
        children: [{ type: "text", value: match[10] }],
      });
    }

    cursor = start + match[0].length;
    match = OBSIDIAN_INLINE_TOKEN_RE.exec(text);
  }

  if (cursor < text.length) {
    out.push({ type: "text", value: text.slice(cursor) });
  }
  return out;
}

const OBSIDIAN_SCHEMA: SanitizeSchema = {
  ...defaultSchema,
  tagNames: Array.from(
    new Set([
      ...(defaultSchema.tagNames ?? []),
      "mark",
      "details",
      "summary",
      "kbd",
      "sub",
      "sup",
      "del",
      "u",
      "span",
      "div",
      "input",
    ])
  ),
  attributes: {
    ...defaultSchema.attributes,
    div: [
      ...(defaultSchema.attributes?.div ?? []),
      ["className", /^markdown-alert/],
    ],
    p: [
      ...(defaultSchema.attributes?.p ?? []),
      ["className", "markdown-alert-title"],
    ],
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      ["className", /^obsidian-(?:wikilink|embed)$/],
    ],
    pre: [
      ...(defaultSchema.attributes?.pre ?? []),
      ["className", "math-block"],
    ],
    code: [
      ...(defaultSchema.attributes?.code ?? []).filter(
        (attr) => !(Array.isArray(attr) && attr[0] === "className")
      ),
      ["className", "math-inline", /^language-/],
    ],
    input: [
      ...(defaultSchema.attributes?.input ?? []),
      ["type", "checkbox"],
      "checked",
      "disabled",
    ],
  },
};

const obsidianProcessor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeObsidianSyntax)
  .use(rehypeSanitize, OBSIDIAN_SCHEMA)
  .use(rehypeStringify);

export async function renderObsidianPreview(source: string): Promise<string> {
  const withoutFrontmatter = source.replace(FRONTMATTER_RE, "");
  const file = await obsidianProcessor.process(withoutFrontmatter);
  return String(file);
}

export function lintObsidianMarkdown(source: string): DialectDiagnostic[] {
  const diagnostics: DialectDiagnostic[] = [];
  const masked = maskMarkdownCode(source);

  // 1. Detect unclosed `[[` wikilinks on a line.
  const lines = masked.split("\n");
  let offset = 0;
  let inMathBlock = false;
  let mathStartOffset = 0;
  let mathStartLine = 1;

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    if (/^\s*\$\$\s*$/.test(lineText)) {
      if (!inMathBlock) {
        inMathBlock = true;
        mathStartOffset = offset;
        mathStartLine = i + 1;
      } else {
        inMathBlock = false;
      }
    }

    const openWiki = (lineText.match(/\[\[/g) ?? []).length;
    const closeWiki = (lineText.match(/\]\]/g) ?? []).length;
    if (openWiki > closeWiki) {
      const idx = lineText.lastIndexOf("[[");
      diagnostics.push({
        from: offset + Math.max(0, idx),
        to: offset + Math.max(0, idx) + 2,
        line: i + 1,
        severity: "warning",
        code: "obsidian-unclosed-wikilink",
        message: "Unclosed Obsidian wikilink `[[` on this line.",
        source: "Obsidian",
      });
    }

    offset += lineText.length + 1;
  }

  if (inMathBlock) {
    diagnostics.push({
      from: mathStartOffset,
      to: mathStartOffset + 2,
      line: mathStartLine,
      severity: "error",
      code: "obsidian-unclosed-math",
      message: "Unclosed `$$` display math block.",
      source: "Obsidian",
    });
  }

  // 2. Check footnote references `[^id]` against definitions `[^id]:`.
  const footnoteDefs = new Set<string>();
  const fnDefRe = /^[ \t]{0,3}\[\^([^\]]+)\]:/gm;
  let m: RegExpExecArray | null;
  while ((m = fnDefRe.exec(masked)) !== null) {
    footnoteDefs.add(m[1]);
  }
  const fnRefRe = /\[\^([^\]]+)\](?!:)/g;
  while ((m = fnRefRe.exec(masked)) !== null) {
    if (!footnoteDefs.has(m[1])) {
      diagnostics.push({
        from: m.index,
        to: m.index + m[0].length,
        line: offsetToLine(source, m.index),
        severity: "warning",
        code: "obsidian-missing-footnote",
        message: `Footnote reference "[^${m[1]}]" has no matching "[^${m[1]}]:" definition.`,
        source: "Obsidian",
      });
    }
  }

  diagnostics.push(...lintHtmlTagBalance(masked, "Obsidian"));
  return diagnostics;
}
