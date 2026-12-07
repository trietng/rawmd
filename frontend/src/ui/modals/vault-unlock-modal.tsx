import { Field } from "@base-ui/react/field";
import { LockKeyhole } from "lucide-react";
import { useEffect, useState } from "react";
import {
  AppModal,
  AppModalClose,
  AppModalDescription,
  modalClasses,
} from "@/ui/common/app-modal";
import styles from "./vault-unlock-modal.module.css";

interface VaultUnlockModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onUnlock: (passphrase: string) => Promise<void>;
  onOpenVaultSettings?: () => void;
}

export function VaultUnlockModal({
  open,
  onOpenChange,
  onUnlock,
  onOpenVaultSettings,
}: VaultUnlockModalProps) {
  const [passphrase, setPassphrase] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setError(null);
      setPassphrase("");
    }
  }, [open]);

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
    <AppModal
      open={open}
      onOpenChange={onOpenChange}
      title="Unlock Browser Credential Vault"
      icon={<LockKeyhole size={15} className={styles.titleIcon} />}
      size="sm"
      layer="top"
      onSubmit={handleSubmit}
      footerAlign="end"
      footer={
        <>
          <AppModalClose className={modalClasses.secondaryButton}>
            Later
          </AppModalClose>
          <button
            type="submit"
            className={modalClasses.primaryButton}
            disabled={busy}
          >
            {busy ? "Unlocking…" : "Unlock"}
          </button>
        </>
      }
    >
      <AppModalDescription className={modalClasses.description}>
        Your encrypted S3 / WebDAV credentials are stored locally in IndexedDB
        (Argon2id + AES-256-GCM). Enter your passphrase to unlock them for this
        session.
      </AppModalDescription>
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
      {error && <div className={modalClasses.errorBox}>{error}</div>}
      <p className={styles.forgotHint}>
        Forgot your passphrase? You can reset the vault in{" "}
        {onOpenVaultSettings ? (
          <button
            type="button"
            className={styles.forgotLink}
            onClick={() => {
              onOpenChange(false);
              onOpenVaultSettings();
            }}
          >
            Settings → Storage &amp; Export
          </button>
        ) : (
          <span>Settings → Storage &amp; Export</span>
        )}
        .
      </p>
    </AppModal>
  );
}
