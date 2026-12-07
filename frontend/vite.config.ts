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
