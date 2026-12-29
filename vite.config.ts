import vinext from "vinext";
import { defineConfig } from "vite";
import { sites } from "./build/sites-vite-plugin";

// macOS Seatbelt blocks FSEvents, so Codex previews need polling for HMR.
const isCodexSeatbeltSandbox = process.env.CODEX_SANDBOX === "seatbelt";

const localBindingConfig = {
  main: "./worker/index.ts",
  // Bindings and compatibility flags come from wrangler.jsonc. The plugin
  // appends override arrays, so repeating them here creates invalid duplicates.
};

export default defineConfig(async () => {
  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    // Disposable development checks share dependencies, not optimizer caches.
    cacheDir: process.env.RAG_CHEF_TEST_VITE_CACHE_DIR,
    server: {
      port: 3000,
      strictPort: true,
      // Vite 8's agent-default console forwarding can recursively reject when
      // its HMR socket is unavailable. Keep errors in the browser console and
      // Vinext overlay instead of forwarding them through that socket.
      forwardConsole: false,
      ...(isCodexSeatbeltSandbox ? { watch: { useFsEvents: false, usePolling: true } } : {}),
    },
    plugins: [
      vinext(),
      sites(),
      cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        config: localBindingConfig,
        auxiliaryWorkers: [
          { configPath: "./wrangler.catalog.jsonc", viteEnvironment: { name: "catalog" } },
          { configPath: "./wrangler.kitchen.jsonc", viteEnvironment: { name: "kitchen" } },
          { configPath: "./wrangler.chef.jsonc", viteEnvironment: { name: "chef" } },
        ],
      }),
    ],
  };
});
