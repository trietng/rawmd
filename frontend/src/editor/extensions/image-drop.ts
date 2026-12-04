import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { DialectId } from "@/core/dialects/types";

export interface ImageInsertHandler {
  (file: File, view: EditorView): Promise<void> | void;
}

/**
 * Formats a relative image reference for the active dialect.
 */
export function formatImageMarkup(
  dialect: DialectId,
  relativePath: string,
  altText: string
): string {
  const safeAlt = altText.replace(/["\[\]]/g, "").trim() || "image";
  if (dialect === "royalroad") {
    return `<img src="${relativePath}" alt="${safeAlt}" />`;
  }
  return `![${safeAlt}](${relativePath})`;
}

/**
 * Computes a relative path from a document's directory to an asset inside the same mount.
 */
export function computeRelativeAssetPath(
  documentDir: string,
  assetFullPath: string
): string {
  const fromParts = documentDir.split("/").filter(Boolean);
  const toParts = assetFullPath.split("/").filter(Boolean);

  let common = 0;
  while (
    common < fromParts.length &&
    common < toParts.length &&
    fromParts[common] === toParts[common]
  ) {
    common++;
  }

  const up = fromParts.length - common;
  const down = toParts.slice(common);

  if (up === 0) {
    return `./${down.join("/")}`;
  }
  return `${"../".repeat(up)}${down.join("/")}`;
}

/**
 * Intercepts image paste and drag-and-drop events inside CodeMirror
 * so writers can drop screenshots/maps directly into their mounted `./assets/` folder.
 */
export function imageDropExtension(
  onImageFile: ImageInsertHandler | undefined
): Extension {
  if (!onImageFile) {
    return [];
  }

  return EditorView.domEventHandlers({
    paste(event, view) {
      const items = event.clipboardData?.items;
      if (!items) {
        return false;
      }
      const imageFiles: File[] = [];
      for (const item of Array.from(items)) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const file = item.getAsFile();
          if (file) {
            imageFiles.push(file);
          }
        }
      }
      if (imageFiles.length === 0) {
        return false;
      }
      event.preventDefault();
      for (const file of imageFiles) {
        void onImageFile(file, view);
      }
      return true;
    },
    drop(event, view) {
      const files = event.dataTransfer?.files;
      if (!files || files.length === 0) {
        return false;
      }
      const imageFiles = Array.from(files).filter((f) =>
        f.type.startsWith("image/")
      );
      if (imageFiles.length === 0) {
        return false;
      }
      event.preventDefault();
      const coords = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (coords !== null) {
        view.dispatch({ selection: { anchor: coords } });
      }
      for (const file of imageFiles) {
        void onImageFile(file, view);
      }
      return true;
    },
  });
}
