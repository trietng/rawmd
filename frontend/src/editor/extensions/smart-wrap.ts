import { EditorSelection, Prec, type ChangeSpec, type Extension } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import type { DialectId } from "@/core/dialects/types";

const WRAP_PAIRS: Record<string, string> = {
  "*": "*",
  _: "_",
  "~": "~",
  "`": "`",
  '"': '"',
  "'": "'",
  "(": ")",
  "[": "]",
  "{": "}",
};

/**
 * Wraps non-empty text selections when typing paired prose/markup delimiters
 * instead of replacing the selected prose.
 */
export function smartWrapExtension(): Extension {
  return EditorView.inputHandler.of((view, from, to, text) => {
    if (from === to) {
      return false;
    }
    const closing = WRAP_PAIRS[text];
    if (!closing) {
      return false;
    }

    const { state } = view;
    const tr = state.changeByRange((range) => {
      if (range.empty) {
        return {
          changes: { from: range.from, to: range.to, insert: text },
          range: EditorSelection.cursor(range.from + text.length),
        };
      }
      const selected = state.doc.sliceString(range.from, range.to);
      return {
        changes: { from: range.from, to: range.to, insert: `${text}${selected}${closing}` },
        range: EditorSelection.range(
          range.from + text.length,
          range.to + text.length
        ),
      };
    });

    view.dispatch(tr, { userEvent: "input.type" });
    return true;
  });
}

/**
 * Toggles a prefix/suffix pair around each selection range.
 * If already wrapped inside or immediately outside the selection, unwraps cleanly.
 */
export function toggleInlineWrap(
  view: EditorView,
  before: string,
  after: string
): boolean {
  const { state } = view;
  const tr = state.changeByRange((range) => {
    const selected = state.doc.sliceString(range.from, range.to);

    // Case 1: The surrounding characters match `before` and `after`.
    const outerStart = Math.max(0, range.from - before.length);
    const outerEnd = Math.min(state.doc.length, range.to + after.length);
    const outerBefore = state.doc.sliceString(outerStart, range.from);
    const outerAfter = state.doc.sliceString(range.to, outerEnd);

    if (outerBefore === before && outerAfter === after) {
      const changes: ChangeSpec[] = [
        { from: outerStart, to: range.from, insert: "" },
        { from: range.to, to: outerEnd, insert: "" },
      ];
      return {
        changes,
        range: EditorSelection.range(
          range.from - before.length,
          range.to - before.length
        ),
      };
    }

    // Case 2: The selection itself starts with `before` and ends with `after`.
    if (
      selected.length >= before.length + after.length &&
      selected.startsWith(before) &&
      selected.endsWith(after)
    ) {
      const unwrapped = selected.slice(before.length, selected.length - after.length);
      return {
        changes: { from: range.from, to: range.to, insert: unwrapped },
        range: EditorSelection.range(range.from, range.from + unwrapped.length),
      };
    }

    // Case 3: Wrap selection (or insert empty pair with cursor inside).
    const inserted = `${before}${selected}${after}`;
    return {
      changes: { from: range.from, to: range.to, insert: inserted },
      range: EditorSelection.range(
        range.from + before.length,
        range.from + before.length + selected.length
      ),
    };
  });

  view.dispatch(tr, { userEvent: "input.format" });
  return true;
}

function insertLink(view: EditorView, isHtml: boolean): boolean {
  const { state } = view;
  const tr = state.changeByRange((range) => {
    const selected = state.doc.sliceString(range.from, range.to) || "link text";
    if (isHtml) {
      const prefix = '<a href="';
      const url = "https://";
      const suffix = `">${selected}</a>`;
      const insert = `${prefix}${url}${suffix}`;
      return {
        changes: { from: range.from, to: range.to, insert },
        range: EditorSelection.range(
          range.from + prefix.length,
          range.from + prefix.length + url.length
        ),
      };
    }
    const prefix = `[${selected}](`;
    const url = "https://";
    const insert = `${prefix}${url})`;
    return {
      changes: { from: range.from, to: range.to, insert },
      range: EditorSelection.range(
        range.from + prefix.length,
        range.from + prefix.length + url.length
      ),
    };
  });
  view.dispatch(tr, { userEvent: "input.format" });
  return true;
}

/**
 * Dialect-aware inline formatting shortcuts:
 * - Mod-b: Bold (**text** vs <strong>text</strong>)
 * - Mod-i: Italic (*text* vs <em>text</em>)
 * - Mod-Shift-x: Strikethrough (~~text~~ vs <s>text</s>)
 * - Mod-e: Inline code (`text` vs <code>text</code>)
 * - Mod-k: Link ([text](url) vs <a href="url">text</a>)
 * - Mod-Shift-s: Dialect spoiler wrap
 */
export function createFormatKeymap(dialect: DialectId): Extension {
  const isHtml = dialect === "royalroad";
  return Prec.high(
    keymap.of([
      {
        key: "Mod-b",
        run: (view) =>
          toggleInlineWrap(view, isHtml ? "<strong>" : "**", isHtml ? "</strong>" : "**"),
      },
      {
        key: "Mod-i",
        run: (view) =>
          toggleInlineWrap(view, isHtml ? "<em>" : "*", isHtml ? "</em>" : "*"),
      },
      {
        key: "Mod-Shift-x",
        run: (view) =>
          toggleInlineWrap(view, isHtml ? "<s>" : "~~", isHtml ? "</s>" : "~~"),
      },
      {
        key: "Mod-e",
        run: (view) =>
          toggleInlineWrap(view, isHtml ? "<code>" : "`", isHtml ? "</code>" : "`"),
      },
      {
        key: "Mod-k",
        run: (view) => insertLink(view, isHtml),
      },
      {
        key: "Mod-Shift-s",
        run: (view) => {
          if (dialect === "reddit") {
            return toggleInlineWrap(view, ">!", "!<");
          }
          if (dialect === "discord") {
            return toggleInlineWrap(view, "||", "||");
          }
          if (dialect === "obsidian") {
            return toggleInlineWrap(view, "> [!info]- Spoiler\n> ", "");
          }
          if (dialect === "github") {
            return toggleInlineWrap(
              view,
              "<details>\n<summary>Spoiler</summary>\n\n",
              "\n</details>"
            );
          }
          if (dialect === "royalroad") {
            return toggleInlineWrap(view, "<p><strong>Spoiler:</strong> ", "</p>");
          }
          return toggleInlineWrap(view, "> ", "");
        },
      },
    ])
  );
}
