import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import { previewSecurityHeaders } from "./preview-security-headers";

const pkg = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8"),
) as { version: string };

const apiTarget = "http://127.0.0.1:3000";

const proxyConfig = {
  "/api": {
    target: apiTarget,
    changeOrigin: false,
  },
  "/health": {
    target: apiTarget,
    changeOrigin: false,
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss(), previewSecurityHeaders()],
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: proxyConfig,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
    proxy: proxyConfig,
  },
  build: {
    target: "es2022",
    sourcemap: false,
  },
});
