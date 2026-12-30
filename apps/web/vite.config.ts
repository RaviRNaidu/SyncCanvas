import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";
import { defineConfig, loadEnv } from "vite";

const rootEnvDirectory = fileURLToPath(new URL("../../", import.meta.url));

export default defineConfig(({ mode }) => {
  const { API_PORT = "4000" } = loadEnv(mode, rootEnvDirectory, "API_PORT");
  return {
    envDir: rootEnvDirectory,
    plugins: [react(), tailwindcss(), VitePWA({
      manifest: false,
      injectRegister: "script",
      workbox: {
        globPatterns: ["**/*.{html,js,css}"],
        navigateFallbackAllowlist: [/^\/boards\//],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
      },
    })],
    server: {
      host: "127.0.0.1",
      port: 5173,
      strictPort: true,
      proxy: { "/api/v1": `http://127.0.0.1:${API_PORT}` },
    },
  };
});
