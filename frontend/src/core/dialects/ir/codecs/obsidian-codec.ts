import type {
  DialectCapabilities,
  DialectCodec,
} from "@/core/dialects/ir/ir-types";
import { emitMarkdownFromIr } from "@/core/dialects/ir/markdown-ir-emitter";
import { parseMarkdownToIr } from "@/core/dialects/ir/markdown-ir-parser";

export const OBSIDIAN_CAPABILITIES: DialectCapabilities = {
  syntaxFamily: "markdown",
  tables: true,
  strikethrough: true,
  taskLists: true,
  footnotes: true,
  callouts: "obsidian",
  subtext: false,
  definitionLists: false,
  spoilers: "details",
  superscript: "html-sup",
  subscript: "html-sub",
  underline: "html-u",
  highlight: "equals",
  wikilinks: true,
  embeds: true,
  math: true,
  citations: false,
  details: true,
  frontmatter: true,
  codeFenceLang: true,
  fencedCodeSafe: true,
  inlineImages: true,
  inlineStyles: false,
  redditHandles: false,
  rawHtml: "all",
};

export const obsidianCodec: DialectCodec = {
  id: "obsidian",
  capabilities: OBSIDIAN_CAPABILITIES,
  parse(source) {
    return parseMarkdownToIr(source, {
      gfm: true,
      parseGithubAlerts: true,
      parseObsidianSyntax: true,
      parseDetailsHtml: true,
      parseFrontmatter: true,
      parseMath: true,
    });
  },
  emit(doc, ctx) {
    return emitMarkdownFromIr(doc, OBSIDIAN_CAPABILITIES, ctx);
  },
};
