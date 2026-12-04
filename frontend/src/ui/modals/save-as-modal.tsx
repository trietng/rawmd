import { Dialog } from "@base-ui/react/dialog";
import { Field } from "@base-ui/react/field";
import { Select } from "@base-ui/react/select";
import { Check, ChevronDown, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { normalizePath } from "@/core/vfs/path-utils";
import type { MountConfig } from "@/core/vfs/types";
import { useDraggableDialog } from "@/ui/common/use-draggable-dialog";
import styles from "./save-as-modal.module.css";

interface SaveAsModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialFileName: string;
  mounts: MountConfig[];
  onConfirm: (mountId: string, filePath: string) => Promise<void>;
}

function getSelectionEnd(name: string): number {
  const compound = name.match(/\.(gfm|reddit|rr)\.(md|html?)$/i);
  if (compound && compound.index !== undefined) {
    return compound.index;
  }
  const dot = name.lastIndexOf(".");
  return dot > 0 ? dot : name.length;
}

export function SaveAsModal({
  open,
  onOpenChange,
  initialFileName,
  mounts,
  onConfirm,
}: SaveAsModalProps) {
  const [fileName, setFileName] = useState(initialFileName);
  const [mountId, setMountId] = useState(mounts[0]?.id ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const drag = useDraggableDialog(open);

  useEffect(() => {
    if (!open) return;
    setFileName(initialFileName);
    setMountId((prev) =>
      mounts.some((m) => m.id === prev) ? prev : (mounts[0]?.id ?? "")
    );
    setError(null);
    setBusy(false);

    const frame = requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(0, getSelectionEnd(initialFileName));
    });
    return () => cancelAnimationFrame(frame);
  }, [open, initialFileName, mounts]);

  const activeMount = mounts.find((m) => m.id === mountId) ?? mounts[0] ?? null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const trimmed = fileName.trim();
    if (!trimmed || trimmed.endsWith("/")) {
      setError("Please enter a valid file name.");
      return;
    }
    if (!activeMount) {
      setError("No mounted directory available.");
      return;
    }

    const normalized = normalizePath(trimmed);
    if (normalized === "/") {
      setError("Please enter a valid file name.");
      return;
    }

    setBusy(true);
    try {
      await onConfirm(activeMount.id, normalized);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Save failed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup} {...drag.popupProps}>
          <form onSubmit={handleSubmit}>
            <div className={styles.header} {...drag.handleProps}>
              <Dialog.Title className={styles.title}>Save File</Dialog.Title>
              <Dialog.Close className={styles.closeButton} aria-label="Close">
                <X size={16} />
              </Dialog.Close>
            </div>

            <div className={styles.body}>
              {mounts.length > 1 ? (
                <div className={styles.field}>
                  <span className={styles.label}>Directory</span>
                  <Select.Root
                    value={activeMount?.id ?? ""}
                    onValueChange={(val) => {
                      if (val) setMountId(val);
                    }}
                  >
                    <Select.Trigger className={styles.selectTrigger}>
                      <Select.Value>
                        {activeMount?.label ?? "Select directory"}
                      </Select.Value>
                      <ChevronDown size={13} />
                    </Select.Trigger>
                    <Select.Portal>
                      <Select.Positioner
                        alignItemWithTrigger={false}
                        side="bottom"
                        align="start"
                        sideOffset={8}
                        className={styles.selectPositioner}
                      >
                        <Select.Popup className={styles.selectPopup}>
                          {mounts.map((m) => (
                            <Select.Item
                              key={m.id}
                              value={m.id}
                              className={styles.selectItem}
                            >
                              <span className={styles.selectItemLeft}>
                                <Select.ItemIndicator>
                                  <Check size={12} />
                                </Select.ItemIndicator>
                                <Select.ItemText>{m.label}</Select.ItemText>
                              </span>
                            </Select.Item>
                          ))}
                        </Select.Popup>
                      </Select.Positioner>
                    </Select.Portal>
                  </Select.Root>
                </div>
              ) : (
                activeMount && (
                  <div className={styles.field}>
                    <span className={styles.label}>Directory</span>
                    <div className={styles.mountBadge}>{activeMount.label}</div>
                  </div>
                )
              )}

              <Field.Root className={styles.field}>
                <Field.Label className={styles.label}>File name</Field.Label>
                <Field.Control
                  ref={inputRef}
                  className={styles.input}
                  value={fileName}
                  onChange={(e) => setFileName(e.target.value)}
                  placeholder="chapter-01.md"
                />
                <p className={styles.hint}>
                  Include a subfolder path (e.g. <code>chapters/ch-01.md</code>) to save inside a subdirectory.
                </p>
              </Field.Root>

              {error && <div className={styles.errorBox}>{error}</div>}
            </div>

            <div className={styles.footer}>
              <Dialog.Close className={styles.secondaryButton}>
                Cancel
              </Dialog.Close>
              <button
                type="submit"
                className={styles.primaryButton}
                disabled={busy}
              >
                {busy ? "Saving…" : "Save"}
              </button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
