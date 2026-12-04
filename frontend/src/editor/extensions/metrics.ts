import { EditorState } from "@codemirror/state";
import type { DocumentStats } from "@/editor/types";

const WORD_SEGMENT_RE = /[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu;
const WORDS_PER_MINUTE = 250;

export function countWords(text: string): number {
  if (!text.trim()) {
    return 0;
  }
  const matches = text.match(WORD_SEGMENT_RE);
  return matches ? matches.length : 0;
}

export function computeDocumentStats(state: EditorState): DocumentStats {
  const fullText = state.doc.toString();
  const words = countWords(fullText);
  const chars = state.doc.length;
  const lines = state.doc.lines;
  const readingTimeMinutes = words === 0 ? 0 : Math.max(1, Math.ceil(words / WORDS_PER_MINUTE));

  const mainSel = state.selection.main;
  const line = state.doc.lineAt(mainSel.head);
  const cursorLine = line.number;
  const cursorCol = mainSel.head - line.from + 1;

  let selectionWords = 0;
  let selectionChars = 0;
  for (const range of state.selection.ranges) {
    if (!range.empty) {
      const slice = state.doc.sliceString(range.from, range.to);
      selectionChars += slice.length;
      selectionWords += countWords(slice);
    }
  }

  return {
    words,
    chars,
    lines,
    readingTimeMinutes,
    selectionWords,
    selectionChars,
    cursorLine,
    cursorCol,
  };
}
