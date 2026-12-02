import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";

export default defineConfig({
  plugins: [tailwindcss(), react()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      "@tanstack/react-start": path.resolve(__dirname, "./src/lib/react-start-shim.ts"),
    },
  },
  build: {
    outDir: "www",
    emptyOutDir: true,
  },
});
