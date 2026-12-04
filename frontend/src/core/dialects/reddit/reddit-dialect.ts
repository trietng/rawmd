import type { Element, ElementContent, Root, Text } from "hast";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import type { Options as SanitizeSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import {
  maskMarkdownCode,
  offsetToLine,
  scanHtmlTags,
  type DialectDiagnostic,
} from "@/core/dialects/diagnostics";

export const REDDIT_COMMENT_LIMIT = 10_000;
export const REDDIT_POST_LIMIT = 40_000;

const REDDIT_INLINE_TOKEN_RE =
  /(>!([^!\n]+?)!<)|(\^\(([^)\n]+)\))|(\^([^\s^()]+))|((?:^|[\s(])\/?([ru]\/[A-Za-z0-9_-]{2,21}))/g;

function rehypeRedditInlineSyntax() {
  return (tree: Root) => {
    visit(tree, "element", (parent: Element) => {
      if (parent.tagName === "code" || parent.tagName === "pre" || parent.tagName === "a") {
        return;
      }

      const nextChildren: ElementContent[] = [];
      let changed = false;

      for (const child of parent.children) {
        if (child.type !== "text") {
          nextChildren.push(child);
          continue;
        }

        const pieces = splitRedditText(child);
        if (pieces.length === 1 && pieces[0] === child) {
          nextChildren.push(child);
        } else {
          changed = true;
          nextChildren.push(...pieces);
        }
      }

      if (changed) {
        parent.children = nextChildren;
      }
    });
  };
}

function splitRedditText(node: Text): ElementContent[] {
  const text = node.value;
  REDDIT_INLINE_TOKEN_RE.lastIndex = 0;
  let match = REDDIT_INLINE_TOKEN_RE.exec(text);
  if (!match) {
    return [node];
  }

  const out: ElementContent[] = [];
  let cursor = 0;

  while (match !== null) {
    const start = match.index;
    const full = match[0];

    if (match[1]) {
      // >!spoiler!<
      if (start > cursor) out.push({ type: "text", value: text.slice(cursor, start) });
      out.push({
        type: "element",
        tagName: "span",
        properties: {
          className: ["reddit-spoiler"],
          role: "button",
          tabIndex: 0,
          title: "Click to reveal spoiler",
        },
        children: [{ type: "text", value: match[2] }],
      });
    } else if (match[3] || match[5]) {
      // ^(multi word) or ^word
      if (start > cursor) out.push({ type: "text", value: text.slice(cursor, start) });
      const supText = match[4] ?? match[6];
      out.push({
        type: "element",
        tagName: "sup",
        properties: {},
        children: [{ type: "text", value: supText }],
      });
    } else if (match[7]) {
      // r/subreddit or u/username
      const handle = match[8];
      const handleStart = full.indexOf(handle);
      const prefix = full.slice(0, handleStart);
      if (start > cursor || prefix) {
        out.push({ type: "text", value: text.slice(cursor, start) + prefix });
      }
      out.push({
        type: "element",
        tagName: "a",
        properties: {
          href: `https://www.reddit.com/${handle}`,
          target: "_blank",
          rel: ["noopener", "noreferrer"],
        },
        children: [{ type: "text", value: handle }],
      });
    }

    cursor = start + full.length;
    match = REDDIT_INLINE_TOKEN_RE.exec(text);
  }

  if (cursor < text.length) {
    out.push({ type: "text", value: text.slice(cursor) });
  }
  return out;
}

const REDDIT_SCHEMA: SanitizeSchema = {
  ...defaultSchema,
  tagNames: Array.from(
    new Set([...(defaultSchema.tagNames ?? []), "span", "sup", "del"])
  ),
  attributes: {
    ...defaultSchema.attributes,
    span: [["className", "reddit-spoiler"], "role", "tabIndex", "title"],
    a: [...(defaultSchema.attributes?.a ?? []), "target", "rel"],
  },
};

const redditProcessor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRehype, { allowDangerousHtml: false })
  .use(rehypeRedditInlineSyntax)
  .use(rehypeSanitize, REDDIT_SCHEMA)
  .use(rehypeStringify);

export async function renderRedditPreview(source: string): Promise<string> {
  const file = await redditProcessor.process(source);
  return String(file);
}

