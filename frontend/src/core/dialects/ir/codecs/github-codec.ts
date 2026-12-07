import type {
  DialectCapabilities,
  DialectCodec,
} from "@/core/dialects/ir/ir-types";
import { emitMarkdownFromIr } from "@/core/dialects/ir/markdown-ir-emitter";
import { parseMarkdownToIr } from "@/core/dialects/ir/markdown-ir-parser";

export const GITHUB_CAPABILITIES: DialectCapabilities = {
  syntaxFamily: "markdown",
  tables: true,
  strikethrough: true,
  taskLists: true,
  footnotes: true,
  callouts: "github-alerts",
  subtext: false,
  definitionLists: false,
  spoilers: "details",
  superscript: "html-sup",
  subscript: "html-sub",
  underline: "none",
  highlight: "none",
  wikilinks: false,
  embeds: false,
  math: true,
  citations: false,
  details: true,
  frontmatter: true,
  codeFenceLang: true,
  fencedCodeSafe: true,
  inlineImages: true,
  inlineStyles: false,
  redditHandles: false,
  rawHtml: "github-safe",
};

export const githubCodec: DialectCodec = {
  id: "github",
  capabilities: GITHUB_CAPABILITIES,
  parse(source) {
    return parseMarkdownToIr(source, {
      gfm: true,
      parseGithubAlerts: true,
      parseRedditSyntax: false,
      parseDetailsHtml: true,
      parseFrontmatter: true,
    });
  },
  emit(doc, ctx) {
    return emitMarkdownFromIr(doc, GITHUB_CAPABILITIES, ctx);
  },
};
