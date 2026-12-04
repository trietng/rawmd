import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import {
  bracketMatching,
  foldAll,
  foldGutter,
  foldKeymap,
  indentOnInput,
  unfoldAll,
} from "@codemirror/language";
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { forwardRef, useEffect, useImperativeHandle, useRef } from "react";
import type { DialectId } from "@/core/dialects/types";
import styles from "./code-editor.module.css";
import { createDialectLinterExtension } from "./extensions/dialect-linter";
import { htmlAutoCloseExtension, linkedTagRenameExtension } from "./extensions/html-tags";
import { imageDropExtension, type ImageInsertHandler } from "./extensions/image-drop";
import { createDialectLanguageExtension } from "./extensions/language";
import { computeDocumentStats } from "./extensions/metrics";
import { createFormatKeymap, smartWrapExtension } from "./extensions/smart-wrap";
import { typewriterScrollExtension } from "./extensions/typewriter";
import { createTypographyExtension, createWriterTheme } from "./themes/writer-themes";
import type { DocumentStats, EditorSettings } from "./types";

interface CachedTabEditor {
  state: EditorState;
  scrollTop: number;
}

export interface DiagnosticCounts {
  errors: number;
  warnings: number;
  info: number;
}

export interface CodeEditorHandle {
  focus(): void;
  openFindReplace(): void;
  foldAllSections(): void;
  unfoldAllSections(): void;
  evictTabState(tabId: string): void;
  insertTextAtCursor(text: string): void;
  replaceDocumentContent(text: string): void;
  goToLine(line: number, col?: number): void;
  scrollToRatio(ratio: number): void;
}

export interface CodeEditorProps {
  tabId: string;
  initialContent: string;
  dialect: DialectId;
  settings: EditorSettings;
  onChange: (tabId: string, content: string) => void;
  onStatsChange: (stats: DocumentStats) => void;
  onDiagnosticsChange?: (counts: DiagnosticCounts) => void;
  onScrollRatio?: (ratio: number) => void;
  onImageFile?: ImageInsertHandler;
}

