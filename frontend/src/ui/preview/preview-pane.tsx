import { Menu } from "@base-ui/react/menu";
import { Toggle } from "@base-ui/react/toggle";
import { ToggleGroup } from "@base-ui/react/toggle-group";
import { AlertTriangle, Check, ChevronDown, Copy } from "lucide-react";
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import {
  buildClipboardPayload,
  copyPayloadToClipboard,
  renderDialectPreview,
  type ExportVariant,
} from "@/core/dialects/engine";
import { sanitizePreviewHtml } from "@/core/dialects/sanitize-preview";
import { DIALECT_META, type DialectId } from "@/core/dialects/types";
import type { AssetBlobCache } from "@/core/vfs/asset-cache";
import { isExternalUrl, isUnsafeUri } from "@/core/vfs/path-utils";
import type { DirectoryProvider } from "@/core/vfs/types";
import type { EditorThemeId } from "@/editor/types";
import styles from "./preview-pane.module.css";

export interface PreviewPaneHandle {
  scrollToRatio(ratio: number): void;
}

interface PreviewPaneProps {
  source: string;
  dialect: DialectId;
  documentPath: string;
  provider: DirectoryProvider | null;
  assetCache: AssetBlobCache;
  appTheme: EditorThemeId;
  onScrollRatio?: (ratio: number) => void;
  onNotify: (message: string) => void;
}

const PREVIEW_THEMES: Array<{ id: EditorThemeId; label: string }> = [
  { id: "dark", label: "Midnight" },
  { id: "light", label: "Paper" },
  { id: "sepia", label: "Sepia" },
  { id: "true-black", label: "True Black" },
];

