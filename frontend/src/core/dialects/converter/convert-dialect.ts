import {
  WarningCollector,
  type ConversionOptions,
  type ConversionResult,
} from "@/core/dialects/converter/warning-collector";
import { getDialectCodec } from "@/core/dialects/ir/codecs";
import {
  assertNever,
  type DialectCapabilities,
  type IrBlock,
  type IrDocument,
  type IrInline,
} from "@/core/dialects/ir/ir-types";
import type { DialectId } from "@/core/dialects/types";

export type {
  ConversionOptions,
  ConversionResult,
  ConversionWarning,
  ConversionWarningSeverity,
} from "@/core/dialects/converter/warning-collector";

/**
 * Hub-and-spoke AST converter across dialects:
 *   source -> fromCodec.parse() -> IrDocument -> toCodec.emit() -> output + warnings
 *
 * Keeps a lossless fast-path for Markdown-to-Markdown conversions when zero IR nodes
 * require syntactic rewriting in the target dialect, while still collecting all
 * target-capability warnings from the parsed IR.
 */
export async function convertDialect(
  source: string,
  from: DialectId,
  to: DialectId,
  options: ConversionOptions = {}
): Promise<ConversionResult> {
  if (from === to) {
    return {
      from,
      to,
      output: source,
      warnings: [],
      isIrreversible: false,
    };
  }

  const fromCodec = getDialectCodec(from);
  const toCodec = getDialectCodec(to);
  const warnings = new WarningCollector();
  const doc = fromCodec.parse(source);

  const emitted = await toCodec.emit(doc, {
    from,
    to,
    options,
    warnings,
  });

  const isCrossFamily =
    fromCodec.capabilities.syntaxFamily !== toCodec.capabilities.syntaxFamily;

  const useFastPath =
    !isCrossFamily &&
    fromCodec.capabilities.syntaxFamily === "markdown" &&
    !needsMarkdownRewrite(
      doc,
      fromCodec.capabilities,
      toCodec.capabilities,
      options
    );

  return {
    from,
    to,
    output: useFastPath ? source : emitted,
    warnings: warnings.toSortedArray(),
    isIrreversible: isCrossFamily || warnings.hasAny(),
  };
}

/**
 * Determines whether any node in `doc` requires syntactic rewriting when moving
 * from `fromCap` to `toCap`. When this returns `false`, returning the untouched
 * Markdown source preserves original whitespace, bullet style, and reference links.
 */
function needsMarkdownRewrite(
  doc: IrDocument,
  fromCap: DialectCapabilities,
  toCap: DialectCapabilities,
  options: ConversionOptions
): boolean {
  if (doc.frontmatter && !toCap.frontmatter) {
    return true;
  }
  if (doc.footnotes.length > 0 && !toCap.footnotes) {
    return true;
  }
  return blocksNeedRewrite(doc.children, fromCap, toCap, options);
}

function blocksNeedRewrite(
  blocks: IrBlock[],
  fromCap: DialectCapabilities,
  toCap: DialectCapabilities,
  options: ConversionOptions
): boolean {
  for (const block of blocks) {
    switch (block.type) {
      case "heading":
        if (toCap.maxHeadingDepth && block.depth > toCap.maxHeadingDepth) {
          return true;
        }
        if (inlinesNeedRewrite(block.children, fromCap, toCap)) return true;
        break;

      case "paragraph":
        if (inlinesNeedRewrite(block.children, fromCap, toCap)) return true;
        break;

      case "blockquote":
        if (blocksNeedRewrite(block.children, fromCap, toCap, options)) return true;
        break;

      case "callout":
        if (fromCap.callouts !== toCap.callouts) return true;
        if (blocksNeedRewrite(block.children, fromCap, toCap, options)) return true;
        break;

      case "subtext":
        if (!toCap.subtext) return true;
        if (inlinesNeedRewrite(block.children, fromCap, toCap)) return true;
        break;

      case "list":
        for (const item of block.items) {
          if (item.checked !== null && item.checked !== undefined && !toCap.taskLists) {
            return true;
          }
          if (blocksNeedRewrite(item.children, fromCap, toCap, options)) return true;
        }
        break;

      case "definitionList":
        if (!toCap.definitionLists) return true;
        for (const item of block.items) {
          if (inlinesNeedRewrite(item.term, fromCap, toCap)) return true;
          if (blocksNeedRewrite(item.descriptions, fromCap, toCap, options)) return true;
        }
        break;

      case "codeBlock":
        if (
          !toCap.fencedCodeSafe &&
          block.fenced &&
          options.normalizeOldRedditFences
        ) {
          return true;
        }
        if (block.lang && !toCap.codeFenceLang && toCap.fencedCodeSafe) {
          return true;
        }
        break;

      case "table":
        if (!toCap.tables) return true;
        for (const row of block.rows) {
          for (const cell of row.cells) {
            if (blocksNeedRewrite(cell.children, fromCap, toCap, options)) {
              return true;
            }
          }
        }
        break;

      case "details":
        if (!toCap.details) return true;
        if (inlinesNeedRewrite(block.summary, fromCap, toCap)) return true;
        if (blocksNeedRewrite(block.children, fromCap, toCap, options)) return true;
        break;

      case "mathBlock":
        if (!toCap.math) return true;
        break;

      case "thematicBreak":
        break;

      case "container":
        return true;

      case "rawHtmlBlock":
        if (toCap.rawHtml === "none") return true;
        break;

      default:
        assertNever(block);
    }
  }
  return false;
}

