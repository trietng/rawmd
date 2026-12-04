import rehypeRaw from "rehype-raw";
import rehypeSanitize, { defaultSchema } from "rehype-sanitize";
import rehypeStringify from "rehype-stringify";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import { unified } from "unified";
import {
  lintHtmlTagBalance,
  maskMarkdownCode,
  offsetToLine,
  type DialectDiagnostic,
} from "@/core/dialects/diagnostics";

const commonmarkProcessor = unified()
  .use(remarkParse)
  .use(remarkRehype, { allowDangerousHtml: true })
  .use(rehypeRaw)
  .use(rehypeSanitize, defaultSchema)
  .use(rehypeStringify);

export async function renderCommonMarkPreview(source: string): Promise<string> {
  const file = await commonmarkProcessor.process(source);
  return String(file);
}

export function lintCommonMark(source: string): DialectDiagnostic[] {
  const diagnostics: DialectDiagnostic[] = [];
  const masked = maskMarkdownCode(source);

  // Collect reference link definitions: `[id]: url`
  const definedRefs = new Set<string>();
  const defRe = /^[ \t]{0,3}\[([^\]]+)\]:[ \t]+\S+/gm;
  let m: RegExpExecArray | null;
  while ((m = defRe.exec(masked)) !== null) {
    definedRefs.add(m[1].trim().toLowerCase());
  }

  // Flag broken full reference links: `[label][missing]`
  const refUsageRe = /\[[^\]]+\]\[([^\]]+)\]/g;
  while ((m = refUsageRe.exec(masked)) !== null) {
    const key = m[1].trim().toLowerCase();
    if (key && !definedRefs.has(key)) {
      diagnostics.push({
        from: m.index,
        to: m.index + m[0].length,
        line: offsetToLine(source, m.index),
        severity: "warning",
        code: "undefined-link-ref",
        message: `Reference link "[${m[1]}]" has no matching "[${m[1]}]: url" definition.`,
        source: "CommonMark",
      });
    }
  }

  diagnostics.push(...lintHtmlTagBalance(masked, "CommonMark"));
  return diagnostics;
}
