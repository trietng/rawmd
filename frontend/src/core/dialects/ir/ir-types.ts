import type {
  ConversionOptions,
  WarningCollector,
} from "@/core/dialects/converter/warning-collector";
import type { DialectId } from "@/core/dialects/types";

export interface IrSourceStyle {
  tagName: string;
  value: string;
}

export interface IrHtmlTagInfo {
  kind: "open" | "close" | "self-closing";
  tagName: string;
  rawAttrs: string;
  hasInlineStyle: boolean;
  line: number;
}

export interface IrFrontmatter {
  raw: string;
  line: number;
}

export interface IrFootnoteDef {
  id: string;
  children: IrBlock[];
  line: number;
}

export interface IrListItem {
  checked?: boolean | null;
  children: IrBlock[];
  line: number;
}

export interface IrDefinitionItem {
  term: IrInline[];
  descriptions: IrBlock[];
  line: number;
}

export type IrTableAlign = "left" | "center" | "right" | null;

export interface IrTableCell {
  header: boolean;
  colSpan?: number;
  rowSpan?: number;
  children: IrBlock[];
  sourceStyle?: IrSourceStyle;
  line: number;
}

export interface IrTableRow {
  cells: IrTableCell[];
  sourceStyle?: IrSourceStyle;
  line: number;
}

export type IrBlock =
  | {
      type: "heading";
      depth: 1 | 2 | 3 | 4 | 5 | 6;
      children: IrInline[];
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      type: "paragraph";
      children: IrInline[];
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      type: "blockquote";
      children: IrBlock[];
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      type: "callout";
      /** Normalized callout type such as "NOTE", "TIP", "IMPORTANT", "WARNING", "CAUTION", or custom Obsidian types. */
      kind: string;
      /** Optional custom title (e.g. Obsidian `> [!note] Custom Title`). */
      title?: string;
      /** Optional Obsidian fold indicator (`+` = open, `-` = closed). */
      foldable?: "open" | "closed";
      children: IrBlock[];
      line: number;
    }
  | {
      /** Discord subtext (`-# muted small line`). */
      type: "subtext";
      children: IrInline[];
      line: number;
    }
  | {
      type: "list";
      ordered: boolean;
      start?: number;
      items: IrListItem[];
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      /** Pandoc definition list. */
      type: "definitionList";
      items: IrDefinitionItem[];
      line: number;
    }
  | {
      type: "codeBlock";
      lang?: string;
      meta?: string;
      value: string;
      fenced: boolean;
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      type: "table";
      align: IrTableAlign[];
      rows: IrTableRow[];
      /** Pandoc table caption. */
      caption?: IrInline[];
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      /** GitHub `<details><summary>...</summary>...</details>` collapsible block. */
      type: "details";
      summary: IrInline[];
      children: IrBlock[];
      line: number;
    }
  | {
      /** Obsidian / Pandoc display math (`$$ ... $$`). */
      type: "mathBlock";
      value: string;
      line: number;
    }
  | {
      type: "thematicBreak";
      line: number;
    }
  | {
      /** Structural HTML `<div>` wrapper parsed from HTML sources. */
      type: "container";
      tagName: "div";
      children: IrBlock[];
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      type: "rawHtmlBlock";
      html: string;
      tags: IrHtmlTagInfo[];
      line: number;
    };

