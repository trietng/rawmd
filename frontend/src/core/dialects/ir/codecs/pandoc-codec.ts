import type {
  DialectCapabilities,
  DialectCodec,
} from "@/core/dialects/ir/ir-types";
import { emitMarkdownFromIr } from "@/core/dialects/ir/markdown-ir-emitter";
import { parseMarkdownToIr } from "@/core/dialects/ir/markdown-ir-parser";

export const PANDOC_CAPABILITIES: DialectCapabilities = {
  syntaxFamily: "markdown",
  tables: true,
  strikethrough: true,
  taskLists: true,
  footnotes: true,
  callouts: "none",
  subtext: false,
  definitionLists: true,
  spoilers: "none",
  superscript: "pandoc-caret",
  subscript: "pandoc-tilde",
  underline: "none",
  highlight: "none",
  wikilinks: false,
  embeds: false,
  math: true,
  citations: true,
  details: false,
  frontmatter: true,
  codeFenceLang: true,
  fencedCodeSafe: true,
  inlineImages: true,
  inlineStyles: false,
  redditHandles: false,
  rawHtml: "all",
};

export const pandocCodec: DialectCodec = {
  id: "pandoc",
  capabilities: PANDOC_CAPABILITIES,
  parse(source) {
    return parseMarkdownToIr(source, {
      gfm: true,
      parsePandocSyntax: true,
      parseFrontmatter: true,
      parseMath: true,
    });
  },
  emit(doc, ctx) {
    return emitMarkdownFromIr(doc, PANDOC_CAPABILITIES, ctx);
  },
};
