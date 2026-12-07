import { Slider } from "@base-ui/react/slider";
import { Switch } from "@base-ui/react/switch";
import { Tabs } from "@base-ui/react/tabs";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import { bracketMatching } from "@codemirror/language";
import { Compartment, EditorState } from "@codemirror/state";
import {
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import {
  AlertCircle,
  AlertTriangle,
  Braces,
  Check,
  Copy,
  FolderOpen,
  Lock,
  LockOpen,
  Palette,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Type,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  loadSettingsAsync,
  type DesktopPaths,
} from "@/core/config/desktop-config";
import {
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  LINE_HEIGHT_MAX,
  LINE_HEIGHT_MIN,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  serializeSettingsJson,
  validateSettingsJson,
} from "@/core/config/settings-schema";
import { pickOfflineDirectory } from "@/core/vfs/offline/offline-provider";
import { createWriterTheme } from "@/editor/themes/writer-themes";
import {
  DEFAULT_EDITOR_SETTINGS,
  type EditorFontFamily,
  type EditorLineMeasure,
  type EditorSettings,
  type EditorThemeId,
} from "@/editor/types";
import { isDesktopRuntime, modKeyLabel } from "@/platform/runtime";
import { AppModal, AppModalClose, modalClasses } from "@/ui/common/app-modal";
import { AppTooltip } from "@/ui/common/app-tooltip";
import styles from "./settings-modal.module.css";

export type SettingsSectionId =
  | "appearance"
  | "typography"
  | "editor"
  | "storage"
  | "json";

export type BrowserVaultState = "none" | "locked" | "unlocked";

interface SettingsModalProps {
  open: boolean;
  initialSection?: SettingsSectionId;
  onOpenChange: (open: boolean) => void;
  settings: EditorSettings;
  desktopPaths?: DesktopPaths | null;
  vaultState?: BrowserVaultState;
  vaultMountCount?: number;
  onUnlockVault?: () => void;
  onLockVault?: () => void;
  onResetVault?: () => Promise<void> | void;
  onChange: (patch: Partial<EditorSettings>) => void;
  onReplaceSettings: (next: EditorSettings) => void;
  onNotify: (message: string) => void;
}

const THEMES: Array<{
  id: EditorThemeId;
  label: string;
  subtitle: string;
  swatches: [string, string, string, string];
}> = [
  {
    id: "dark",
    label: "Midnight",
    subtitle: "Low-glare dark slate",
    swatches: ["#0d0f14", "#151821", "#7aa2ff", "#e5e9f2"],
  },
  {
    id: "light",
    label: "Paper",
    subtitle: "Crisp daylight white",
    swatches: ["#f3f4f6", "#ffffff", "#2563eb", "#111827"],
  },
  {
    id: "sepia",
    label: "Sepia",
    subtitle: "Warm book paper",
    swatches: ["#ede3d2", "#f6efe2", "#9a3412", "#33291f"],
  },
  {
    id: "true-black",
    label: "True Black",
    subtitle: "Pure OLED contrast",
    swatches: ["#000000", "#121212", "#60a5fa", "#e5e5e5"],
  },
];

const FONTS: Array<{ id: EditorFontFamily; label: string; sample: string }> = [
  { id: "mono", label: "Mono", sample: "JetBrains Mono" },
  { id: "duo", label: "Duo", sample: "iA Writer Duo" },
  { id: "proportional", label: "Sans", sample: "Inter / System" },
];

const FONT_PREVIEW_STACK: Record<EditorFontFamily, string> = {
  mono: '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  duo: '"iA Writer Duo S", "JetBrains Mono", ui-monospace, SFMono-Regular, monospace',
  proportional: '"Inter", "Segoe UI", system-ui, -apple-system, sans-serif',
};

const MEASURES: Array<{ id: EditorLineMeasure; label: string }> = [
  { id: "narrow", label: "64ch" },
  { id: "comfortable", label: "78ch" },
  { id: "wide", label: "96ch" },
  { id: "full", label: "Full" },
];

const NAV_ITEMS: Array<{
  id: SettingsSectionId;
  label: string;
  icon: typeof Palette;
}> = [
  { id: "appearance", label: "Appearance", icon: Palette },
  { id: "typography", label: "Typography", icon: Type },
  { id: "editor", label: "Editor", icon: SlidersHorizontal },
  { id: "storage", label: "Storage & Export", icon: FolderOpen },
  { id: "json", label: "Settings JSON", icon: Braces },
];

interface JsonCodeMirrorProps {
  value: string;
  theme: EditorThemeId;
  onChange: (next: string) => void;
  onApplyShortcut: () => void;
}

function JsonCodeMirror({
  value,
  theme,
  onChange,
  onApplyShortcut,
}: JsonCodeMirrorProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const themeCompartmentRef = useRef(new Compartment());
  const onChangeRef = useRef(onChange);
  const onApplyRef = useRef(onApplyShortcut);
  onChangeRef.current = onChange;
  onApplyRef.current = onApplyShortcut;

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const state = EditorState.create({
      doc: value,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        history(),
        bracketMatching(),
        EditorView.lineWrapping,
        json(),
        keymap.of([
          {
            key: "Mod-Enter",
            run: () => {
              onApplyRef.current();
              return true;
            },
          },
          ...defaultKeymap,
          ...historyKeymap,
          indentWithTab,
        ]),
        themeCompartmentRef.current.of(createWriterTheme(theme)),
        EditorView.theme({
          "&": {
            height: "100%",
            fontSize: "12px",
          },
          ".cm-scroller": {
            fontFamily:
              '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
            lineHeight: "1.55",
            overflow: "auto",
          },
          ".cm-content": {
            padding: "8px 0",
          },
        }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString());
          }
        }),
      ],
    });

    const view = new EditorView({ state, parent: container });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // Mount once per visible editor instance; external value sync handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reconfigure theme live without resetting cursor or undo history.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: themeCompartmentRef.current.reconfigure(createWriterTheme(theme)),
    });
  }, [theme]);

  // Sync external updates (Format, Revert, Reload, Reset) into CodeMirror.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const current = view.state.doc.toString();
    if (current !== value) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: value },
      });
    }
  }, [value]);

  return <div ref={hostRef} className={styles.jsonEditorHost} />;
}

