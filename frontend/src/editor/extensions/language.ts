import {
  autocompletion,
  type Completion,
  type CompletionContext,
  type CompletionResult,
  snippetCompletion,
} from "@codemirror/autocomplete";
import { css } from "@codemirror/lang-css";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { LanguageDescription } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import type { DialectId } from "@/core/dialects/types";

const CURATED_CODE_LANGUAGES: LanguageDescription[] = [
  LanguageDescription.of({
    name: "JavaScript",
    alias: ["js", "ecmascript", "node"],
    extensions: ["js", "mjs", "cjs"],
    load: () => Promise.resolve(javascript()),
  }),
  LanguageDescription.of({
    name: "JSX",
    extensions: ["jsx"],
    load: () => Promise.resolve(javascript({ jsx: true })),
  }),
  LanguageDescription.of({
    name: "TypeScript",
    alias: ["ts"],
    extensions: ["ts", "mts", "cts"],
    load: () => Promise.resolve(javascript({ typescript: true })),
  }),
  LanguageDescription.of({
    name: "TSX",
    extensions: ["tsx"],
    load: () => Promise.resolve(javascript({ jsx: true, typescript: true })),
  }),
  LanguageDescription.of({
    name: "HTML",
    alias: ["htm", "xhtml"],
    extensions: ["html", "htm"],
    load: () => Promise.resolve(html()),
  }),
  LanguageDescription.of({
    name: "CSS",
    extensions: ["css"],
    load: () => Promise.resolve(css()),
  }),
  LanguageDescription.of({
    name: "JSON",
    alias: ["json5"],
    extensions: ["json"],
    load: () => import("@codemirror/lang-json").then((m) => m.json()),
  }),
  LanguageDescription.of({
    name: "YAML",
    alias: ["yml"],
    extensions: ["yaml", "yml"],
    load: () => import("@codemirror/lang-yaml").then((m) => m.yaml()),
  }),
  LanguageDescription.of({
    name: "XML",
    alias: ["svg"],
    extensions: ["xml", "svg"],
    load: () => import("@codemirror/lang-xml").then((m) => m.xml()),
  }),
  LanguageDescription.of({
    name: "SQL",
    alias: ["postgres", "postgresql", "sqlite", "mysql"],
    extensions: ["sql"],
    load: () => import("@codemirror/lang-sql").then((m) => m.sql()),
  }),
  LanguageDescription.of({
    name: "Python",
    alias: ["py"],
    extensions: ["py"],
    load: () => import("@codemirror/lang-python").then((m) => m.python()),
  }),
  LanguageDescription.of({
    name: "Go",
    alias: ["golang"],
    extensions: ["go"],
    load: () => import("@codemirror/lang-go").then((m) => m.go()),
  }),
  LanguageDescription.of({
    name: "Rust",
    alias: ["rs"],
    extensions: ["rs"],
    load: () => import("@codemirror/lang-rust").then((m) => m.rust()),
  }),
  LanguageDescription.of({
    name: "C++",
    alias: ["cpp", "c", "h", "hpp", "cxx"],
    extensions: ["c", "h", "cpp", "hpp", "cc"],
    load: () => import("@codemirror/lang-cpp").then((m) => m.cpp()),
  }),
  LanguageDescription.of({
    name: "Java",
    extensions: ["java"],
    load: () => import("@codemirror/lang-java").then((m) => m.java()),
  }),
  LanguageDescription.of({
    name: "Markdown",
    alias: ["md", "gfm"],
    extensions: ["md", "markdown"],
    load: () => Promise.resolve(markdown()),
  }),
];