function inlinesNeedRewrite(
  inlines: IrInline[],
  fromCap: DialectCapabilities,
  toCap: DialectCapabilities
): boolean {
  for (const node of inlines) {
    switch (node.type) {
      case "text":
      case "inlineCode":
      case "hardBreak":
      case "image":
        break;

      case "emphasis":
      case "strong":
        if (inlinesNeedRewrite(node.children, fromCap, toCap)) return true;
        break;

      case "strikethrough":
        if (!toCap.strikethrough) return true;
        if (node.sourceTag !== "tilde" && toCap.rawHtml === "none") return true;
        if (inlinesNeedRewrite(node.children, fromCap, toCap)) return true;
        break;

      case "underline":
        if (toCap.underline === "none") return true;
        if (
          fromCap.underline !== toCap.underline &&
          !(fromCap.underline === "none" && toCap.underline === "html-u")
        ) {
          return true;
        }
        if (inlinesNeedRewrite(node.children, fromCap, toCap)) return true;
        break;

      case "highlight":
        if (toCap.highlight === "none") return true;
        if (
          fromCap.highlight !== toCap.highlight &&
          !(fromCap.highlight === "none" && toCap.highlight === "html-mark")
        ) {
          return true;
        }
        if (inlinesNeedRewrite(node.children, fromCap, toCap)) return true;
        break;

      case "superscript":
        if (toCap.superscript === "none") return true;
        if (
          fromCap.superscript !== toCap.superscript &&
          !(fromCap.superscript === "none" && toCap.superscript === "html-sup")
        ) {
          return true;
        }
        if (inlinesNeedRewrite(node.children, fromCap, toCap)) return true;
        break;

      case "subscript":
        if (toCap.subscript === "none") return true;
        if (
          fromCap.subscript !== toCap.subscript &&
          !(fromCap.subscript === "none" && toCap.subscript === "html-sub")
        ) {
          return true;
        }
        if (inlinesNeedRewrite(node.children, fromCap, toCap)) return true;
        break;

      case "spoiler":
        if (fromCap.spoilers !== toCap.spoilers) return true;
        if (inlinesNeedRewrite(node.children, fromCap, toCap)) return true;
        break;

      case "link":
        if (node.kind === "reddit-handle" && !toCap.redditHandles) return true;
        if (node.kind === "wikilink" && !toCap.wikilinks) return true;
        if (inlinesNeedRewrite(node.children, fromCap, toCap)) return true;
        break;

      case "embed":
        if (!toCap.embeds) return true;
        break;

      case "footnoteRef":
        if (!toCap.footnotes) return true;
        break;

      case "citation":
        if (!toCap.citations) return true;
        break;

      case "mathInline":
        if (!toCap.math) return true;
        break;

      case "span":
        return true;

      case "rawHtmlInline":
        if (toCap.rawHtml === "none") return true;
        break;

      default:
        assertNever(node);
    }
  }
  return false;
}
