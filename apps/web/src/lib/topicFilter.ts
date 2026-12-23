import type { Repo } from "@asterism/core";

/** What Explore filters by; an empty string means "any". */
export interface TopicFilter {
  language: string;
  query: string;
}

/**
 * The Explore filter for a slug of the trend engine, which counts languages and topics alike.
 * A language goes back to the spelling GitHub uses ("jupyter-notebook" to "Jupyter Notebook"),
 * because the language filter compares exactly; everything else is searched as a topic.
 */
export function resolveTopicFilter(
  slug: string,
  repos: Readonly<Record<string, Pick<Repo, "language">>>,
): TopicFilter {
  for (const { language } of Object.values(repos)) {
    if (language && language.trim().toLowerCase().replace(/\s+/g, "-") === slug) {
      return { language, query: "" };
    }
  }
  return { language: "", query: slug };
}
