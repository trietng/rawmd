export type RuntimeKind = "desktop" | "web";

declare global {
  interface Window {
    _wails?: unknown;
    wails?: unknown;
    chrome?: {
      webview?: {
        postMessage?: unknown;
      };
    };
    webkit?: {
      messageHandlers?: {
        external?: {
          postMessage?: unknown;
        };
      };
    };
  }
}

/**
 * Detects whether the frontend is executing inside the Wails v3 desktop WebView
 * or as a standalone browser SPA (e.g. Cloudflare Pages).
 *
 * Mirrors `@wailsio/runtime`'s own native WebView bridge detection because Wails v3
 * on Windows injects `window._wails` inside `NavigationCompleted` (after initial
 * ES module evaluation and first React mount), whereas the WebView2 / WKWebView /
 * WebKitGTK host bridges are available synchronously from the very first tick.
 */
export function isDesktopRuntime(): boolean {
  if (typeof window === "undefined") {
    return false;
  }
  return Boolean(
    window._wails ||
      window.wails ||
      typeof window.chrome?.webview?.postMessage === "function" ||
      typeof window.webkit?.messageHandlers?.external?.postMessage === "function"
  );
}

export function getRuntimeKind(): RuntimeKind {
  return isDesktopRuntime() ? "desktop" : "web";
}

export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") {
    return false;
  }
  return /mac|iphone|ipad|ipod/i.test(navigator.platform || navigator.userAgent);
}

export function modKeyLabel(): string {
  return isMacPlatform() ? "⌘" : "Ctrl";
}