export const PreviewPane = forwardRef<PreviewPaneHandle, PreviewPaneProps>(
  function PreviewPane(
    {
      source,
      dialect,
      documentPath,
      provider,
      assetCache,
      appTheme,
      onScrollRatio,
      onNotify,
    },
    ref
  ) {
    const [renderedHtml, setRenderedHtml] = useState("");
    const [previewTheme, setPreviewTheme] = useState<EditorThemeId>(appTheme);
    const [copiedRecently, setCopiedRecently] = useState(false);
    const [copyWarning, setCopyWarning] = useState<string | null>(null);

    const scrollRef = useRef<HTMLDivElement | null>(null);
    const contentRef = useRef<HTMLDivElement | null>(null);
    const ignoreScrollRef = useRef(false);

    useEffect(() => {
      setPreviewTheme(appTheme);
    }, [appTheme]);

    useImperativeHandle(ref, () => ({
      scrollToRatio(ratio: number) {
        const el = scrollRef.current;
        if (!el) return;
        const maxScroll = el.scrollHeight - el.clientHeight;
        if (maxScroll <= 0) return;
        ignoreScrollRef.current = true;
        el.scrollTop = Math.round(maxScroll * Math.max(0, Math.min(1, ratio)));
        requestAnimationFrame(() => {
          ignoreScrollRef.current = false;
        });
      },
    }));

    // Render and DOMPurify-sanitize preview HTML (debounced for large chapters).
    useEffect(() => {
      let cancelled = false;
      const timer = window.setTimeout(() => {
        void (async () => {
          try {
            const raw = await renderDialectPreview(dialect, source);
            const clean = sanitizePreviewHtml(raw);
            if (!cancelled) {
              setRenderedHtml(clean);
            }
          } catch {
            if (!cancelled) {
              setRenderedHtml("<p>Preview rendering error.</p>");
            }
          }
        })();
      }, 120);

      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }, [dialect, source]);

    // Resolve relative VFS images to cached revocable blob: URLs inside preview DOM.
    useEffect(() => {
      const container = contentRef.current;
      if (!container) return;

      let cancelled = false;
      const images = Array.from(container.querySelectorAll("img"));

      for (const img of images) {
        const rawSrc = img.getAttribute("src")?.trim() ?? "";
        if (!rawSrc || isUnsafeUri(rawSrc)) {
          img.removeAttribute("src");
          continue;
        }
        if (isExternalUrl(rawSrc) || rawSrc.startsWith("blob:")) {
          continue;
        }
        if (!provider) {
          continue;
        }

        void assetCache
          .resolveImageSrc(provider, documentPath, rawSrc)
          .then((resolvedUrl) => {
            if (!cancelled && resolvedUrl) {
              img.setAttribute("src", resolvedUrl);
            }
          });
      }

      return () => {
        cancelled = true;
      };
    }, [renderedHtml, provider, documentPath, assetCache]);

    const handleCopy = useCallback(
      async (variant: ExportVariant) => {
        try {
          const payload = await buildClipboardPayload(dialect, source, variant);
          await copyPayloadToClipboard(payload);
          setCopyWarning(payload.exportWarning ?? null);
          setCopiedRecently(true);
          window.setTimeout(() => setCopiedRecently(false), 1800);
          onNotify(
            payload.exportWarning
              ? `Copied ${payload.label} (with local image warning)`
              : `Copied ${payload.label}`
          );
        } catch (err) {
          onNotify(err instanceof Error ? err.message : "Clipboard copy failed");
        }
      },
      [dialect, source, onNotify]
    );

    const handleContentClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      const spoiler = target?.closest(".reddit-spoiler, .discord-spoiler") as HTMLElement | null;
      if (spoiler) {
        const revealed = spoiler.getAttribute("data-revealed") === "true";
        spoiler.setAttribute("data-revealed", revealed ? "false" : "true");
      }
    };

    const handleScroll = () => {
      if (ignoreScrollRef.current || !onScrollRatio || !scrollRef.current) {
        return;
      }
      const el = scrollRef.current;
      const maxScroll = el.scrollHeight - el.clientHeight;
      if (maxScroll > 0) {
        onScrollRatio(el.scrollTop / maxScroll);
      }
    };

    const primaryCopyLabel =
      dialect === "royalroad"
        ? "Copy Rich HTML"
        : dialect === "reddit"
          ? "Copy Reddit MD"
          : `Copy ${DIALECT_META[dialect].shortLabel}`;

    return (
      <section className={styles.pane} aria-label="Live dialect preview">
        <div className={styles.toolbar}>
          <div className={styles.toolbarLeft}>
            <span className={styles.toolbarTitle}>
              Preview · {DIALECT_META[dialect].shortLabel}
            </span>

            <ToggleGroup
              className={styles.themeGroup}
              value={[previewTheme]}
              onValueChange={(next) => {
                const chosen = next[0] as EditorThemeId | undefined;
                if (chosen) setPreviewTheme(chosen);
              }}
            >
              {PREVIEW_THEMES.map((t) => (
                <Toggle key={t.id} value={t.id} className={styles.themeOption}>
                  {t.label}
                </Toggle>
              ))}
            </ToggleGroup>
          </div>

          <div className={styles.copyGroup}>
            <button
              type="button"
              className={styles.copyButton}
              onClick={() =>
                void handleCopy(
                  dialect === "royalroad" ? "royalroad-rich" : "default"
                )
              }
            >
              {copiedRecently ? <Check size={13} /> : <Copy size={13} />}
              <span>{copiedRecently ? "Copied" : primaryCopyLabel}</span>
            </button>

            {(dialect === "royalroad" || dialect === "reddit") && (
              <Menu.Root>
                <Menu.Trigger
                  className={styles.copyButton}
                  aria-label="More copy formats"
                >
                  <ChevronDown size={13} />
                </Menu.Trigger>
                <Menu.Portal>
                  <Menu.Positioner
                    side="bottom"
                    align="end"
                    sideOffset={6}
                    className={styles.menuPositioner}
                  >
                    <Menu.Popup className={styles.menuPopup}>
                      {dialect === "royalroad" ? (
                        <>
                          <Menu.Item
                            className={styles.menuItem}
                            onClick={() => void handleCopy("royalroad-rich")}
                          >
                            <span>Copy Rich HTML (TinyMCE Paste)</span>
                            <span className={styles.menuItemSub}>
                              text/html + text/plain clipboard payload
                            </span>
                          </Menu.Item>
                          <Menu.Item
                            className={styles.menuItem}
                            onClick={() => void handleCopy("royalroad-raw")}
                          >
                            <span>Copy Raw HTML Source</span>
                            <span className={styles.menuItemSub}>
                              For Royal Road &lt;&gt; Source Code modal
                            </span>
                          </Menu.Item>
                        </>
                      ) : (
                        <>
                          <Menu.Item
                            className={styles.menuItem}
                            onClick={() => void handleCopy("default")}
                          >
                            <span>Copy Reddit Markdown</span>
                            <span className={styles.menuItemSub}>
                              Standard New Reddit / Shreddit source
                            </span>
                          </Menu.Item>
                          <Menu.Item
                            className={styles.menuItem}
                            onClick={() => void handleCopy("old-reddit")}
                          >
                            <span>Copy Old-Reddit Safe Markdown</span>
                            <span className={styles.menuItemSub}>
                              Converts code fences to 4-space indent &amp; trims spoilers
                            </span>
                          </Menu.Item>
                        </>
                      )}
                    </Menu.Popup>
                  </Menu.Positioner>
                </Menu.Portal>
              </Menu.Root>
            )}
          </div>
        </div>

        {copyWarning && (
          <div className={styles.warningStrip} role="status">
            <AlertTriangle size={14} style={{ flexShrink: 0 }} />
            <span>{copyWarning}</span>
          </div>
        )}

        <div
          ref={scrollRef}
          className={styles.scrollArea}
          data-theme={previewTheme}
          onScroll={handleScroll}
        >
          <div
            ref={contentRef}
            className={styles.content}
            data-dialect={dialect}
            onClick={handleContentClick}
            dangerouslySetInnerHTML={{ __html: renderedHtml }}
          />
        </div>
      </section>
    );
  }
);
