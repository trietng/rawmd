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
const DISPLAY_MATH_RE = /^\$\$([\s\S]+?)\$\$$/;
const PANDOC_INLINE_TOKEN_RE =
  /((?<!\$)\$(?!\s)([^$\n]+?)(?<!\s)\$(?!\$))|(\[((?:-?@[A-Za-z0-9_][A-Za-z0-9_:.#$%&\-+?<>~/]*)(?:[^[\]]*))\])|(\^([^\s^\n]+?)\^)|((?<!~)~([^\s~\n]+?)~(?!~))/g;

function rehypePandocSyntax() {
  return (tree: Root) => {
    // 1. Convert tight definition-list paragraphs (`Term\n:   Desc`) into `<dl><dt><dd>`.
    visit(tree, "element", (node: Element) => {
      if (
        node.tagName === "p" &&
        node.children.length === 1 &&
        node.children[0].type === "text"
      ) {
        const raw = node.children[0].value;
        const mathMatch = raw.trim().match(DISPLAY_MATH_RE);
        if (mathMatch) {
          node.tagName = "pre";
          node.properties = { className: ["math-block"] };
          node.children = [
            {
              type: "element",
              tagName: "code",
              properties: {},
              children: [{ type: "text", value: mathMatch[1].trim() }],
            },
          ];
          return;
        }

        if (/\r?\n:[ \t]+/.test(raw)) {
          const lines = raw.split(/\r?\n/);
          const dlChildren: Element[] = [];
          for (const line of lines) {
            if (/^:[ \t]+/.test(line)) {
              dlChildren.push({
                type: "element",
                tagName: "dd",
                properties: {},
                children: [{ type: "text", value: line.replace(/^:[ \t]+/, "").trim() }],
              });
            } else if (line.trim()) {
              dlChildren.push({
                type: "element",
                tagName: "dt",
                properties: {},
                children: [{ type: "text", value: line.trim() }],
              });
            }
          }
          if (dlChildren.length >= 2) {
            node.tagName = "dl";
            node.properties = {};
            node.children = dlChildren;
          }
        }
      }
    });

    // 2. Transform Pandoc inline syntax (`$math$`, `[@cite]`, `^sup^`, `~sub~`).
    visit(tree, "element", (node: Element) => {
      if (
        node.tagName === "code" ||
        node.tagName === "pre" ||
        node.tagName === "a" ||
        (node.tagName === "span" &&
          Array.isArray(node.properties?.className) &&
          node.properties.className.includes("pandoc-citation"))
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
        const pieces = splitPandocText(child);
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

function splitPandocText(node: Text): ElementContent[] {
  const text = node.value;
  PANDOC_INLINE_TOKEN_RE.lastIndex = 0;
  let match = PANDOC_INLINE_TOKEN_RE.exec(text);
  if (!match) return [node];

  const out: ElementContent[] = [];
  let cursor = 0;

  while (match !== null) {
    const start = match.index;
    if (start > cursor) {
      out.push({ type: "text", value: text.slice(cursor, start) });
    }

    if (match[1]) {
      // $inline math$
      out.push({
        type: "element",
        tagName: "code",
        properties: { className: ["math-inline"] },
        children: [{ type: "text", value: match[2] }],
      });
    } else if (match[3]) {
      // [@citation]
      out.push({
        type: "element",
        tagName: "span",
        properties: { className: ["pandoc-citation"] },
        children: [{ type: "text", value: match[3] }],
      });
    } else if (match[5]) {
      // ^sup^
      out.push({
        type: "element",
        tagName: "sup",
        properties: {},
        children: [{ type: "text", value: match[6] }],
      });
    } else if (match[7]) {
      // ~sub~
      out.push({
        type: "element",
        tagName: "sub",
        properties: {},
        children: [{ type: "text", value: match[8] }],
      });
    }

    cursor = start + match[0].length;
    match = PANDOC_INLINE_TOKEN_RE.exec(text);
  }

  if (cursor < text.length) {
    out.push({ type: "text", value: text.slice(cursor) });
  }
  return out;
}

const PANDOC_SCHEMA: SanitizeSchema = {
  ...defaultSchema,
  tagNames: Array.from(
    new Set([
      ...(defaultSchema.tagNames ?? []),
      "dl",
      "dt",
      "dd",
      "sup",
      "sub",
      "del",
      "span",
      "div",
      "input",
    ])
  ),
  attributes: {
    ...defaultSchema.attributes,
    span: [
      ...(defaultSchema.attributes?.span ?? []),
      ["className", "pandoc-citation"],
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

const pandocProcessor = unified()
  .use(remarkParse)
  .use(remarkGfm, { singleTilde: false })
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypePandocSyntax)
  .use(rehypeSanitize, PANDOC_SCHEMA)
  .use(rehypeStringify);

export async function renderPandocPreview(source: string): Promise<string> {
  const withoutFrontmatter = source.replace(FRONTMATTER_RE, "");
  const file = await pandocProcessor.process(withoutFrontmatter);
  return String(file);
}

export function lintPandocMarkdown(source: string): DialectDiagnostic[] {
  const diagnostics: DialectDiagnostic[] = [];
  const masked = maskMarkdownCode(source);

  // 1. Detect unclosed YAML frontmatter fence at top of file.
  if (/^---\r?\n/.test(source) && !FRONTMATTER_RE.test(source)) {
    diagnostics.push({
      from: 0,
      to: 3,
      line: 1,
      severity: "error",
      code: "pandoc-unclosed-frontmatter",
      message: "Unclosed YAML frontmatter block (`---` missing closing `---`).",
      source: "Pandoc",
    });
  }

  // 2. Detect unclosed `$$` display math blocks.
  const lines = masked.split("\n");
  let offset = 0;
  let inMath = false;
  let mathStartOffset = 0;
  let mathStartLine = 1;
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*\$\$\s*$/.test(lines[i])) {
      if (!inMath) {
        inMath = true;
        mathStartOffset = offset;
        mathStartLine = i + 1;
      } else {
        inMath = false;
      }
    }
    offset += lines[i].length + 1;
  }
  if (inMath) {
    diagnostics.push({
      from: mathStartOffset,
      to: mathStartOffset + 2,
      line: mathStartLine,
      severity: "error",
      code: "pandoc-unclosed-math",
      message: "Unclosed `$$` display math block.",
      source: "Pandoc",
    });
  }

  // 3. Check footnote references `[^id]` against definitions `[^id]:`.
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
        code: "pandoc-missing-footnote",
        message: `Footnote reference "[^${m[1]}]" has no matching "[^${m[1]}]:" definition.`,
        source: "Pandoc",
      });
    }
  }

  diagnostics.push(...lintHtmlTagBalance(masked, "Pandoc"));
  return diagnostics;
}
