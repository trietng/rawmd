import type { Element, ElementContent, Root as HastRoot } from "hast";
import type { Code, ListItem, Root as MdastRoot } from "mdast";
import rehypeParse from "rehype-parse";
import rehypeRaw from "rehype-raw";
import rehypeRemark from "rehype-remark";
import rehypeStringify from "rehype-stringify";
import remarkGfm from "remark-gfm";
import remarkParse from "remark-parse";
import remarkRehype from "remark-rehype";
import remarkStringify from "remark-stringify";
import { unified } from "unified";
import { visit } from "unist-util-visit";
import {
  maskMarkdownCode,
  offsetToLine,
  scanHtmlTags,
} from "@/core/dialects/diagnostics";
import { normalizeForOldReddit } from "@/core/dialects/reddit/reddit-dialect";
import {
  renderRoyalRoadPreview,
  ROYAL_ROAD_ALLOWED_TAGS,
} from "@/core/dialects/royalroad/royalroad-dialect";
import type { DialectId } from "@/core/dialects/types";

export type ConversionWarningSeverity = "error" | "warning";

export interface ConversionWarning {
  severity: ConversionWarningSeverity;
  line: number;
  feature: string;
  message: string;
  count: number;
}

class WarningCollector {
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

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const ALERT_BLOCK_RE = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:\n|$)/i;

/**
 * Bidirectional AST converter across CommonMark, GitHub MD, Reddit MD, and Royal Road HTML
 * with line-numbered data-loss analysis.
 */
export async function convertDialect(
  source: string,
  from: DialectId,
  to: DialectId,
  options: ConversionOptions = {}
): Promise<ConversionResult> {
  if (from === to) {
    return {
      from,
      to,
      output: source,
      warnings: [],
      isIrreversible: false,
    };
  }

  if (to === "royalroad") {
    return convertMarkdownToRoyalRoad(source, from, options);
  }

  if (from === "royalroad") {
    return convertRoyalRoadToMarkdown(source, to, options);
  }

  return convertMarkdownToMarkdown(source, from, to, options);
}

