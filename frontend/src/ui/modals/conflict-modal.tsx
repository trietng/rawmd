import { Dialog } from "@base-ui/react/dialog";
import { MergeView } from "@codemirror/merge";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { AlertTriangle, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { createWriterTheme } from "@/editor/themes/writer-themes";
import type { EditorThemeId } from "@/editor/types";
import { useDraggableDialog } from "@/ui/common/use-draggable-dialog";
import styles from "./conflict-modal.module.css";

export interface ConflictState {
  tabId: string;
  mountId: string;
  filePath: string;
  fileName: string;
  localContent: string;
  remoteContent: string;
  remoteVersion?: string;
}

interface ConflictModalProps {
  conflict: ConflictState | null;
  theme: EditorThemeId;
  onClose: () => void;
  onKeepLocal: (conflict: ConflictState) => Promise<void>;
  onTakeRemote: (conflict: ConflictState) => Promise<void>;
  onSaveLocalAsCopy: (conflict: ConflictState) => Promise<void>;
}

export function ConflictModal({
  conflict,
  theme,
  onClose,
  onKeepLocal,
  onTakeRemote,
  onSaveLocalAsCopy,
}: ConflictModalProps) {
  const drag = useDraggableDialog(conflict !== null);
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = hostRef.current;
    if (!conflict || !container) {
      return;
    }

    container.innerHTML = "";
    const sharedExts = [
      EditorView.editable.of(false),
      EditorState.readOnly.of(true),
      EditorView.lineWrapping,
      createWriterTheme(theme),
    ];

    const mergeView = new MergeView({
      a: {
        doc: conflict.localContent,
        extensions: sharedExts,
      },
      b: {
        doc: conflict.remoteContent,
        extensions: sharedExts,
      },
      parent: container,
    });

    return () => {
      mergeView.destroy();
    };
  }, [conflict, theme]);

  return (
    <Dialog.Root
      open={conflict !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup} {...drag.popupProps}>
          <div className={styles.header} {...drag.handleProps}>
            <div className={styles.titleGroup}>
              <AlertTriangle size={16} className={styles.warnIcon} />
              <Dialog.Title className={styles.title}>
                Save Conflict: {conflict?.fileName}
              </Dialog.Title>
            </div>
            <Dialog.Close className={styles.closeButton} aria-label="Close">
              <X size={16} />
            </Dialog.Close>
          </div>

          <Dialog.Description className={styles.description}>
            The remote copy of <strong>{conflict?.filePath}</strong> changed since you opened it (ETag / version mismatch). Compare your local edits against the latest remote version before choosing how to resolve.
          </Dialog.Description>

          <div className={styles.columnHeaders}>
            <div className={styles.columnHeader}>Your Local Unsaved Edits</div>
            <div className={styles.columnHeader}>Latest Remote Version</div>
          </div>

          <div ref={hostRef} className={styles.mergeHost} />

          {conflict && (
            <div className={styles.footer}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={onClose}
              >
                Cancel
              </button>

              <div className={styles.actionGroup}>
                <button
                  type="button"
                  className={styles.secondaryButton}
                  onClick={() => void onTakeRemote(conflict)}
                >
                  Take Remote (Discard Local)
                </button>
                <button
                  type="button"
                  className={styles.primaryButton}
                  onClick={() => void onSaveLocalAsCopy(conflict)}
                >
                  Save Local as Copy
                </button>
                <button
                  type="button"
                  className={styles.dangerButton}
                  onClick={() => void onKeepLocal(conflict)}
                >
                  Keep Local (Overwrite Remote)
                </button>
              </div>
            </div>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
