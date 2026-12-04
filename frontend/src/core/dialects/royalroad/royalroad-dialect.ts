import type { Element, Root } from "hast";
import parseInlineStyle from "inline-style-parser";
import rehypeParse from "rehype-parse";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import {
  lintHtmlTagBalance,
  scanHtmlTags,
  type DialectDiagnostic,
} from "@/core/dialects/diagnostics";
import { sanitizeCssDeclarations } from "@/core/dialects/sanitize-preview";

export const ROYAL_ROAD_ALLOWED_TAGS = new Set([
  "p",
  "br",
  "hr",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "s",
  "del",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "ul",
  "ol",
  "li",
  "a",
  "img",
  "span",
  "div",
  "sub",
  "sup",
  "code",
  "pre",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
]);

const SAFE_CSS_PROPS = new Set([
  "color",
  "background",
  "background-color",
  "border",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-color",
  "border-width",
  "border-style",
  "border-collapse",
  "border-radius",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "width",
  "max-width",
  "min-width",
  "text-align",
  "vertical-align",
  "font-weight",
  "font-style",
  "font-size",
  "text-decoration",
  "line-height",
]);

export function sanitizeInlineStyle(rawStyle: string): string {
  return sanitizeCssDeclarations(rawStyle, SAFE_CSS_PROPS);
}

function rehypeSanitizeStyles() {
  return (tree: Root) => {
    visit(tree, "element", (node: Element) => {
      if (!node.properties) return;
      // Strip arbitrary class names (Royal Road strips/ignores author classes).
      delete node.properties.className;
      delete node.properties.class;

      const rawStyle = node.properties.style;
      if (typeof rawStyle === "string") {
        const clean = sanitizeInlineStyle(rawStyle);
        if (clean) {
          node.properties.style = clean;
        } else {
          delete node.properties.style;
        }
      }
    });
  };
}

const ROYAL_ROAD_SCHEMA = {
  ...defaultSchema,
  tagNames: Array.from(ROYAL_ROAD_ALLOWED_TAGS),
  attributes: {
    "*": ["style", "title"],
    a: ["href", "title", "target", "rel"],
    img: ["src", "alt", "title", "width", "height", "style"],
    td: ["colSpan", "rowSpan", "style", "align"],
    th: ["colSpan", "rowSpan", "style", "align"],
    table: ["style", "border", "cellPadding", "cellSpacing", "width"],
  },
};

const royalRoadProcessor = unified()
  .use(rehypeParse, { fragment: true })
  .use(rehypeSanitize, ROYAL_ROAD_SCHEMA)
  .use(rehypeSanitizeStyles)
  .use(rehypeStringify);

export async function renderRoyalRoadPreview(source: string): Promise<string> {
  const file = await royalRoadProcessor.process(source);
  return String(file);
}

export function lintRoyalRoadHtml(source: string): DialectDiagnostic[] {
  const diagnostics: DialectDiagnostic[] = [];
  const tags = scanHtmlTags(source);

  for (const tag of tags) {
    if (!ROYAL_ROAD_ALLOWED_TAGS.has(tag.tagName)) {
      diagnostics.push({
        from: tag.from,
        to: tag.to,
        line: tag.line,
        severity: "error",
        code: "rr-disallowed-tag",
        message: `<${tag.tagName}> is stripped by Royal Road's chapter sanitizer.`,
        source: "Royal Road HTML",
      });
      continue;
    }

    if (tag.kind === "close") {
      continue;
    }

    // Warn on arbitrary class attributes that RR ignores.
    if (/\bclass\s*=\s*(?:"[^"]+"|'[^']+')/i.test(tag.rawAttrs)) {
      diagnostics.push({
        from: tag.from,
        to: tag.to,
        line: tag.line,
        severity: "warning",
        code: "rr-ignored-class",
        message:
          "Custom CSS class attributes are ignored or stripped on Royal Road. Use inline styles on tables/elements instead.",
        source: "Royal Road HTML",
      });
    }

    // Inspect inline styles for dark-mode contrast hazards & rigid mobile table widths.
    const styleMatch = tag.rawAttrs.match(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    if (styleMatch) {
      const styleText = styleMatch[1] ?? styleMatch[2] ?? "";
      let decls: ReturnType<typeof parseInlineStyle> = [];
      try {
        decls = parseInlineStyle(styleText, { silent: true });
      } catch {
        decls = [];
      }

      let hasColor = false;
      let hasBg = false;
      let tablePxWidth: number | null = null;

      for (const node of decls) {
        if (node.type !== "declaration") continue;
        const prop = node.property.trim().toLowerCase();
        const val = node.value.trim();
        if (prop === "color" && val) hasColor = true;
        if ((prop === "background" || prop === "background-color") && val) hasBg = true;
        if (tag.tagName === "table" && prop === "width") {
          const px = val.match(/^(\d+(?:\.\d+)?)px$/i);
          if (px) tablePxWidth = Number(px[1]);
        }
      }

      if (hasColor !== hasBg) {
        diagnostics.push({
          from: tag.from,
          to: tag.to,
          line: tag.line,
          severity: "warning",
          code: "rr-dark-mode-contrast",
          message: hasColor
            ? "Inline 'color' set without 'background-color'. Text may become unreadable in Royal Road Dark or True Black reader themes."
            : "Inline 'background-color' set without 'color'. Text may lose contrast in Royal Road Light/Dark reader themes.",
          source: "Royal Road HTML",
        });
      }

      if (tablePxWidth !== null && tablePxWidth > 360) {
        diagnostics.push({
          from: tag.from,
          to: tag.to,
          line: tag.line,
          severity: "warning",
          code: "rr-mobile-table-width",
          message: `Fixed table width (${tablePxWidth}px) can overflow on mobile Royal Road readers. Prefer "width: 100%".`,
          source: "Royal Road HTML",
        });
      }
    }
  }

  diagnostics.push(...lintHtmlTagBalance(source, "Royal Road HTML"));
  return diagnostics;
}
