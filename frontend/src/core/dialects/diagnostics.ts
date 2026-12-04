import { parser as htmlLezerParser } from "@lezer/html";
import type { Element as HastElement, Root as HastRoot } from "hast";
import type { Code, Image, InlineCode, Root as MdastRoot } from "mdast";
import rehypeParse from "rehype-parse";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import { isExternalUrl, isUnsafeUri } from "@/core/vfs/path-utils";
import { HTML_VOID_TAGS } from "@/editor/extensions/html-tags";

export type DiagnosticSeverity = "error" | "warning" | "info";

export interface DialectDiagnostic {
  from: number;
  to: number;
  line: number;
  severity: DiagnosticSeverity;
  code: string;
  message: string;
  source: string;
}

export interface HtmlTagToken {
  kind: "open" | "close" | "self-closing";
  tagName: string;
  rawAttrs: string;
  from: number;
  to: number;
  line: number;
}

export interface RelativeImageRef {
  src: string;
  from: number;
  to: number;
  line: number;
}

const markdownAstParser = unified().use(remarkParse).use(remarkGfm);
const htmlAstParser = unified().use(rehypeParse, { fragment: true });

export function offsetToLine(source: string, offset: number): number {
  let line = 1;
  const limit = Math.min(offset, source.length);
  for (let i = 0; i < limit; i++) {
    if (source.charCodeAt(i) === 10) {
      line++;
    }
  }
  return line;
}

/**
 * Masks Markdown fenced/indented code blocks and inline code spans with spaces of
 * identical length (preserving newlines) using `remark-parse` + `remark-gfm` AST offsets.
 */
export function maskMarkdownCode(source: string): string {
  const tree = markdownAstParser.parse(source) as MdastRoot;
  const chars = source.split("");

  const maskRange = (start: number, end: number) => {
    const safeStart = Math.max(0, start);
    const safeEnd = Math.min(chars.length, end);
    for (let i = safeStart; i < safeEnd; i++) {
      if (chars[i] !== "\n") {
        chars[i] = " ";
      }
    }
  };

  visit(tree, (node) => {
    if (node.type !== "code" && node.type !== "inlineCode") {
      return;
    }
    const typed = node as Code | InlineCode;
    const start = typed.position?.start.offset;
    const end = typed.position?.end.offset;
    if (typeof start === "number" && typeof end === "number") {
      maskRange(start, end);
    }
  });

  return chars.join("");
}

/**
 * Scans HTML tag tokens using `@lezer/html` (preserving exact source offsets,
 * comments, raw `<script>`/`<style>` bodies, quoted `>` inside attributes,
 * and stray/unclosed tags without HTML5 auto-repair hiding mistakes).
 */
export function scanHtmlTags(source: string): HtmlTagToken[] {
  const tokens: HtmlTagToken[] = [];
  const tree = htmlLezerParser.parse(source);

  tree.iterate({
    enter(nodeRef) {
      const typeName = nodeRef.name;
      if (
        typeName !== "OpenTag" &&
        typeName !== "CloseTag" &&
        typeName !== "SelfClosingTag" &&
        typeName !== "MismatchedCloseTag"
      ) {
        return;
      }

      const tagNameNode = nodeRef.node.getChild("TagName");
      if (!tagNameNode) return;

      const tagName = source.slice(tagNameNode.from, tagNameNode.to).toLowerCase();
      if (!tagName) return;

      const isClose = typeName === "CloseTag" || typeName === "MismatchedCloseTag";
      const isSelfClose =
        !isClose &&
        (typeName === "SelfClosingTag" || HTML_VOID_TAGS.has(tagName));

      let rawAttrs = "";
      if (!isClose) {
        // Slice everything between the end of TagName and the closing `>` or `/>`.
        const closingEnd = source.endsWith("/>", nodeRef.to)
          ? nodeRef.to - 2
          : source.endsWith(">", nodeRef.to)
            ? nodeRef.to - 1
            : nodeRef.to;
        if (closingEnd > tagNameNode.to) {
          rawAttrs = source.slice(tagNameNode.to, closingEnd);
        }
      }

      tokens.push({
        kind: isClose ? "close" : isSelfClose ? "self-closing" : "open",
        tagName,
        rawAttrs,
        from: nodeRef.from,
        to: nodeRef.to,
        line: offsetToLine(source, nodeRef.from),
      });
    },
  });

  return tokens;
}

