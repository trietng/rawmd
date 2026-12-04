import { autoCloseTags } from "@codemirror/lang-html";
import { syntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, Prec, type Extension, type Transaction } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

/**
 * Standard HTML void elements that must not receive closing tags.
 */
export const HTML_VOID_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr",
]);

const VALID_TAG_NAME_RE = /^[a-zA-Z0-9:-]*$/;

/**
 * Delegates HTML tag auto-closing (`>` and `/`) to `@codemirror/lang-html`'s built-in
 * `autoCloseTags` extension, and adds `<tag>|</tag>` indented newline expansion on Enter.
 */
export function htmlAutoCloseExtension(): Extension {
  const enterBetweenTags = Prec.high(
    keymap.of([
      {
        key: "Enter",
        run(view) {
          const { state } = view;
          if (state.selection.ranges.length !== 1 || !state.selection.main.empty) {
            return false;
          }
          const pos = state.selection.main.head;
          const line = state.doc.lineAt(pos);
          const before = line.text.slice(0, pos - line.from);
          const after = line.text.slice(pos - line.from);

          const openMatch = before.match(/<([a-zA-Z][a-zA-Z0-9:-]*)(?:\s+[^<>]*)?>$/);
          const closeMatch = after.match(/^<\/([a-zA-Z][a-zA-Z0-9:-]*)>/);

          if (!openMatch || !closeMatch) {
            return false;
          }
          if (openMatch[1].toLowerCase() !== closeMatch[1].toLowerCase()) {
            return false;
          }

          const baseIndent = line.text.match(/^\s*/)?.[0] ?? "";
          const innerIndent = `${baseIndent}  `;
          const insert = `\n${innerIndent}\n${baseIndent}`;
          view.dispatch({
            changes: { from: pos, to: pos, insert },
            selection: EditorSelection.cursor(pos + 1 + innerIndent.length),
            userEvent: "input.enter",
          });
          return true;
        },
      },
    ])
  );

  return [autoCloseTags, enterBetweenTags];
}

function findTagNameNode(state: EditorState, from: number, to: number): SyntaxNode | null {
  const tree = syntaxTree(state);
  const candidates = [
    tree.resolveInner(from, -1),
    tree.resolveInner(from, 1),
    tree.resolveInner(to, -1),
  ];

  for (const node of candidates) {
    let cur: SyntaxNode | null = node;
    while (cur) {
      if (cur.name === "TagName") {
        if (from >= cur.from && to <= cur.to) {
          return cur;
        }
        break;
      }
      cur = cur.parent;
    }
  }
  return null;
}

function findPeerTagName(tagNameNode: SyntaxNode): SyntaxNode | null {
  const tagNode = tagNameNode.parent;
  if (!tagNode || (tagNode.name !== "OpenTag" && tagNode.name !== "CloseTag")) {
    return null;
  }

  const elementNode = tagNode.parent;
  if (!elementNode || elementNode.name !== "Element") {
    return null;
  }

  const targetTagType = tagNode.name === "OpenTag" ? "CloseTag" : "OpenTag";
  let child = elementNode.firstChild;
  while (child) {
    if (child.name === targetTagType) {
      const peerTagName = child.getChild("TagName");
      return peerTagName ?? null;
    }
    child = child.nextSibling;
  }
  return null;
}

/**
 * Mirrors edits to an opening HTML tag name onto its paired closing tag name
 * (and vice versa) inside the same atomic CodeMirror transaction.
 */
export function linkedTagRenameExtension(): Extension {
  return EditorState.transactionFilter.of((tr: Transaction) => {
    if (!tr.docChanged) {
      return tr;
    }
    // Only mirror direct user typing/deletion, never undo/redo or programmatic updates.
    if (!tr.isUserEvent("input") && !tr.isUserEvent("delete")) {
      return tr;
    }

    const edits: Array<{ from: number; to: number; insert: string }> = [];
    tr.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
      edits.push({ from: fromA, to: toA, insert: inserted.toString() });
    });

    if (edits.length !== 1) {
      return tr;
    }

    const edit = edits[0];
    // Inserting whitespace (e.g. `<div |>` to add an attribute) or delimiters is not a tag rename.
    if (!VALID_TAG_NAME_RE.test(edit.insert)) {
      return tr;
    }

    const tagNameNode = findTagNameNode(tr.startState, edit.from, edit.to);
    if (!tagNameNode) {
      return tr;
    }

    const peerTagName = findPeerTagName(tagNameNode);
    if (!peerTagName) {
      return tr;
    }

    const originalName = tr.startState.doc.sliceString(tagNameNode.from, tagNameNode.to);
    const peerOriginalName = tr.startState.doc.sliceString(peerTagName.from, peerTagName.to);
    if (originalName.toLowerCase() !== peerOriginalName.toLowerCase()) {
      return tr;
    }

    const relFrom = edit.from - tagNameNode.from;
    const relTo = edit.to - tagNameNode.from;
    const nextName =
      originalName.slice(0, relFrom) + edit.insert + originalName.slice(relTo);

    if (nextName === originalName) {
      return tr;
    }

    // Map the peer's original range through the primary edit so the combined transaction stays valid.
    const mappedPeerFrom = tr.changes.mapPos(peerTagName.from, 1);
    const mappedPeerTo = tr.changes.mapPos(peerTagName.to, -1);

    return [
      tr,
      {
        changes: { from: mappedPeerFrom, to: mappedPeerTo, insert: nextName },
        sequential: true,
      },
    ];
  });
}
