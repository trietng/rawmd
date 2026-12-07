import {
  lintCommonMark,
  renderCommonMarkPreview,
} from "./commonmark/commonmark-dialect";
import {
  findRelativeImageRefs,
  type DialectDiagnostic,
  type RelativeImageRef,
} from "./diagnostics";
import {
  DISCORD_MESSAGE_LIMIT,
  DISCORD_NITRO_LIMIT,
  lintDiscordMarkdown,
  renderDiscordPreview,
} from "./discord/discord-dialect";
import {
  lintGithubMarkdown,
  renderGithubPreview,
} from "./github/github-dialect";
import {
  lintObsidianMarkdown,
  renderObsidianPreview,
} from "./obsidian/obsidian-dialect";
import {
  lintPandocMarkdown,
  renderPandocPreview,
} from "./pandoc/pandoc-dialect";
import {
  lintRedditMarkdown,
  normalizeForOldReddit,
  renderRedditPreview,
} from "./reddit/reddit-dialect";
import {
  lintRoyalRoadHtml,
  renderRoyalRoadPreview,
} from "./royalroad/royalroad-dialect";
import { DIALECT_META, type DialectId } from "./types";

export interface ClipboardExportPayload {
  label: string;
  plainText: string;
  html?: string;
  relativeImages: RelativeImageRef[];
  exportWarning?: string;
}

export async function renderDialectPreview(
  dialect: DialectId,
  source: string
): Promise<string> {
  switch (dialect) {
    case "commonmark":
      return renderCommonMarkPreview(source);
    case "github":
      return renderGithubPreview(source);
    case "reddit":
      return renderRedditPreview(source);
    case "obsidian":
      return renderObsidianPreview(source);
    case "discord":
      return renderDiscordPreview(source);
    case "pandoc":
      return renderPandocPreview(source);
    case "royalroad":
      return renderRoyalRoadPreview(source);
  }
}

export function lintDialectSource(
  dialect: DialectId,
  source: string
): DialectDiagnostic[] {
  switch (dialect) {
    case "commonmark":
      return lintCommonMark(source);
    case "github":
      return lintGithubMarkdown(source);
    case "reddit":
      return lintRedditMarkdown(source);
    case "obsidian":
      return lintObsidianMarkdown(source);
    case "discord":
      return lintDiscordMarkdown(source);
    case "pandoc":
      return lintPandocMarkdown(source);
    case "royalroad":
      return lintRoyalRoadHtml(source);
  }
}

export type ExportVariant = "default" | "royalroad-rich" | "royalroad-raw" | "old-reddit";

export async function buildClipboardPayload(
  dialect: DialectId,
  source: string,
  variant: ExportVariant = "default"
): Promise<ClipboardExportPayload> {
  const isHtml = DIALECT_META[dialect].isHtml;
  const relativeImages = findRelativeImageRefs(source, isHtml);

  if (dialect === "royalroad") {
    const warning =
      relativeImages.length > 0
        ? `${relativeImages.length} relative local image path(s) detected (e.g. ${relativeImages[0].src}). Royal Road cannot load local paths — host them via HTTPS or upload inside Royal Road.`
        : undefined;

    if (variant === "royalroad-raw") {
      return {
        label: "Raw Royal Road HTML",
        plainText: source,
        relativeImages,
        exportWarning: warning,
      };
    }

    const sanitizedHtml = await renderRoyalRoadPreview(source);
    return {
      label: "Rich Royal Road HTML",
      plainText: sanitizedHtml,
      html: sanitizedHtml,
      relativeImages,
      exportWarning: warning,
    };
  }

  if (dialect === "reddit") {
    const warning =
      relativeImages.length > 0
        ? `${relativeImages.length} relative image path(s) detected. Reddit Markdown does not render external or local ![alt](url) images inline.`
        : undefined;

    if (variant === "old-reddit") {
      return {
        label: "Old-Reddit Safe Markdown",
        plainText: normalizeForOldReddit(source),
        relativeImages,
        exportWarning: warning,
      };
    }

    return {
      label: "Reddit Markdown",
      plainText: source,
      relativeImages,
      exportWarning: warning,
    };
  }

  if (dialect === "discord") {
    const warnings: string[] = [];
    if (source.length > DISCORD_NITRO_LIMIT) {
      warnings.push(
        `Exceeds Discord's 4,000-char Nitro limit (${source.length.toLocaleString()} chars).`
      );
    } else if (source.length > DISCORD_MESSAGE_LIMIT) {
      warnings.push(
        `Exceeds Discord's 2,000-char standard message limit (${source.length.toLocaleString()} chars).`
      );
    }
    if (relativeImages.length > 0) {
      warnings.push(
        `${relativeImages.length} relative image path(s) detected. Discord does not render ![alt](url) images inline.`
      );
    }
    return {
      label: "Discord Markdown",
      plainText: source,
      relativeImages,
      exportWarning: warnings.length > 0 ? warnings.join(" ") : undefined,
    };
  }

  return {
    label: DIALECT_META[dialect].label,
    plainText: source,
    relativeImages,
    exportWarning:
      dialect === "github" && relativeImages.length > 0
        ? `${relativeImages.length} relative image path(s) detected — ensure those assets are committed to your GitHub repo.`
        : undefined,
  };
}

/**
 * Copies plain text or rich HTML (`text/html` + `text/plain` ClipboardItem) to the OS clipboard.
 */
export async function copyPayloadToClipboard(
  payload: ClipboardExportPayload
): Promise<void> {
  if (
    payload.html &&
    typeof ClipboardItem !== "undefined" &&
    navigator.clipboard?.write
  ) {
    const item = new ClipboardItem({
      "text/html": new Blob([payload.html], { type: "text/html" }),
      "text/plain": new Blob([payload.plainText], { type: "text/plain" }),
    });
    await navigator.clipboard.write([item]);
    return;
  }

  await navigator.clipboard.writeText(payload.plainText);
}
