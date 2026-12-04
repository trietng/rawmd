import { html } from "@codemirror/lang-html";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import {
  HTML_VOID_TAGS,
  linkedTagRenameExtension,
} from "@/editor/extensions/html-tags";
import { computeDocumentStats, countWords } from "@/editor/extensions/metrics";

function createHtmlState(doc: string): EditorState {
  const state = EditorState.create({
    doc,
    extensions: [html({ autoCloseTags: false }), linkedTagRenameExtension()],
  });
  ensureSyntaxTree(state, doc.length, 1000);
  return state;
}

describe("document metrics", () => {
  it("counts words, characters, reading time, and selection stats", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("Hello, world! Don't stop.")).toBe(4);

    const state = EditorState.create({
      doc: "Chapter One\nThe dark spire rose.",
      selection: EditorSelection.range(12, 32),
    });

    const stats = computeDocumentStats(state);
    expect(stats.words).toBe(6);
    expect(stats.lines).toBe(2);
    expect(stats.readingTimeMinutes).toBe(1);
    expect(stats.selectionWords).toBe(4);
    expect(stats.selectionChars).toBe(20);
    expect(stats.cursorLine).toBe(2);
  });
});

describe("linked HTML tag rename", () => {
  it("recognizes standard HTML void tags", () => {
    expect(HTML_VOID_TAGS.has("br")).toBe(true);
    expect(HTML_VOID_TAGS.has("hr")).toBe(true);
    expect(HTML_VOID_TAGS.has("img")).toBe(true);
    expect(HTML_VOID_TAGS.has("div")).toBe(false);
  });

  it("mirrors opening tag rename onto closing tag", () => {
    const state = createHtmlState('<div class="box">Hello</div>');
    const next = state.update({
      changes: { from: 1, to: 4, insert: "section" },
      userEvent: "input.type",
    }).state;

    expect(next.doc.toString()).toBe('<section class="box">Hello</section>');
  });

  it("mirrors closing tag rename back onto opening tag", () => {
    const state = createHtmlState("<p>Hello</p>");
    const next = state.update({
      changes: { from: 10, to: 11, insert: "div" },
      userEvent: "input.type",
    }).state;

    expect(next.doc.toString()).toBe("<div>Hello</div>");
  });

  it("does not corrupt closing tag when typing space to add attributes", () => {
    const state = createHtmlState("<div>Hello</div>");
    const next = state.update({
      changes: { from: 4, to: 4, insert: " " },
      userEvent: "input.type",
    }).state;

    expect(next.doc.toString()).toBe("<div >Hello</div>");
  });
});
