import DOMPurify, { type DOMPurify as DOMPurifyInstance } from "dompurify";
import parseInlineStyle from "inline-style-parser";
import { isUnsafeUri } from "@/core/vfs/path-utils";

const FORBID_TAGS = [
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "form",
  "input",
  "textarea",
  "button",
  "select",
  "option",
  "link",
  "meta",
  "base",
  "noscript",
];

const FORBID_ATTR = [
  "srcdoc",
  "formaction",
  "xlink:href",
  "background",
  "dynsrc",
  "lowsrc",
];

const UNSAFE_CSS_RE =
  /url\s*\(|expression\s*\(|-moz-binding|behavior\s*:|@import|javascript\s*:|vbscript\s*:/i;

const SAFE_DATA_IMAGE_RE = /^data:image\/(?:png|jpeg|jpg|gif|webp|avif);base64,/i;

export function sanitizeCssDeclarations(
  styleValue: string,
  allowedProperties?: ReadonlySet<string>
): string {
  let nodes;
  try {
    nodes = parseInlineStyle(styleValue, { silent: true });
  } catch {
    return "";
  }

  const safeDecls: string[] = [];
  for (const node of nodes) {
    if (node.type !== "declaration") continue;
    const prop = node.property.trim().toLowerCase();
    const val = node.value.trim();
    if (!prop || !val) continue;
    if (allowedProperties && !allowedProperties.has(prop)) continue;
    // Reject unsafe CSS functions, URLs, behaviors, and hex-escape obfuscation.
    if (UNSAFE_CSS_RE.test(prop) || UNSAFE_CSS_RE.test(val)) continue;
    if (/\\[0-9a-f]{1,6}/i.test(prop) || /\\[0-9a-f]{1,6}/i.test(val)) continue;
    safeDecls.push(`${prop}: ${val}`);
  }
  return safeDecls.join("; ");
}

function isDisallowedPreviewUri(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (isUnsafeUri(trimmed)) return true;
  if (/^data:/i.test(trimmed) && !SAFE_DATA_IMAGE_RE.test(trimmed)) {
    return true;
  }
  return false;
}

const configuredInstances = new WeakSet<object>();

function ensureHooks(purify: DOMPurifyInstance): void {
  if (configuredInstances.has(purify)) return;
  configuredInstances.add(purify);

  purify.addHook("uponSanitizeAttribute", (_node, data) => {
    const name = data.attrName.toLowerCase();
    if (name === "style") {
      const cleaned = sanitizeCssDeclarations(data.attrValue);
      if (!cleaned) {
        data.keepAttr = false;
      } else {
        data.attrValue = cleaned;
      }
      return;
    }

    if (name === "href" || name === "src" || name === "action") {
      if (isDisallowedPreviewUri(data.attrValue)) {
        data.keepAttr = false;
      }
    }
  });
}

/**
 * Sanitizes rendered dialect preview HTML using strict DOMPurify allow/forbid rules
 * plus CSS/URI attribute hooks (blocking scriptable tags, event handlers, CSS url()/expression,
 * javascript:/vbscript:, and inline SVG data URIs).
 */
export function sanitizePreviewHtml(
  rawHtml: string,
  purifyInstance: DOMPurifyInstance = DOMPurify
): string {
  ensureHooks(purifyInstance);
  return purifyInstance.sanitize(rawHtml, {
    FORBID_TAGS,
    FORBID_ATTR,
    ADD_ATTR: ["target", "rel", "role", "tabindex", "style"],
    ALLOW_UNKNOWN_PROTOCOLS: false,
  });
}
