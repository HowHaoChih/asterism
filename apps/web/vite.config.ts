import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { localBridgePlugin } from "./server/local-bridge.ts";
import { fontScalePlugin } from "./src/build/fontScale.ts";
import { phosphorWeightsPlugin } from "./src/build/phosphorWeights.ts";

const coreSource = (path: string) =>
  fileURLToPath(new URL(`../../packages/core/src/${path}`, import.meta.url));

export default defineConfig({
  plugins: [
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
          groups: [
            { name: "vendor-icons", test: /node_modules[\\/]@phosphor-icons/, priority: 50 },
            { name: "vendor-react", test: /node_modules.*(?:react|scheduler)/, priority: 40 },
            { name: "vendor", test: /node_modules/, priority: 30 },
            // Engines of the observatory panels, split off to keep the core chunk below 500 kB.
            // They import nothing, so this introduces no cycle.
            {
              name: "observatory-engines",
              test: /packages[\\/]core[\\/]src[\\/](?:curatorTrustSignals|curationMilestones|topicGraph)\./,
              priority: 25,
            },
            // The import and export engines import no other module, so they split off vendor-core
            // without a cycle and keep it below the 500 kB warning.
            {
              name: "core-exchange",
              test: /packages[\\/]core[\\/]src[\\/](?:notesVaultExport|studyScheduleExport|comparisonExport|collectionBundle|newsletterDigest|starImporter|bookmarkImporter)\./,
              priority: 25,
            },
            // Workspace core is aliased to its source; pulling it into its own chunk keeps the
            // app entry small. Core never imports React, so this introduces no circular
            // dependency. The demo snapshot is dynamically imported and must stay in its own
            // lazy chunk, so never claim it here.
            {
              name: "vendor-core",
              test: /packages[\\/]core[\\/]src[\\/](?!demo[\\/])/,
              priority: 20,
            },
            // The store and its helpers never import a component, so they split off without a
            // cycle. The other locales stay in their own lazy chunks.
            {
              name: "app-store",
              test: /[\\/]src[\\/](?:store|lib|adapters|hooks|i18n[\\/](?!locales[\\/](?!zh-TW)))/,
              priority: 10,
            },
            // The curator card and the Explore filters import no other component, so they split
            // off the app entry without a cycle either.
            {
              name: "explore-tools",
              test: /[\\/]src[\\/](?:components[\\/]Curator(?:HoverCard|PreviewTrigger)|views[\\/]explore[\\/]Explore(?:FilterPresets|FilterBar|Thresholds))\./,
              priority: 5,
            },
          ],
        },
      },
    },
  },
});