const ROYAL_ROAD_TAG_COMPLETIONS: Completion[] = [
  snippetCompletion('<p>${}</p>', { label: "<p>", detail: "paragraph", type: "keyword" }),
  snippetCompletion('<strong>${}</strong>', { label: "<strong>", detail: "bold text", type: "keyword" }),
  snippetCompletion('<em>${}</em>', { label: "<em>", detail: "italic text", type: "keyword" }),
  snippetCompletion('<u>${}</u>', { label: "<u>", detail: "underline", type: "keyword" }),
  snippetCompletion('<s>${}</s>', { label: "<s>", detail: "strikethrough", type: "keyword" }),
  snippetCompletion('<blockquote>\n  <p>${}</p>\n</blockquote>', { label: "<blockquote>", detail: "blockquote", type: "keyword" }),
  snippetCompletion('<hr />', { label: "<hr />", detail: "scene break", type: "keyword" }),
  snippetCompletion('<br />', { label: "<br />", detail: "line break", type: "keyword" }),
  snippetCompletion('<a href="${https://}">${link text}</a>', { label: "<a>", detail: "hyperlink", type: "keyword" }),
  snippetCompletion('<img src="${./assets/image.png}" alt="${description}" />', { label: "<img>", detail: "image", type: "keyword" }),
  snippetCompletion(
    '<table style="width: 100%; border-collapse: collapse; border: 2px solid #3b82f6; background-color: #1e3a8a; color: #f8fafc;">\n  <tbody>\n    <tr>\n      <td style="padding: 12px 16px;">\n        <p><strong>[${System Notification}]</strong></p>\n        <p>${You have gained a level!}</p>\n      </td>\n    </tr>\n  </tbody>\n</table>',
    { label: "rr-box", detail: "royal road litrpg blue box", type: "text" }
  ),
  snippetCompletion(
    '<table style="width: 100%; border-collapse: collapse; border: 1px solid #475569; background-color: #0f172a; color: #e2e8f0;">\n  <thead>\n    <tr>\n      <th style="padding: 8px 12px; border-bottom: 1px solid #475569; text-align: left;">${Stat}</th>\n      <th style="padding: 8px 12px; border-bottom: 1px solid #475569; text-align: right;">${Value}</th>\n    </tr>\n  </thead>\n  <tbody>\n    <tr>\n      <td style="padding: 8px 12px;">${Strength}</td>\n      <td style="padding: 8px 12px; text-align: right;">${14}</td>\n    </tr>\n  </tbody>\n</table>',
    { label: "rr-stats", detail: "royal road stat table", type: "text" }
  ),
];

const GITHUB_SNIPPETS: Completion[] = [
  snippetCompletion("> [!NOTE]\n> ${Note text}", { label: "gfm-note", detail: "github note alert", type: "text" }),
  snippetCompletion("> [!TIP]\n> ${Tip text}", { label: "gfm-tip", detail: "github tip alert", type: "text" }),
  snippetCompletion("> [!IMPORTANT]\n> ${Important text}", { label: "gfm-important", detail: "github important alert", type: "text" }),
  snippetCompletion("> [!WARNING]\n> ${Warning text}", { label: "gfm-warning", detail: "github warning alert", type: "text" }),
  snippetCompletion("> [!CAUTION]\n> ${Caution text}", { label: "gfm-caution", detail: "github caution alert", type: "text" }),
  snippetCompletion("<details>\n<summary>${Summary}</summary>\n\n${Hidden details}\n</details>", {
    label: "gfm-details",
    detail: "collapsible details block",
    type: "text",
  }),
  snippetCompletion("| ${Column 1} | ${Column 2} |\n| :--- | :--- |\n| ${Cell 1} | ${Cell 2} |", {
    label: "gfm-table",
    detail: "gfm table",
    type: "text",
  }),
];

const REDDIT_SNIPPETS: Completion[] = [
  snippetCompletion(">!${hidden spoiler text}!<", {
    label: "reddit-spoiler",
    detail: "reddit spoiler (no inner spaces for old reddit)",
    type: "text",
  }),
  snippetCompletion("^(${superscript phrase})", {
    label: "reddit-sup",
    detail: "reddit superscript",
    type: "text",
  }),
];

const OBSIDIAN_SNIPPETS: Completion[] = [
  snippetCompletion("> [!${note}]+ ${Callout Title}\n> ${Body text}", {
    label: "obs-callout",
    detail: "obsidian foldable callout",
    type: "text",
  }),
  snippetCompletion("[[${Note Name}|${Display Label}]]", {
    label: "obs-wikilink",
    detail: "obsidian wikilink",
    type: "text",
  }),
  snippetCompletion("![[${Note or Asset}]]", {
    label: "obs-embed",
    detail: "obsidian transclusion embed",
    type: "text",
  }),
  snippetCompletion("==${highlighted text}==", {
    label: "obs-highlight",
    detail: "obsidian highlight",
    type: "text",
  }),
  snippetCompletion("$$\n${E = mc^2}\n$$", {
    label: "obs-math",
    detail: "latex display math block",
    type: "text",
  }),
];

