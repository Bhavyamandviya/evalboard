import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const api = `http://localhost:${process.env.API_PORT ?? 4180}`;

export default defineConfig({
  root: "web",
  plugins: [react(), tailwindcss()],
  build: { outDir: "../dist", emptyOutDir: true },
  server: {
    port: 5180,
    strictPort: true,
    proxy: { "/api": { target: api, changeOrigin: true }, "/v1": { target: api, changeOrigin: true } },
  },
});
