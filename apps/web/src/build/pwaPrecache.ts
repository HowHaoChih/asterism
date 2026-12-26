import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import type { Plugin } from "vite";

/** Generate a revisioned, complete offline asset list after Vite hashes its output. */
export function pwaPrecache(): Plugin {
  let root = "";
  return {
    name: "asterism-pwa-precache",
    configResolved(config) { root = config.root; },
    generateBundle(_options, bundle) {
      const assets = Object.keys(bundle).filter((name) => name.startsWith("assets/")).sort();
      const hash = createHash("sha256");
      for (const file of ["index.html", "public/manifest.webmanifest", "public/icon-192.png", "public/icon-512.png", "public/icon-maskable-512.png"]) {
        hash.update(readFileSync(join(root, file)));
      }
      for (const [name, item] of Object.entries(bundle).sort(([a], [b]) => a.localeCompare(b))) {
        hash.update(name).update(item.type === "chunk" ? item.code : item.source);
      }
      this.emitFile({ type: "asset", fileName: "pwa-precache.js", source:
        `self.__ASTERISM_REVISION__=${JSON.stringify(hash.digest("hex").slice(0, 16))};\nself.__ASTERISM_ASSETS__=${JSON.stringify(assets)};\n` });
    },
  };
}
