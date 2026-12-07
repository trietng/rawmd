import { Checkbox } from "@base-ui/react/checkbox";
import { Dialog } from "@base-ui/react/dialog";
import { Select } from "@base-ui/react/select";
import { Switch } from "@base-ui/react/switch";
import { Tabs } from "@base-ui/react/tabs";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  Copy,
  FilePlus2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  convertDialect,
  type ConversionResult,
} from "@/core/dialects/converter/convert-dialect";
import { AppTooltip } from "@/ui/common/app-tooltip";
import { useDraggableDialog } from "@/ui/common/use-draggable-dialog";
import {
  buildClipboardPayload,
  copyPayloadToClipboard,
  renderDialectPreview,
} from "@/core/dialects/engine";
import { sanitizePreviewHtml } from "@/core/dialects/sanitize-preview";
import {
  DIALECT_LIST,
  DIALECT_META,
  type DialectId,
} from "@/core/dialects/types";
import styles from "./converter-modal.module.css";

interface ConverterModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  source: string;
  fileName: string;
  fromDialect: DialectId;
  onSaveAsNewFile: (targetDialect: DialectId, suggestedName: string, content: string) => Promise<void>;
  onReplaceCurrent: (targetDialect: DialectId, content: string) => Promise<void>;
  onNotify: (message: string) => void;
}

function suggestConvertedFileName(fileName: string, targetDialect: DialectId): string {
  const base = fileName
    .replace(/\.(gfm|reddit|obsidian|discord|pandoc|rr)\.(md|html?)$/i, "")
    .replace(/\.(md|html?|txt)$/i, "");
  return `${base || "converted"}${DIALECT_META[targetDialect].defaultExtension}`;
}