const DISCORD_SNIPPETS: Completion[] = [
  snippetCompletion("||${hidden spoiler text}||", {
    label: "dc-spoiler",
    detail: "discord spoiler",
    type: "text",
  }),
  snippetCompletion("__${underlined text}__", {
    label: "dc-underline",
    detail: "discord underline",
    type: "text",
  }),
  snippetCompletion("-# ${small muted subtext}", {
    label: "dc-subtext",
    detail: "discord subtext line",
    type: "text",
  }),
  snippetCompletion("```${ts}\n${code}\n```", {
    label: "dc-code",
    detail: "discord syntax-highlighted code block",
    type: "text",
  }),
];

const PANDOC_SNIPPETS: Completion[] = [
  snippetCompletion("---\ntitle: ${Document Title}\nauthor: ${Author}\ndate: ${2026-01-01}\n---\n", {
    label: "pandoc-meta",
    detail: "pandoc yaml metadata block",
    type: "text",
  }),
  snippetCompletion("$$\n${\\sum_{i=1}^n i}\n$$", {
    label: "pandoc-math",
    detail: "pandoc display math block",
    type: "text",
  }),
  snippetCompletion("${Term}\n:   ${Definition text}", {
    label: "pandoc-def",
    detail: "pandoc definition list",
    type: "text",
  }),
  snippetCompletion("[@${citationKey}]", {
    label: "pandoc-cite",
    detail: "pandoc bibliography citation",
    type: "text",
  }),
  snippetCompletion("[^${1}]\n\n[^${1}]: ${Footnote text.}", {
    label: "pandoc-footnote",
    detail: "pandoc footnote reference and definition",
    type: "text",
  }),
];

function createDialectCompletionSource(dialect: DialectId) {
  return (context: CompletionContext): CompletionResult | null => {
    const word = context.matchBefore(/[<a-zA-Z0-9_-]+/);
    if (!word || (word.from === word.to && !context.explicit)) {
      return null;
    }

    if (dialect === "royalroad") {
      return {
        from: word.from,
        options: ROYAL_ROAD_TAG_COMPLETIONS,
        validFor: /^[<a-zA-Z0-9_-]*$/,
      };
    }

    if (dialect === "github") {
      return {
        from: word.from,
        options: GITHUB_SNIPPETS,
        validFor: /^[a-zA-Z0-9_-]*$/,
      };
    }

    if (dialect === "reddit") {
      return {
        from: word.from,
        options: REDDIT_SNIPPETS,
        validFor: /^[a-zA-Z0-9_-]*$/,
      };
    }

    if (dialect === "obsidian") {
      return {
        from: word.from,
        options: OBSIDIAN_SNIPPETS,
        validFor: /^[a-zA-Z0-9_-]*$/,
      };
    }

    if (dialect === "discord") {
      return {
        from: word.from,
        options: DISCORD_SNIPPETS,
        validFor: /^[a-zA-Z0-9_-]*$/,
      };
    }

    if (dialect === "pandoc") {
      return {
        from: word.from,
        options: PANDOC_SNIPPETS,
        validFor: /^[a-zA-Z0-9_-]*$/,
      };
    }

    return null;
  };
}

/**
 * Returns the CodeMirror language parser and dialect-tailored completion source.
 */
export function createDialectLanguageExtension(dialect: DialectId): Extension {
  if (dialect === "royalroad") {
    return [
      html({ autoCloseTags: false, matchClosingTags: true, selfClosingTags: true }),
      autocompletion({
        override: [createDialectCompletionSource("royalroad")],
      }),
    ];
  }

  const baseMd = markdown({
    base: markdownLanguage,
    codeLanguages: CURATED_CODE_LANGUAGES,
    addKeymap: true,
  });

  if (dialect === "commonmark") {
    return [baseMd, autocompletion()];
  }

  return [
    baseMd,
    autocompletion({
      override: [createDialectCompletionSource(dialect)],
    }),
  ];
}
