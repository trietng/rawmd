import "fake-indexeddb/auto";
import createDOMPurify from "dompurify";
import { openDB } from "idb";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { renderDialectPreview } from "@/core/dialects/engine";
import { sanitizePreviewHtml } from "@/core/dialects/sanitize-preview";
import type { DialectId } from "@/core/dialects/types";
import { CredentialVault } from "@/core/security/credential-vault";
import { isDesktopRuntime } from "@/platform/runtime";
import {
  createProvider,
  getAvailableProviderKinds,
} from "@/core/vfs/registry";
import type { MountConfig } from "@/core/vfs/types";

const jsdomWindow = new JSDOM("").window;
const purify = createDOMPurify(jsdomWindow as unknown as Window & typeof globalThis);

const ALL_DIALECTS: DialectId[] = ["commonmark", "github", "reddit", "royalroad"];

const XSS_PAYLOADS: Array<{ name: string; input: string }> = [
  {
    name: "inline script tag",
    input: `<p>Hello</p><script>window.__xss=1</script>`,
  },
  {
    name: "img onerror handler",
    input: `<img src="x" onerror="alert(1)" />`,
  },
  {
    name: "svg onload vector",
    input: `<svg onload="alert(1)"><script>alert(2)</script></svg>`,
  },
  {
    name: "iframe srcdoc injection",
    input: `<iframe srcdoc="<script>alert(1)</script>"></iframe>`,
  },
  {
    name: "mixed-case javascript href",
    input: `<a href="JaVaScRiPt:alert(1)">Click</a>`,
  },
  {
    name: "markdown javascript link",
    input: `[Click me](javascript:alert(1))`,
  },
  {
    name: "data text/html anchor",
    input: `<a href="data:text/html,<script>alert(1)</script>">Bad</a>`,
  },
  {
    name: "data image/svg+xml script image",
    input: `<img src="data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+PC9zdmc+" />`,
  },
  {
    name: "css url(javascript:) in inline style",
    input: `<div style="background-image: url(javascript:alert(1)); color: #fff;">Box</div>`,
  },
  {
    name: "css expression and escape obfuscation",
    input: `<p style="width: expression(alert(1)); background: \\75rl(https://evil.test/x); color: red;">Text</p>`,
  },
  {
    name: "Royal Road table event handler",
    input: `<table onmouseover="alert(1)"><tr><td onclick="alert(2)">Stat</td></tr></table>`,
  },
  {
    name: "math/mtext mXSS payload",
    input: `<math><mtext><img src=x onerror=alert(1)></mtext></math>`,
  },
  {
    name: "form / input / object / embed tags",
    input: `<form action="javascript:alert(1)"><input value="x" /><object data="javascript:alert(2)"></object><embed src="x.swf" /></form>`,
  },
];

