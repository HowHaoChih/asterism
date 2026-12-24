import {
  exportStarsAtomXml,
  serializeJsonFeed11,
  serializeRss20,
  type SupportedLocale,
} from "@asterism/core";
import type {
  SyndicationFeedBuildRequest,
  SyndicationStudioItem,
} from "../../components/SyndicationFeedModal";

const PROJECT_URL = "https://github.com/HowHaoChih/asterism";

interface FeedDocumentOptions {
  locale: SupportedLocale;
  generatedAt: string;
  /** Tells the Atom feeds of the app apart. */
  feedKey: string;
}

/** One feed document, written by the core serializers. */
export function writeFeedDocument(
  items: readonly SyndicationStudioItem[],
  request: SyndicationFeedBuildRequest,
  { locale, generatedAt, feedKey }: FeedDocumentOptions,
): string {
  if (request.format === "atom") {
    const newest = [...items].sort(
      (a, b) => (Date.parse(b.publishedAt ?? "") || 0) - (Date.parse(a.publishedAt ?? "") || 0),
    );
    return exportStarsAtomXml(
      newest.slice(0, request.maxItems).map((item) => ({
        fullName: item.fullName,
        url: item.url ?? `https://github.com/${item.fullName}`,
        title: item.title ?? undefined,
        description: item.description ?? undefined,
        language: item.language ?? undefined,
        stars: item.stars,
        topics: item.topics,
        savedAt: item.publishedAt,
      })),
      {
        title: request.feedTitle,
        subtitle: request.feedDescription,
        authorName: request.includeAuthor ? request.authorName : undefined,
        feedKey,
        exportedAt: generatedAt,
      },
    ).content;
  }
  const options = {
    feedTitle: request.feedTitle,
    feedDescription: request.feedDescription,
    homePageUrl: PROJECT_URL,
    includeAuthor: request.includeAuthor,
    authorName: request.authorName,
    maxItems: request.maxItems,
    language: locale,
    generatedAt,
  };
  return request.format === "rss"
    ? serializeRss20(items, options)
    : serializeJsonFeed11(items, options);
}
