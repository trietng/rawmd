import { Dialog } from "@base-ui/react/dialog";
import { Check, Copy, Globe, Monitor, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { PlatformInfo } from "../../../bindings/rawmd/internal/app/models";
import { isDesktopRuntime } from "@/platform/runtime";
import { useDraggableDialog } from "@/ui/common/use-draggable-dialog";
import styles from "./about-modal.module.css";

interface AboutModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const FALLBACK_VERSION =
  typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.1.0";

export function AboutModal({ open, onOpenChange }: AboutModalProps) {
  const desktop = isDesktopRuntime();
  const drag = useDraggableDialog(open);
  const [platformInfo, setPlatformInfo] = useState<PlatformInfo | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open || !desktop) return;
    let cancelled = false;
    void import("../../../bindings/rawmd/internal/app/service")
      .then((svc) => svc.GetPlatformInfo())
      .then((info) => {
        if (!cancelled) setPlatformInfo(info);
      })
      .catch(() => {
        // Keep fallback metadata if desktop bridge is unavailable.
      });
    return () => {
      cancelled = true;
    };
  }, [open, desktop]);

  const version = platformInfo?.version || FALLBACK_VERSION;
  const runtimeLabel = desktop ? "Desktop · Wails v3" : "Web · Client-Side";
  const platformLabel = desktop
    ? platformInfo
      ? `${platformInfo.os} / ${platformInfo.arch}`
      : "Native WebView"
    : typeof navigator !== "undefined"
      ? navigator.platform || "Browser"
      : "Browser";

  const handleCopyInfo = async () => {
    const summary = [
      `rawmd v${version}`,
      `Runtime: ${runtimeLabel}`,
      `Platform: ${platformLabel}`,
    ].join("\n");
    try {
      await navigator.clipboard.writeText(summary);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures.
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup} {...drag.popupProps}>
          <div className={styles.header} {...drag.handleProps}>
            <Dialog.Title className={styles.title}>About rawmd</Dialog.Title>
            <Dialog.Close className={styles.closeButton} aria-label="Close">
              <X size={16} />
            </Dialog.Close>
          </div>

          <div className={styles.body}>
            <div className={styles.hero}>
              <div className={styles.logoBadge} aria-hidden="true">
                &lt;/&gt;
              </div>
              <div className={styles.heroText}>
                <div className={styles.appNameRow}>
                  <span className={styles.appName}>rawmd</span>
                  <span className={styles.versionPill}>v{version}</span>
                </div>
                <Dialog.Description className={styles.tagline}>
                  Code-editor-style Markdown &amp; HTML writing studio.
                </Dialog.Description>
              </div>
            </div>

            <div className={styles.metaCard}>
              <div className={styles.metaRow}>
                <span className={styles.metaLabel}>Version</span>
                <code className={styles.metaValue}>v{version}</code>
              </div>
              <div className={styles.metaRow}>
                <span className={styles.metaLabel}>Runtime</span>
                <span className={styles.metaRuntime}>
                  {desktop ? <Monitor size={12} /> : <Globe size={12} />}
                  <span>{runtimeLabel}</span>
                </span>
              </div>
              <div className={styles.metaRow}>
                <span className={styles.metaLabel}>Platform</span>
                <code className={styles.metaValue}>{platformLabel}</code>
              </div>
            </div>
          </div>

          <div className={styles.footer}>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => void handleCopyInfo()}
            >
              {copied ? <Check size={13} /> : <Copy size={13} />}
              <span>{copied ? "Copied" : "Copy Info"}</span>
            </button>

            <Dialog.Close className={styles.primaryButton}>Close</Dialog.Close>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
