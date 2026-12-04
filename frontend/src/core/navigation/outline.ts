import type { Element as HastElement, ElementContent, Root as HastRoot } from "hast";
import type { Heading, PhrasingContent, Root as MdastRoot } from "mdast";
import rehypeParse from "rehype-parse";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import type { DialectId } from "@/core/dialects/types";

export type OutlineKind = "heading" | "scene-break" | "table";

export interface OutlineSymbol {
  id: string;
  kind: OutlineKind;
  level: number;
  label: string;
  line: number;
}

const markdownOutlineParser = unified().use(remarkParse).use(remarkGfm);
const htmlOutlineParser = unified().use(rehypeParse, { fragment: true });

function mdastToText(nodes: PhrasingContent[]): string {
  const parts: string[] = [];
  for (const node of nodes) {
    if ("value" in node && typeof node.value === "string") {
      parts.push(node.value);
    } else if ("alt" in node && typeof node.alt === "string") {
      parts.push(node.alt);
    } else if ("children" in node && Array.isArray(node.children)) {
      parts.push(mdastToText(node.children as PhrasingContent[]));
    }
  }
  return parts.join("").replace(/\s+/g, " ").trim();
}

function hastToText(nodes: ElementContent[]): string {
  const parts: string[] = [];
  for (const node of nodes) {
    if (node.type === "text") {
      parts.push(node.value);
    } else if (node.type === "element") {
      parts.push(hastToText(node.children));
    }
  }
  return parts.join(" ").replace(/\s+/g, " ").trim();
}

function findFirstTableHeaderText(table: HastElement): string {
  let found = "";
  visit(table, "element", (child: HastElement) => {
    if (found) return;
    if (child.tagName === "strong" || child.tagName === "b" || child.tagName === "th") {
      const text = hastToText(child.children);
      if (text) {
        found = text;
      }
    }
  });
  return found || hastToText(table.children).slice(0, 42);
}

/**
 * Extracts a navigable structural outline from Markdown (`remark-parse`) or
 * Royal Road HTML (`rehype-parse`):
 * - Markdown: headings (#..######) + thematic breaks (---, ***, ___)
 * - Royal Road HTML: <h1>..<h6> headings, <hr> scene breaks, and <table> LitRPG/stat blocks
 */
export function extractDocumentOutline(
  source: string,
  dialect: DialectId
): OutlineSymbol[] {
  if (dialect === "royalroad") {
    return extractHtmlOutline(source);
  }
  return extractMarkdownOutline(source);
}

function extractMarkdownOutline(source: string): OutlineSymbol[] {
  const tree = markdownOutlineParser.parse(source) as MdastRoot;
  const symbols: OutlineSymbol[] = [];
  let sceneCount = 0;

  visit(tree, (node) => {
    if (node.type === "heading") {
      const heading = node as Heading;
      const line = heading.position?.start.line ?? 1;
      const label = mdastToText(heading.children);
      if (label) {
        symbols.push({
          id: `h-${line}-${symbols.length}`,
          kind: "heading",
          level: heading.depth,
          label,
          line,
        });
      }
    } else if (node.type === "thematicBreak") {
      const line = node.position?.start.line ?? 1;
      sceneCount++;
      symbols.push({
        id: `hr-${line}-${sceneCount}`,
        kind: "scene-break",
        level: 2,
        label: `Scene Break #${sceneCount}`,
        line,
      });
    }
  });

  return symbols;
}

function extractHtmlOutline(source: string): OutlineSymbol[] {
  const tree = htmlOutlineParser.parse(source) as HastRoot;
  const symbols: OutlineSymbol[] = [];
  let sceneCount = 0;
  let tableCount = 0;

  visit(tree, "element", (node: HastElement) => {
    const line = node.position?.start.line ?? 1;

    if (/^h[1-6]$/.test(node.tagName)) {
      const level = Number(node.tagName[1]);
      const label = hastToText(node.children) || `Heading ${level}`;
      symbols.push({
        id: `h-${line}-${symbols.length}`,
        kind: "heading",
        level,
        label,
        line,
      });
    } else if (node.tagName === "hr") {
      sceneCount++;
      symbols.push({
        id: `hr-${line}-${sceneCount}`,
        kind: "scene-break",
        level: 2,
        label: `Scene Break #${sceneCount}`,
        line,
      });
    } else if (node.tagName === "table") {
      tableCount++;
      const extracted = findFirstTableHeaderText(node);
      const label = extracted
        ? `Table: ${extracted.slice(0, 48)}`
        : `Table / Box #${tableCount}`;
      symbols.push({
        id: `tbl-${line}-${tableCount}`,
        kind: "table",
        level: 3,
        label,
        line,
      });
    }
  });

  return symbols;
}