describe("Security Hardening: XSS Fuzzing Across All 4 Dialects", () => {
  for (const dialect of ALL_DIALECTS) {
    it(`strips all XSS vectors in ${dialect} preview`, async () => {
      for (const payload of XSS_PAYLOADS) {
        const rendered = await renderDialectPreview(dialect, payload.input);
        const clean = sanitizePreviewHtml(rendered, purify);

        const doc = new JSDOM(`<body>${clean}</body>`).window.document;
        // Forbidden elements must never appear in the sanitized DOM.
        expect(
          doc.querySelector(
            "script, style, iframe, object, embed, svg, math, form, input, link, meta, base"
          ),
          `${dialect} leaked forbidden tag for: ${payload.name} -> ${clean}`
        ).toBeNull();

        // Inspect every remaining element & attribute.
        for (const el of Array.from(doc.body.querySelectorAll("*"))) {
          for (const attr of Array.from(el.attributes)) {
            const name = attr.name.toLowerCase();
            const val = attr.value;
            expect(
              name.startsWith("on"),
              `${dialect} leaked event handler ${name} for: ${payload.name}`
            ).toBe(false);
            expect(
              /(?:javascript|vbscript):/i.test(val),
              `${dialect} leaked dangerous protocol in ${name}="${val}" for: ${payload.name}`
            ).toBe(false);
            if (name === "src" || name === "href") {
              expect(
                /^data:(?!image\/(?:png|jpeg|jpg|gif|webp|avif);base64,)/i.test(val.trim()),
                `${dialect} leaked unsafe data URI in ${name}="${val}" for: ${payload.name}`
              ).toBe(false);
            }
            if (name === "style") {
              expect(
                /url\s*\(|expression\s*\(|@import|behavior\s*:|-moz-binding|\\[0-9a-f]/i.test(val),
                `${dialect} leaked unsafe CSS in style="${val}" for: ${payload.name}`
              ).toBe(false);
            }
          }
        }
      }
    });
  }

  it("preserves safe Royal Road LitRPG table inline styles", async () => {
    const html = `<table style="background-color: #004b7a; color: #ffffff; border: 1px solid #2b6cb0;"><tr><td><strong>Level Up!</strong></td></tr></table>`;
    const rendered = await renderDialectPreview("royalroad", html);
    const clean = sanitizePreviewHtml(rendered, purify);

    expect(clean).toContain("background-color");
    expect(clean).toContain("Level Up!");
  });
});

describe("Security Hardening: Runtime & Credential Isolation", () => {
  it("enforces strict Web vs Desktop VFS provider isolation", async () => {
    const webKinds = getAvailableProviderKinds("web");
    const desktopKinds = getAvailableProviderKinds("desktop");

    expect(webKinds).toContain("indexeddb");
    expect(webKinds).not.toContain("offline");
    expect(desktopKinds).toContain("offline");
    expect(desktopKinds).not.toContain("indexeddb");

    const offlineMount: MountConfig = {
      id: "m-off",
      kind: "offline",
      label: "Local",
      rootPath: "/tmp/story",
      assetsDir: "/assets",
    };
    const idbMount: MountConfig = {
      id: "m-idb",
      kind: "indexeddb",
      label: "Browser",
      dbName: "rawmd-iso-test",
      assetsDir: "/assets",
    };

    await expect(createProvider(offlineMount, "web")).rejects.toThrow(
      /not available in the web runtime/i
    );
    await expect(createProvider(idbMount, "desktop")).rejects.toThrow(
      /not available in the desktop runtime/i
    );
  });

  it("binds AES-256-GCM ciphertext to mountId via AAD so swapped secrets fail decryption", async () => {
    const testDbName = `rawmd-aad-tamper-${Date.now()}`;
    const vaultA = new CredentialVault({ runtime: "web", dbName: testDbName });
    await vaultA.setSecret(
      "mount-alpha",
      { authType: "bearer", token: "top-secret-token" },
      { persistence: "encrypted", passphrase: "correct horse battery staple" }
    );

    // Tamper with IndexedDB: copy mount-alpha's ciphertext under a different mountId ("mount-beta").
    const db = await openDB(testDbName, 1);
    const record = await db.get("secrets", "mount-alpha");
    expect(record).toBeDefined();
    await db.put("secrets", { ...record, mountId: "mount-beta" });
    db.close();

    // Unlocking a fresh vault instance MUST reject the tampered record via AES-GCM AAD verification.
    const vaultB = new CredentialVault({ runtime: "web", dbName: testDbName });
    await expect(
      vaultB.unlockWithPassphrase("correct horse battery staple")
    ).rejects.toThrow();
    expect(await vaultB.getSecret("mount-beta")).toBeNull();
  });

  it("detects desktop runtime synchronously via native WebView bridges before window._wails is injected", () => {
    const prevWindow = globalThis.window;
    try {
      // Plain browser environment (no Wails globals or native WebView bridges).
      (globalThis as unknown as { window: Record<string, unknown> }).window = {
        chrome: {},
      };
      expect(isDesktopRuntime()).toBe(false);

      // Windows WebView2 bridge (present before NavigationCompleted injects window._wails).
      (globalThis as unknown as { window: Record<string, unknown> }).window = {
        chrome: { webview: { postMessage: () => {} } },
      };
      expect(isDesktopRuntime()).toBe(true);

      // macOS WKWebView / Linux WebKitGTK bridge.
      (globalThis as unknown as { window: Record<string, unknown> }).window = {
        webkit: { messageHandlers: { external: { postMessage: () => {} } } },
      };
      expect(isDesktopRuntime()).toBe(true);

      // Fallback window._wails injected after NavigationCompleted.
      (globalThis as unknown as { window: Record<string, unknown> }).window = {
        _wails: { environment: { OS: "windows" } },
      };
      expect(isDesktopRuntime()).toBe(true);
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as unknown as { window?: unknown }).window;
      } else {
        (globalThis as unknown as { window: Window }).window = prevWindow;
      }
    }
  });
});
