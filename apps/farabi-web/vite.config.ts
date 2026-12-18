import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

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
  plugins: [react(), tailwindcss()],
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
