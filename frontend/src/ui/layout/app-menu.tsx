import { Menu } from "@base-ui/react/menu";
import {
  Braces,
  Check,
  ChevronDown,
  ChevronRight,
  Info,
  SlidersHorizontal,
  Terminal,
} from "lucide-react";
import { DIALECT_LIST, type DialectId } from "@/core/dialects/types";
import type { EditorSettings } from "@/editor/types";
import { modKeyLabel } from "@/platform/runtime";
import { AppIcon } from "@/ui/common/app-icon";
import type { SettingsSectionId } from "@/ui/modals/settings-modal";
import styles from "./app-menu.module.css";

interface AppMenuProps {
  hasActiveTab: boolean;
  activeDialect: DialectId;
  showSidebar: boolean;
  showPreview: boolean;
  settings: EditorSettings;
  onCreateTab: (dialect: DialectId) => void;
  onSave: () => void;
  onSaveAs: () => void;
  onMountDirectory: () => void;
  onQuickOpen: () => void;
  onCloseActiveTab: () => void;
  onFindReplace: () => void;
  onSearchWorkspace: () => void;
  onFoldAll: () => void;
  onUnfoldAll: () => void;
  onSetShowSidebar: (show: boolean) => void;
  onFocusSidebarTab: (tab: "directories" | "outline") => void;
  onSetShowPreview: (show: boolean) => void;
  onUpdateSettings: (patch: Partial<EditorSettings>) => void;
  onSelectDialect: (dialect: DialectId) => void;
  onOpenConverter: () => void;
  onOpenCommandPalette: () => void;
  onOpenSettings: (section?: SettingsSectionId) => void;
  onOpenAbout: () => void;
}

