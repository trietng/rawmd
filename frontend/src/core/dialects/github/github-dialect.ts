import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import type { Options as SanitizeSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import { remarkAlert } from "remark-github-blockquote-alert";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import {
  lintHtmlTagBalance,
  maskMarkdownCode,
  offsetToLine,
  scanHtmlTags,
  type DialectDiagnostic,
} from "@/core/dialects/diagnostics";

const GITHUB_DISALLOWED_TAGS = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "form",
  "textarea",
  "title",
  "xmp",
]);

const GITHUB_SCHEMA: SanitizeSchema = {
  ...defaultSchema,
  tagNames: Array.from(
    new Set([
      ...(defaultSchema.tagNames ?? []),
      "details",
      "summary",
      "kbd",
      "sub",
      "sup",
      "del",
      "input",
      "div",
      "section",
    ])
  ),
  attributes: {
    ...defaultSchema.attributes,
    div: [
      ...(defaultSchema.attributes?.div ?? []),
      ["className", /^markdown-alert/],
      "dir",
    ],
    p: [
      ...(defaultSchema.attributes?.p ?? []),
      ["className", "markdown-alert-title"],
      "dir",
    ],
    input: [
      ...(defaultSchema.attributes?.input ?? []),
      ["type", "checkbox"],
      "checked",
      "disabled",
    ],
    img: [...(defaultSchema.attributes?.img ?? []), "align", "width", "height"],
  },
};

const githubProcessor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkAlert)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeSanitize, GITHUB_SCHEMA)
  .use(rehypeStringify);

export async function renderGithubPreview(source: string): Promise<string> {
  const file = await githubProcessor.process(source);
  return String(file);
}

export function lintGithubMarkdown(source: string): DialectDiagnostic[] {
  const diagnostics: DialectDiagnostic[] = [];
  const masked = maskMarkdownCode(source);

  // 1. Flag tags & inline style attributes stripped by GitHub's HTML sanitizer.
  const tags = scanHtmlTags(masked);
  for (const tag of tags) {
    if (GITHUB_DISALLOWED_TAGS.has(tag.tagName)) {
      diagnostics.push({
        from: tag.from,
        to: tag.to,
        line: tag.line,
        severity: "error",
        code: "gfm-disallowed-tag",
        message: `<${tag.tagName}> is stripped by GitHub's HTML pipeline.`,
        source: "GitHub MD",
      });
    }
    if (tag.kind !== "close" && /\bstyle\s*=/i.test(tag.rawAttrs)) {
      diagnostics.push({
        from: tag.from,
        to: tag.to,
        line: tag.line,
        severity: "warning",
        code: "gfm-inline-style",
        message: "Inline style attributes are stripped by GitHub Markdown.",
        source: "GitHub MD",
      });
    }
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
        code: "gfm-missing-footnote",
        message: `Footnote reference "[^${m[1]}]" has no matching "[^${m[1]}]:" definition.`,
        source: "GitHub MD",
      });
    }
  }

  // 3. Detect mismatched GFM pipe table column counts.
  const lines = masked.split("\n");
  let offset = 0;
  for (let i = 0; i < lines.length - 1; i++) {
    const headerLine = lines[i];
    const sepLine = lines[i + 1];
    if (
      headerLine.includes("|") &&
      /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(sepLine)
    ) {
      const headerCols = countPipeCols(headerLine);
      const sepCols = countPipeCols(sepLine);
      if (headerCols !== sepCols) {
        diagnostics.push({
          from: offset,
          to: offset + headerLine.length,
          line: i + 1,
          severity: "warning",
          code: "gfm-table-mismatch",
          message: `Table header has ${headerCols} column(s), but separator row has ${sepCols}.`,
          source: "GitHub MD",
        });
      }
    }
    offset += lines[i].length + 1;
  }

  diagnostics.push(...lintHtmlTagBalance(masked, "GitHub MD"));
  return diagnostics;
}

function countPipeCols(line: string): number {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split("|").length;
}
