import type {
  DialectCapabilities,
  DialectCodec,
} from "@/core/dialects/ir/ir-types";
import { emitMarkdownFromIr } from "@/core/dialects/ir/markdown-ir-emitter";
import { parseMarkdownToIr } from "@/core/dialects/ir/markdown-ir-parser";

export const COMMONMARK_CAPABILITIES: DialectCapabilities = {
  syntaxFamily: "markdown",
  tables: false,
  strikethrough: false,
  taskLists: false,
  footnotes: false,
  callouts: "none",
  subtext: false,
  definitionLists: false,
  spoilers: "none",
  superscript: "none",
  subscript: "none",
  underline: "none",
  highlight: "none",
  wikilinks: false,
  embeds: false,
  math: false,
  citations: false,
  details: false,
  frontmatter: true,
  codeFenceLang: true,
  fencedCodeSafe: true,
  inlineImages: true,
  inlineStyles: false,
  redditHandles: false,
  rawHtml: "all",
};

export const commonMarkCodec: DialectCodec = {
  id: "commonmark",
  capabilities: COMMONMARK_CAPABILITIES,
  parse(source) {
    return parseMarkdownToIr(source, {
      gfm: false,
      parseGithubAlerts: false,
      parseRedditSyntax: false,
      parseDetailsHtml: false,
      parseFrontmatter: true,
    });
  },
  emit(doc, ctx) {
    return emitMarkdownFromIr(doc, COMMONMARK_CAPABILITIES, ctx);
  },
};
