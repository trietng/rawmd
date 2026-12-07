export type DialectId =
  | "commonmark"
  | "github"
  | "reddit"
  | "obsidian"
  | "discord"
  | "pandoc"
  | "royalroad";

export interface DialectMeta {
  id: DialectId;
  label: string;
  shortLabel: string;
  defaultExtension: string;
  isHtml: boolean;
  description: string;
}

export const DIALECT_META: Record<DialectId, DialectMeta> = {
  commonmark: {
    id: "commonmark",
    label: "CommonMark",
    shortLabel: "CommonMark",
    defaultExtension: ".md",
    isHtml: false,
    description: "Standard portable Markdown baseline (default for .md files)",
  },
  github: {
    id: "github",
    label: "GitHub Flavored Markdown",
    shortLabel: "GitHub MD",
    defaultExtension: ".gfm.md",
    isHtml: false,
    description: "GFM tables, task lists, footnotes, alerts, and safe inline HTML",
  },
  reddit: {
    id: "reddit",
    label: "Reddit Markdown",
    shortLabel: "Reddit MD",
    defaultExtension: ".reddit.md",
    isHtml: false,
    description: "Reddit Snoomark with spoilers, superscripts, and character limits",
  },
  obsidian: {
    id: "obsidian",
    label: "Obsidian Markdown",
    shortLabel: "Obsidian",
    defaultExtension: ".obsidian.md",
    isHtml: false,
    description:
      "Obsidian Flavored Markdown with [[wikilinks]], ![[embeds]], ==highlights==, callouts, and math",
  },
  discord: {
    id: "discord",
    label: "Discord Markdown",
    shortLabel: "Discord",
    defaultExtension: ".discord.md",
    isHtml: false,
    description:
      "Discord message Markdown with ||spoilers||, __underline__, -# subtext, and 2k/4k limits",
  },
  pandoc: {
    id: "pandoc",
    label: "Pandoc Markdown",
    shortLabel: "Pandoc",
    defaultExtension: ".pandoc.md",
    isHtml: false,
    description:
      "Academic Pandoc Markdown with ^sup^, ~sub~, $math$, definition lists, footnotes, and [@citations]",
  },
  royalroad: {
    id: "royalroad",
    label: "Royal Road HTML",
    shortLabel: "Royal Road HTML",
    defaultExtension: ".html",
    isHtml: true,
    description: "Royal Road chapter HTML subset with LitRPG table ergonomics (default for all .html files)",
  },
};

export const DIALECT_LIST: DialectMeta[] = [
  DIALECT_META.commonmark,
  DIALECT_META.github,
  DIALECT_META.reddit,
  DIALECT_META.obsidian,
  DIALECT_META.discord,
  DIALECT_META.pandoc,
  DIALECT_META.royalroad,
];

const DIALECT_HINT_RE =
  /<!--\s*rawmd:dialect\s*=\s*(commonmark|github|reddit|obsidian|discord|pandoc|royalroad)\s*-->/i;

/**
 * Infers the dialect from a filename or path:
 * - .gfm.md -> github
 * - .reddit.md -> reddit
 * - .obsidian.md -> obsidian
 * - .discord.md -> discord
 * - .pandoc.md -> pandoc
 * - .md -> commonmark
 * - .html / .htm (including .rr.html) -> royalroad
 */
export function inferDialectFromPath(filePath: string): DialectId {
  const lower = filePath.trim().toLowerCase();
  if (lower.endsWith(".html") || lower.endsWith(".htm")) {
    return "royalroad";
  }
  if (lower.endsWith(".gfm.md")) {
    return "github";
  }
  if (lower.endsWith(".reddit.md")) {
    return "reddit";
  }
  if (lower.endsWith(".obsidian.md")) {
    return "obsidian";
  }
  if (lower.endsWith(".discord.md")) {
    return "discord";
  }
  if (lower.endsWith(".pandoc.md")) {
    return "pandoc";
  }
  return "commonmark";
}

/**
 * Checks the top of a document for an explicit inline dialect comment hint.
 */
export function detectDialectHint(content: string): DialectId | null {
  const head = content.slice(0, 1024);
  const match = head.match(DIALECT_HINT_RE);
  if (!match) {
    return null;
  }
  return match[1].toLowerCase() as DialectId;
}

/**
 * Resolves the effective dialect using precedence:
 * manual override > inline comment hint > file extension inference.
 */
export function resolveDialect(
  filePath: string,
  content: string,
  manualOverride?: DialectId | null
): DialectId {
  if (manualOverride) {
    return manualOverride;
  }
  const hint = detectDialectHint(content);
  if (hint) {
    return hint;
  }
  return inferDialectFromPath(filePath);
}