export function ConverterModal({
  open,
  onOpenChange,
  source,
  fileName,
  fromDialect,
  onSaveAsNewFile,
  onReplaceCurrent,
  onNotify,
}: ConverterModalProps) {
  const targetOptions = useMemo(
    () => DIALECT_LIST.filter((d) => d.id !== fromDialect),
    [fromDialect]
  );

  const defaultTarget: DialectId =
    fromDialect === "royalroad" ? "commonmark" : "royalroad";

  const [targetDialect, setTargetDialect] = useState<DialectId>(defaultTarget);
  const [alertsAsTable, setAlertsAsTable] = useState(true);
  const [normalizeOldReddit, setNormalizeOldReddit] = useState(false);
  const [acknowledgedLoss, setAcknowledgedLoss] = useState(false);
  const [result, setResult] = useState<ConversionResult | null>(null);
  const [conversionError, setConversionError] = useState<string | null>(null);
  const [renderedPreviewHtml, setRenderedPreviewHtml] = useState("");
  const drag = useDraggableDialog(open);

  useEffect(() => {
    if (open) {
      const nextDefault = fromDialect === "royalroad" ? "commonmark" : "royalroad";
      setTargetDialect(nextDefault);
      setAcknowledgedLoss(false);
      setConversionError(null);
    }
  }, [open, fromDialect]);

  useEffect(() => {
    if (!open || targetDialect === fromDialect) return;
    let cancelled = false;
    setConversionError(null);

    void (async () => {
      try {
        const conv = await convertDialect(source, fromDialect, targetDialect, {
          githubAlertsAsRoyalRoadTable: alertsAsTable,
          normalizeOldRedditFences: normalizeOldReddit,
        });
        if (cancelled) return;
        setResult(conv);
        setAcknowledgedLoss(false);

        const previewRaw = await renderDialectPreview(targetDialect, conv.output);
        if (cancelled) return;
        setRenderedPreviewHtml(sanitizePreviewHtml(previewRaw));
      } catch (err) {
        if (cancelled) return;
        setResult(null);
        setRenderedPreviewHtml("");
        setConversionError(
          err instanceof Error ? err.message : "Failed to convert document."
        );
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [open, source, fromDialect, targetDialect, alertsAsTable, normalizeOldReddit]);

  const hasWarnings = (result?.warnings.length ?? 0) > 0;
  const requiresAck = Boolean(result && (result.isIrreversible || hasWarnings));
  const suggestedName = suggestConvertedFileName(fileName, targetDialect);

  const handleCopyConverted = async () => {
    if (!result) return;
    const payload = await buildClipboardPayload(
      targetDialect,
      result.output,
      targetDialect === "royalroad" ? "royalroad-rich" : "default"
    );
    await copyPayloadToClipboard(payload);
    onNotify(`Copied converted ${DIALECT_META[targetDialect].shortLabel}`);
  };

  const handleSaveCopy = async () => {
    if (!result) return;
    await onSaveAsNewFile(targetDialect, suggestedName, result.output);
    onOpenChange(false);
  };

  const handleReplace = async () => {
    if (!result) return;
    await onReplaceCurrent(targetDialect, result.output);
    onOpenChange(false);
  };

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup} {...drag.popupProps}>
          <div className={styles.header} {...drag.handleProps}>
            <div className={styles.titleRow}>
              <Dialog.Title className={styles.title}>
                Cross-Dialect Converter
              </Dialog.Title>
            </div>
            <Dialog.Close className={styles.closeButton} aria-label="Close">
              <X size={16} />
            </Dialog.Close>
          </div>

          <div className={styles.body}>
            <div className={styles.controlsRow}>
              <div className={styles.directionGroup}>
                <span className={styles.fromBadge}>
                  {DIALECT_META[fromDialect].shortLabel}
                </span>
                <ArrowRight size={14} />
                <Select.Root
                  value={targetDialect}
                  onValueChange={(val) => {
                    if (val) setTargetDialect(val as DialectId);
                  }}
                >
                  <Select.Trigger className={styles.selectTrigger}>
                    <Select.Value>
                      {DIALECT_META[targetDialect].shortLabel}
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
                        {targetOptions.map((d) => (
                          <Select.Item
                            key={d.id}
                            value={d.id}
                            className={styles.selectItem}
                          >
                            <span className={styles.selectItemLeft}>
                              <Select.ItemIndicator>
                                <Check size={12} />
                              </Select.ItemIndicator>
                              <Select.ItemText>{d.label}</Select.ItemText>
                            </span>
                          </Select.Item>
                        ))}
                      </Select.Popup>
                    </Select.Positioner>
                  </Select.Portal>
                </Select.Root>
              </div>

              {targetDialect === "royalroad" && fromDialect === "github" && (
                <label className={styles.optionToggle}>
                  <Switch.Root
                    className={styles.switchRoot}
                    checked={alertsAsTable}
                    onCheckedChange={setAlertsAsTable}
                  >
                    <Switch.Thumb className={styles.switchThumb} />
                  </Switch.Root>
                  <span>Alerts as RR callout tables</span>
                </label>
              )}

              {targetDialect === "reddit" && (
                <label className={styles.optionToggle}>
                  <Switch.Root
                    className={styles.switchRoot}
                    checked={normalizeOldReddit}
                    onCheckedChange={setNormalizeOldReddit}
                  >
                    <Switch.Thumb className={styles.switchThumb} />
                  </Switch.Root>
                  <span>Old-Reddit 4-space code blocks</span>
                </label>
              )}
            </div>

            {result && requiresAck ? (
              <div className={styles.irreversibleBanner}>
                <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: 1 }} />
                <div>
                  <strong>Potential Data Loss ({result.warnings.length} notice{result.warnings.length === 1 ? "" : "s"}):</strong>{" "}
                  Converting {DIALECT_META[fromDialect].shortLabel} →{" "}
                  {DIALECT_META[targetDialect].shortLabel} is lossy and cannot be cleanly round-tripped back. Saving as a new file ({suggestedName}) keeps your original intact.
                </div>
              </div>
            ) : (
              <div className={styles.cleanBanner}>
                <Check size={14} />
                <span>No data-loss constructs detected for this conversion.</span>
              </div>
            )}

            {result && result.warnings.length > 0 && (
              <div className={styles.warningsList}>
                {result.warnings.map((w, idx) => (
                  <div key={`${w.line}-${w.feature}-${idx}`} className={styles.warningItem}>
                    <span
                      className={
                        w.severity === "error"
                          ? styles.severityError
                          : styles.severityWarn
                      }
                    >
                      {w.severity === "error" ? "LOSS" : "WARN"}
                    </span>
                    <span className={styles.lineTag}>
                      L{w.line}
                      {w.count > 1 ? ` ×${w.count}` : ""}
                    </span>
                    <span>
                      <strong>{w.feature}:</strong> {w.message}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <Tabs.Root defaultValue="source">
              <Tabs.List className={styles.tabsList}>
                <Tabs.Tab value="source" className={styles.tabTrigger}>
                  Converted Source ({DIALECT_META[targetDialect].defaultExtension})
                </Tabs.Tab>
                <Tabs.Tab value="preview" className={styles.tabTrigger}>
                  Rendered Target Preview
                </Tabs.Tab>
              </Tabs.List>
              <Tabs.Panel value="source">
                <pre className={styles.sourcePreview}>
                  {conversionError
                    ? `Conversion error: ${conversionError}`
                    : (result?.output ?? "Converting…")}
                </pre>
              </Tabs.Panel>
              <Tabs.Panel value="preview">
                <div
                  className={styles.renderedPreview}
                  dangerouslySetInnerHTML={{ __html: renderedPreviewHtml }}
                />
              </Tabs.Panel>
            </Tabs.Root>

            {requiresAck && (
              <label className={styles.ackRow}>
                <Checkbox.Root
                  className={styles.checkboxRoot}
                  checked={acknowledgedLoss}
                  onCheckedChange={setAcknowledgedLoss}
                >
                  <Checkbox.Indicator>
                    <Check size={11} />
                  </Checkbox.Indicator>
                </Checkbox.Root>
                <span>
                  I understand this conversion may lose formatting and want to enable overwriting the current buffer.
                </span>
              </label>
            )}
          </div>

          <div className={styles.footer}>
            <AppTooltip
              side="top"
              align="start"
              content="Replaces current editor buffer (undoable with Ctrl/Cmd+Z)"
            >
              <button
                type="button"
                className={styles.dangerButton}
                disabled={requiresAck && !acknowledgedLoss}
                onClick={() => void handleReplace()}
              >
                Replace Current File
              </button>
            </AppTooltip>

            <div className={styles.footerActions}>
              <button
                type="button"
                className={styles.secondaryButton}
                onClick={() => void handleCopyConverted()}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <Copy size={13} />
                  Copy Output
                </span>
              </button>
              <button
                type="button"
                className={styles.primaryButton}
                onClick={() => void handleSaveCopy()}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                  <FilePlus2 size={13} />
                  Save as {suggestedName}
                </span>
              </button>
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
