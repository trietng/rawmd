export interface RawLineMatch {
  line: number;
  col: number;
  preview: string;
  matchStart: number;
  matchEnd: number;
}

export interface SearchMatcherOptions {
  regex?: boolean;
  caseSensitive?: boolean;
}

export function compileSearchRegex(
  query: string,
  options: SearchMatcherOptions = {}
): { matcher: RegExp | null; error?: string } {
  if (!query) {
    return { matcher: null };
  }
  try {
    const flags = options.caseSensitive ? "g" : "gi";
    const pattern = options.regex
      ? query
      : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return { matcher: new RegExp(pattern, flags) };
  } catch (err) {
    return {
      matcher: null,
      error: err instanceof Error ? err.message : "Invalid regular expression",
    };
  }
}

/**
 * Scans text line-by-line and returns ALL matches per line (matching vscode.dev behavior),
 * stopping once `limit` matches have been collected.
 */
export function scanTextMatches(
  content: string,
  matcher: RegExp,
  limit: number
): RawLineMatch[] {
  if (limit <= 0) return [];
  const hits: RawLineMatch[] = [];
  const lines = content.split("\n");

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    matcher.lastIndex = 0;

    let match: RegExpExecArray | null;
    while ((match = matcher.exec(lineText)) !== null) {
      if (match[0].length === 0) {
        // Avoid infinite loop on zero-length regex matches like "^" or "a*".
        matcher.lastIndex++;
        if (matcher.lastIndex > lineText.length) break;
        continue;
      }

      const idx = match.index;
      const sliceStart = Math.max(0, idx - 32);
      const sliceEnd = Math.min(lineText.length, idx + match[0].length + 56);
      const prefix = sliceStart > 0 ? "…" : "";
      const suffix = sliceEnd < lineText.length ? "…" : "";
      const preview = `${prefix}${lineText.slice(sliceStart, sliceEnd)}${suffix}`;

      hits.push({
        line: i + 1,
        col: idx + 1,
        preview,
        matchStart: prefix.length + (idx - sliceStart),
        matchEnd: prefix.length + (idx - sliceStart) + match[0].length,
      });

      if (hits.length >= limit) {
        return hits;
      }
    }
  }

  return hits;
}
