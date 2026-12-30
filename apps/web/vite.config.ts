import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In development the API runs separately (default http://localhost:4600).
// Point at another one with VIREO_API_URL=http://localhost:4601 npm run dev.
const api = process.env.VIREO_API_URL || "http://localhost:4600";
const page = (file: string): string => fileURLToPath(new URL(file, import.meta.url));

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    // Two pages: the React app and the showcase store (its script is TypeScript too).
    rollupOptions: { input: { main: page("./index.html"), showcase: page("./showcase.html") } },
  },
  server: {
    port: Number(process.env.WEB_PORT) || 5173,
    // Keep the browser's Host header: the API compares it with Origin on every write,
    // and builds the OAuth callback address from it.
    proxy: { "/api": { target: api, changeOrigin: false }, "/sdk": { target: api, changeOrigin: false }, "/p/": { target: api, changeOrigin: false }, "/go/": { target: api, changeOrigin: false }, "/feeds/": { target: api, changeOrigin: false }, "/llms.txt": { target: api, changeOrigin: false } },
  },
});
