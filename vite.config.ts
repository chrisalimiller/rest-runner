/// <reference types="vitest/config" />
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

// Settings follow the Tauri + Vite template. The beta has its own port, so neither app's dev window loads the other's page.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  clearScreen: false,
  server: {
    port: 1430,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    // Everything is loaded from disk inside the desktop app, so one larger bundle is fine.
    chunkSizeWarningLimit: 1000,
  },
  test: {
    environment: "node",
  },
});
