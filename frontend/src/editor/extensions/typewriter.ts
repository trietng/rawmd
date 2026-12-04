import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

/**
 * Keeps the active cursor vertically centered while typing/navigating.
 */
export function typewriterScrollExtension(enabled: boolean): Extension {
  if (!enabled) {
    return [];
  }

  return [
    EditorView.theme({
      ".cm-content": {
        paddingTop: "42vh",
        paddingBottom: "48vh",
      },
    }),
    EditorView.updateListener.of((update) => {
      if (!update.selectionSet && !update.docChanged) {
        return;
      }
      const head = update.state.selection.main.head;
      update.view.dispatch({
        effects: EditorView.scrollIntoView(head, { y: "center" }),
      });
    }),
  ];
}