export const CodeEditor = forwardRef<CodeEditorHandle, CodeEditorProps>(
  function CodeEditor(
    {
      tabId,
      initialContent,
      dialect,
      settings,
      onChange,
      onStatsChange,
      onDiagnosticsChange,
      onScrollRatio,
      onImageFile,
    },
    ref
  ) {
    const hostRef = useRef<HTMLDivElement | null>(null);
    const viewRef = useRef<EditorView | null>(null);
    const cacheRef = useRef(new Map<string, CachedTabEditor>());
    const activeTabIdRef = useRef<string>(tabId);
    const ignoreScrollRef = useRef(false);

    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const onStatsChangeRef = useRef(onStatsChange);
    onStatsChangeRef.current = onStatsChange;
    const onDiagnosticsChangeRef = useRef(onDiagnosticsChange);
    onDiagnosticsChangeRef.current = onDiagnosticsChange;
    const onScrollRatioRef = useRef(onScrollRatio);
    onScrollRatioRef.current = onScrollRatio;
    const onImageFileRef = useRef(onImageFile);
    onImageFileRef.current = onImageFile;

    const compartmentsRef = useRef({
      language: new Compartment(),
      formatKeymap: new Compartment(),
      linter: new Compartment(),
      theme: new Compartment(),
      typography: new Compartment(),
      lineNumbers: new Compartment(),
      wordWrap: new Compartment(),
      typewriter: new Compartment(),
    });

    const buildExtensions = (
      activeDialect: DialectId,
      activeSettings: EditorSettings
    ): Extension[] => {
      const c = compartmentsRef.current;
      return [
        history(),
        drawSelection(),
        dropCursor(),
        EditorState.allowMultipleSelections.of(true),
        indentOnInput(),
        bracketMatching(),
        rectangularSelection(),
        highlightActiveLine(),
        highlightActiveLineGutter(),
        highlightSelectionMatches(),
        foldGutter(),
        search({ top: true }),
        htmlAutoCloseExtension(),
        linkedTagRenameExtension(),
        smartWrapExtension(),
        imageDropExtension((file, view) => onImageFileRef.current?.(file, view)),
        c.language.of(createDialectLanguageExtension(activeDialect)),
        c.formatKeymap.of(createFormatKeymap(activeDialect)),
        c.linter.of(
          createDialectLinterExtension(activeDialect, (counts) =>
            onDiagnosticsChangeRef.current?.(counts)
          )
        ),
        c.theme.of(createWriterTheme(activeSettings.theme)),
        c.typography.of(createTypographyExtension(activeSettings)),
        c.lineNumbers.of(activeSettings.lineNumbers ? lineNumbers() : []),
        c.wordWrap.of(activeSettings.wordWrap ? EditorView.lineWrapping : []),
        c.typewriter.of(typewriterScrollExtension(activeSettings.typewriterMode)),
        keymap.of([
          ...defaultKeymap,
          ...historyKeymap,
          ...searchKeymap,
          ...foldKeymap,
          indentWithTab,
        ]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(activeTabIdRef.current, update.state.doc.toString());
          }
          if (update.docChanged || update.selectionSet) {
            onStatsChangeRef.current(computeDocumentStats(update.state));
          }
        }),
      ];
    };

    const reconfigureActiveState = (
      view: EditorView,
      nextDialect: DialectId,
      nextSettings: EditorSettings
    ) => {
      const c = compartmentsRef.current;
      view.dispatch({
        effects: [
          c.language.reconfigure(createDialectLanguageExtension(nextDialect)),
          c.formatKeymap.reconfigure(createFormatKeymap(nextDialect)),
          c.linter.reconfigure(
            createDialectLinterExtension(nextDialect, (counts) =>
              onDiagnosticsChangeRef.current?.(counts)
            )
          ),
          c.theme.reconfigure(createWriterTheme(nextSettings.theme)),
          c.typography.reconfigure(createTypographyExtension(nextSettings)),
          c.lineNumbers.reconfigure(nextSettings.lineNumbers ? lineNumbers() : []),
          c.wordWrap.reconfigure(nextSettings.wordWrap ? EditorView.lineWrapping : []),
          c.typewriter.reconfigure(typewriterScrollExtension(nextSettings.typewriterMode)),
        ],
      });
    };

    useImperativeHandle(ref, () => ({
      focus() {
        viewRef.current?.focus();
      },
      openFindReplace() {
        if (viewRef.current) {
          openSearchPanel(viewRef.current);
          viewRef.current.focus();
        }
      },
      foldAllSections() {
        if (viewRef.current) {
          foldAll(viewRef.current);
        }
      },
      unfoldAllSections() {
        if (viewRef.current) {
          unfoldAll(viewRef.current);
        }
      },
      evictTabState(closedTabId: string) {
        cacheRef.current.delete(closedTabId);
      },
      insertTextAtCursor(text: string) {
        const view = viewRef.current;
        if (!view) {
          return;
        }
        const range = view.state.selection.main;
        view.dispatch({
          changes: { from: range.from, to: range.to, insert: text },
          selection: { anchor: range.from + text.length },
          userEvent: "input.drop",
        });
        view.focus();
      },
      replaceDocumentContent(text: string) {
        const view = viewRef.current;
        if (!view) {
          return;
        }
        view.dispatch({
          changes: { from: 0, to: view.state.doc.length, insert: text },
          selection: { anchor: 0 },
          userEvent: "input.convert",
        });
        view.focus();
      },
      goToLine(line: number, col = 1) {
        const view = viewRef.current;
        if (!view) return;
        const clampedLine = Math.max(1, Math.min(line, view.state.doc.lines));
        const lineInfo = view.state.doc.line(clampedLine);
        const pos = Math.min(lineInfo.to, lineInfo.from + Math.max(0, col - 1));
        view.dispatch({
          selection: { anchor: pos },
          effects: EditorView.scrollIntoView(pos, { y: "center" }),
        });
        view.focus();
      },
      scrollToRatio(ratio: number) {
        const view = viewRef.current;
        if (!view) return;
        const scroller = view.scrollDOM;
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        if (maxScroll <= 0) return;
        ignoreScrollRef.current = true;
        scroller.scrollTop = Math.round(maxScroll * Math.max(0, Math.min(1, ratio)));
        requestAnimationFrame(() => {
          ignoreScrollRef.current = false;
        });
      },
    }));

    useEffect(() => {
      if (!hostRef.current) {
        return;
      }

      const initialState = EditorState.create({
        doc: initialContent,
        extensions: buildExtensions(dialect, settings),
      });

      const view = new EditorView({
        state: initialState,
        parent: hostRef.current,
      });

      const handleScroll = () => {
        if (ignoreScrollRef.current || !onScrollRatioRef.current) return;
        const scroller = view.scrollDOM;
        const maxScroll = scroller.scrollHeight - scroller.clientHeight;
        if (maxScroll > 0) {
          onScrollRatioRef.current(scroller.scrollTop / maxScroll);
        }
      };
      view.scrollDOM.addEventListener("scroll", handleScroll, { passive: true });

      viewRef.current = view;
      activeTabIdRef.current = tabId;
      cacheRef.current.set(tabId, { state: initialState, scrollTop: 0 });
      onStatsChangeRef.current(computeDocumentStats(initialState));

      return () => {
        view.scrollDOM.removeEventListener("scroll", handleScroll);
        view.destroy();
        viewRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
      const view = viewRef.current;
      if (!view || activeTabIdRef.current === tabId) {
        return;
      }

      cacheRef.current.set(activeTabIdRef.current, {
        state: view.state,
        scrollTop: view.scrollDOM.scrollTop,
      });

      activeTabIdRef.current = tabId;
      const cached = cacheRef.current.get(tabId);
      if (cached) {
        view.setState(cached.state);
        reconfigureActiveState(view, dialect, settings);
        requestAnimationFrame(() => {
          if (viewRef.current) {
            viewRef.current.scrollDOM.scrollTop = cached.scrollTop;
          }
        });
      } else {
        const freshState = EditorState.create({
          doc: initialContent,
          extensions: buildExtensions(dialect, settings),
        });
        view.setState(freshState);
        cacheRef.current.set(tabId, { state: freshState, scrollTop: 0 });
      }

      onStatsChangeRef.current(computeDocumentStats(view.state));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tabId]);

    useEffect(() => {
      const view = viewRef.current;
      if (!view) {
        return;
      }
      reconfigureActiveState(view, dialect, settings);
    }, [
      dialect,
      settings.theme,
      settings.fontFamily,
      settings.fontSize,
      settings.lineHeight,
      settings.lineMeasure,
      settings.lineNumbers,
      settings.wordWrap,
      settings.typewriterMode,
    ]);

    return (
      <div
        ref={hostRef}
        className={styles.editorHost}
        data-testid="rawmd-code-editor"
      />
    );
  }
);
