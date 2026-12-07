import { Select } from "@base-ui/react/select";
import { Toggle } from "@base-ui/react/toggle";
import { Check, ChevronUp, Globe, Monitor } from "lucide-react";
import { DIALECT_LIST, DIALECT_META, type DialectId } from "@/core/dialects/types";
import type { DiagnosticCounts } from "@/editor/code-editor";
import type { DocumentStats, EditorSettings } from "@/editor/types";
import { getRuntimeKind } from "@/platform/runtime";
import { AppTooltip } from "@/ui/common/app-tooltip";
import styles from "./status-bar.module.css";

interface StatusBarProps {
  hasDocument?: boolean;
  dialect: DialectId;
  isDialectOverridden: boolean;
  stats: DocumentStats;
  diagnostics: DiagnosticCounts;
  settings: EditorSettings;
  statusMessage?: string | null;
  onSelectDialect: (dialect: DialectId) => void;
  onToggleSetting: (key: "wordWrap" | "lineNumbers") => void;
}

export function StatusBar({
  hasDocument = true,
  dialect,
  isDialectOverridden,
  stats,
  diagnostics,
  settings,
  statusMessage,
  onSelectDialect,
  onToggleSetting,
}: StatusBarProps) {
  const runtime = getRuntimeKind();
  const dialectMeta = DIALECT_META[dialect];
  const redditOverComment = dialect === "reddit" && stats.chars > 10_000;
  const redditOverPost = dialect === "reddit" && stats.chars > 40_000;
  const discordOverStandard = dialect === "discord" && stats.chars > 2_000;
  const discordOverNitro = dialect === "discord" && stats.chars > 4_000;

  const charClass =
    redditOverPost || discordOverNitro
      ? styles.dangerText
      : redditOverComment || discordOverStandard
        ? styles.warningText
        : undefined;

  return (
    <footer className={styles.statusBar}>
      <div className={styles.group}>
        <AppTooltip
          side="top"
          align="start"
          content={
            runtime === "desktop"
              ? "Running inside Wails v3 desktop WebView"
              : "Running as client-side Cloudflare Pages web app"
          }
        >
          <span className={styles.runtimeBadge}>
            {runtime === "desktop" ? (
              <Monitor className={styles.runtimeIcon} />
            ) : (
              <Globe className={styles.runtimeIcon} />
            )}
            <span>{runtime === "desktop" ? "Desktop · Wails v3" : "Web · Client-Side"}</span>
          </span>
        </AppTooltip>

        {hasDocument && (
          <>
            <span className={styles.separator}>|</span>

            <div className={styles.dialectWrapper}>
              <Select.Root
                value={dialect}
                onValueChange={(next) => {
                  if (next) onSelectDialect(next as DialectId);
                }}
              >
                <AppTooltip side="top" content={dialectMeta.description}>
                  <Select.Trigger
                    aria-label="Active dialect"
                    className={styles.selectTrigger}
                  >
                    <Select.Value>{dialectMeta.shortLabel}</Select.Value>
                    <Select.Icon className={styles.selectIcon}>
                      <ChevronUp size={12} />
                    </Select.Icon>
                  </Select.Trigger>
                </AppTooltip>

                <Select.Portal>
                  <Select.Positioner
                    alignItemWithTrigger={false}
                    side="top"
                    align="start"
                    sideOffset={8}
                    className={styles.selectPositioner}
                  >
                    <Select.Popup className={styles.selectPopup}>
                      {DIALECT_LIST.map((d) => (
                        <Select.Item key={d.id} value={d.id} className={styles.selectItem}>
                          <span className={styles.selectItemLeft}>
                            <span className={styles.selectIndicator}>
                              <Select.ItemIndicator>
                                <Check size={12} />
                              </Select.ItemIndicator>
                            </span>
                            <Select.ItemText>{d.shortLabel}</Select.ItemText>
                          </span>
                          <span className={styles.selectExt}>{d.defaultExtension}</span>
                        </Select.Item>
                      ))}
                    </Select.Popup>
                  </Select.Positioner>
                </Select.Portal>
              </Select.Root>

              {isDialectOverridden && <span className={styles.manualTag}>(manual)</span>}
            </div>

            {(diagnostics.errors > 0 || diagnostics.warnings > 0) && (
              <>
                <span className={styles.separator}>|</span>
                <AppTooltip
                  side="top"
                  content="Real-time dialect diagnostics (hover squiggles in editor for details)"
                >
                  <span className={styles.diagGroup}>
                    {diagnostics.errors > 0 && (
                      <span className={styles.dangerText}>
                        {diagnostics.errors} err
                      </span>
                    )}
                    {diagnostics.warnings > 0 && (
                      <span className={styles.warningText}>
                        {diagnostics.warnings} warn
                      </span>
                    )}
                  </span>
                </AppTooltip>
              </>
            )}
          </>
        )}

        {statusMessage && (
          <>
            <span className={styles.separator}>|</span>
            <AppTooltip side="top" content={statusMessage}>
              <span key={statusMessage} className={styles.statusMessage}>
                {statusMessage}
              </span>
            </AppTooltip>
          </>
        )}
      </div>

      <div className={styles.metricsGroup}>
        {hasDocument && (
          <>
            <span>
              Ln {stats.cursorLine}, Col {stats.cursorCol}
            </span>

            {stats.selectionChars > 0 && (
              <span className={styles.selectionStat}>
                Sel: {stats.selectionWords}w / {stats.selectionChars}c
              </span>
            )}

            <span>{stats.words.toLocaleString()} words</span>

            <AppTooltip
              side="top"
              content={
                dialect === "reddit"
                  ? "Reddit limits: 10,000 chars (comment) / 40,000 chars (post)"
                  : dialect === "discord"
                    ? "Discord limits: 2,000 chars (standard) / 4,000 chars (Nitro)"
                    : "Total characters"
              }
            >
              <span className={charClass}>
                {stats.chars.toLocaleString()}
                {dialect === "reddit"
                  ? " / 40k chars"
                  : dialect === "discord"
                    ? " / 2k chars"
                    : " chars"}
              </span>
            </AppTooltip>

            <span>~{stats.readingTimeMinutes} min</span>
          </>
        )}

        <AppTooltip side="top" content="Toggle soft word wrap">
          <Toggle
            pressed={settings.wordWrap}
            onPressedChange={() => onToggleSetting("wordWrap")}
            className={styles.toggleButton}
          >
            Wrap
          </Toggle>
        </AppTooltip>

        <AppTooltip side="top" align="end" content="Toggle line numbers">
          <Toggle
            pressed={settings.lineNumbers}
            onPressedChange={() => onToggleSetting("lineNumbers")}
            className={styles.toggleButton}
          >
            Lines
          </Toggle>
        </AppTooltip>
      </div>
    </footer>
  );
}
