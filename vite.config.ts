import { defineConfig } from "vite";

export default defineConfig({
  esbuild: { jsx: "automatic" },
  optimizeDeps: {
    // Upstream publishes this as a self-contained module Worker entry.
    exclude: ["@invinite-org/chartlang-host-worker/worker-boot"],
  },
});
