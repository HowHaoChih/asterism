import type { Plugin } from "vite";

/**
 * Makes the font size preference reach the text. Type is set in pixels all over the app, which
 * the root font size cannot scale, and scaling `rem` would stretch the spacing instead. So every
 * pixel `font-size` and every Tailwind `--text-*` size in the generated CSS, and every literal
 * `fontSize` of an inline style, is multiplied by `--font-scale`, which falls back to 1.
 */
const FONT_SIZE =
  /(?<![\w-])font-size:\s*(\d*\.?\d+px|var\(--text-[\w-]+\))(?=\s*(?:[;}]|!important|$))/g;
/** `fontSize: 12.5` in a style object. SVG attributes (`fontSize={11}`) belong to their drawing. */
const INLINE_FONT_SIZE = /(?<![\w.])fontSize:\s*(\d*\.?\d+)(?=\s*[,}\n])/g;

export function scaleFontSizes(css: string): string {
  return css.replace(FONT_SIZE, "font-size: calc($1 * var(--font-scale, 1))");
}

export function scaleInlineFontSizes(code: string): string {
  return code.replace(INLINE_FONT_SIZE, 'fontSize: "calc($1px * var(--font-scale, 1))"');
}

/** Runs after Tailwind and Vite's CSS plugin, so utilities and imported sheets are covered. */
export function fontScalePlugin(): Plugin {
  return {
    name: "asterism:font-scale",
    transform(code, id) {
      if (id.includes("node_modules")) return null;
      const scale = /\.css(?:$|\?)/.test(id)
        ? scaleFontSizes
        : /\.tsx(?:$|\?)/.test(id)
          ? scaleInlineFontSizes
          : null;
      if (!scale) return null;
      const scaled = scale(code);
      return scaled === code ? null : { code: scaled, map: null };
    },
  };
}