export function SettingsModal({
  open,
  initialSection = "appearance",
  onOpenChange,
  settings,
  desktopPaths,
  vaultState = "none",
  vaultMountCount = 0,
  onUnlockVault,
  onLockVault,
  onResetVault,
  onChange,
  onReplaceSettings,
  onNotify,
}: SettingsModalProps) {
  const desktop = isDesktopRuntime();
  const mod = modKeyLabel();

  const [activeSection, setActiveSection] =
    useState<SettingsSectionId>(initialSection);
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirmVaultReset, setConfirmVaultReset] = useState(false);
  const [resettingVault, setResettingVault] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [reloadingDisk, setReloadingDisk] = useState(false);

  const serializedSettings = useMemo(
    () => serializeSettingsJson(settings),
    [settings]
  );
  const [jsonDraft, setJsonDraft] = useState<string>(serializedSettings);
  const [jsonDirty, setJsonDirty] = useState(false);

  // Sync initialSection whenever dialog opens or caller explicitly requests a section.
  useEffect(() => {
    if (open) {
      setActiveSection(initialSection);
      setConfirmReset(false);
      setConfirmVaultReset(false);
    }
  }, [open, initialSection]);

  useEffect(() => {
    if (vaultState === "none") {
      setConfirmVaultReset(false);
    }
  }, [vaultState]);

  // Keep JSON draft synced with live settings when user has not edited JSON manually.
  useEffect(() => {
    if (!jsonDirty) {
      setJsonDraft(serializedSettings);
    }
  }, [serializedSettings, jsonDirty]);

  const jsonValidation = useMemo(
    () => validateSettingsJson(jsonDraft),
    [jsonDraft]
  );

  const effectiveExportDir =
    settings.exportDir.trim() || desktopPaths?.exportsDir || "~/.rawmd/exports";

  const handleCopyText = useCallback(async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1600);
    } catch {
      // Ignore clipboard permission errors.
    }
  }, []);

  const handleBrowseExportDir = async () => {
    try {
      const picked = await pickOfflineDirectory(
        "Select export directory",
        settings.exportDir.trim() || desktopPaths?.exportsDir || ""
      );
      if (picked) {
        onChange({ exportDir: picked });
      }
    } catch {
      // Ignore canceled or unavailable picker.
    }
  };

  const handleJsonChange = useCallback(
    (next: string) => {
      setJsonDraft(next);
      setJsonDirty(next !== serializedSettings);
    },
    [serializedSettings]
  );

  const handleApplyJson = useCallback(() => {
    if (!jsonDirty) return;
    const res = validateSettingsJson(jsonDraft);
    if (!res.ok) return;
    onReplaceSettings(res.settings);
    const canonical = serializeSettingsJson(res.settings);
    setJsonDraft(canonical);
    setJsonDirty(false);
    onNotify(
      desktop ? "Saved settings.json" : "Applied settings JSON to browser storage"
    );
  }, [jsonDirty, jsonDraft, onReplaceSettings, onNotify, desktop]);

  const handleFormatJson = useCallback(() => {
    try {
      const parsed = JSON.parse(jsonDraft);
      const formatted = `${JSON.stringify(parsed, null, 2)}\n`;
      setJsonDraft(formatted);
      setJsonDirty(formatted !== serializedSettings);
    } catch {
      // Formatting disabled when JSON syntax is invalid.
    }
  }, [jsonDraft, serializedSettings]);

  const handleRevertJson = useCallback(() => {
    setJsonDraft(serializedSettings);
    setJsonDirty(false);
  }, [serializedSettings]);

  const handleReloadJson = useCallback(async () => {
    if (!desktop) {
      setJsonDraft(serializedSettings);
      setJsonDirty(false);
      onNotify("Synced JSON from active settings");
      return;
    }
    setReloadingDisk(true);
    try {
      const loaded = await loadSettingsAsync("desktop");
      onReplaceSettings(loaded);
      const formatted = serializeSettingsJson(loaded);
      setJsonDraft(formatted);
      setJsonDirty(false);
      onNotify("Reloaded ~/.rawmd/settings.json from disk");
    } catch {
      onNotify("Could not reload settings.json from disk");
    } finally {
      setReloadingDisk(false);
    }
  }, [desktop, serializedSettings, onReplaceSettings, onNotify]);

  const handleResetAllDefaults = () => {
    onReplaceSettings({ ...DEFAULT_EDITOR_SETTINGS });
    setJsonDraft(serializeSettingsJson(DEFAULT_EDITOR_SETTINGS));
    setJsonDirty(false);
    setConfirmReset(false);
    onNotify("Restored default settings");
  };

  const handleConfirmVaultReset = async () => {
    if (!onResetVault) return;
    setResettingVault(true);
    try {
      await onResetVault();
      setConfirmVaultReset(false);
    } finally {
      setResettingVault(false);
    }
  };

  const canFormatJson = useMemo(() => {
    try {
      JSON.parse(jsonDraft);
      return true;
    } catch {
      return false;
    }
  }, [jsonDraft]);

  return (
    <AppModal
      open={open}
      onOpenChange={onOpenChange}
      title="Settings"
      icon={<SlidersHorizontal size={15} className={styles.titleIcon} />}
      headerExtra={<span className={styles.dragHint}>Drag header to move</span>}
      closeLabel="Close settings"
      size="lg"
      backdrop="light"
      unpaddedBody
      popupClassName={styles.settingsPopup}
      footer={
        <>
          <div className={modalClasses.footerGroup}>
            {confirmReset ? (
              <div className={styles.resetConfirmGroup}>
                <span className={styles.resetPrompt}>Restore defaults?</span>
                <button
                  type="button"
                  className={modalClasses.dangerButton}
                  onClick={handleResetAllDefaults}
                >
                  Confirm Reset
                </button>
                <button
                  type="button"
                  className={modalClasses.secondaryButton}
                  onClick={() => setConfirmReset(false)}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button
                type="button"
                className={modalClasses.secondaryButton}
                onClick={() => setConfirmReset(true)}
              >
                <RotateCcw size={12} />
                <span>Reset Defaults</span>
              </button>
            )}
          </div>

          <div className={modalClasses.footerGroup}>
            <AppModalClose className={modalClasses.primaryButton}>
              Done
            </AppModalClose>
          </div>
        </>
      }
    >
      <Tabs.Root
            value={activeSection}
            onValueChange={(v) => setActiveSection(v as SettingsSectionId)}
            orientation="vertical"
            className={styles.contentShell}
          >
            <Tabs.List className={styles.navRail} aria-label="Settings sections">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <Tabs.Tab
                    key={item.id}
                    value={item.id}
                    className={styles.navItem}
                  >
                    <Icon size={14} className={styles.navIcon} />
                    <span className={styles.navLabel}>{item.label}</span>
                    {item.id === "json" && jsonDirty && (
                      <span
                        className={styles.navDirtyDot}
                        aria-label="Unsaved JSON edits"
                      />
                    )}
                  </Tabs.Tab>
                );
              })}
            </Tabs.List>

            <div className={styles.panelContainer}>
              {/* Appearance */}
              <Tabs.Panel value="appearance" className={styles.panel}>
                <div className={styles.sectionHeader}>
                  <h3 className={styles.sectionTitle}>Appearance</h3>
                  <p className={styles.sectionDesc}>
                    Choose a color palette and configure workspace chrome.
                  </p>
                </div>

                <div className={styles.group}>
                  <div className={styles.fieldLabel}>Theme</div>
                  <ToggleGroup
                    className={styles.themeGrid}
                    value={[settings.theme]}
                    onValueChange={(next) => {
                      const chosen = next[0] as EditorThemeId | undefined;
                      if (chosen) onChange({ theme: chosen });
                    }}
                  >
                    {THEMES.map((theme) => (
                      <Toggle
                        key={theme.id}
                        value={theme.id}
                        className={styles.themeCard}
                      >
                        <div className={styles.swatchRow} aria-hidden="true">
                          {theme.swatches.map((hex, i) => (
                            <span
                              key={i}
                              className={styles.swatchDot}
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                        </div>
                        <span className={styles.themeName}>{theme.label}</span>
                        <span className={styles.themeSub}>{theme.subtitle}</span>
                      </Toggle>
                    ))}
                  </ToggleGroup>
                </div>

                <div className={styles.group}>
                  <div className={styles.rangeHeader}>
                    <span className={styles.fieldLabel}>Sidebar Width</span>
                    <div className={styles.rangeValueRow}>
                      <span className={styles.monoValue}>
                        {settings.sidebarWidth}px
                      </span>
                      {settings.sidebarWidth !==
                        DEFAULT_EDITOR_SETTINGS.sidebarWidth && (
                        <AppTooltip content="Reset sidebar width to 336px">
                          <button
                            type="button"
                            className={styles.inlineIconBtn}
                            onClick={() =>
                              onChange({
                                sidebarWidth:
                                  DEFAULT_EDITOR_SETTINGS.sidebarWidth,
                              })
                            }
                            aria-label="Reset sidebar width"
                          >
                            <RotateCcw size={12} />
                          </button>
                        </AppTooltip>
                      )}
                    </div>
                  </div>
                  <Slider.Root
                    min={SIDEBAR_WIDTH_MIN}
                    max={SIDEBAR_WIDTH_MAX}
                    step={4}
                    value={settings.sidebarWidth}
                    onValueChange={(val) =>
                      onChange({
                        sidebarWidth: Array.isArray(val) ? val[0] : val,
                      })
                    }
                  >
                    <Slider.Control className={styles.sliderControl}>
                      <Slider.Track className={styles.sliderTrack}>
                        <Slider.Indicator className={styles.sliderIndicator} />
                        <Slider.Thumb
                          className={styles.sliderThumb}
                          aria-label="Sidebar width"
                        />
                      </Slider.Track>
                    </Slider.Control>
                  </Slider.Root>
                </div>

                <div className={styles.divider} />

                <label className={styles.switchRow}>
                  <div className={styles.switchMeta}>
                    <span className={styles.switchTitle}>
                      Zen Mode
                      <kbd className={styles.kbd}>{mod}+\</kbd>
                    </span>
                    <span className={styles.switchDesc}>
                      Hide the header, activity rail, sidebar, and status bar for
                      distraction-free writing.
                    </span>
                  </div>
                  <Switch.Root
                    className={styles.switchRoot}
                    checked={settings.zenMode}
                    onCheckedChange={(checked) => onChange({ zenMode: checked })}
                  >
                    <Switch.Thumb className={styles.switchThumb} />
                  </Switch.Root>
                </label>
              </Tabs.Panel>

              {/* Typography */}
              <Tabs.Panel value="typography" className={styles.panel}>
                <div className={styles.sectionHeader}>
                  <h3 className={styles.sectionTitle}>Typography</h3>
                  <p className={styles.sectionDesc}>
                    Tune editor font family, scale, rhythm, and reading measure.
                  </p>
                </div>

                <div className={styles.group}>
                  <div className={styles.fieldLabel}>Font Family</div>
                  <ToggleGroup
                    className={styles.gridThree}
                    value={[settings.fontFamily]}
                    onValueChange={(next) => {
                      const chosen = next[0] as EditorFontFamily | undefined;
                      if (chosen) onChange({ fontFamily: chosen });
                    }}
                  >
                    {FONTS.map((font) => (
                      <Toggle
                        key={font.id}
                        value={font.id}
                        className={styles.choiceCard}
                      >
                        <span className={styles.choiceTitle}>{font.label}</span>
                        <span className={styles.choiceSub}>{font.sample}</span>
                      </Toggle>
                    ))}
                  </ToggleGroup>
                </div>

                <div className={styles.group}>
                  <div className={styles.rangeHeader}>
                    <span className={styles.fieldLabel}>Font Size</span>
                    <span className={styles.monoValue}>{settings.fontSize}px</span>
                  </div>
                  <Slider.Root
                    min={FONT_SIZE_MIN}
                    max={FONT_SIZE_MAX}
                    step={1}
                    value={settings.fontSize}
                    onValueChange={(val) =>
                      onChange({ fontSize: Array.isArray(val) ? val[0] : val })
                    }
                  >
                    <Slider.Control className={styles.sliderControl}>
                      <Slider.Track className={styles.sliderTrack}>
                        <Slider.Indicator className={styles.sliderIndicator} />
                        <Slider.Thumb
                          className={styles.sliderThumb}
                          aria-label="Font size"
                        />
                      </Slider.Track>
                    </Slider.Control>
                  </Slider.Root>
                </div>

                <div className={styles.group}>
                  <div className={styles.rangeHeader}>
                    <span className={styles.fieldLabel}>Line Height</span>
                    <span className={styles.monoValue}>
                      {settings.lineHeight.toFixed(2)}
                    </span>
                  </div>
                  <Slider.Root
                    min={LINE_HEIGHT_MIN}
                    max={LINE_HEIGHT_MAX}
                    step={0.05}
                    value={settings.lineHeight}
                    onValueChange={(val) =>
                      onChange({
                        lineHeight: Array.isArray(val) ? val[0] : val,
                      })
                    }
                  >
                    <Slider.Control className={styles.sliderControl}>
                      <Slider.Track className={styles.sliderTrack}>
                        <Slider.Indicator className={styles.sliderIndicator} />
                        <Slider.Thumb
                          className={styles.sliderThumb}
                          aria-label="Line height"
                        />
                      </Slider.Track>
                    </Slider.Control>
                  </Slider.Root>
                </div>

                <div className={styles.group}>
                  <div className={styles.fieldLabel}>Line Width (Measure)</div>
                  <ToggleGroup
                    className={styles.gridFour}
                    value={[settings.lineMeasure]}
                    onValueChange={(next) => {
                      const chosen = next[0] as EditorLineMeasure | undefined;
                      if (chosen) onChange({ lineMeasure: chosen });
                    }}
                  >
                    {MEASURES.map((measure) => (
                      <Toggle
                        key={measure.id}
                        value={measure.id}
                        className={styles.choiceButton}
                      >
                        {measure.label}
                      </Toggle>
                    ))}
                  </ToggleGroup>
                </div>

                <div className={styles.specimenBox}>
                  <div className={styles.specimenLabel}>Live Specimen</div>
                  <p
                    className={styles.specimenText}
                    style={{
                      fontFamily: FONT_PREVIEW_STACK[settings.fontFamily],
                      fontSize: `${settings.fontSize}px`,
                      lineHeight: settings.lineHeight,
                    }}
                  >
                    # Chapter One — The quick brown fox leaps cleanly across
                    drafts, **bold** passages, and `inline code`.
                  </p>
                </div>
              </Tabs.Panel>

              {/* Editor */}
              <Tabs.Panel value="editor" className={styles.panel}>
                <div className={styles.sectionHeader}>
                  <h3 className={styles.sectionTitle}>Editor</h3>
                  <p className={styles.sectionDesc}>
                    Adjust line gutters, wrapping, and scrolling ergonomics.
                  </p>
                </div>

                <div className={styles.switchList}>
                  <label className={styles.switchRow}>
                    <div className={styles.switchMeta}>
                      <span className={styles.switchTitle}>Line numbers</span>
                      <span className={styles.switchDesc}>
                        Display line numbers in the left editor gutter.
                      </span>
                    </div>
                    <Switch.Root
                      className={styles.switchRoot}
                      checked={settings.lineNumbers}
                      onCheckedChange={(checked) =>
                        onChange({ lineNumbers: checked })
                      }
                    >
                      <Switch.Thumb className={styles.switchThumb} />
                    </Switch.Root>
                  </label>

                  <label className={styles.switchRow}>
                    <div className={styles.switchMeta}>
                      <span className={styles.switchTitle}>Soft word wrap</span>
                      <span className={styles.switchDesc}>
                        Wrap long paragraphs cleanly within the chosen line
                        measure.
                      </span>
                    </div>
                    <Switch.Root
                      className={styles.switchRoot}
                      checked={settings.wordWrap}
                      onCheckedChange={(checked) =>
                        onChange({ wordWrap: checked })
                      }
                    >
                      <Switch.Thumb className={styles.switchThumb} />
                    </Switch.Root>
                  </label>

                  <label className={styles.switchRow}>
                    <div className={styles.switchMeta}>
                      <span className={styles.switchTitle}>
                        Typewriter scroll
                      </span>
                      <span className={styles.switchDesc}>
                        Keep the active typing line centered vertically in the
                        viewport.
                      </span>
                    </div>
                    <Switch.Root
                      className={styles.switchRoot}
                      checked={settings.typewriterMode}
                      onCheckedChange={(checked) =>
                        onChange({ typewriterMode: checked })
                      }
                    >
                      <Switch.Thumb className={styles.switchThumb} />
                    </Switch.Root>
                  </label>
                </div>
              </Tabs.Panel>

              {/* Storage & Export */}
              <Tabs.Panel value="storage" className={styles.panel}>
                <div className={styles.sectionHeader}>
                  <h3 className={styles.sectionTitle}>Storage &amp; Export</h3>
                  <p className={styles.sectionDesc}>
                    {desktop
                      ? "Manage desktop export destinations and inspect ~/.rawmd/ config paths."
                      : "Manage your browser credential vault, settings storage, and exports."}
                  </p>
                </div>

                {desktop ? (
                  <>
                    <div className={styles.group}>
                      <div className={styles.fieldLabel}>Export Folder</div>
                      <div className={styles.exportRow}>
                        <input
                          type="text"
                          className={styles.exportPath}
                          value={settings.exportDir}
                          placeholder={
                            desktopPaths?.exportsDir || "~/.rawmd/exports"
                          }
                          onChange={(e) =>
                            onChange({ exportDir: e.target.value })
                          }
                          aria-label="Export folder path"
                        />
                        <AppTooltip
                          content={`Browse (${effectiveExportDir})`}
                          side="top"
                        >
                          <button
                            type="button"
                            className={styles.exportActionButton}
                            onClick={() => void handleBrowseExportDir()}
                            aria-label="Browse export folder"
                          >
                            <FolderOpen size={13} />
                            <span>Browse</span>
                          </button>
                        </AppTooltip>
                        {settings.exportDir.trim() !== "" && (
                          <AppTooltip
                            content="Reset to ~/.rawmd/exports"
                            side="top"
                          >
                            <button
                              type="button"
                              className={styles.exportActionButton}
                              onClick={() => onChange({ exportDir: "" })}
                              aria-label="Reset export folder"
                            >
                              <RotateCcw size={12} />
                            </button>
                          </AppTooltip>
                        )}
                      </div>
                    </div>

                    {desktopPaths && (
                      <div className={styles.group}>
                        <div className={styles.fieldLabel}>
                          Desktop Configuration Files
                        </div>
                        <div className={styles.pathsCard}>
                          {(
                            [
                              ["settings", "Settings JSON", desktopPaths.settingsFile],
                              ["mounts", "Mounts JSON", desktopPaths.mountsFile],
                              ["storage", "Default Workspace", desktopPaths.storageDir],
                              ["exports", "Default Exports", desktopPaths.exportsDir],
                            ] as const
                          ).map(([key, label, pathVal]) => (
                            <div key={key} className={styles.pathRow}>
                              <span className={styles.pathRowLabel}>{label}</span>
                              <code className={styles.pathRowValue} title={pathVal}>
                                {pathVal}
                              </code>
                              <AppTooltip content={`Copy ${label} path`} side="top">
                                <button
                                  type="button"
                                  className={styles.inlineIconBtn}
                                  onClick={() => void handleCopyText(key, pathVal)}
                                  aria-label={`Copy ${label} path`}
                                >
                                  {copiedKey === key ? (
                                    <Check size={12} />
                                  ) : (
                                    <Copy size={12} />
                                  )}
                                </button>
                              </AppTooltip>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className={styles.group}>
                      <div className={styles.fieldLabel}>
                        Browser Credential Vault
                      </div>
                      <div className={styles.vaultCard}>
                        <div className={styles.vaultStatusRow}>
                          <div className={styles.vaultTitleGroup}>
                            {vaultState === "locked" ? (
                              <Lock
                                size={14}
                                className={styles.vaultIconLocked}
                              />
                            ) : vaultState === "unlocked" ? (
                              <LockOpen
                                size={14}
                                className={styles.vaultIconUnlocked}
                              />
                            ) : (
                              <ShieldCheck
                                size={14}
                                className={styles.vaultIconNeutral}
                              />
                            )}
                            <span className={styles.vaultCardTitle}>
                              Encrypted Remote Credentials
                            </span>
                          </div>
                          <span
                            className={
                              vaultState === "locked"
                                ? styles.vaultPillLocked
                                : vaultState === "unlocked"
                                  ? styles.vaultPillUnlocked
                                  : styles.vaultPillNeutral
                            }
                          >
                            {vaultState === "locked"
                              ? `Locked · ${vaultMountCount} saved`
                              : vaultState === "unlocked"
                                ? `Unlocked · ${vaultMountCount} saved`
                                : "Not configured"}
                          </span>
                        </div>

                        <p className={styles.infoText}>
                          {vaultState === "none"
                            ? "No encrypted S3 or WebDAV credentials are saved in this browser. Choosing Encrypted Vault when mounting a remote directory creates one shared browser vault."
                            : vaultState === "locked"
                              ? "Saved S3 and WebDAV credentials are encrypted in IndexedDB (Argon2id + AES-256-GCM). Unlock once to access all saved remote mounts for this session."
                              : "Your vault is unlocked in memory for this browser session. Lock it to clear decrypted credentials from RAM immediately."}
                        </p>

                        {vaultState !== "none" && (
                          <>
                            <div className={styles.vaultActionsRow}>
                              {vaultState === "locked" && onUnlockVault && (
                                <button
                                  type="button"
                                  className={modalClasses.primaryButton}
                                  onClick={onUnlockVault}
                                >
                                  <LockOpen size={12} />
                                  <span>Unlock Vault</span>
                                </button>
                              )}

                              {vaultState === "unlocked" && onLockVault && (
                                <button
                                  type="button"
                                  className={modalClasses.secondaryButton}
                                  onClick={onLockVault}
                                >
                                  <Lock size={12} />
                                  <span>Lock Now</span>
                                </button>
                              )}

                              {onResetVault &&
                                (confirmVaultReset ? (
                                  <div className={styles.resetConfirmGroup}>
                                    <span className={styles.resetPrompt}>
                                      Clear saved credentials?
                                    </span>
                                    <button
                                      type="button"
                                      className={modalClasses.dangerButton}
                                      disabled={resettingVault}
                                      onClick={() =>
                                        void handleConfirmVaultReset()
                                      }
                                    >
                                      {resettingVault
                                        ? "Resetting…"
                                        : "Confirm Reset"}
                                    </button>
                                    <button
                                      type="button"
                                      className={modalClasses.secondaryButton}
                                      disabled={resettingVault}
                                      onClick={() =>
                                        setConfirmVaultReset(false)
                                      }
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    className={modalClasses.secondaryButton}
                                    onClick={() => setConfirmVaultReset(true)}
                                  >
                                    <Trash2 size={12} />
                                    <span>Reset Vault</span>
                                  </button>
                                ))}
                            </div>

                            <p className={styles.vaultFootnote}>
                              Forgot your passphrase? Reset Vault clears saved
                              encrypted credentials from IndexedDB while leaving
                              mounted directories in the sidebar so you can
                              unmount them or re-add credentials.
                            </p>
                          </>
                        )}
                      </div>
                    </div>

                    <div className={styles.group}>
                      <div className={styles.fieldLabel}>
                        Browser Storage &amp; Exports
                      </div>
                      <div className={styles.infoCard}>
                        <p className={styles.infoText}>
                          In the client-side Web runtime, settings are persisted
                          locally in your browser&apos;s{" "}
                          <code>localStorage</code> under{" "}
                          <code>rawmd.editor.settings.v1</code>.
                        </p>
                        <p className={styles.infoText}>
                          File and ZIP exports download directly through your
                          browser. Use the <strong>Settings JSON</strong>{" "}
                          section to inspect, copy, or edit the full settings
                          payload.
                        </p>
                      </div>
                    </div>
                  </>
                )}
              </Tabs.Panel>

              {/* Settings JSON */}
              <Tabs.Panel value="json" className={styles.jsonPanel}>
                <div className={styles.jsonTopBar}>
                  <div className={styles.jsonPathMeta}>
                    <code className={styles.jsonPathLabel}>
                      {desktop
                        ? desktopPaths?.settingsFile || "~/.rawmd/settings.json"
                        : "localStorage · rawmd.editor.settings.v1"}
                    </code>
                    {jsonDirty && (
                      <span className={styles.unsavedPill}>Unsaved</span>
                    )}
                  </div>

                  <div className={styles.jsonActions}>
                    <AppTooltip content="Format JSON" side="top">
                      <button
                        type="button"
                        className={styles.toolbarBtn}
                        onClick={handleFormatJson}
                        disabled={!canFormatJson}
                      >
                        <Sparkles size={12} />
                        <span>Format</span>
                      </button>
                    </AppTooltip>

                    <AppTooltip content="Copy JSON" side="top">
                      <button
                        type="button"
                        className={styles.toolbarBtn}
                        onClick={() => void handleCopyText("json", jsonDraft)}
                      >
                        {copiedKey === "json" ? (
                          <Check size={12} />
                        ) : (
                          <Copy size={12} />
                        )}
                        <span>{copiedKey === "json" ? "Copied" : "Copy"}</span>
                      </button>
                    </AppTooltip>

                    <AppTooltip
                      content={
                        desktop
                          ? "Reload from ~/.rawmd/settings.json"
                          : "Sync from active settings"
                      }
                      side="top"
                    >
                      <button
                        type="button"
                        className={styles.toolbarBtn}
                        onClick={() => void handleReloadJson()}
                        disabled={reloadingDisk}
                      >
                        <RefreshCw size={12} />
                        <span>Reload</span>
                      </button>
                    </AppTooltip>

                    {jsonDirty && (
                      <AppTooltip content="Discard unsaved JSON edits" side="top">
                        <button
                          type="button"
                          className={styles.toolbarBtn}
                          onClick={handleRevertJson}
                        >
                          <Undo2 size={12} />
                          <span>Revert</span>
                        </button>
                      </AppTooltip>
                    )}

                    <AppTooltip
                      content={`Apply & Save (${mod}+Enter)`}
                      side="top"
                    >
                      <button
                        type="button"
                        className={styles.applyJsonBtn}
                        onClick={handleApplyJson}
                        disabled={!jsonDirty || !jsonValidation.ok}
                      >
                        <Save size={12} />
                        <span>Apply</span>
                      </button>
                    </AppTooltip>
                  </div>
                </div>

                <div className={styles.jsonEditorFrame}>
                  {activeSection === "json" && (
                    <JsonCodeMirror
                      value={jsonDraft}
                      theme={settings.theme}
                      onChange={handleJsonChange}
                      onApplyShortcut={handleApplyJson}
                    />
                  )}
                </div>

                {!jsonValidation.ok ? (
                  <div className={styles.validationErrorBox} role="alert">
                    <AlertCircle size={14} className={styles.statusIcon} />
                    <div className={styles.validationList}>
                      {jsonValidation.errors.map((err, i) => (
                        <div key={i}>{err}</div>
                      ))}
                    </div>
                  </div>
                ) : jsonValidation.warnings.length > 0 ? (
                  <div className={styles.validationWarnBox}>
                    <AlertTriangle size={14} className={styles.statusIcon} />
                    <div className={styles.validationList}>
                      {jsonValidation.warnings.map((warn, i) => (
                        <div key={i}>{warn}</div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className={styles.validationOkBox}>
                    <Check size={13} className={styles.statusIcon} />
                    <span>
                      Valid settings JSON
                      {jsonDirty ? ` — press ${mod}+Enter or click Apply to save.` : "."}
                    </span>
                  </div>
                )}
              </Tabs.Panel>
            </div>
          </Tabs.Root>
    </AppModal>
  );
}
