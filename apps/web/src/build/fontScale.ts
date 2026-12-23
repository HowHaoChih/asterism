import type { Plugin } from "vite";

/**
 * Makes the reading size preference reach the text. Type is set in pixels all over the app, which
 * the root font size cannot scale, and scaling `rem` would stretch the spacing instead. So every
 * pixel `font-size` in the generated CSS is multiplied by `--font-scale`, which falls back to 1.
 */
const PIXEL_FONT_SIZE = /(?<![\w-])font-size:\s*(\d*\.?\d+px)(?=\s*(?:[;}]|!important|$))/g;

export function scaleFontSizes(css: string): string {
  return css.replace(PIXEL_FONT_SIZE, "font-size: calc($1 * var(--font-scale, 1))");
}

/** Runs after Tailwind and Vite's CSS plugin, so utilities and imported sheets are covered. */
export function fontScalePlugin(): Plugin {
  return {
    name: "asterism:font-scale",
    transform(code, id) {
      if (!/\.css(?:$|\?)/.test(id) || id.includes("node_modules")) return null;
      const scaled = scaleFontSizes(code);
      return scaled === code ? null : { code: scaled, map: null };
    },
  };
}
