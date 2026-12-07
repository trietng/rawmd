import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { EditorFontFamily, EditorLineMeasure, EditorSettings, EditorThemeId } from "@/editor/types";

interface ThemePalette {
  dark: boolean;
  bg: string;
  fg: string;
  muted: string;
  gutterBg: string;
  gutterFg: string;
  activeLine: string;
  selection: string;
  cursor: string;
  accent: string;
  heading: string;
  emphasis: string;
  strong: string;
  link: string;
  tag: string;
  attr: string;
  string: string;
  quote: string;
  codeBg: string;
  border: string;
}

const PALETTES: Record<EditorThemeId, ThemePalette> = {
  dark: {
    dark: true,
    bg: "#111318",
    fg: "#e4e7ef",
    muted: "#7c8599",
    gutterBg: "#111318",
    gutterFg: "#50586d",
    activeLine: "rgba(124, 156, 255, 0.06)",
    selection: "rgba(104, 146, 255, 0.25)",
    cursor: "#7aa2ff",
    accent: "#7aa2ff",
    heading: "#93c5fd",
    emphasis: "#f0abfc",
    strong: "#fde68a",
    link: "#67e8f9",
    tag: "#f87171",
    attr: "#fbbf24",
    string: "#86efac",
    quote: "#9ca3af",
    codeBg: "rgba(255, 255, 255, 0.06)",
    border: "#252936",
  },
  light: {
    dark: false,
    bg: "#fbfbfd",
    fg: "#1d2330",
    muted: "#6b7280",
    gutterBg: "#fbfbfd",
    gutterFg: "#9ca3af",
    activeLine: "rgba(37, 99, 235, 0.05)",
    selection: "rgba(37, 99, 235, 0.18)",
    cursor: "#2563eb",
    accent: "#2563eb",
    heading: "#1d4ed8",
    emphasis: "#9333ea",
    strong: "#b45309",
    link: "#0e7490",
    tag: "#dc2626",
    attr: "#b45309",
    string: "#15803d",
    quote: "#4b5563",
    codeBg: "rgba(15, 23, 42, 0.06)",
    border: "#e5e7eb",
  },
  sepia: {
    dark: false,
    bg: "#f6efe2",
    fg: "#33291f",
    muted: "#7d6d5b",
    gutterBg: "#f6efe2",
    gutterFg: "#a59683",
    activeLine: "rgba(161, 98, 7, 0.07)",
    selection: "rgba(180, 83, 9, 0.2)",
    cursor: "#9a3412",
    accent: "#9a3412",
    heading: "#7c2d12",
    emphasis: "#7e22ce",
    strong: "#92400e",
    link: "#0f766e",
    tag: "#b91c1c",
    attr: "#a16207",
    string: "#166534",
    quote: "#6b5c4d",
    codeBg: "rgba(92, 64, 34, 0.08)",
    border: "#e4d7c3",
  },
  "true-black": {
    dark: true,
    bg: "#000000",
    fg: "#e5e5e5",
    muted: "#737373",
    gutterBg: "#000000",
    gutterFg: "#454545",
    activeLine: "rgba(255, 255, 255, 0.04)",
    selection: "rgba(96, 165, 250, 0.28)",
    cursor: "#60a5fa",
    accent: "#60a5fa",
    heading: "#7dd3fc",
    emphasis: "#e879f9",
    strong: "#fcd34d",
    link: "#5eead4",
    tag: "#fb7185",
    attr: "#fbbf24",
    string: "#4ade80",
    quote: "#a3a3a3",
    codeBg: "rgba(255, 255, 255, 0.08)",
    border: "#1f1f1f",
  },
};

const FONT_STACKS: Record<EditorFontFamily, string> = {
  mono: '"JetBrains Mono", "Cascadia Code", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  duo: '"iA Writer Duo", "IBM Plex Mono", "Cascadia Mono", ui-monospace, monospace',
  proportional: '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
};

const MEASURE_MAX_WIDTH: Record<EditorLineMeasure, string> = {
  narrow: "64ch",
  comfortable: "78ch",
  wide: "96ch",
  full: "100%",
};

