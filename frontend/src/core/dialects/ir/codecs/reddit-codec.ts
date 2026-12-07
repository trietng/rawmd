import type {
  DialectCapabilities,
  DialectCodec,
} from "@/core/dialects/ir/ir-types";
import { emitMarkdownFromIr } from "@/core/dialects/ir/markdown-ir-emitter";
import { parseMarkdownToIr } from "@/core/dialects/ir/markdown-ir-parser";

export const REDDIT_CAPABILITIES: DialectCapabilities = {
  syntaxFamily: "markdown",
  tables: true,
  strikethrough: true,
  taskLists: false,
  footnotes: false,
  callouts: "none",
  subtext: false,
  definitionLists: false,
  spoilers: "reddit",
  superscript: "caret",
  subscript: "none",
  underline: "none",
  highlight: "none",
  wikilinks: false,
  embeds: false,
  math: false,
  citations: false,
  details: false,
  frontmatter: false,
  codeFenceLang: false,
  fencedCodeSafe: false,
  inlineImages: false,
  inlineStyles: false,
  redditHandles: true,
  rawHtml: "none",
};

export const redditCodec: DialectCodec = {
  id: "reddit",
  capabilities: REDDIT_CAPABILITIES,
  parse(source) {
    return parseMarkdownToIr(source, {
      gfm: true,
      parseGithubAlerts: false,
      parseRedditSyntax: true,
      parseDetailsHtml: false,
      parseFrontmatter: true,
    });
  },
  emit(doc, ctx) {
    return emitMarkdownFromIr(doc, REDDIT_CAPABILITIES, ctx);
  },
};
