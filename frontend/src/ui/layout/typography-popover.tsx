import { Popover } from "@base-ui/react/popover";
import { Slider } from "@base-ui/react/slider";
import { Switch } from "@base-ui/react/switch";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { FolderOpen, RotateCcw, SlidersHorizontal } from "lucide-react";
import { pickOfflineDirectory } from "@/core/vfs/offline/offline-provider";
import type {
  EditorFontFamily,
  EditorLineMeasure,
  EditorSettings,
  EditorThemeId,
} from "@/editor/types";
import { isDesktopRuntime } from "@/platform/runtime";
import { AppTooltip } from "@/ui/common/app-tooltip";
import styles from "./typography-popover.module.css";

interface TypographyPopoverProps {
  settings: EditorSettings;
  defaultExportDir?: string | null;
  onChange: (patch: Partial<EditorSettings>) => void;
}

const THEMES: Array<{ id: EditorThemeId; label: string }> = [
  { id: "dark", label: "Midnight" },
  { id: "light", label: "Paper" },
  { id: "sepia", label: "Sepia" },
  { id: "true-black", label: "True Black" },
];

const FONTS: Array<{ id: EditorFontFamily; label: string }> = [
  { id: "mono", label: "Mono" },
  { id: "duo", label: "Duo" },
  { id: "proportional", label: "Sans" },
];

const MEASURES: Array<{ id: EditorLineMeasure; label: string }> = [
  { id: "narrow", label: "64ch" },
  { id: "comfortable", label: "78ch" },
  { id: "wide", label: "96ch" },
  { id: "full", label: "Full" },
];

export function TypographyPopover({
  settings,
  defaultExportDir,
  onChange,
}: TypographyPopoverProps) {
  const desktop = isDesktopRuntime();
  const effectiveExportDir =
    settings.exportDir.trim() || defaultExportDir || "~/.rawmd/exports";

  const handleBrowseExportDir = async () => {
    try {
      const picked = await pickOfflineDirectory(
        "Select export directory",
        settings.exportDir.trim() || defaultExportDir || ""
      );
      if (picked) {
        onChange({ exportDir: picked });
      }
    } catch {
      // Ignore canceled or unavailable picker.
    }
  };

  return (
    <Popover.Root>
      <AppTooltip content="Settings">
        <Popover.Trigger className={styles.triggerButton}>
          <SlidersHorizontal className={styles.triggerIcon} />
          <span className={styles.triggerLabel}>Settings</span>
        </Popover.Trigger>
      </AppTooltip>

      <Popover.Portal>
        <Popover.Positioner
          side="bottom"
          align="end"
          sideOffset={8}
          className={styles.positioner}
        >
          <Popover.Popup className={styles.popup}>
            <div className={styles.header}>
              <Popover.Title className={styles.title}>
                Appearance &amp; Typography
              </Popover.Title>
              <Popover.Close className={styles.closeButton}>Esc</Popover.Close>
            </div>

            <div className={styles.sections}>
              <div>
                <div className={styles.label}>Theme</div>
                <ToggleGroup
                  className={styles.gridFour}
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
                      className={styles.choiceButton}
                    >
                      {theme.label}
                    </Toggle>
                  ))}
                </ToggleGroup>
              </div>

              <div>
                <div className={styles.label}>Font Family</div>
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
                      className={styles.choiceButton}
                    >
                      {font.label}
                    </Toggle>
                  ))}
                </ToggleGroup>
              </div>

              <div>
                <div className={styles.rangeHeader}>
                  <span>Font Size</span>
                  <span className={styles.monoValue}>{settings.fontSize}px</span>
                </div>
                <Slider.Root
                  min={12}
                  max={22}
                  step={1}
                  value={settings.fontSize}
                  onValueChange={(val) =>
                    onChange({ fontSize: Array.isArray(val) ? val[0] : val })
                  }
                >
                  <Slider.Control className={styles.sliderControl}>
                    <Slider.Track className={styles.sliderTrack}>
                      <Slider.Indicator className={styles.sliderIndicator} />
                      <Slider.Thumb className={styles.sliderThumb} aria-label="Font size" />
                    </Slider.Track>
                  </Slider.Control>
                </Slider.Root>
              </div>

              <div>
                <div className={styles.rangeHeader}>
                  <span>Line Height</span>
                  <span className={styles.monoValue}>
                    {settings.lineHeight.toFixed(2)}
                  </span>
                </div>
                <Slider.Root
                  min={1.35}
                  max={2.0}
                  step={0.05}
                  value={settings.lineHeight}
                  onValueChange={(val) =>
                    onChange({ lineHeight: Array.isArray(val) ? val[0] : val })
                  }
                >
                  <Slider.Control className={styles.sliderControl}>
                    <Slider.Track className={styles.sliderTrack}>
                      <Slider.Indicator className={styles.sliderIndicator} />
                      <Slider.Thumb className={styles.sliderThumb} aria-label="Line height" />
                    </Slider.Track>
                  </Slider.Control>
                </Slider.Root>
              </div>

              <div>
                <div className={styles.label}>Line Width (Measure)</div>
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

              <div className={styles.toggles}>
                <label className={styles.toggleRow}>
                  <span>Line numbers</span>
                  <Switch.Root
                    className={styles.switchRoot}
                    checked={settings.lineNumbers}
                    onCheckedChange={(checked) => onChange({ lineNumbers: checked })}
                  >
                    <Switch.Thumb className={styles.switchThumb} />
                  </Switch.Root>
                </label>

                <label className={styles.toggleRow}>
                  <span>Soft word wrap</span>
                  <Switch.Root
                    className={styles.switchRoot}
                    checked={settings.wordWrap}
                    onCheckedChange={(checked) => onChange({ wordWrap: checked })}
                  >
                    <Switch.Thumb className={styles.switchThumb} />
                  </Switch.Root>
                </label>

                <label className={styles.toggleRow}>
                  <span>Typewriter scroll</span>
                  <Switch.Root
                    className={styles.switchRoot}
                    checked={settings.typewriterMode}
                    onCheckedChange={(checked) => onChange({ typewriterMode: checked })}
                  >
                    <Switch.Thumb className={styles.switchThumb} />
                  </Switch.Root>
                </label>
              </div>

              {desktop && (
                <div className={styles.exportSection}>
                  <div className={styles.label}>Export Folder</div>
                  <div className={styles.exportRow}>
                    <input
                      type="text"
                      className={styles.exportPath}
                      value={settings.exportDir}
                      placeholder={defaultExportDir || "~/.rawmd/exports"}
                      onChange={(e) => onChange({ exportDir: e.target.value })}
                      aria-label="Export folder path"
                    />
                    <AppTooltip content={`Browse (${effectiveExportDir})`} side="top">
                      <button
                        type="button"
                        className={styles.exportActionButton}
                        onClick={() => void handleBrowseExportDir()}
                        aria-label="Browse export folder"
                      >
                        <FolderOpen size={13} />
                      </button>
                    </AppTooltip>
                    {settings.exportDir.trim() !== "" && (
                      <AppTooltip content="Reset to ~/.rawmd/exports" side="top">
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
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
