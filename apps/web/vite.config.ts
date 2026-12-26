import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { localBridgePlugin } from "./server/local-bridge.ts";
import { fontScalePlugin } from "./src/build/fontScale.ts";
import { pwaPrecache } from "./src/build/pwaPrecache.ts";
import { phosphorWeightsPlugin } from "./src/build/phosphorWeights.ts";

const coreSource = (path: string) =>
  fileURLToPath(new URL(`../../packages/core/src/${path}`, import.meta.url));

export default defineConfig({
  plugins: [
    pwaPrecache(),
    react(),
    tailwindcss(),
    fontScalePlugin(),
    localBridgePlugin(),
    // Keep only the Phosphor weights the UI actually renders (regular/bold/fill).
    phosphorWeightsPlugin(),
  ],
  base: "./",
  // pnpm injects @asterism/core as a copy under node_modules, so Vite would treat it as a
  // frozen third-party package: pre-bundled into .vite/deps, unwatched, and served with an
  // immutable `?v=` URL. A new core export then fails with "does not provide an export
  // named ..." and a blank page. Resolving to the workspace source avoids all three;
  // excluding it from optimizeDeps alone would still leave the last two.
  resolve: {
    alias: [
      { find: /^@asterism\/core$/, replacement: coreSource("index.ts") },
      { find: /^@asterism\/core\/demo$/, replacement: coreSource("demo/snapshot.ts") },
    ],
  },
  optimizeDeps: {
    exclude: ["@asterism/core"],
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
  },
  preview: {
    host: "127.0.0.1",
    port: 4173,
  },
  build: {
    target: "es2022",
    sourcemap: false,
    rolldownOptions: {
      output: {
        codeSplitting: {
          // A group also takes in what its modules import, so priority matters: a module goes
          // to the matching group with the highest one.
          //
          // `$initial` limits a group to modules the app loads at startup. Code that only lazy
          // views use then stays in the chunks of those views. For core this relies on
          // `"sideEffects": false` in its package.json: without it, importing anything from the
          // barrel file makes every core module a startup module.
          //
          // `scripts/check-bundle-budgets.mjs` checks the result after `pnpm build`.
          groups: [
            { name: "vendor-icons", test: /node_modules[\\/]@phosphor-icons/, priority: 50 },
            { name: "vendor-react", test: /node_modules.*(?:react|scheduler)/, priority: 40 },
            { name: "vendor", test: /node_modules/, priority: 30 },
            // Workspace core is aliased to its source; keeping it out of the app entry keeps that
            // small. Core never imports React or the app, so this introduces no cycle. The demo
            // snapshot is dynamically imported and must stay in its own lazy chunk, so never
            // claim it here.
            //
            // GitHub access and signal ranking. These modules import only each other, so the
            // rest of core depends on this chunk and never the other way round.
            {
              name: "core-github",
              test: /packages[\\/]core[\\/]src[\\/](?:signals|github|graphql|githubListsSync|discovery|syncQueue|http|errorCodes|types|ports|i18n)\./,
              tags: ["$initial"],
              priority: 25,
            },
            {
              name: "vendor-core",
              test: /packages[\\/]core[\\/]src[\\/](?!demo[\\/])/,
              tags: ["$initial"],
              priority: 20,
            },
            // The store and its helpers never import a component, so they split off without a
            // cycle. The other locales stay in their own lazy chunks.
            {
              name: "app-store",
              test: /[\\/]src[\\/](?:store|lib|adapters|hooks|i18n[\\/](?!locales[\\/](?!zh-TW)))/,
              tags: ["$initial"],
              priority: 10,
            },
            // The rail, the bars and their loading state import only the store group above.
            {
              name: "app-shell",
              test: /[\\/]src[\\/]components[\\/](?:Sidebar|ShellSkeleton|AsterismLogo)\./,
              priority: 6,
            },
            // The curator card, the Explore filters, the gems and daily brief lines and the radar
            // button import nothing from the app entry, so they split off it without a cycle either.
            {
              name: "explore-tools",
              test: /[\\/]src[\\/](?:components[\\/]Curator(?:HoverCard|PreviewTrigger)|views[\\/]explore[\\/](?:Explore(?:FilterPresets|FilterBar|Thresholds)|CrossCommunityGemsStrip|DailyBriefStrip|ContributionRadarTrigger))\./,
              priority: 5,
            },
          ],
        },
      },
    },
  },
});
