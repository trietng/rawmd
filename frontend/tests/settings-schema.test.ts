import { describe, expect, it } from "vitest";
import {
  normalizeEditorSettings,
  serializeSettingsJson,
  validateSettingsJson,
} from "@/core/config/settings-schema";
import { DEFAULT_EDITOR_SETTINGS } from "@/editor/types";

describe("settings-schema", () => {
  it("serializes settings into formatted JSON and validates round-trip", () => {
    const raw = serializeSettingsJson({
      ...DEFAULT_EDITOR_SETTINGS,
      theme: "sepia",
      fontFamily: "duo",
      fontSize: 17,
      lineHeight: 1.75,
      lineMeasure: "wide",
      sidebarWidth: 380,
      exportDir: "/tmp/exports",
    });

    expect(raw.endsWith("\n")).toBe(true);
    const result = validateSettingsJson(raw);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.warnings).toEqual([]);
      expect(result.settings).toEqual({
        ...DEFAULT_EDITOR_SETTINGS,
        theme: "sepia",
        fontFamily: "duo",
        fontSize: 17,
        lineHeight: 1.75,
        lineMeasure: "wide",
        sidebarWidth: 380,
        exportDir: "/tmp/exports",
      });
    }
  });

  it("merges omitted keys with defaults and warns on unknown keys", () => {
    const result = validateSettingsJson(
      JSON.stringify({ theme: "light", fontsize: 16 })
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.settings.theme).toBe("light");
      expect(result.settings.fontSize).toBe(DEFAULT_EDITOR_SETTINGS.fontSize);
      expect(result.warnings).toHaveLength(1);
      expect(result.warnings[0]).toContain("fontsize");
    }
  });

  it("rejects empty input, syntax errors, and non-object roots", () => {
    expect(validateSettingsJson("   ").ok).toBe(false);
    expect(validateSettingsJson("{ bad json").ok).toBe(false);
    expect(validateSettingsJson("[]").ok).toBe(false);
    expect(validateSettingsJson("null").ok).toBe(false);
    expect(validateSettingsJson("42").ok).toBe(false);
  });

  it("reports clear field errors for invalid enums, types, and out-of-range numbers", () => {
    const result = validateSettingsJson(
      JSON.stringify({
        theme: "neon",
        fontFamily: "comic-sans",
        fontSize: 99,
        lineHeight: 0.5,
        lineMeasure: "huge",
        lineNumbers: "yes",
        sidebarWidth: 100,
        exportDir: 123,
      })
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.length).toBeGreaterThanOrEqual(8);
      expect(result.errors.some((e) => e.includes('"theme"'))).toBe(true);
      expect(result.errors.some((e) => e.includes('"fontFamily"'))).toBe(true);
      expect(result.errors.some((e) => e.includes('"fontSize"'))).toBe(true);
      expect(result.errors.some((e) => e.includes('"lineHeight"'))).toBe(true);
      expect(result.errors.some((e) => e.includes('"lineMeasure"'))).toBe(true);
      expect(result.errors.some((e) => e.includes('"lineNumbers"'))).toBe(true);
      expect(result.errors.some((e) => e.includes('"sidebarWidth"'))).toBe(true);
      expect(result.errors.some((e) => e.includes('"exportDir"'))).toBe(true);
    }
  });

  it("normalizes and clamps hand-edited out-of-range settings safely on load", () => {
    const normalized = normalizeEditorSettings({
      theme: "invalid-theme",
      fontSize: 40,
      lineHeight: 1.1,
      sidebarWidth: 999,
      wordWrap: "nope",
      exportDir: "/exports",
    });
    expect(normalized.theme).toBe(DEFAULT_EDITOR_SETTINGS.theme);
    expect(normalized.fontSize).toBe(22);
    expect(normalized.lineHeight).toBe(1.35);
    expect(normalized.sidebarWidth).toBe(560);
    expect(normalized.wordWrap).toBe(DEFAULT_EDITOR_SETTINGS.wordWrap);
    expect(normalized.exportDir).toBe("/exports");
  });
});
