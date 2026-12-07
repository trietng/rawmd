import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import wails from "@wailsio/runtime/plugins/vite";

const bindingsDir = path.resolve(import.meta.dirname, "bindings");
const isVitest = Boolean(process.env.VITEST);
const enableWailsPlugin = !isVitest && existsSync(bindingsDir);
const versionFilePath = path.resolve(import.meta.dirname, "..", "VERSION");
const pkg = JSON.parse(
  readFileSync(path.resolve(import.meta.dirname, "package.json"), "utf8")
) as { version?: string };

function resolveAppVersion(): string {
  const fromEnv = process.env.APP_VERSION?.trim().replace(/^v/, "");
  if (fromEnv) return fromEnv;
  if (existsSync(versionFilePath)) {
    const fromFile = readFileSync(versionFilePath, "utf8").trim().replace(/^v/, "");
    if (fromFile) return fromFile;
  }
  return pkg.version ?? "0.1.0";
}

export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(resolveAppVersion()),
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            {
              name: "vendor-react",
              test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/,
              priority: 30,
            },
            {
              name: "vendor-base-ui",
              test: /node_modules[\\/](?:@base-ui|@floating-ui)[\\/]/,
              priority: 25,
            },
            {
              name: "vendor-codemirror",
              test: /node_modules[\\/](?:@codemirror[\\/](?:view|state|language|commands|search|autocomplete|lint)|@lezer[\\/](?:common|highlight|lr)|style-mod|crelt|w3c-keyname|@marijn)[\\/]/,
              priority: 20,
            },
            {
              name: "vendor-codemirror-langs",
              test: /node_modules[\\/](?:@codemirror[\\/]lang-(?:markdown|html|css|javascript)|@lezer[\\/](?:markdown|html|css|javascript))[\\/]/,
              priority: 18,
            },
            {
              name: "vendor-markdown",
              test: /node_modules[\\/](?:unified|remark-|rehype-|mdast-|hast-|micromark|unist-|parse5|entities|vfile|property-information|space-separated-tokens|comma-separated-tokens|zwitch|ccount|escape-string-regexp|longest-streak|character-entities|decode-named-character-reference|trim-lines|trough|bail|is-plain-obj|devlop|html-void-elements|stringify-entities|web-namespaces|inline-style-parser)/,
              priority: 15,
            },
          ],
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: Number(process.env.WAILS_VITE_PORT) || 9245,
    strictPort: true,
  },
  plugins: [
    react(),
    ...(enableWailsPlugin ? [wails("./bindings")] : []),
  ],
});
