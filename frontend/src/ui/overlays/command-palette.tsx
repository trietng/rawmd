import { Dialog } from "@base-ui/react/dialog";
import {
  FileText,
  Hash,
  Minus,
  Search,
  Table2,
  Terminal,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { OutlineSymbol } from "@/core/navigation/outline";
import {
  collectWorkspaceFiles,
  fuzzysort,
  type WorkspaceFileItem,
} from "@/core/navigation/workspace-index";
import type { DirectoryProvider, MountConfig } from "@/core/vfs/types";
import styles from "./command-palette.module.css";

export type PaletteMode = "commands" | "files" | "outline";

export interface PaletteCommand {
  id: string;
  label: string;
  shortcut?: string;
  category?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  initialMode: PaletteMode;
  onOpenChange: (open: boolean) => void;
  commands: PaletteCommand[];
  outline: OutlineSymbol[];
  mounts: MountConfig[];
  providers: Map<string, DirectoryProvider>;
  cacheVersion: number;
  onOpenFile: (mountId: string, path: string) => void;
  onJumpToLine: (line: number) => void;
}

interface ResolvedRow {
  key: string;
  label: React.ReactNode;
  sub?: React.ReactNode;
  icon: React.ReactNode;
  indent?: number;
  onSelect: () => void;
}

function renderHighlighted(
  result: { target: string; highlight<T>(cb: (m: string, i: number) => T): (string | T)[] } | null | undefined,
  fallback: string
): React.ReactNode {
  if (!result) return fallback;
  return result.highlight((match, idx) => (
    <mark key={idx} className={styles.fuzzyMark}>
      {match}
    </mark>
  ));
}

export function CommandPalette({
  open,
  initialMode,
  onOpenChange,
  commands,
  outline,
  mounts,
  providers,
  cacheVersion,
  onOpenFile,
  onJumpToLine,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [files, setFiles] = useState<WorkspaceFileItem[]>([]);
  const [loadingFiles, setLoadingFiles] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    if (!open) return;
    if (initialMode === "commands") setQuery(">");
    else if (initialMode === "outline") setQuery("@");
    else setQuery("");
    setSelectedIndex(0);

    let cancelled = false;
    setLoadingFiles(true);
    void collectWorkspaceFiles(mounts, providers, 500, cacheVersion).then((list) => {
      if (!cancelled) {
        setFiles(list);
        setLoadingFiles(false);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [open, initialMode, mounts, providers, cacheVersion]);

  const activeMode: PaletteMode = query.startsWith(">")
    ? "commands"
    : query.startsWith("@")
      ? "outline"
      : "files";

  const filterText =
    activeMode === "commands" || activeMode === "outline"
      ? query.slice(1).trim()
      : query.trim();

  const commandEntries = useMemo(
    () =>
      commands.map((cmd) => ({
        cmd,
        displayLabel: cmd.category ? `${cmd.category}: ${cmd.label}` : cmd.label,
      })),
    [commands]
  );

  const rows: ResolvedRow[] = useMemo(() => {
    if (activeMode === "commands") {
      if (!filterText) {
        return commandEntries.map(({ cmd, displayLabel }) => ({
          key: `cmd:${cmd.id}`,
          label: displayLabel,
          sub: cmd.shortcut,
          icon: <Terminal size={14} className={styles.itemIcon} />,
          onSelect: () => {
            onOpenChange(false);
            cmd.run();
          },
        }));
      }

      const matches = fuzzysort.go(filterText, commandEntries, {
        key: "displayLabel",
        limit: 60,
        threshold: 0.1,
      });

      return matches.map((res) => {
        const { cmd, displayLabel } = res.obj;
        return {
          key: `cmd:${cmd.id}`,
          label: renderHighlighted(res, displayLabel),
          sub: cmd.shortcut,
          icon: <Terminal size={14} className={styles.itemIcon} />,
          onSelect: () => {
            onOpenChange(false);
            cmd.run();
          },
        };
      });
    }

    if (activeMode === "outline") {
      const renderSymIcon = (sym: OutlineSymbol) =>
        sym.kind === "table" ? (
          <Table2 size={14} className={styles.itemIcon} />
        ) : sym.kind === "scene-break" ? (
          <Minus size={14} className={styles.itemIcon} />
        ) : (
          <Hash size={14} className={styles.itemIcon} />
        );

      if (!filterText) {
        return outline.map((sym) => ({
          key: `sym:${sym.id}`,
          label: sym.label,
          sub: `Ln ${sym.line}`,
          indent: sym.kind === "heading" ? Math.max(0, sym.level - 1) * 10 : 8,
          icon: renderSymIcon(sym),
          onSelect: () => {
            onOpenChange(false);
            onJumpToLine(sym.line);
          },
        }));
      }

      const matches = fuzzysort.go(filterText, outline, {
        key: "label",
        limit: 100,
        threshold: 0.1,
      });

      return matches.map((res) => {
        const sym = res.obj;
        return {
          key: `sym:${sym.id}`,
          label: renderHighlighted(res, sym.label),
          sub: `Ln ${sym.line}`,
          indent: sym.kind === "heading" ? Math.max(0, sym.level - 1) * 10 : 8,
          icon: renderSymIcon(sym),
          onSelect: () => {
            onOpenChange(false);
            onJumpToLine(sym.line);
          },
        };
      });
    }

    // Quick Open files: weight filename hits above folder/mount matches (VS Code style).
    if (!filterText) {
      return files.slice(0, 60).map((f) => ({
        key: `file:${f.mountId}:${f.path}`,
        label: f.name,
        sub: `${f.mountLabel}${f.path}`,
        icon: <FileText size={14} className={styles.itemIcon} />,
        onSelect: () => {
          onOpenChange(false);
          onOpenFile(f.mountId, f.path);
        },
      }));
    }

    const matches = fuzzysort.go(filterText, files, {
      keys: ["name", "path", "mountLabel"],
      limit: 60,
      threshold: 0.1,
      scoreFn: (r) =>
        Math.max(
          (r[0]?.score ?? 0) * 1.15,
          r[1]?.score ?? 0,
          (r[2]?.score ?? 0) * 0.7
        ),
    });

    return matches.map((res) => {
      const f = res.obj;
      return {
        key: `file:${f.mountId}:${f.path}`,
        label: renderHighlighted(res[0], f.name),
        sub: (
          <>
            {renderHighlighted(res[2], f.mountLabel)}
            {renderHighlighted(res[1], f.path)}
          </>
        ),
        icon: <FileText size={14} className={styles.itemIcon} />,
        onSelect: () => {
          onOpenChange(false);
          onOpenFile(f.mountId, f.path);
        },
      };
    });
  }, [
    activeMode,
    commandEntries,
    outline,
    files,
    filterText,
    onOpenChange,
    onOpenFile,
    onJumpToLine,
  ]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((i) => (rows.length === 0 ? 0 : (i + 1) % rows.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) =>
        rows.length === 0 ? 0 : (i - 1 + rows.length) % rows.length
      );
    } else if (e.key === "Enter" && rows[selectedIndex]) {
      e.preventDefault();
      rows[selectedIndex].onSelect();
    }
  };

  const modeBadge =
    activeMode === "commands"
      ? "Commands"
      : activeMode === "outline"
        ? "Outline"
        : "Quick Open";

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Backdrop className={styles.backdrop} />
        <Dialog.Popup className={styles.popup} aria-label="Command palette">
          <div className={styles.inputRow}>
            <Search size={15} className={styles.inputIcon} />
            <input
              type="text"
              className={styles.input}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Type a filename, > for commands, or @ for document outline…"
              autoFocus
            />
            <span className={styles.modeHint}>{modeBadge}</span>
          </div>

          <div className={styles.results} role="listbox">
            {activeMode === "files" && loadingFiles && rows.length === 0 ? (
              <div className={styles.empty}>Indexing mounted directories…</div>
            ) : rows.length === 0 ? (
              <div className={styles.empty}>
                {activeMode === "outline"
                  ? "No headings, scene breaks, or tables found in this document."
                  : "No matching results."}
              </div>
            ) : (
              rows.map((row, idx) => (
                <button
                  key={row.key}
                  type="button"
                  role="option"
                  aria-selected={idx === selectedIndex}
                  className={`${styles.item} ${
                    idx === selectedIndex ? styles.itemActive : ""
                  }`}
                  onMouseEnter={() => setSelectedIndex(idx)}
                  onClick={row.onSelect}
                >
                  <span
                    className={styles.itemLeft}
                    style={row.indent ? { paddingLeft: `${row.indent}px` } : undefined}
                  >
                    {row.icon}
                    <span className={styles.itemLabel}>{row.label}</span>
                  </span>
                  {row.sub && <span className={styles.itemSub}>{row.sub}</span>}
                </button>
              ))
            )}
          </div>

          <div className={styles.footer}>
            <span>&gt; Commands · @ Outline · filename Quick Open</span>
            <span>↑↓ Navigate · Enter Open · Esc Close</span>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
