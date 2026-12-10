import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  server: process.env.LOCAL_SCREENING_API ? {
    proxy: { "/api/v1": process.env.LOCAL_SCREENING_API },
  } : undefined,
  resolve: {
    alias: {
      "@bfsi/validation": fileURLToPath(
        new URL("../shared/src/index.ts", import.meta.url),
      ),
    },
  },
});
