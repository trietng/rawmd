import type { Element, ElementContent, Root, Text } from "hast";
import type { Root as MdastRoot, Strong } from "mdast";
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

export const DISCORD_MESSAGE_LIMIT = 2_000;
export const DISCORD_NITRO_LIMIT = 4_000;

const DISCORD_SPOILER_RE = /\|\|([^|\n]+?)\|\|/g;

/**
 * In Discord Markdown, `__text__` renders as underline (`<u>`) rather than bold (`<strong>`).
 * Detect `__` via AST source offsets before `remark-rehype` runs.
 */
function remarkDiscordUnderline(source: string) {
  return () => (tree: MdastRoot) => {
    visit(tree, "strong", (node: Strong) => {
      const start = node.position?.start.offset;
      if (typeof start === "number" && source.slice(start, start + 2) === "__") {
        node.data = {
          ...(node.data ?? {}),
          hName: "u",
        };
      }
    });
  };
}

function rehypeDiscordSyntax() {
  return (tree: Root) => {
    visit(tree, "element", (node: Element) => {
      // 1. Convert Discord subtext (`-# muted line`) into `<p class="discord-subtext">`.
      if (node.tagName === "p" && node.children.length > 0) {
        const first = node.children[0];
        if (first.type === "text" && /^-#\s+/.test(first.value)) {
          first.value = first.value.replace(/^-#\s+/, "");
          node.properties = {
            ...(node.properties ?? {}),
            className: ["discord-subtext"],
          };
        }
      }

      // 2. Transform `||spoiler||` spans inside non-code/non-link text nodes.
      if (
        node.tagName === "code" ||
        node.tagName === "pre" ||
        node.tagName === "a" ||
        (node.tagName === "span" &&
          Array.isArray(node.properties?.className) &&
          node.properties.className.includes("discord-spoiler"))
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
        const pieces = splitDiscordText(child);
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

function splitDiscordText(node: Text): ElementContent[] {
  const text = node.value;
  DISCORD_SPOILER_RE.lastIndex = 0;
  let match = DISCORD_SPOILER_RE.exec(text);
  if (!match) return [node];

  const out: ElementContent[] = [];
  let cursor = 0;

  while (match !== null) {
    const start = match.index;
    if (start > cursor) {
      out.push({ type: "text", value: text.slice(cursor, start) });
    }
    out.push({
      type: "element",
      tagName: "span",
      properties: {
        className: ["discord-spoiler"],
        role: "button",
        tabIndex: 0,
        title: "Click to reveal spoiler",
      },
      children: [{ type: "text", value: match[1] }],
    });
    cursor = start + match[0].length;
    match = DISCORD_SPOILER_RE.exec(text);
  }

  if (cursor < text.length) {
    out.push({ type: "text", value: text.slice(cursor) });
  }
  return out;
}

const DISCORD_SCHEMA: SanitizeSchema = {
  ...defaultSchema,
  tagNames: Array.from(
    new Set([...(defaultSchema.tagNames ?? []), "span", "u", "del"])
  ),
  attributes: {
    ...defaultSchema.attributes,
    p: [
      ...(defaultSchema.attributes?.p ?? []),
      ["className", "discord-subtext"],
    ],
    span: [["className", "discord-spoiler"], "role", "tabIndex", "title"],
    a: [...(defaultSchema.attributes?.a ?? []), "target", "rel"],
  },
};

export async function renderDiscordPreview(source: string): Promise<string> {
  const processor = unified()
    .use(remarkParse)
    .use(remarkGfm)
    .use(remarkDiscordUnderline(source))
    .use(remarkRehype, { allowDangerousHtml: false })
    .use(rehypeDiscordSyntax)
    .use(rehypeSanitize, DISCORD_SCHEMA)
    .use(rehypeStringify);

  const file = await processor.process(source);
  return String(file);
}

export function lintDiscordMarkdown(source: string): DialectDiagnostic[] {
  const diagnostics: DialectDiagnostic[] = [];
  const masked = maskMarkdownCode(source);

  // 1. Flag H4-H6 headings (Discord only renders H1-H3).
  const deepHeadingRe = /^[ \t]{0,3}(#{4,6})\s+/gm;
  let m: RegExpExecArray | null;
  while ((m = deepHeadingRe.exec(masked)) !== null) {
    diagnostics.push({
      from: m.index,
      to: m.index + m[0].length,
      line: offsetToLine(source, m.index),
      severity: "warning",
      code: "discord-heading-depth",
      message: `Discord only supports headings up to H3 (###). "${m[1]}" renders as literal text.`,
      source: "Discord",
    });
  }

  // 2. Flag GFM pipe tables (unsupported in Discord messages).
  const lines = masked.split("\n");
  let offset = 0;
  for (let i = 0; i < lines.length - 1; i++) {
    if (
      lines[i].includes("|") &&
      /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(lines[i + 1])
    ) {
      diagnostics.push({
        from: offset,
        to: offset + lines[i].length,
        line: i + 1,
        severity: "warning",
        code: "discord-table",
        message: "Discord does not render Markdown pipe tables.",
        source: "Discord",
      });
    }
    offset += lines[i].length + 1;
  }

  // 3. Flag raw HTML tags (rendered literally in Discord).
  for (const tag of scanHtmlTags(masked)) {
    diagnostics.push({
      from: tag.from,
      to: tag.to,
      line: tag.line,
      severity: "warning",
      code: "discord-raw-html",
      message: `Discord Markdown does not support raw HTML (<${tag.tagName}>); it will appear as literal text.`,
      source: "Discord",
    });
  }

  // 4. Flag Markdown image syntax (`![alt](url)` is not rendered inline by Discord).
  const imgRe = /!\[[^\]]*\]\([^)]+\)/g;
  while ((m = imgRe.exec(masked)) !== null) {
    diagnostics.push({
      from: m.index,
      to: m.index + m[0].length,
      line: offsetToLine(source, m.index),
      severity: "warning",
      code: "discord-markdown-image",
      message:
        "Discord does not render inline ![alt](url) images; attach files or paste bare HTTPS image URLs.",
      source: "Discord",
    });
  }

  // 5. Discord character limit checks (2,000 standard / 4,000 Nitro).
  if (source.length > DISCORD_NITRO_LIMIT) {
    diagnostics.push({
      from: Math.max(0, source.length - 1),
      to: source.length,
      line: offsetToLine(source, source.length),
      severity: "error",
      code: "discord-nitro-limit",
      message: `Message exceeds Discord's 4,000-character Nitro limit (${source.length.toLocaleString()} chars).`,
      source: "Discord",
    });
  } else if (source.length > DISCORD_MESSAGE_LIMIT) {
    diagnostics.push({
      from: Math.max(0, source.length - 1),
      to: source.length,
      line: offsetToLine(source, source.length),
      severity: "warning",
      code: "discord-message-limit",
      message: `Message exceeds Discord's 2,000-character standard limit (${source.length.toLocaleString()} chars; fits Nitro 4k limit).`,
      source: "Discord",
    });
  }

  return diagnostics;
}
