import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Public request handlers and Chef cross Kitchen ownership through its private binding.
const kitchenInternals = ["**/kitchen-store", "**/kitchen-command-store", "**/kitchen-service", "**/fill-empty-days-service", "**/plan-chat-kitchen"];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["app/api/**/*.ts", "app/lib/plan-chat-service.ts", "worker/chef.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: [...kitchenInternals, "**/recipe-store"],
          message: "Use the Kitchen or Catalog service binding to access its state.",
        }],
      }],
    },
  },
  {
    files: ["app/api/chef/route.ts", "app/api/health/route.ts", "app/lib/chef-client.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["**/chef-service", "**/chef-provider", "**/chef-health", "**/chef-verification", "**/provider-readiness", ...kitchenInternals, "**/recipe-store"],
          message: "Chef orchestration and model I/O belong to the private Chef Worker; gateway routes use chef-client.",
        }],
      }],
    },
  },
  {
    files: ["app/lib/kitchen-commands.ts"],
    rules: {
      "no-restricted-imports": ["error", {
        patterns: [{
          group: ["react", "react/**", "node:*", "cloudflare:*", "**/*-store", "**/household", "**/auth"],
          message: "Kitchen commands are shared pure domain logic. Pass identity, dates and permissions through the command/context.",
        }],
      }],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "dist/**",
    ".wrangler/**",
    ".venv-recipes/**",
    "work/**",
    "output/**",
    "outputs/**",
    "recipe-runs/**",
    "cloudflare-env.d.ts",
  ]),
]);

export default eslintConfig;
