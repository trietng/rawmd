import { Dialog } from "@base-ui/react/dialog";
import { Field } from "@base-ui/react/field";
import { LockKeyhole } from "lucide-react";
import { useState } from "react";
import { useDraggableDialog } from "@/ui/common/use-draggable-dialog";
import styles from "./vault-unlock-modal.module.css";

interface VaultUnlockModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUnlock: (passphrase: string) => Promise<void>;
}

export function VaultUnlockModal({
  open,
  onOpenChange,
  onUnlock,
}: VaultUnlockModalProps) {
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const drag = useDraggableDialog(open);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!passphrase) {
      setError("Enter your vault passphrase.");
      return;
    }
    setBusy(true);
    try {
      await onUnlock(passphrase);
      setPassphrase("");
      onOpenChange(false);
    } catch {
      setError("Incorrect passphrase or unreadable encrypted vault entry.");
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
              <LockKeyhole size={16} />
              <Dialog.Title className={styles.title}>
                Unlock Browser Credential Vault
              </Dialog.Title>
            </div>
            <Dialog.Description className={styles.desc}>
              Your encrypted S3 / WebDAV credentials are stored locally in IndexedDB (Argon2id + AES-256-GCM). Enter your passphrase to unlock them for this session.
            </Dialog.Description>
            <Field.Root className={styles.field}>
              <Field.Control
                type="password"
                className={styles.input}
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="Vault passphrase"
                autoFocus
              />
            </Field.Root>
            {error && <div className={styles.errorBox}>{error}</div>}
            <div className={styles.footer}>
              <Dialog.Close className={styles.secondaryButton}>Later</Dialog.Close>
              <button
                type="submit"
                className={styles.primaryButton}
                disabled={busy}
              >
                {busy ? "Unlocking…" : "Unlock"}
              </button>
            </div>
          </form>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
