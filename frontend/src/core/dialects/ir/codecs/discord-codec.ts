import type {
  DialectCapabilities,
  DialectCodec,
} from "@/core/dialects/ir/ir-types";
import { emitMarkdownFromIr } from "@/core/dialects/ir/markdown-ir-emitter";
import { parseMarkdownToIr } from "@/core/dialects/ir/markdown-ir-parser";

export const DISCORD_CAPABILITIES: DialectCapabilities = {
  syntaxFamily: "markdown",
  tables: false,
  strikethrough: true,
  taskLists: false,
  footnotes: false,
  callouts: "none",
  subtext: true,
  definitionLists: false,
  spoilers: "discord",
  superscript: "none",
  subscript: "none",
  underline: "dunder",
  highlight: "none",
  wikilinks: false,
  embeds: false,
  math: false,
  citations: false,
  details: false,
  frontmatter: false,
  codeFenceLang: true,
  fencedCodeSafe: true,
  inlineImages: false,
  inlineStyles: false,
  redditHandles: false,
  maxHeadingDepth: 3,
  rawHtml: "none",
};

export const discordCodec: DialectCodec = {
  id: "discord",
  capabilities: DISCORD_CAPABILITIES,
  parse(source) {
    return parseMarkdownToIr(source, {
      gfm: true,
      parseDiscordSyntax: true,
      parseFrontmatter: true,
    });
  },
  emit(doc, ctx) {
    return emitMarkdownFromIr(doc, DISCORD_CAPABILITIES, ctx);
  },
};
