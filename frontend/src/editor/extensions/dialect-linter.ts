import { lintGutter, linter, type Diagnostic } from "@codemirror/lint";
import type { Extension } from "@codemirror/state";
import { lintDialectSource } from "@/core/dialects/engine";
import type { DialectId } from "@/core/dialects/types";

/**
 * Connects CodeMirror's `@codemirror/lint` squiggles & gutter markers to the active dialect linter.
 */
export function createDialectLinterExtension(
  dialect: DialectId,
  onDiagnosticsChange?: (counts: { errors: number; warnings: number; info: number }) => void
): Extension {
  return [
    lintGutter(),
    linter(
      async (view) => {
        const text = view.state.doc.toString();
        const raw = await lintDialectSource(dialect, text);

        let errors = 0;
        let warnings = 0;
        let info = 0;

        const cmDiagnostics: Diagnostic[] = raw.map((d) => {
          if (d.severity === "error") errors++;
          else if (d.severity === "warning") warnings++;
          else info++;

          const from = Math.max(0, Math.min(d.from, view.state.doc.length));
          const to = Math.max(from, Math.min(d.to, view.state.doc.length));

          return {
            from,
            to,
            severity: d.severity,
            message: d.message,
            source: d.source,
          };
        });

        onDiagnosticsChange?.({ errors, warnings, info });
        return cmDiagnostics;
      },
      { delay: 250 }
    ),
  ];
}
