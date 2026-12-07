import type { DialectId } from "@/core/dialects/types";

export type ConversionWarningSeverity = "error" | "warning";

export interface ConversionWarning {
  severity: ConversionWarningSeverity;
  line: number;
  feature: string;
  message: string;
  count: number;
}

export interface ConversionOptions {
  /** Convert GitHub Alerts (> [!NOTE]) into styled Royal Road tables instead of plain blockquotes. */
  githubAlertsAsRoyalRoadTable?: boolean;
  /** Convert triple-backtick code fences to 4-space indentation when targeting Reddit. */
  normalizeOldRedditFences?: boolean;
}

export interface ConversionResult {
  from: DialectId;
  to: DialectId;
  output: string;
  warnings: ConversionWarning[];
  isIrreversible: boolean;
}

/**
 * Deduplicates conversion warnings by `(line, feature, message)`, incrementing `count`
 * when the same issue occurs multiple times on the same line, and sorts by line number.
 */
export class WarningCollector {
  private readonly entries = new Map<string, ConversionWarning>();

  add(warning: Omit<ConversionWarning, "count">): void {
    const key = `${warning.line}::${warning.feature}::${warning.message}`;
    const existing = this.entries.get(key);
    if (existing) {
      existing.count++;
    } else {
      this.entries.set(key, { ...warning, count: 1 });
    }
  }

  hasAny(): boolean {
    return this.entries.size > 0;
  }

  toSortedArray(): ConversionWarning[] {
    return Array.from(this.entries.values()).sort((a, b) => a.line - b.line);
  }
}