export function createWriterTheme(themeId: EditorThemeId): Extension {
  const p = PALETTES[themeId];

  const baseTheme = EditorView.theme(
    {
      "&": {
        backgroundColor: p.bg,
        color: p.fg,
        height: "100%",
      },
      ".cm-scroller": {
        overflow: "auto",
      },
      ".cm-content": {
        caretColor: p.cursor,
        padding: "24px 28px 64px",
      },
      ".cm-cursor, .cm-dropCursor": {
        borderLeftColor: p.cursor,
        borderLeftWidth: "2px",
      },
      "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
        {
          backgroundColor: p.selection,
        },
      ".cm-activeLine": {
        backgroundColor: p.activeLine,
      },
      ".cm-gutters": {
        backgroundColor: p.gutterBg,
        color: p.gutterFg,
        borderRight: `1px solid ${p.border}`,
        paddingRight: "6px",
      },
      ".cm-activeLineGutter": {
        backgroundColor: "transparent",
        color: p.fg,
      },
      ".cm-foldGutter .cm-gutterElement": {
        color: p.muted,
        cursor: "pointer",
      },
      ".cm-panels": {
        backgroundColor: "var(--bg-surface)",
        color: "var(--text-primary)",
        borderColor: "var(--border-subtle)",
        fontFamily: '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
      },
      ".cm-panels.cm-panels-top": {
        borderBottom: "1px solid var(--border-subtle)",
      },
      ".cm-panels.cm-panels-bottom": {
        borderTop: "1px solid var(--border-subtle)",
      },
      ".cm-panel.cm-search": {
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        gap: "6px",
        padding: "8px 38px 8px 12px",
        fontSize: "12px",
      },
      ".cm-panel.cm-search br": {
        display: "block",
        content: '""',
        flexBasis: "100%",
        height: "0",
      },
      ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label":
        {
          margin: "0",
        },
      ".cm-panel.cm-search .cm-textfield": {
        height: "28px",
        minWidth: "200px",
        padding: "0 9px",
        borderRadius: "6px",
        border: "1px solid var(--border-subtle)",
        backgroundColor: "var(--bg-app)",
        color: "var(--text-primary)",
        fontSize: "12px",
        lineHeight: "1",
        outline: "none",
        transition:
          "border-color var(--motion-fast) var(--ease-standard), background-color var(--motion-fast) var(--ease-standard)",
      },
      ".cm-panel.cm-search .cm-textfield::placeholder": {
        color: "var(--text-muted)",
      },
      ".cm-panel.cm-search .cm-textfield:focus": {
        borderColor: "var(--accent)",
      },
      ".cm-panel.cm-search .cm-button": {
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        height: "28px",
        padding: "0 9px",
        borderRadius: "6px",
        border: "1px solid var(--border-subtle)",
        backgroundColor: "transparent",
        backgroundImage: "none",
        color: "var(--text-primary)",
        fontSize: "12px",
        fontWeight: "500",
        textTransform: "capitalize",
        cursor: "pointer",
        transition:
          "background-color var(--motion-fast) var(--ease-standard), border-color var(--motion-fast) var(--ease-standard), color var(--motion-fast) var(--ease-standard)",
      },
      ".cm-panel.cm-search .cm-button:hover": {
        backgroundColor: "var(--bg-hover)",
        backgroundImage: "none",
      },
      ".cm-panel.cm-search .cm-button:active": {
        backgroundColor: "var(--bg-active)",
        backgroundImage: "none",
        borderColor: "var(--accent)",
        color: "var(--accent)",
      },
      ".cm-panel.cm-search .cm-button:focus-visible": {
        outline: "1.5px solid var(--accent)",
        outlineOffset: "1px",
      },
      ".cm-panel.cm-search label": {
        display: "inline-flex",
        alignItems: "center",
        gap: "5px",
        height: "28px",
        padding: "0 8px",
        borderRadius: "6px",
        border: "1px solid var(--border-subtle)",
        backgroundColor: "transparent",
        color: "var(--text-secondary)",
        fontSize: "11.5px",
        fontWeight: "500",
        textTransform: "capitalize",
        cursor: "pointer",
        userSelect: "none",
        transition:
          "background-color var(--motion-fast) var(--ease-standard), border-color var(--motion-fast) var(--ease-standard), color var(--motion-fast) var(--ease-standard)",
      },
      ".cm-panel.cm-search label:hover": {
        backgroundColor: "var(--bg-hover)",
        color: "var(--text-primary)",
      },
      ".cm-panel.cm-search label:has(input:checked)": {
        backgroundColor: "var(--bg-active)",
        borderColor: "var(--accent)",
        color: "var(--accent)",
      },
      ".cm-panel.cm-search input[type=checkbox]": {
        margin: "0",
        accentColor: "var(--accent)",
        cursor: "pointer",
      },
      ".cm-panel.cm-search [name=close]": {
        position: "absolute",
        top: "8px",
        right: "8px",
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
        width: "26px",
        height: "26px",
        padding: "0",
        margin: "0",
        border: "0",
        borderRadius: "6px",
        backgroundColor: "transparent",
        color: "var(--text-muted)",
        fontSize: "16px",
        lineHeight: "1",
        cursor: "pointer",
        transition:
          "background-color var(--motion-fast) var(--ease-standard), color var(--motion-fast) var(--ease-standard)",
      },
      ".cm-panel.cm-search [name=close]:hover": {
        backgroundColor: "var(--bg-hover)",
        color: "var(--text-primary)",
      },
      ".cm-searchMatch": {
        backgroundColor: "rgba(250, 204, 21, 0.25)",
        outline: "1px solid rgba(250, 204, 21, 0.65)",
      },
      ".cm-searchMatch.cm-searchMatch-selected": {
        backgroundColor: "rgba(250, 204, 21, 0.45)",
      },
      ".cm-tooltip": {
        backgroundColor: "var(--bg-elevated)",
        border: "1px solid var(--border-subtle)",
        borderRadius: "7px",
        color: "var(--text-primary)",
        boxShadow: "0 12px 28px rgba(0, 0, 0, 0.35)",
      },
      ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
        backgroundColor: p.selection,
        color: p.fg,
      },
    },
    { dark: p.dark }
  );

  const highlightStyle = HighlightStyle.define([
    { tag: t.heading1, color: p.heading, fontWeight: "700", fontSize: "1.28em" },
    { tag: t.heading2, color: p.heading, fontWeight: "700", fontSize: "1.16em" },
    { tag: t.heading3, color: p.heading, fontWeight: "600", fontSize: "1.08em" },
    { tag: [t.heading4, t.heading5, t.heading6], color: p.heading, fontWeight: "600" },
    { tag: t.emphasis, color: p.emphasis, fontStyle: "italic" },
    { tag: t.strong, color: p.strong, fontWeight: "700" },
    { tag: t.strikethrough, textDecoration: "line-through", color: p.muted },
    { tag: [t.link, t.url], color: p.link, textDecoration: "underline" },
    { tag: t.quote, color: p.quote, fontStyle: "italic" },
    { tag: t.monospace, backgroundColor: p.codeBg, borderRadius: "3px" },
    { tag: t.tagName, color: p.tag, fontWeight: "600" },
    { tag: t.angleBracket, color: p.muted },
    { tag: t.attributeName, color: p.attr },
    { tag: t.attributeValue, color: p.string },
    { tag: t.string, color: p.string },
    { tag: t.comment, color: p.muted, fontStyle: "italic" },
    { tag: t.processingInstruction, color: p.muted },
    { tag: t.meta, color: p.muted },
    { tag: t.contentSeparator, color: p.accent, fontWeight: "600" },
  ]);

  return [baseTheme, syntaxHighlighting(highlightStyle)];
}

export function createTypographyExtension(settings: EditorSettings): Extension {
  const maxWidth = MEASURE_MAX_WIDTH[settings.lineMeasure];
  const isCentered = settings.lineMeasure !== "full";

  return EditorView.theme({
    ".cm-scroller": {
      fontFamily: FONT_STACKS[settings.fontFamily],
      fontSize: `${settings.fontSize}px`,
      lineHeight: String(settings.lineHeight),
    },
    ".cm-content": {
      maxWidth,
      width: "100%",
      marginLeft: isCentered ? "auto" : "0",
      marginRight: isCentered ? "auto" : "0",
    },
  });
}
