import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Dialog } from "@base-ui/react/dialog";
import { X } from "lucide-react";
import type * as React from "react";
import { useDraggableDialog } from "./use-draggable-dialog";
import styles from "./app-modal.module.css";

export type AppModalSize = "sm" | "md" | "lg" | "xl";
export type AppModalBackdrop = "default" | "light";
export type AppModalLayer = "default" | "high" | "top";

const SIZE_CLASS: Record<AppModalSize, string> = {
  sm: styles.sizeSm,
  md: styles.sizeMd,
  lg: styles.sizeLg,
  xl: styles.sizeXl,
};

const LAYER_BACKDROP_CLASS: Record<AppModalLayer, string> = {
  default: styles.layerDefaultBackdrop,
  high: styles.layerHighBackdrop,
  top: styles.layerTopBackdrop,
};

const LAYER_POPUP_CLASS: Record<AppModalLayer, string> = {
  default: styles.layerDefaultPopup,
  high: styles.layerHighPopup,
  top: styles.layerTopPopup,
};

export const modalClasses = {
  primaryButton: styles.primaryButton,
  secondaryButton: styles.secondaryButton,
  dangerButton: styles.dangerButton,
  errorBox: styles.errorBox,
  successBox: styles.successBox,
  footerGroup: styles.footerGroup,
  description: styles.description,
} as const;

export const AppModalClose = Dialog.Close;
export const AppModalDescription = Dialog.Description;
export const AppAlertModalClose = AlertDialog.Close;
export const AppAlertModalDescription = AlertDialog.Description;

export interface AppModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  icon?: React.ReactNode;
  headerExtra?: React.ReactNode;
  closeLabel?: string;
  hideCloseButton?: boolean;
  size?: AppModalSize;
  backdrop?: AppModalBackdrop;
  layer?: AppModalLayer;
  unpaddedBody?: boolean;
  popupClassName?: string;
  bodyClassName?: string;
  footer?: React.ReactNode;
  footerAlign?: "between" | "end";
  onSubmit?: React.FormEventHandler<HTMLFormElement>;
  children: React.ReactNode;
}

export function AppModal({
  open,
  onOpenChange,
  title,
  icon,
  headerExtra,
  closeLabel = "Close",
  hideCloseButton = false,
  size = "md",
  backdrop = "default",
  layer = "default",
  unpaddedBody = false,
  popupClassName,
  bodyClassName,
  footer,
  footerAlign = "between",
  onSubmit,
  children,
}: AppModalProps) {
  const drag = useDraggableDialog(open);

  const inner = (
    <>
      <div className={styles.header} {...drag.handleProps}>
        <div className={styles.titleRow}>
          {icon}
          <Dialog.Title className={styles.title}>{title}</Dialog.Title>
          {headerExtra}
        </div>
        {!hideCloseButton && (
          <Dialog.Close className={styles.closeButton} aria-label={closeLabel}>
            <X size={16} />
          </Dialog.Close>
        )}
      </div>

      {unpaddedBody ? (
        children
      ) : (
        <div className={`${styles.body} ${bodyClassName ?? ""}`}>
          {children}
        </div>
      )}

      {footer !== undefined && footer !== null && (
        <div
          className={`${styles.footer} ${
            footerAlign === "end" ? styles.footerEnd : styles.footerBetween
          }`}
        >
          {footer}
        </div>
      )}
    </>
  );

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop
          className={`${styles.backdrop} ${
            backdrop === "light" ? styles.backdropLight : ""
          } ${LAYER_BACKDROP_CLASS[layer]}`}
        />
        <Dialog.Popup
          className={`${styles.popup} ${SIZE_CLASS[size]} ${
            LAYER_POPUP_CLASS[layer]
          } ${popupClassName ?? ""}`}
          {...drag.popupProps}
        >
          {onSubmit ? (
            <form className={styles.formShell} onSubmit={onSubmit}>
              {inner}
            </form>
          ) : (
            inner
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export interface AppAlertModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: React.ReactNode;
  icon?: React.ReactNode;
  size?: AppModalSize;
  layer?: AppModalLayer;
  footer?: React.ReactNode;
  footerAlign?: "between" | "end";
  children: React.ReactNode;
}

export function AppAlertModal({
  open,
  onOpenChange,
  title,
  icon,
  size = "sm",
  layer = "high",
  footer,
  footerAlign = "end",
  children,
}: AppAlertModalProps) {
  const drag = useDraggableDialog(open);

  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop
          className={`${styles.backdrop} ${LAYER_BACKDROP_CLASS[layer]}`}
        />
        <AlertDialog.Popup
          className={`${styles.popup} ${SIZE_CLASS[size]} ${LAYER_POPUP_CLASS[layer]}`}
          {...drag.popupProps}
        >
          <div className={styles.header} {...drag.handleProps}>
            <div className={styles.titleRow}>
              {icon}
              <AlertDialog.Title className={styles.title}>
                {title}
              </AlertDialog.Title>
            </div>
          </div>

          <div className={styles.body}>{children}</div>

          {footer !== undefined && footer !== null && (
            <div
              className={`${styles.footer} ${
                footerAlign === "end" ? styles.footerEnd : styles.footerBetween
              }`}
            >
              {footer}
            </div>
          )}
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