export type IrInline =
  | {
      type: "text";
      value: string;
      line: number;
    }
  | {
      type: "emphasis";
      children: IrInline[];
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      type: "strong";
      children: IrInline[];
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      type: "strikethrough";
      children: IrInline[];
      /** Preserves original tag for diagnostics (`<s>` vs `<del>` vs `~~`). */
      sourceTag?: "s" | "del" | "tilde";
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      /** HTML `<u>` / Discord `__underline__`. */
      type: "underline";
      children: IrInline[];
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      /** Obsidian `==highlight==` / HTML `<mark>`. */
      type: "highlight";
      children: IrInline[];
      line: number;
    }
  | {
      type: "inlineCode";
      value: string;
      line: number;
    }
  | {
      type: "superscript";
      children: IrInline[];
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      type: "subscript";
      children: IrInline[];
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      /** Reddit `>!spoiler!<` / Discord `||spoiler||`. */
      type: "spoiler";
      children: IrInline[];
      line: number;
    }
  | {
      type: "link";
      url: string;
      title?: string;
      children: IrInline[];
      kind?: "standard" | "reddit-handle" | "wikilink";
      /** Original target for Obsidian wikilinks (`[[Target|Alias]]`). */
      target?: string;
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      /** Obsidian transclusion / embed (`![[Note]]`). */
      type: "embed";
      target: string;
      alias?: string;
      line: number;
    }
  | {
      type: "image";
      url: string;
      alt: string;
      title?: string;
      width?: string;
      height?: string;
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      type: "footnoteRef";
      id: string;
      line: number;
    }
  | {
      /** Pandoc citation (`[@smith2020]`). */
      type: "citation";
      keys: string[];
      raw: string;
      line: number;
    }
  | {
      /** Obsidian / Pandoc inline math (`$...$`). */
      type: "mathInline";
      value: string;
      line: number;
    }
  | {
      type: "hardBreak";
      line: number;
    }
  | {
      /** Structural HTML `<span>` wrapper parsed from HTML sources. */
      type: "span";
      children: IrInline[];
      sourceStyle?: IrSourceStyle;
      line: number;
    }
  | {
      type: "rawHtmlInline";
      html: string;
      tags: IrHtmlTagInfo[];
      line: number;
    };

export interface IrDocument {
  frontmatter?: IrFrontmatter;
  children: IrBlock[];
  footnotes: IrFootnoteDef[];
}

export interface DialectCapabilities {
  syntaxFamily: "markdown" | "html";
  tables: boolean;
  strikethrough: boolean;
  taskLists: boolean;
  footnotes: boolean;
  callouts: "github-alerts" | "obsidian" | "styled-table" | "none";
  subtext: boolean;
  definitionLists: boolean;
  spoilers: "reddit" | "discord" | "details" | "none";
  superscript: "caret" | "pandoc-caret" | "html-sup" | "none";
  subscript: "pandoc-tilde" | "html-sub" | "none";
  underline: "html-u" | "dunder" | "none";
  highlight: "equals" | "html-mark" | "none";
  wikilinks: boolean;
  embeds: boolean;
  math: boolean;
  citations: boolean;
  details: boolean;
  frontmatter: boolean;
  codeFenceLang: boolean;
  fencedCodeSafe: boolean;
  inlineImages: boolean;
  inlineStyles: boolean;
  redditHandles: boolean;
  /** Maximum natively supported heading depth (e.g. 3 for Discord H1-H3, default 6). */
  maxHeadingDepth?: 3 | 6;
  rawHtml: "all" | "github-safe" | "royalroad-allowlist" | "none";
}

export interface EmitContext {
  from: DialectId;
  to: DialectId;
  options: ConversionOptions;
  warnings: WarningCollector;
}

export interface DialectCodec {
  id: DialectId;
  capabilities: DialectCapabilities;
  parse(source: string): IrDocument;
  emit(doc: IrDocument, ctx: EmitContext): Promise<string> | string;
}

/**
 * Compile-time exhaustiveness guard for IR discriminated unions.
 */
export function assertNever(value: never): never {
  throw new Error(`Unhandled IR node: ${JSON.stringify(value)}`);
}

/**
 * Flattens an inline tree into plain text (used for labels, fallbacks, and alt text).
 */
export function extractIrInlineText(nodes: IrInline[]): string {
  let out = "";
  for (const node of nodes) {
    switch (node.type) {
      case "text":
      case "inlineCode":
      case "mathInline":
        out += node.value;
        break;
      case "citation":
        out += node.raw;
        break;
      case "embed":
        out += node.alias || node.target;
        break;
      case "image":
        out += node.alt;
        break;
      case "footnoteRef":
        out += `[${node.id}]`;
        break;
      case "hardBreak":
        out += "\n";
        break;
      case "rawHtmlInline":
        out += node.html.replace(/<[^>]+>/g, "");
        break;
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
        out += extractIrInlineText(node.children);
        break;
      default:
        assertNever(node);
    }
  }
  return out;
}
