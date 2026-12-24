import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";

const REPO_ROOT = new URL("../../../../", import.meta.url);

/** Absolute path of a file in the repository. */
export const repoFile = (path: string) => fileURLToPath(new URL(path, REPO_ROOT));

/**
 * One source module and all it imports, as a single script a page can import. The production build
 * has no URL for a single source module, so a spec that needs one serves this instead.
 */
export async function bundleModule(path: string, plugins: Plugin[] = []): Promise<string> {
  const result = await build({
    configFile: false,
    logLevel: "error",
    publicDir: false,
    plugins,
    resolve: {
      alias: [{ find: /^@asterism\/core$/, replacement: repoFile("packages/core/src/index.ts") }],
    },
    build: {
      write: false,
      target: "es2022",
      rolldownOptions: {
        input: repoFile(path),
        preserveEntrySignatures: "strict",
        output: { codeSplitting: false },
      },
    },
  });
  if (!("output" in result)) throw new Error(`No bundle for ${path}`);
  return result.output[0].code;
}
