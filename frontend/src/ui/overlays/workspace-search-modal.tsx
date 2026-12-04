import { Dialog } from "@base-ui/react/dialog";
import { Toggle } from "@base-ui/react/toggle";
import { Info, Search, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  searchAcrossWorkspace,
  type SearchableOpenTab,
  type WorkspaceSearchHit,
} from "@/core/navigation/workspace-index";
import type { DirectoryProvider, MountConfig } from "@/core/vfs/types";
import { AppTooltip } from "@/ui/common/app-tooltip";
import { useDraggableDialog } from "@/ui/common/use-draggable-dialog";
import styles from "./workspace-search-modal.module.css";

interface WorkspaceSearchModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mounts: MountConfig[];
  providers: Map<string, DirectoryProvider>;
  openTabs: SearchableOpenTab[];
  onSelectHit: (hit: WorkspaceSearchHit) => void;
}

export function WorkspaceSearchModal({
  open,
  onOpenChange,
  mounts,
  providers,
  openTabs,
  onSelectHit,
}: WorkspaceSearchModalProps) {
  const [query, setQuery] = useState("");
  const [regex, setRegex] = useState(false);
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [hits, setHits] = useState<WorkspaceSearchHit[]>([]);
  const [error, setError] = useState<string | null>(null);
  const drag = useDraggableDialog(open);
  const [searching, setSearching] = useState(false);

  const remoteMountLabels = useMemo(
    () =>
      mounts
        .filter((m) => m.kind === "s3" || m.kind === "webdav")
        .map((m) => m.label),
    [mounts]
  );

  const localMountCount = mounts.length - remoteMountLabels.length;

  useEffect(() => {
    if (!open || !query.trim()) {
      setHits([]);
      setError(null);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setHits([]);
      setError(null);
      setSearching(true);

      void searchAcrossWorkspace(mounts, providers, query, {
        regex,
        caseSensitive,
        maxHits: 150,
        openTabs,
        signal: controller.signal,
        onHits: (batch) => {
          if (!controller.signal.aborted) {
            setHits((prev) => [...prev, ...batch]);
          }
        },
      }).then((res) => {
        if (controller.signal.aborted) return;
        setError(res.error ?? null);
        setSearching(false);
      });
    }, 150);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, query, regex, caseSensitive, mounts, providers, openTabs]);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup} {...drag.popupProps}>
          <div className={styles.header} {...drag.handleProps}>
            <Dialog.Title className={styles.title}>
              Search Across Workspace
            </Dialog.Title>
            <Dialog.Close className={styles.closeButton} aria-label="Close">
              <X size={16} />
            </Dialog.Close>
          </div>

          <div className={styles.searchBar}>
            <Search size={15} style={{ color: "var(--accent)", flexShrink: 0 }} />
            <input
              type="text"
              className={styles.input}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search chapters, character names, tags, or regex…"
              autoFocus
            />
            <AppTooltip content="Match Case">
              <Toggle
                pressed={caseSensitive}
                onPressedChange={setCaseSensitive}
                className={styles.flagToggle}
                aria-label="Match Case"
              >
                Aa
              </Toggle>
            </AppTooltip>
            <AppTooltip content="Use Regular Expression">
              <Toggle
                pressed={regex}
                onPressedChange={setRegex}
                className={styles.flagToggle}
                aria-label="Use Regular Expression"
              >
                .*
              </Toggle>
            </AppTooltip>
          </div>

          {remoteMountLabels.length > 0 && (
            <div className={styles.remoteNotice} role="status">
              <Info size={14} className={styles.remoteNoticeIcon} />
              <span>
                Full-text search across unopened remote files is not possible on S3/WebDAV
                mounts ({remoteMountLabels.join(", ")}). Only currently open tabs from those
                mounts and all local directories are searched.
              </span>
            </div>
          )}

          {error && <div className={styles.errorBar}>{error}</div>}

          <div className={styles.results}>
            {!query.trim() ? (
              <div className={styles.status}>
                Type to search open tabs ({openTabs.length}) and local directories (
                {localMountCount}).
              </div>
            ) : hits.length === 0 && searching ? (
              <div className={styles.status}>Searching…</div>
            ) : hits.length === 0 ? (
              <div className={styles.status}>
                No matches found for &ldquo;{query}&rdquo;.
              </div>
            ) : (
              hits.map((hit, idx) => (
                <button
                  key={`${hit.mountId ?? hit.tabId ?? "scratch"}:${hit.path}:${hit.line}:${hit.col}:${idx}`}
                  type="button"
                  className={styles.hitButton}
                  onClick={() => {
                    onOpenChange(false);
                    onSelectHit(hit);
                  }}
                >
                  <div className={styles.hitMeta}>
                    <span className={styles.hitFile}>
                      {hit.mountLabel} · {hit.path}
                      {hit.tabId && <span className={styles.openBadge}>Open</span>}
                    </span>
                    <span className={styles.hitLoc}>
                      Ln {hit.line}, Col {hit.col}
                    </span>
                  </div>
                  <div className={styles.hitPreview}>
                    {hit.preview.slice(0, hit.matchStart)}
                    <mark className={styles.matchHighlight}>
                      {hit.preview.slice(hit.matchStart, hit.matchEnd)}
                    </mark>
                    {hit.preview.slice(hit.matchEnd)}
                  </div>
                </button>
              ))
            )}
          </div>

          <div className={styles.footer}>
            <span>
              {searching
                ? `Searching… (${hits.length} match${hits.length === 1 ? "" : "es"} so far)`
                : query.trim()
                  ? `${hits.length} match${hits.length === 1 ? "" : "es"}${hits.length >= 150 ? " (capped at 150)" : ""}`
                  : "Open tabs + local directories"}
            </span>
            <span>Esc Close</span>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