export function lintRedditMarkdown(source: string): DialectDiagnostic[] {
  const diagnostics: DialectDiagnostic[] = [];
  const masked = maskMarkdownCode(source);

  // 1. Old Reddit spoiler whitespace trap: `>! text !<`
  const spoilerRe = />!([^!\n]+?)!</g;
  let m: RegExpExecArray | null;
  while ((m = spoilerRe.exec(masked)) !== null) {
    const inner = m[1];
    if (/^\s|\s$/.test(inner)) {
      diagnostics.push({
        from: m.index,
        to: m.index + m[0].length,
        line: offsetToLine(source, m.index),
        severity: "warning",
        code: "reddit-spoiler-spaces",
        message:
          "Spaces immediately inside >! spoiler !< break on Old Reddit. Use >!spoiler!< with no inner spaces.",
        source: "Reddit MD",
      });
    }
  }

  // 2. Old Reddit fenced code block warning (` ``` `).
  const fenceRe = /^[ \t]{0,3}```[^\n]*/gm;
  while ((m = fenceRe.exec(source)) !== null) {
    diagnostics.push({
      from: m.index,
      to: m.index + m[0].length,
      line: offsetToLine(source, m.index),
      severity: "info",
      code: "reddit-fenced-code",
      message:
        "Triple-backtick fences break on Old Reddit. Use 4-space indentation or 'Copy Old-Reddit Safe MD'.",
      source: "Reddit MD",
    });
  }

  // 3. Raw HTML warning (Reddit strips/escapes raw HTML).
  for (const tag of scanHtmlTags(masked)) {
    diagnostics.push({
      from: tag.from,
      to: tag.to,
      line: tag.line,
      severity: "warning",
      code: "reddit-raw-html",
      message: `Reddit Markdown does not support raw HTML (<${tag.tagName}>); it will appear as literal text or be stripped.`,
      source: "Reddit MD",
    });
  }

  // 4. Inline Markdown image warning.
  const imgRe = /!\[[^\]]*\]\([^)]+\)/g;
  while ((m = imgRe.exec(masked)) !== null) {
    diagnostics.push({
      from: m.index,
      to: m.index + m[0].length,
      line: offsetToLine(source, m.index),
      severity: "warning",
      code: "reddit-markdown-image",
      message:
        "Reddit Markdown does not render external ![alt](url) images inline in standard posts/comments.",
      source: "Reddit MD",
    });
  }

  // 5. Reddit character limit checks (10k comment / 40k self-post).
  if (source.length > REDDIT_POST_LIMIT) {
    diagnostics.push({
      from: Math.max(0, source.length - 1),
      to: source.length,
      line: offsetToLine(source, source.length),
      severity: "error",
      code: "reddit-post-limit",
      message: `Document exceeds Reddit's 40,000-character self-post limit (${source.length.toLocaleString()} chars).`,
      source: "Reddit MD",
    });
  } else if (source.length > REDDIT_COMMENT_LIMIT) {
    diagnostics.push({
      from: Math.max(0, source.length - 1),
      to: source.length,
      line: offsetToLine(source, source.length),
      severity: "warning",
      code: "reddit-comment-limit",
      message: `Document exceeds Reddit's 10,000-character comment limit (${source.length.toLocaleString()} chars; still under 40k post limit).`,
      source: "Reddit MD",
    });
  }

  return diagnostics;
}

/**
 * Normalizes Reddit Markdown for Old Reddit compatibility:
 * - Converts triple-backtick code fences to 4-space indented code blocks.
 * - Trims leading/trailing spaces inside `>! spoiler !<` tags.
 */
export function normalizeForOldReddit(source: string): string {
  const withoutFences = source.replace(
    /(^|\n)[ \t]{0,3}```[^\n]*\n([\s\S]*?)\n[ \t]{0,3}```(?=\n|$)/g,
    (_full, prefix: string, body: string) => {
      const indented = body
        .split("\n")
        .map((line) => `    ${line}`)
        .join("\n");
      return `${prefix}${indented}`;
    }
  );

  return withoutFences.replace(
    />!\s*([^!\n]+?)\s*!</g,
    (_m, inner: string) => `>!${inner.trim()}!<`
  );
}
