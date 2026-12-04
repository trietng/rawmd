import { Hash, Minus, Table2 } from "lucide-react";
import type { OutlineSymbol } from "@/core/navigation/outline";
import { AppTooltip } from "@/ui/common/app-tooltip";
import styles from "./outline-panel.module.css";

interface OutlinePanelProps {
  symbols: OutlineSymbol[];
  onSelectLine: (line: number) => void;
}

export function OutlinePanel({ symbols, onSelectLine }: OutlinePanelProps) {
  return (
    <div className={styles.panel} aria-label="Document outline">
      {symbols.length === 0 ? (
        <div className={styles.empty}>
          No headings, scene breaks, or Royal Road tables detected in this document yet.
        </div>
      ) : (
        symbols.map((sym) => {
          const indent =
            sym.kind === "heading" ? Math.max(0, sym.level - 1) * 10 : 8;
          return (
            <AppTooltip
              key={sym.id}
              content={`${sym.label} (Line ${sym.line})`}
              side="right"
            >
              <button
                type="button"
                className={styles.row}
                style={{ paddingLeft: `${indent + 6}px` }}
                onClick={() => onSelectLine(sym.line)}
              >
                <span className={styles.rowLeft}>
                  {sym.kind === "table" ? (
                    <Table2 size={13} className={styles.icon} />
                  ) : sym.kind === "scene-break" ? (
                    <Minus size={13} className={styles.icon} />
                  ) : (
                    <Hash size={13} className={styles.icon} />
                  )}
                  <span className={styles.label}>{sym.label}</span>
                </span>
                <span className={styles.lineNum}>{sym.line}</span>
              </button>
            </AppTooltip>
          );
        })
      )}
    </div>
  );
}