async function convertMarkdownToRoyalRoad(
  source: string,
  from: DialectId,
  options: ConversionOptions
): Promise<ConversionResult> {
  const warnings = new WarningCollector();
  const alertsAsTable = options.githubAlertsAsRoyalRoadTable ?? true;

  let working = source;

  // 1. Detect & strip YAML frontmatter.
  const fmMatch = working.match(FRONTMATTER_RE);
  if (fmMatch) {
    warnings.add({
      severity: "error",
      line: 1,
      feature: "YAML Frontmatter",
      message: "YAML frontmatter is stripped when converting to Royal Road HTML.",
    });
    working = working.slice(fmMatch[0].length);
  }

  // 2. Scan raw HTML tags outside Royal Road's allowlist (opening/self-closing only).
  const masked = maskMarkdownCode(working);
  for (const tag of scanHtmlTags(masked)) {
    if (tag.kind === "close") continue;
    if (!ROYAL_ROAD_ALLOWED_TAGS.has(tag.tagName)) {
      warnings.add({
        severity: "error",
        line: tag.line,
        feature: `HTML <${tag.tagName}>`,
        message: `Tag <${tag.tagName}> is not allowed on Royal Road and will be stripped.`,
      });
    }
  }

  // 3. Detect & preprocess Reddit-specific syntax when coming from Reddit.
  if (from === "reddit") {
    const spoilerRe = />!([^!\n]+?)!</g;
    let m: RegExpExecArray | null;
    while ((m = spoilerRe.exec(masked)) !== null) {
      warnings.add({
        severity: "error",
        line: offsetToLine(working, m.index),
        feature: "Reddit Spoiler",
        message:
          "Reddit inline spoiler (>!...!<) has no native Royal Road HTML equivalent; converted to plain visible text.",
      });
    }
    working = working.replace(/>!([^!\n]+?)!</g, "$1");

    // Convert Reddit superscripts to valid Royal Road <sup> tags.
    working = working.replace(/\^\(([^)\n]+)\)/g, "<sup>$1</sup>");
    working = working.replace(/(^|[\s(])\^([^\s^()]+)/g, "$1<sup>$2</sup>");

    // Convert r/sub and u/user to explicit links with warning.
    const handleRe = /(^|[\s(])\/?([ru]\/[A-Za-z0-9_-]{2,21})/g;
    if (handleRe.test(masked)) {
      warnings.add({
        severity: "warning",
        line: 1,
        feature: "Reddit Auto-Links",
        message: "r/subreddit and u/username mentions expanded into explicit https://www.reddit.com links.",
      });
      working = working.replace(
        handleRe,
        "$1[$2](https://www.reddit.com/$2)"
      );
    }
  }

  // 4. Parse Markdown AST and collect structural data-loss warnings + transform footnotes/tasks.
  const mdParser = unified().use(remarkParse);
  if (from === "github" || from === "reddit") {
    mdParser.use(remarkGfm);
  }
  const mdTree = mdParser.parse(working) as MdastRoot;

  const footnoteDefs = new Map<string, string>();
  visit(mdTree, (node) => {
    const line = node.position?.start.line ?? 1;
    if (node.type === "code") {
      const codeNode = node as Code;
      if (codeNode.lang) {
        warnings.add({
          severity: "error",
          line,
          feature: "Code Syntax Highlighting",
          message: `Fenced code language "${codeNode.lang}" is stripped on Royal Road (renders as plain <pre><code>).`,
        });
      }
    } else if (node.type === "listItem") {
      const li = node as ListItem;
      if (li.checked !== null && li.checked !== undefined) {
        warnings.add({
          severity: "warning",
          line,
          feature: "Task List",
          message: "Task list checkbox converted to Unicode ☑ / ☐ symbol.",
        });
        const prefix = li.checked ? "☑ " : "☐ ";
        const firstChild = li.children[0];
        if (firstChild && firstChild.type === "paragraph") {
          firstChild.children.unshift({ type: "text", value: prefix });
        }
        li.checked = null;
      }
    } else if (node.type === "table") {
      warnings.add({
        severity: "warning",
        line,
        feature: "Markdown Table",
        message: "Table styled with Royal Road-safe responsive inline table CSS.",
      });
    } else if (node.type === "footnoteReference") {
      const id = (node as unknown as { identifier: string }).identifier;
      warnings.add({
        severity: "warning",
        line,
        feature: "GFM Footnote",
        message: `Footnote [^${id}] flattened to superscript marker + endnote list.`,
      });
    } else if (node.type === "footnoteDefinition") {
      const fn = node as unknown as {
        identifier: string;
        children: Array<{ children?: Array<{ value?: string }> }>;
      };
      const text = fn.children
        .map((c) => (c.children ?? []).map((n) => n.value ?? "").join(""))
        .join(" ")
        .trim();
      footnoteDefs.set(fn.identifier, text);
    }
  });

  // 5. Convert mdast -> hast -> apply RR styling for alerts/tables -> sanitize with RR allowlist.
  const toHast = unified()
    .use(remarkRehype, { allowDangerousHtml: true })
    .use(rehypeRaw);

  const hastTree = (await toHast.run(mdTree)) as HastRoot;

  visit(hastTree, "element", (node: Element) => {
    // Transform GitHub alerts inside blockquotes.
    if (node.tagName === "blockquote") {
      const firstP = node.children.find(
        (c): c is Element => c.type === "element" && c.tagName === "p"
      );
      const firstText = firstP?.children[0];
      if (firstP && firstText && firstText.type === "text") {
        const m = firstText.value.match(ALERT_BLOCK_RE);
        if (m) {
          const kind = m[1].toUpperCase();
          warnings.add({
            severity: "warning",
            line: node.position?.start.line ?? 1,
            feature: `GitHub Alert [!${kind}]`,
            message: alertsAsTable
              ? `GitHub [!${kind}] alert converted into a Royal Road styled callout table.`
              : `GitHub [!${kind}] alert downgraded into a plain blockquote.`,
          });
          firstText.value = firstText.value.slice(m[0].length);
          const headingEl: Element = {
            type: "element",
            tagName: "p",
            properties: {},
            children: [
              {
                type: "element",
                tagName: "strong",
                properties: {},
                children: [{ type: "text", value: `[${kind}]` }],
              },
            ],
          };
          const innerChildren: ElementContent[] = [headingEl, ...node.children];
          if (alertsAsTable) {
            node.tagName = "table";
            node.properties = {
              style:
                "width: 100%; border-collapse: collapse; border: 2px solid #3b82f6; background-color: #1e3a8a; color: #f8fafc;",
            };
            node.children = [
              {
                type: "element",
                tagName: "tbody",
                properties: {},
                children: [
                  {
                    type: "element",
                    tagName: "tr",
                    properties: {},
                    children: [
                      {
                        type: "element",
                        tagName: "td",
                        properties: { style: "padding: 12px 16px;" },
                        children: innerChildren,
                      },
                    ],
                  },
                ],
              },
            ];
          } else {
            node.children = innerChildren;
          }
        }
      }
    }

    // Add RR-safe responsive inline styles to tables that lack inline style.
    if (node.tagName === "table" && !node.properties?.style) {
      node.properties = {
        ...node.properties,
        style: "width: 100%; border-collapse: collapse; border: 1px solid #475569;",
      };
    }
    if ((node.tagName === "th" || node.tagName === "td") && !node.properties?.style) {
      node.properties = {
        ...node.properties,
        style: "padding: 8px 12px; border: 1px solid #475569;",
      };
    }
  });

  const rawHtml = String(unified().use(rehypeStringify).stringify(hastTree));
  let output = await renderRoyalRoadPreview(rawHtml);

  // Append simple endnotes if footnotes were present and not already rendered cleanly.
  if (footnoteDefs.size > 0 && !output.includes("Footnotes")) {
    const items = Array.from(footnoteDefs.entries())
      .map(([id, text]) => `<li><strong>[${id}]</strong> ${text}</li>`)
      .join("\n");
    output += `\n<hr />\n<p><strong>Notes</strong></p>\n<ul>\n${items}\n</ul>`;
  }

  return {
    from,
    to: "royalroad",
    output: output.trim() + "\n",
    warnings: warnings.toSortedArray(),
    isIrreversible: true,
  };
}

async function convertRoyalRoadToMarkdown(
  source: string,
  to: DialectId,
  options: ConversionOptions
): Promise<ConversionResult> {
  const warnings = new WarningCollector();

  const hastTree = unified()
    .use(rehypeParse, { fragment: true })
    .parse(source) as HastRoot;

  visit(hastTree, "element", (node: Element) => {
    const line = node.position?.start.line ?? 1;
    const tag = node.tagName.toLowerCase();

    if (node.properties?.style) {
      warnings.add({
        severity: "error",
        line,
        feature: `Inline Style on <${tag}>`,
        message:
          tag === "table"
            ? "LitRPG/table inline CSS (colors, borders, backgrounds) is stripped when converting to Markdown."
            : `Inline style on <${tag}> is stripped when converting to Markdown.`,
      });
    }

    if (tag === "u") {
      warnings.add({
        severity: "error",
        line,
        feature: "Underline <u>",
        message: "Underline (<u>) has no native Markdown equivalent and will be lost.",
      });
    } else if ((tag === "s" || tag === "del") && to === "commonmark") {
      warnings.add({
        severity: "warning",
        line,
        feature: `Strikethrough <${tag}>`,
        message: "Strikethrough is not part of pure CommonMark and will flatten to plain text.",
      });
    } else if (tag === "sub" && (to === "reddit" || to === "commonmark")) {
      warnings.add({
        severity: "error",
        line,
        feature: "Subscript <sub>",
        message: `Subscript (<sub>) is not supported in ${to === "reddit" ? "Reddit Markdown" : "CommonMark"}.`,
      });
    } else if (tag === "sup" && to === "commonmark") {
      warnings.add({
        severity: "warning",
        line,
        feature: "Superscript <sup>",
        message: "Superscript (<sup>) is not native CommonMark and will flatten to plain text.",
      });
    } else if (tag === "div" || tag === "span") {
      warnings.add({
        severity: "warning",
        line,
        feature: `Wrapper <${tag}>`,
        message: `HTML container <${tag}> flattened into plain Markdown text/blocks.`,
      });
    } else if (tag === "table") {
      if (to === "commonmark") {
        warnings.add({
          severity: "warning",
          line,
          feature: "HTML Table",
          message: "Pure CommonMark has no pipe table syntax; table cells will flatten.",
        });
      }
    } else if (tag === "td" || tag === "th") {
      if (node.properties?.colSpan || node.properties?.rowSpan) {
        warnings.add({
          severity: "error",
          line,
          feature: "Table colspan/rowspan",
          message: "Merged cells (colspan/rowspan) cannot be represented in Markdown pipe tables.",
        });
      }
    } else if (tag === "img") {
      if (to === "reddit") {
        warnings.add({
          severity: "error",
          line,
          feature: "Image <img>",
          message:
            "Reddit Markdown does not render external ![alt](url) images inline in standard posts/comments.",
        });
      } else if (node.properties?.width || node.properties?.height) {
        warnings.add({
          severity: "warning",
          line,
          feature: "Image Dimensions",
          message: "Image width/height attributes are stripped in Markdown image syntax.",
        });
      }
    }
  });

  // Pure CommonMark has no pipe tables or strikethrough; flatten <table> and <s>/<del>
  // before rehype-remark so remark-stringify never encounters unknown GFM mdast nodes.
  if (to === "commonmark") {
    visit(hastTree, "element", (node: Element) => {
      const tag = node.tagName.toLowerCase();
      if (tag === "s" || tag === "del") {
        node.tagName = "span";
        node.properties = {};
      } else if (tag === "table") {
        const rows = collectTableRows(node);
        const flattened: ElementContent[] = [];
        for (const row of rows) {
          const cells = row.children.filter(
            (c): c is Element =>
              c.type === "element" &&
              (c.tagName.toLowerCase() === "td" || c.tagName.toLowerCase() === "th")
          );
          if (cells.length === 1 && cells[0].children.some(isBlockElement)) {
            flattened.push(...cells[0].children);
          } else if (cells.length > 0) {
            const paraChildren: ElementContent[] = [];
            cells.forEach((cell, idx) => {
              if (idx > 0) {
                paraChildren.push({ type: "text", value: " | " });
              }
              paraChildren.push(...cell.children);
            });
            flattened.push({
              type: "element",
              tagName: "p",
              properties: {},
              children: paraChildren,
            });
          }
        }
        node.tagName = "div";
        node.properties = {};
        node.children = flattened;
      }
    });
  }

  // Preserve <sup> cleanly for Reddit (^()) and GitHub (<sup>) via placeholder tokens.
  const supPlaceholders: string[] = [];
  if (to === "reddit" || to === "github") {
    visit(hastTree, "element", (node: Element) => {
      if (node.tagName === "sup") {
        const inner = extractHastText(node).trim();
        if (inner) {
          const idx = supPlaceholders.length;
          supPlaceholders.push(to === "reddit" ? `^(${inner})` : `<sup>${inner}</sup>`);
          node.tagName = "span";
          node.children = [{ type: "text", value: `RAWMD_SUP_${idx}_TOKEN` }];
        }
      }
    });
  }

  const mdProcessor = unified().use(rehypeRemark);
  if (to === "github" || to === "reddit") {
    mdProcessor.use(remarkGfm);
  }
  mdProcessor.use(remarkStringify, {
    bullet: "-",
    emphasis: "*",
    strong: "*",
    rule: "-",
  });

  const mdTree = (await mdProcessor.run(hastTree)) as MdastRoot;
  let output = String(mdProcessor.stringify(mdTree));

  for (let i = 0; i < supPlaceholders.length; i++) {
    output = output.replace(`RAWMD_SUP_${i}_TOKEN`, supPlaceholders[i]);
  }

  if (to === "reddit" && options.normalizeOldRedditFences) {
    output = normalizeForOldReddit(output);
  }

  return {
    from: "royalroad",
    to,
    output: output.trim() + "\n",
    warnings: warnings.toSortedArray(),
    isIrreversible: true,
  };
}

async function convertMarkdownToMarkdown(
  source: string,
  from: DialectId,
  to: DialectId,
  options: ConversionOptions
): Promise<ConversionResult> {
  const warnings = new WarningCollector();
  let output = source;
  const masked = maskMarkdownCode(source);

  // CommonMark -> GitHub (near-lossless)
  if (from === "commonmark" && to === "github") {
    for (const tag of scanHtmlTags(masked)) {
      if (tag.kind === "close") continue;
      if (["script", "style", "iframe", "form"].includes(tag.tagName)) {
        warnings.add({
          severity: "error",
          line: tag.line,
          feature: `HTML <${tag.tagName}>`,
          message: `GitHub strips <${tag.tagName}> tags.`,
        });
      }
      if (/\bstyle\s*=/i.test(tag.rawAttrs)) {
        warnings.add({
          severity: "warning",
          line: tag.line,
          feature: "Inline style",
          message: "GitHub strips inline style attributes.",
        });
      }
    }
    return {
      from,
      to,
      output,
      warnings: warnings.toSortedArray(),
      isIrreversible: warnings.hasAny(),
    };
  }

  // Reddit -> GitHub
  if (from === "reddit" && to === "github") {
    // 1. Spoilers: >!text!< -> <details><summary>Spoiler</summary>...</details>
    const spoilerRe = />!([^!\n]+?)!</g;
    let m: RegExpExecArray | null;
    while ((m = spoilerRe.exec(masked)) !== null) {
      warnings.add({
        severity: "warning",
        line: offsetToLine(source, m.index),
        feature: "Reddit Spoiler",
        message:
          "Inline Reddit spoiler (>!...!<) has no inline GFM equivalent; converted to block-level <details>.",
      });
    }
    output = output.replace(
      />!([^!\n]+?)!</g,
      (_full, inner: string) =>
        `\n<details>\n<summary>Spoiler</summary>\n\n${inner.trim()}\n</details>\n`
    );

    // 2. Superscripts: ^(phrase) / ^word -> <sup>...</sup> (clean mapping)
    output = output.replace(/\^\(([^)\n]+)\)/g, "<sup>$1</sup>");
    output = output.replace(/(^|[\s(])\^([^\s^()]+)/g, "$1<sup>$2</sup>");

    // 3. r/sub and u/user -> explicit Reddit links (clean mapping)
    output = output.replace(
      /(^|[\s(])\/?([ru]\/[A-Za-z0-9_-]{2,21})/g,
      "$1[$2](https://www.reddit.com/$2)"
    );

    return {
      from,
      to,
      output,
      warnings: warnings.toSortedArray(),
      isIrreversible: warnings.hasAny(),
    };
  }

  // CommonMark / GitHub -> Reddit
  if (to === "reddit") {
    // 1. Convert <sup>...</sup> cleanly to ^(...) before flagging raw HTML.
    output = output.replace(/<sup>([^<\n]+)<\/sup>/gi, "^($1)");

    // 2. Flag remaining raw HTML tags (opening/self-closing only; Reddit strips raw HTML).
    const maskedAfterSup = maskMarkdownCode(output);
    for (const tag of scanHtmlTags(maskedAfterSup)) {
      if (tag.kind === "close") continue;
      warnings.add({
        severity: "error",
        line: tag.line,
        feature: `HTML <${tag.tagName}>`,
        message: `Reddit does not support raw HTML (<${tag.tagName}>); tag stripped.`,
      });
    }
    output = output.replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s+[^<>]*)?\/?>/g, "");

    // 3. GitHub Alerts (> [!NOTE]) -> > **Note:**
    const alertLineRe = /^([ \t]*>[ \t]*)\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/gim;
    let m: RegExpExecArray | null;
    while ((m = alertLineRe.exec(maskedAfterSup)) !== null) {
      warnings.add({
        severity: "warning",
        line: offsetToLine(output, m.index),
        feature: `GitHub Alert [!${m[2].toUpperCase()}]`,
        message: "GitHub Alert downgraded to a standard Reddit blockquote with bold label.",
      });
    }
    output = output.replace(
      alertLineRe,
      (_full, prefix: string, kind: string) =>
        `${prefix}**${kind.charAt(0).toUpperCase()}${kind.slice(1).toLowerCase()}:**`
    );

    // 4. Task lists (- [x] / - [ ]) -> Unicode checkboxes
    const taskRe = /^([ \t]*[-*+][ \t]+)\[([ xX])\][ \t]+/gm;
    while ((m = taskRe.exec(maskedAfterSup)) !== null) {
      warnings.add({
        severity: "warning",
        line: offsetToLine(output, m.index),
        feature: "Task List",
        message: "GFM task list checkboxes are unsupported on Reddit; converted to ☑ / ☐.",
      });
    }
    output = output.replace(
      taskRe,
      (_full, prefix: string, mark: string) =>
        `${prefix}${mark.toLowerCase() === "x" ? "☑" : "☐"} `
    );

    // 5. Footnotes ([^id] / [^id]:) -> ^(id) + plain note line
    const fnRefRe = /\[\^([^\]]+)\](?!:)/g;
    while ((m = fnRefRe.exec(maskedAfterSup)) !== null) {
      warnings.add({
        severity: "warning",
        line: offsetToLine(output, m.index),
        feature: "GFM Footnote",
        message: `Footnote [^${m[1]}] is unsupported on Reddit; flattened to superscript ^(${m[1]}).`,
      });
    }
    output = output.replace(/\[\^([^\]]+)\]:[ \t]*/g, "**[$1]:** ");
    output = output.replace(/\[\^([^\]]+)\]/g, "^($1)");

    // 6. External Markdown image embeds warning.
    const imgRe = /!\[[^\]]*\]\([^)]+\)/g;
    while ((m = imgRe.exec(maskedAfterSup)) !== null) {
      warnings.add({
        severity: "error",
        line: offsetToLine(output, m.index),
        feature: "Markdown Image",
        message:
          "Reddit Markdown does not render inline ![alt](url) images in standard posts/comments.",
      });
    }

    // 7. Fenced code blocks warning (and optional Old Reddit 4-space conversion).
    const fenceRe = /^[ \t]{0,3}```([^\n]*)/gm;
    while ((m = fenceRe.exec(output)) !== null) {
      warnings.add({
        severity: "warning",
        line: offsetToLine(output, m.index),
        feature: "Fenced Code Block",
        message: m[1].trim()
          ? `Code language "${m[1].trim()}" is ignored on Reddit, and triple-backtick fences break on Old Reddit.`
          : "Triple-backtick fences break on Old Reddit (enable Old Reddit normalization for 4-space indentation).",
      });
    }
    if (options.normalizeOldRedditFences) {
      output = normalizeForOldReddit(output);
    }

    return {
      from,
      to,
      output,
      warnings: warnings.toSortedArray(),
      isIrreversible: warnings.hasAny(),
    };
  }

  // GitHub / Reddit -> CommonMark (downgrade platform extensions)
  if (to === "commonmark") {
    const mdParser = unified().use(remarkParse).use(remarkGfm);
    const mdTree = mdParser.parse(output) as MdastRoot;

    visit(mdTree, (node) => {
      const line = node.position?.start.line ?? 1;
      if (node.type === "table") {
        warnings.add({
          severity: "warning",
          line,
          feature: "GFM/Reddit Table",
          message: "Pure CommonMark does not define pipe tables; table syntax may render as plain text.",
        });
      } else if (node.type === "delete") {
        warnings.add({
          severity: "warning",
          line,
          feature: "Strikethrough (~~)",
          message: "Strikethrough (~~) is not part of pure CommonMark.",
        });
      } else if (node.type === "listItem") {
        const li = node as ListItem;
        if (li.checked !== null && li.checked !== undefined) {
          warnings.add({
            severity: "warning",
            line,
            feature: "Task List",
            message: "Task list checkboxes are not part of pure CommonMark.",
          });
        }
      } else if (node.type === "footnoteReference") {
        warnings.add({
          severity: "warning",
          line,
          feature: "GFM Footnote",
          message: "Footnotes are not part of pure CommonMark.",
        });
      }
    });

    if (from === "github") {
      const alertRe = /^[ \t]*>[ \t]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/gim;
      let m: RegExpExecArray | null;
      while ((m = alertRe.exec(masked)) !== null) {
        warnings.add({
          severity: "warning",
          line: offsetToLine(source, m.index),
          feature: `GitHub Alert [!${m[1].toUpperCase()}]`,
          message: "GitHub Alert downgraded to a plain CommonMark blockquote.",
        });
      }
      output = output.replace(
        /^([ \t]*>[ \t]*)\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/gim,
        (_f, prefix: string, kind: string) => `${prefix}**${kind.toUpperCase()}:**`
      );
    }

    if (from === "reddit") {
      const spoilerRe = />!([^!\n]+?)!</g;
      let m: RegExpExecArray | null;
      while ((m = spoilerRe.exec(masked)) !== null) {
        warnings.add({
          severity: "error",
          line: offsetToLine(source, m.index),
          feature: "Reddit Spoiler",
          message: "Reddit spoilers (>!...!<) are not supported in CommonMark; unwrapped to plain text.",
        });
      }
      output = output.replace(/>!([^!\n]+?)!</g, "$1");

      const supRe = /\^\([^)\n]+\)|(^|[\s(])\^[^\s^()]+/g;
      while ((m = supRe.exec(masked)) !== null) {
        warnings.add({
          severity: "warning",
          line: offsetToLine(source, m.index),
          feature: "Reddit Superscript",
          message: "Reddit superscript (^...) is not part of CommonMark; flattened to plain text.",
        });
      }
      output = output.replace(/\^\(([^)\n]+)\)/g, "$1");
      output = output.replace(/(^|[\s(])\^([^\s^()]+)/g, "$1$2");

      output = output.replace(
        /(^|[\s(])\/?([ru]\/[A-Za-z0-9_-]{2,21})/g,
        "$1[$2](https://www.reddit.com/$2)"
      );
    }

    return {
      from,
      to,
      output,
      warnings: warnings.toSortedArray(),
      isIrreversible: warnings.hasAny(),
    };
  }

  return {
    from,
    to,
    output,
    warnings: warnings.toSortedArray(),
    isIrreversible: warnings.hasAny(),
  };
}

function extractHastText(node: Element): string {
  let out = "";
  for (const child of node.children) {
    if (child.type === "text") {
      out += child.value;
    } else if (child.type === "element") {
      out += extractHastText(child);
    }
  }
  return out;
}

const BLOCK_TAGS = new Set([
  "p",
  "div",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "ul",
  "ol",
  "blockquote",
  "pre",
  "hr",
]);

function isBlockElement(node: ElementContent): boolean {
  return node.type === "element" && BLOCK_TAGS.has(node.tagName.toLowerCase());
}

function collectTableRows(table: Element): Element[] {
  const rows: Element[] = [];
  const walk = (el: Element) => {
    for (const child of el.children) {
      if (child.type !== "element") continue;
      const tag = child.tagName.toLowerCase();
      if (tag === "tr") {
        rows.push(child);
      } else if (tag === "thead" || tag === "tbody" || tag === "tfoot") {
        walk(child);
      }
    }
  };
  walk(table);
  return rows;
}
