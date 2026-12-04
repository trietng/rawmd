import { existsSync } from "node:fs";
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import wails from "@wailsio/runtime/plugins/vite";

const bindingsDir = path.resolve(import.meta.dirname, "bindings");
const isVitest = Boolean(process.env.VITEST);
const enableWailsPlugin = !isVitest && existsSync(bindingsDir);

export default defineConfig({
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
