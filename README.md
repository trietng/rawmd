<p align="center">
  <img src="build/appicon.svg" alt="rawmd icon" width="84" height="84" />
</p>

<h1 align="center">rawmd</h1>

<p align="center">
  A clean, code-editor-style <strong>Markdown &amp; HTML writing studio</strong> for writers who prefer working directly in raw markup.
</p>

---

## Why rawmd?

Most writing apps hide your formatting behind rich-text boxes that break when you paste chapters onto Royal Road, Reddit, GitHub, Discord, or Obsidian. **rawmd** keeps your text plain, fast, and predictable—while giving you live preview, instant platform checks, and one-click conversion between formats.

- **Write in raw Markdown or HTML** with syntax highlighting, live side-by-side preview, and synchronized scrolling.
- **Catch platform issues as you type**—like disallowed Royal Road HTML tags, dark-mode contrast traps, unclosed tags, or Reddit/Discord character limits.
- **Convert between platforms safely** with a built-in converter that warns you if a target platform doesn't support something in your draft before you overwrite anything.
- **Paste or drop images** straight into your document—they save automatically to your workspace's `./assets/` folder and insert the right Markdown or `<img>` markup.
- **Stay comfortable during long sessions** with 4 themes (*Midnight*, *Paper*, *Sepia*, *True Black*), adjustable typography and line width, Typewriter Scroll, Document Outline, and Zen Mode.
- **Keep your drafts safe** with automatic crash-recovery buffers and side-by-side conflict diffs if a file changes externally.

---

## Supported Dialects & File Extensions

`rawmd` automatically picks the right formatting rules from your file extension:

| Extension | Dialect | Great For |
| --- | --- | --- |
| `.md` | **CommonMark** | Clean, portable everyday Markdown |
| `.gfm.md` | **GitHub Flavored Markdown** | Tables, task lists, footnotes, and GitHub callout alerts |
| `.reddit.md` | **Reddit Markdown** | Spoilers (`>!text!<`), superscripts, 10k/40k char limits, Old Reddit copy |
| `.obsidian.md` | **Obsidian Markdown** | `[[wikilinks]]`, `![[embeds]]`, `==highlights==`, callouts, and math |
| `.discord.md` | **Discord Markdown** | `\|\|spoilers\|\|`, `__underline__`, `-# subtext`, and 2k/4k char limits |
| `.pandoc.md` | **Pandoc Markdown** | `^sup^`, `~sub~`, definition lists, footnotes, citations, and math |
| `.rr.html` | **Royal Road HTML** | Safe chapter HTML, LitRPG stat/callout tables, tag auto-close & linked tag rename, rich-text copy for Royal Road |

> **Tip:** You can switch dialects anytime from the status bar (or **Menu → Dialect**), or pin a dialect at the top of any file with `<!-- rawmd:dialect=github -->`.

---

## Desktop & Web

`rawmd` runs both as a native desktop app and directly in your browser:

- **Desktop App (Windows, macOS, Linux)**
  - Download the latest release from the [Releases](https://github.com/trietng/rawmd/releases) page.
  - Files live directly on your computer (`~/.rawmd/storage` by default, or mount any existing folder).
  - Settings are stored in `~/.rawmd/settings.json` (editable visually or directly as JSON inside **Settings**).
  - Optional S3/R2 and WebDAV cloud mounts store credentials in your OS Keychain.
- **Web App**
  - Runs 100% locally in your browser with no account or server required.
  - Saves workspaces in browser storage (IndexedDB) with one-click ZIP export and import.
  - Optional S3/R2 and WebDAV mounts support session-only or passphrase-encrypted local credentials.

---

## Handy Shortcuts

Replace `Ctrl` with `⌘` on macOS.

| Shortcut | Action |
| --- | --- |
| `Ctrl+S` | Save active file |
| `Ctrl+P` | Quick Open any file |
| `Ctrl+F` | Find & Replace in current file |
| `Ctrl+Shift+F` | Search across mounted directories |
| `Ctrl+Shift+O` | Jump to heading / scene break / table |
| `Ctrl+Shift+P` | Open Command Palette |
| `Ctrl+,` | Open Settings (Appearance, Typography, Editor, `settings.json`) |
| `Ctrl+\` | Toggle Zen Mode |
| `Ctrl+B` / `Ctrl+I` | Bold / Italic (adapts to Markdown or HTML) |
| `Ctrl+Shift+X` | Strikethrough |
| `Ctrl+E` / `Ctrl+K` | Inline code / Insert link |
| `Ctrl+Shift+S` | Wrap spoiler (Reddit / Discord) |

---

## Running from Source

If you want to run or build `rawmd` locally:

```bash
# Web dev server (requires Node.js + pnpm)
pnpm --dir frontend install
pnpm --dir frontend dev

# Desktop app (also requires Go + Wails v3)
wails3 dev
```

---

## License

Licensed under the [GNU General Public License v3.0](LICENSE).