export function AppMenu({
  hasActiveTab,
  activeDialect,
  showSidebar,
  showPreview,
  settings,
  onCreateTab,
  onSave,
  onSaveAs,
  onMountDirectory,
  onQuickOpen,
  onCloseActiveTab,
  onFindReplace,
  onSearchWorkspace,
  onFoldAll,
  onUnfoldAll,
  onSetShowSidebar,
  onFocusSidebarTab,
  onSetShowPreview,
  onUpdateSettings,
  onSelectDialect,
  onOpenConverter,
  onOpenCommandPalette,
  onOpenSettings,
  onOpenAbout,
}: AppMenuProps) {
  const mod = modKeyLabel();

  return (
    <Menu.Root>
      <Menu.Trigger className={styles.trigger} aria-label="Application menu">
        <AppIcon size={18} className={styles.brandIcon} />
        <span className={styles.brandName}>rawmd</span>
        <ChevronDown size={12} className={styles.triggerChevron} />
      </Menu.Trigger>

      <Menu.Portal>
        <Menu.Positioner
          side="bottom"
          align="start"
          sideOffset={6}
          className={styles.positioner}
        >
          <Menu.Popup className={styles.popup}>
            {/* File */}
            <Menu.SubmenuRoot>
              <Menu.SubmenuTrigger className={styles.item}>
                <span>File</span>
                <ChevronRight size={13} className={styles.submenuArrow} />
              </Menu.SubmenuTrigger>
              <Menu.Portal>
                <Menu.Positioner
                  side="right"
                  align="start"
                  sideOffset={4}
                  className={styles.positioner}
                >
                  <Menu.Popup className={styles.popup}>
                    <Menu.SubmenuRoot>
                      <Menu.SubmenuTrigger className={styles.item}>
                        <span>New Tab</span>
                        <ChevronRight size={13} className={styles.submenuArrow} />
                      </Menu.SubmenuTrigger>
                      <Menu.Portal>
                        <Menu.Positioner
                          side="right"
                          align="start"
                          sideOffset={4}
                          className={styles.positioner}
                        >
                          <Menu.Popup className={styles.popup}>
                            <Menu.Group>
                              <Menu.GroupLabel className={styles.groupLabel}>
                                By Dialect
                              </Menu.GroupLabel>
                              {DIALECT_LIST.map((d) => (
                                <Menu.Item
                                  key={d.id}
                                  className={styles.item}
                                  onClick={() => onCreateTab(d.id)}
                                >
                                  <span>{d.shortLabel}</span>
                                  <span className={styles.shortcut}>
                                    {d.defaultExtension}
                                  </span>
                                </Menu.Item>
                              ))}
                            </Menu.Group>
                          </Menu.Popup>
                        </Menu.Positioner>
                      </Menu.Portal>
                    </Menu.SubmenuRoot>

                    <Menu.Item
                      className={styles.item}
                      disabled={!hasActiveTab}
                      onClick={onSave}
                    >
                      <span>Save</span>
                      <span className={styles.shortcut}>{mod}+S</span>
                    </Menu.Item>

                    <Menu.Item
                      className={styles.item}
                      disabled={!hasActiveTab}
                      onClick={onSaveAs}
                    >
                      <span>Save As…</span>
                    </Menu.Item>

                    <Menu.Separator className={styles.separator} />

                    <Menu.Item
                      className={styles.item}
                      onClick={onMountDirectory}
                    >
                      <span>Mount Directory…</span>
                    </Menu.Item>

                    <Menu.Item className={styles.item} onClick={onQuickOpen}>
                      <span>Quick Open File…</span>
                      <span className={styles.shortcut}>{mod}+P</span>
                    </Menu.Item>

                    <Menu.Separator className={styles.separator} />

                    <Menu.Item
                      className={styles.item}
                      disabled={!hasActiveTab}
                      onClick={onCloseActiveTab}
                    >
                      <span>Close Active Tab</span>
                    </Menu.Item>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.SubmenuRoot>

            {/* Edit */}
            <Menu.SubmenuRoot>
              <Menu.SubmenuTrigger className={styles.item}>
                <span>Edit</span>
                <ChevronRight size={13} className={styles.submenuArrow} />
              </Menu.SubmenuTrigger>
              <Menu.Portal>
                <Menu.Positioner
                  side="right"
                  align="start"
                  sideOffset={4}
                  className={styles.positioner}
                >
                  <Menu.Popup className={styles.popup}>
                    <Menu.Item
                      className={styles.item}
                      disabled={!hasActiveTab}
                      onClick={onFindReplace}
                    >
                      <span>Find &amp; Replace…</span>
                      <span className={styles.shortcut}>{mod}+F</span>
                    </Menu.Item>

                    <Menu.Item
                      className={styles.item}
                      onClick={onSearchWorkspace}
                    >
                      <span>Search Across Directories…</span>
                      <span className={styles.shortcut}>{mod}+Shift+F</span>
                    </Menu.Item>

                    <Menu.Separator className={styles.separator} />

                    <Menu.Item
                      className={styles.item}
                      disabled={!hasActiveTab}
                      onClick={onFoldAll}
                    >
                      <span>Fold All Sections</span>
                    </Menu.Item>

                    <Menu.Item
                      className={styles.item}
                      disabled={!hasActiveTab}
                      onClick={onUnfoldAll}
                    >
                      <span>Unfold All Sections</span>
                    </Menu.Item>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.SubmenuRoot>

            {/* View */}
            <Menu.SubmenuRoot>
              <Menu.SubmenuTrigger className={styles.item}>
                <span>View</span>
                <ChevronRight size={13} className={styles.submenuArrow} />
              </Menu.SubmenuTrigger>
              <Menu.Portal>
                <Menu.Positioner
                  side="right"
                  align="start"
                  sideOffset={4}
                  className={styles.positioner}
                >
                  <Menu.Popup className={styles.popup}>
                    <Menu.CheckboxItem
                      className={styles.checkItem}
                      checked={showSidebar}
                      onCheckedChange={onSetShowSidebar}
                    >
                      <span className={styles.indicatorSlot}>
                        <Menu.CheckboxItemIndicator>
                          <Check size={12} />
                        </Menu.CheckboxItemIndicator>
                      </span>
                      <span className={styles.itemGrow}>Sidebar</span>
                    </Menu.CheckboxItem>

                    <Menu.Item
                      className={styles.indentedItem}
                      onClick={() => onFocusSidebarTab("directories")}
                    >
                      <span>Directories</span>
                    </Menu.Item>

                    <Menu.Item
                      className={styles.indentedItem}
                      onClick={() => onFocusSidebarTab("outline")}
                    >
                      <span>Document Outline</span>
                    </Menu.Item>

                    <Menu.CheckboxItem
                      className={styles.checkItem}
                      checked={showPreview}
                      onCheckedChange={onSetShowPreview}
                    >
                      <span className={styles.indicatorSlot}>
                        <Menu.CheckboxItemIndicator>
                          <Check size={12} />
                        </Menu.CheckboxItemIndicator>
                      </span>
                      <span className={styles.itemGrow}>Split Live Preview</span>
                    </Menu.CheckboxItem>

                    <Menu.Separator className={styles.separator} />

                    <Menu.CheckboxItem
                      className={styles.checkItem}
                      checked={settings.wordWrap}
                      onCheckedChange={(checked) =>
                        onUpdateSettings({ wordWrap: checked })
                      }
                    >
                      <span className={styles.indicatorSlot}>
                        <Menu.CheckboxItemIndicator>
                          <Check size={12} />
                        </Menu.CheckboxItemIndicator>
                      </span>
                      <span className={styles.itemGrow}>Soft Word Wrap</span>
                    </Menu.CheckboxItem>

                    <Menu.CheckboxItem
                      className={styles.checkItem}
                      checked={settings.lineNumbers}
                      onCheckedChange={(checked) =>
                        onUpdateSettings({ lineNumbers: checked })
                      }
                    >
                      <span className={styles.indicatorSlot}>
                        <Menu.CheckboxItemIndicator>
                          <Check size={12} />
                        </Menu.CheckboxItemIndicator>
                      </span>
                      <span className={styles.itemGrow}>Line Numbers</span>
                    </Menu.CheckboxItem>

                    <Menu.CheckboxItem
                      className={styles.checkItem}
                      checked={settings.typewriterMode}
                      onCheckedChange={(checked) =>
                        onUpdateSettings({ typewriterMode: checked })
                      }
                    >
                      <span className={styles.indicatorSlot}>
                        <Menu.CheckboxItemIndicator>
                          <Check size={12} />
                        </Menu.CheckboxItemIndicator>
                      </span>
                      <span className={styles.itemGrow}>Typewriter Scroll</span>
                    </Menu.CheckboxItem>

                    <Menu.CheckboxItem
                      className={styles.checkItem}
                      checked={settings.zenMode}
                      onCheckedChange={(checked) =>
                        onUpdateSettings({ zenMode: checked })
                      }
                    >
                      <span className={styles.indicatorSlot}>
                        <Menu.CheckboxItemIndicator>
                          <Check size={12} />
                        </Menu.CheckboxItemIndicator>
                      </span>
                      <span className={styles.itemGrow}>Zen Mode</span>
                      <span className={styles.shortcut}>{mod}+\</span>
                    </Menu.CheckboxItem>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.SubmenuRoot>

            {/* Dialect */}
            <Menu.SubmenuRoot>
              <Menu.SubmenuTrigger className={styles.item}>
                <span>Dialect</span>
                <ChevronRight size={13} className={styles.submenuArrow} />
              </Menu.SubmenuTrigger>
              <Menu.Portal>
                <Menu.Positioner
                  side="right"
                  align="start"
                  sideOffset={4}
                  className={styles.positioner}
                >
                  <Menu.Popup className={styles.popup}>
                    <Menu.Group>
                      <Menu.GroupLabel className={styles.groupLabel}>
                        Active Document Dialect
                      </Menu.GroupLabel>
                      <Menu.RadioGroup
                        value={activeDialect}
                        onValueChange={(val) =>
                          onSelectDialect(val as DialectId)
                        }
                      >
                        {DIALECT_LIST.map((d) => (
                          <Menu.RadioItem
                            key={d.id}
                            value={d.id}
                            disabled={!hasActiveTab}
                            className={styles.checkItem}
                          >
                            <span className={styles.indicatorSlot}>
                              <Menu.RadioItemIndicator>
                                <Check size={12} />
                              </Menu.RadioItemIndicator>
                            </span>
                            <span className={styles.itemGrow}>
                              {d.shortLabel}
                            </span>
                            <span className={styles.shortcut}>
                              {d.defaultExtension}
                            </span>
                          </Menu.RadioItem>
                        ))}
                      </Menu.RadioGroup>
                    </Menu.Group>

                    <Menu.Separator className={styles.separator} />

                    <Menu.Item
                      className={styles.item}
                      disabled={!hasActiveTab}
                      onClick={onOpenConverter}
                    >
                      <span>Convert Document Dialect…</span>
                    </Menu.Item>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.SubmenuRoot>

            {/* Help */}
            <Menu.SubmenuRoot>
              <Menu.SubmenuTrigger className={styles.item}>
                <span>Help</span>
                <ChevronRight size={13} className={styles.submenuArrow} />
              </Menu.SubmenuTrigger>
              <Menu.Portal>
                <Menu.Positioner
                  side="right"
                  align="start"
                  sideOffset={4}
                  className={styles.positioner}
                >
                  <Menu.Popup className={styles.popup}>
                    <Menu.Item className={styles.item} onClick={onOpenAbout}>
                      <span className={styles.itemWithIcon}>
                        <Info size={13} className={styles.itemIcon} />
                        <span>About rawmd</span>
                      </span>
                    </Menu.Item>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.SubmenuRoot>

            <Menu.Separator className={styles.separator} />

            <Menu.Item className={styles.item} onClick={onOpenCommandPalette}>
              <span className={styles.itemWithIcon}>
                <Terminal size={13} className={styles.itemIcon} />
                <span>Command Palette…</span>
              </span>
              <span className={styles.shortcut}>{mod}+Shift+P</span>
            </Menu.Item>

            <Menu.Item
              className={styles.item}
              onClick={() => onOpenSettings("appearance")}
            >
              <span className={styles.itemWithIcon}>
                <SlidersHorizontal size={13} className={styles.itemIcon} />
                <span>Settings…</span>
              </span>
              <span className={styles.shortcut}>{mod}+,</span>
            </Menu.Item>

            <Menu.Item
              className={styles.item}
              onClick={() => onOpenSettings("json")}
            >
              <span className={styles.itemWithIcon}>
                <Braces size={13} className={styles.itemIcon} />
                <span>Edit settings.json…</span>
              </span>
            </Menu.Item>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
