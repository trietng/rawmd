import {
  DEFAULT_EDITOR_SETTINGS,
  type EditorFontFamily,
  type EditorLineMeasure,
  type EditorSettings,
  type EditorThemeId,
} from "@/editor/types";

export const VALID_THEMES: readonly EditorThemeId[] = [
  "dark",
  "light",
  "sepia",
  "true-black",
];

export const VALID_FONT_FAMILIES: readonly EditorFontFamily[] = [
  "mono",
  "duo",
  "proportional",
];

export const VALID_LINE_MEASURES: readonly EditorLineMeasure[] = [
  "narrow",
  "comfortable",
  "wide",
  "full",
];

export const FONT_SIZE_MIN = 12;
export const FONT_SIZE_MAX = 22;
export const LINE_HEIGHT_MIN = 1.35;
export const LINE_HEIGHT_MAX = 2.0;
export const SIDEBAR_WIDTH_MIN = 220;
export const SIDEBAR_WIDTH_MAX = 560;

const KNOWN_KEYS = new Set<string>(Object.keys(DEFAULT_EDITOR_SETTINGS));

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value);
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function serializeSettingsJson(settings: EditorSettings): string {
  const ordered: EditorSettings = {
    theme: settings.theme,
    fontFamily: settings.fontFamily,
    fontSize: settings.fontSize,
    lineHeight: settings.lineHeight,
    lineMeasure: settings.lineMeasure,
    lineNumbers: settings.lineNumbers,
    wordWrap: settings.wordWrap,
    typewriterMode: settings.typewriterMode,
    zenMode: settings.zenMode,
    sidebarWidth: settings.sidebarWidth,
    exportDir: settings.exportDir,
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/**
 * Coerces arbitrary parsed JSON into a safe, valid `EditorSettings` object,
 * clamping numeric fields and falling back to defaults for malformed entries.
 */
export function normalizeEditorSettings(raw: unknown): EditorSettings {
  if (!isPlainObject(raw)) {
    return { ...DEFAULT_EDITOR_SETTINGS };
  }

  return {
    theme: isOneOf(raw.theme, VALID_THEMES)
      ? raw.theme
      : DEFAULT_EDITOR_SETTINGS.theme,
    fontFamily: isOneOf(raw.fontFamily, VALID_FONT_FAMILIES)
      ? raw.fontFamily
      : DEFAULT_EDITOR_SETTINGS.fontFamily,
    fontSize:
      typeof raw.fontSize === "number" && Number.isFinite(raw.fontSize)
        ? Math.round(clampNumber(raw.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX))
        : DEFAULT_EDITOR_SETTINGS.fontSize,
    lineHeight:
      typeof raw.lineHeight === "number" && Number.isFinite(raw.lineHeight)
        ? Math.round(
            clampNumber(raw.lineHeight, LINE_HEIGHT_MIN, LINE_HEIGHT_MAX) * 100
          ) / 100
        : DEFAULT_EDITOR_SETTINGS.lineHeight,
    lineMeasure: isOneOf(raw.lineMeasure, VALID_LINE_MEASURES)
      ? raw.lineMeasure
      : DEFAULT_EDITOR_SETTINGS.lineMeasure,
    lineNumbers:
      typeof raw.lineNumbers === "boolean"
        ? raw.lineNumbers
        : DEFAULT_EDITOR_SETTINGS.lineNumbers,
    wordWrap:
      typeof raw.wordWrap === "boolean"
        ? raw.wordWrap
        : DEFAULT_EDITOR_SETTINGS.wordWrap,
    typewriterMode:
      typeof raw.typewriterMode === "boolean"
        ? raw.typewriterMode
        : DEFAULT_EDITOR_SETTINGS.typewriterMode,
    zenMode:
      typeof raw.zenMode === "boolean"
        ? raw.zenMode
        : DEFAULT_EDITOR_SETTINGS.zenMode,
    sidebarWidth:
      typeof raw.sidebarWidth === "number" && Number.isFinite(raw.sidebarWidth)
        ? Math.round(
            clampNumber(raw.sidebarWidth, SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX)
          )
        : DEFAULT_EDITOR_SETTINGS.sidebarWidth,
    exportDir:
      typeof raw.exportDir === "string"
        ? raw.exportDir
        : DEFAULT_EDITOR_SETTINGS.exportDir,
  };
}

export type SettingsValidationResult =
  | {
      ok: true;
      settings: EditorSettings;
      warnings: string[];
    }
  | {
      ok: false;
      errors: string[];
      warnings: string[];
    };

/**
 * Strictly validates a raw JSON string authored in the Settings JSON editor.
 * Omitted keys inherit defaults; unknown keys emit non-blocking warnings;
 * syntax errors, wrong types, or out-of-range values block saving.
 */
export function validateSettingsJson(rawJson: string): SettingsValidationResult {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    return {
      ok: false,
      errors: ["JSON cannot be empty. Expected a JSON object (e.g. {})."],
      warnings: [],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Invalid JSON syntax";
    return {
      ok: false,
      errors: [`Syntax error: ${msg}`],
      warnings: [],
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      errors: ["Root value must be a JSON object ({ ... })."],
      warnings: [],
    };
  }

  const errors: string[] = [];
  const warnings: string[] = [];

  for (const key of Object.keys(parsed)) {
    if (!KNOWN_KEYS.has(key)) {
      warnings.push(`Unknown setting "${key}" will be ignored when saving.`);
    }
  }

  if ("theme" in parsed && !isOneOf(parsed.theme, VALID_THEMES)) {
    errors.push(
      `"theme" must be one of: ${VALID_THEMES.map((v) => `"${v}"`).join(", ")}.`
    );
  }

  if ("fontFamily" in parsed && !isOneOf(parsed.fontFamily, VALID_FONT_FAMILIES)) {
    errors.push(
      `"fontFamily" must be one of: ${VALID_FONT_FAMILIES.map((v) => `"${v}"`).join(", ")}.`
    );
  }

  if ("fontSize" in parsed) {
    if (typeof parsed.fontSize !== "number" || !Number.isFinite(parsed.fontSize)) {
      errors.push(`"fontSize" must be a number between ${FONT_SIZE_MIN} and ${FONT_SIZE_MAX}.`);
    } else if (parsed.fontSize < FONT_SIZE_MIN || parsed.fontSize > FONT_SIZE_MAX) {
      errors.push(
        `"fontSize" must be between ${FONT_SIZE_MIN} and ${FONT_SIZE_MAX} (got ${parsed.fontSize}).`
      );
    }
  }

  if ("lineHeight" in parsed) {
    if (
      typeof parsed.lineHeight !== "number" ||
      !Number.isFinite(parsed.lineHeight)
    ) {
      errors.push(
        `"lineHeight" must be a number between ${LINE_HEIGHT_MIN} and ${LINE_HEIGHT_MAX}.`
      );
    } else if (
      parsed.lineHeight < LINE_HEIGHT_MIN ||
      parsed.lineHeight > LINE_HEIGHT_MAX
    ) {
      errors.push(
        `"lineHeight" must be between ${LINE_HEIGHT_MIN} and ${LINE_HEIGHT_MAX} (got ${parsed.lineHeight}).`
      );
    }
  }

  if ("lineMeasure" in parsed && !isOneOf(parsed.lineMeasure, VALID_LINE_MEASURES)) {
    errors.push(
      `"lineMeasure" must be one of: ${VALID_LINE_MEASURES.map((v) => `"${v}"`).join(", ")}.`
    );
  }

  for (const boolKey of [
    "lineNumbers",
    "wordWrap",
    "typewriterMode",
    "zenMode",
  ] as const) {
    if (boolKey in parsed && typeof parsed[boolKey] !== "boolean") {
      errors.push(`"${boolKey}" must be a boolean (true or false).`);
    }
  }

  if ("sidebarWidth" in parsed) {
    if (
      typeof parsed.sidebarWidth !== "number" ||
      !Number.isFinite(parsed.sidebarWidth)
    ) {
      errors.push(
        `"sidebarWidth" must be a number between ${SIDEBAR_WIDTH_MIN} and ${SIDEBAR_WIDTH_MAX}.`
      );
    } else if (
      parsed.sidebarWidth < SIDEBAR_WIDTH_MIN ||
      parsed.sidebarWidth > SIDEBAR_WIDTH_MAX
    ) {
      errors.push(
        `"sidebarWidth" must be between ${SIDEBAR_WIDTH_MIN} and ${SIDEBAR_WIDTH_MAX} (got ${parsed.sidebarWidth}).`
      );
    }
  }

  if ("exportDir" in parsed && typeof parsed.exportDir !== "string") {
    errors.push(`"exportDir" must be a string.`);
  }

  if (errors.length > 0) {
    return { ok: false, errors, warnings };
  }

  return {
    ok: true,
    settings: normalizeEditorSettings(parsed),
    warnings,
  };
}