/**
 * Checks HTML tag nesting balance and returns diagnostics for unclosed/mismatched tags.
 */
export function lintHtmlTagBalance(
  source: string,
  dialectLabel: string
): DialectDiagnostic[] {
  const diagnostics: DialectDiagnostic[] = [];
  const tokens = scanHtmlTags(source);
  const stack: HtmlTagToken[] = [];

  for (const token of tokens) {
    if (token.kind === "self-closing") {
      continue;
    }

    if (token.kind === "open") {
      // Flag nested <p> inside <p> (common source of broken chapter formatting).
      if (token.tagName === "p" && stack.some((t) => t.tagName === "p")) {
        diagnostics.push({
          from: token.from,
          to: token.to,
          line: token.line,
          severity: "warning",
          code: "nested-paragraph",
          message: "Nested <p> tag inside an open <p>. Close the previous paragraph first.",
          source: dialectLabel,
        });
      }
      stack.push(token);
      continue;
    }

    // Closing tag
    const matchIdx = findLastIndex(stack, (t) => t.tagName === token.tagName);
    if (matchIdx === -1) {
      diagnostics.push({
        from: token.from,
        to: token.to,
        line: token.line,
        severity: "error",
        code: "unexpected-closing-tag",
        message: `Unexpected closing tag </${token.tagName}> with no matching opening tag.`,
        source: dialectLabel,
      });
      continue;
    }

    // Any tags opened after matchIdx were never closed.
    while (stack.length - 1 > matchIdx) {
      const unclosed = stack.pop()!;
      diagnostics.push({
        from: unclosed.from,
        to: unclosed.to,
        line: unclosed.line,
        severity: "error",
        code: "unclosed-tag",
        message: `Unclosed <${unclosed.tagName}> tag before </${token.tagName}>.`,
        source: dialectLabel,
      });
    }
    stack.pop();
  }

  for (const leftover of stack) {
    diagnostics.push({
      from: leftover.from,
      to: leftover.to,
      line: leftover.line,
      severity: "error",
      code: "unclosed-tag",
      message: `Unclosed <${leftover.tagName}> tag.`,
      source: dialectLabel,
    });
  }

  return diagnostics;
}

/**
 * Finds relative local image paths in either Markdown (`remark-parse`) or HTML (`rehype-parse`)
 * so Copy-for-Platform can warn writers before pasting to external sites.
 */
export function findRelativeImageRefs(
  source: string,
  isHtml: boolean
): RelativeImageRef[] {
  const refs: RelativeImageRef[] = [];

  const collectHtmlImages = (htmlChunk: string, baseOffset: number) => {
    const hast = htmlAstParser.parse(htmlChunk) as HastRoot;
    visit(hast, "element", (node: HastElement) => {
      if (node.tagName !== "img") return;
      const rawSrc = node.properties?.src;
      const src = typeof rawSrc === "string" ? rawSrc.trim() : "";
      if (!src || isExternalUrl(src) || isUnsafeUri(src)) return;

      const localFrom = node.position?.start.offset ?? 0;
      const localTo = node.position?.end.offset ?? localFrom;
      const from = baseOffset + localFrom;
      const to = baseOffset + localTo;
      refs.push({
        src,
        from,
        to,
        line: offsetToLine(source, from),
      });
    });
  };

  if (isHtml) {
    collectHtmlImages(source, 0);
    return refs;
  }

  const mdast = markdownAstParser.parse(source) as MdastRoot;
  visit(mdast, (node) => {
    if (node.type === "image") {
      const img = node as Image;
      const src = (img.url ?? "").trim();
      if (src && !isExternalUrl(src) && !isUnsafeUri(src)) {
        const from = img.position?.start.offset ?? 0;
        const to = img.position?.end.offset ?? from;
        refs.push({
          src,
          from,
          to,
          line: img.position?.start.line ?? offsetToLine(source, from),
        });
      }
    } else if (node.type === "html") {
      const baseOffset = node.position?.start.offset ?? 0;
      collectHtmlImages(node.value, baseOffset);
    }
  });

  return refs;
}

function findLastIndex<T>(arr: T[], predicate: (item: T) => boolean): number {
  for (let i = arr.length - 1; i >= 0; i--) {
    if (predicate(arr[i])) {
      return i;
    }
  }
  return -1;
}
