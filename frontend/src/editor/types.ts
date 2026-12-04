export type EditorThemeId = "dark" | "light" | "sepia" | "true-black";
export type EditorFontFamily = "mono" | "duo" | "proportional";
export type EditorLineMeasure = "narrow" | "comfortable" | "wide" | "full";

export interface EditorSettings {
  theme: EditorThemeId;
  fontFamily: EditorFontFamily;
  fontSize: number;
  lineHeight: number;
  lineMeasure: EditorLineMeasure;
  lineNumbers: boolean;
  wordWrap: boolean;
  typewriterMode: boolean;
  zenMode: boolean;
  sidebarWidth: number;
  exportDir: string;
}

export const DEFAULT_EDITOR_SETTINGS: EditorSettings = {
  theme: "dark",
  fontFamily: "mono",
  fontSize: 15,
  lineHeight: 1.65,
  lineMeasure: "comfortable",
  lineNumbers: true,
  wordWrap: true,
  typewriterMode: false,
  zenMode: false,
  sidebarWidth: 336,
  exportDir: "",
};

export interface DocumentStats {
  words: number;
  chars: number;
  lines: number;
  readingTimeMinutes: number;
  selectionWords: number;
  selectionChars: number;
  cursorLine: number;
  cursorCol: number;
}
