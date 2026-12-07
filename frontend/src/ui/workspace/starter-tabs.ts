import type { DialectId } from "@/core/dialects/types";

export interface EditorTab {
  id: string;
  mountId: string | null;
  name: string;
  path: string;
  content: string;
  savedContent: string;
  version?: string;
  dialectOverride: DialectId | null;
}

export interface StarterFileSpec {
  path: string;
  name: string;
  content: string;
}

export function getStarterFiles(): StarterFileSpec[] {
  return [
    {
      path: "/welcome.md",
      name: "welcome.md",
      content: `# Welcome to rawmd

A code-editor-style writing studio for writers who prefer **raw markup**.

## What You Can Try Right Now

- **Mounted Directories**: Use the **Directories** sidebar to create, rename, move, or delete files and folders. On Web, files persist in **IndexedDB** with one-click ZIP export/import; on Desktop, mount any local OS folder with atomic saves.
- **Paste or Drop Images**: Paste a screenshot or drag an image into the editor — it saves straight into \`./assets/\` and inserts dialect-aware markup.
- **HTML Tag Auto-Close & Linked Rename**: In any \`.rr.html\` file, renaming an opening tag like \`<p>\` or \`<div>\` updates its closing tag live.
- **Crash-Safe Draft Buffer**: Unsaved edits snapshot locally; press \`Ctrl+S\` (\`Cmd+S\`) to save cleanly.

> Plain \`.md\` files default to **CommonMark**. Switch dialects anytime in the status bar below.
`,
    },
  ];
}

export function createScratchStarterTabs(): EditorTab[] {
  return getStarterFiles().map((file, idx) => ({
    id: `scratch-${idx}-${file.name}`,
    mountId: null,
    name: file.name,
    path: file.path,
    content: file.content,
    savedContent: file.content,
    dialectOverride: null,
  }));
}
