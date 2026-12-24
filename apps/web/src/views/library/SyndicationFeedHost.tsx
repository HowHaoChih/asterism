import { useCallback, useMemo } from "react";
import {
  exportStarsAtomXml,
  serializeJsonFeed11,
  serializeRss20,
  type ReleaseRadarItem,
  type SupportedLocale,
} from "@asterism/core";
import {
  SyndicationFeedModal,
  type SyndicationFeedBuildRequest,
  type SyndicationStudioItem,
} from "../../components/SyndicationFeedModal";

const PROJECT_URL = "https://github.com/HowHaoChih/asterism";

const FEED_COPY: Record<SupportedLocale, { title: string; description: string }> = {
  en: {
    title: "Asterism Release Radar",
    description: "New releases of the open-source projects I follow.",
  },
  "zh-TW": { title: "Asterism 版本雷達", description: "我追蹤的開源專案最近發布的新版本。" },
  "zh-CN": { title: "Asterism 版本雷达", description: "我关注的开源项目最近发布的新版本。" },
  ja: {
    title: "Asterism リリースレーダー",
    description: "フォロー中のオープンソースプロジェクトの新しいリリースです。",
  },
  ko: { title: "Asterism 릴리스 레이더", description: "팔로우하는 오픈소스 프로젝트의 새 릴리스입니다." },
};

/** The link is the release and not the repository, so a reader sees each version as a new entry. */
function toFeedItem(item: ReleaseRadarItem): SyndicationStudioItem {
  return {
    fullName: item.fullName,
    url: item.url,
    title: `${item.fullName} ${item.tagName}`,
    description: item.excerpt,
    publishedAt: item.publishedAt,
  };
}

/** One feed document, written by the core serializers. */
export function buildReleaseFeed(
  items: readonly SyndicationStudioItem[],
  request: SyndicationFeedBuildRequest,
  locale: SupportedLocale,
  generatedAt: string,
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
        savedAt: item.publishedAt,
      })),
      {
        title: request.feedTitle,
        subtitle: request.feedDescription,
        authorName: request.includeAuthor ? request.authorName : undefined,
        feedKey: "releases",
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

/** Connects the feed studio with the releases on screen. Nothing leaves the device by itself. */
export function SyndicationFeedHost({
  locale,
  releases,
  onClose,
}: {
  locale: SupportedLocale;
  releases: readonly ReleaseRadarItem[];
  onClose: () => void;
}) {
  const items = useMemo(() => releases.map(toFeedItem), [releases]);
  const build = useCallback(
    (request: SyndicationFeedBuildRequest) =>
      buildReleaseFeed(items, request, locale, new Date().toISOString()),
    [items, locale],
  );
  return (
    <SyndicationFeedModal
      open
      locale={locale}
      items={items}
      defaultTitle={FEED_COPY[locale].title}
      defaultDescription={FEED_COPY[locale].description}
      onBuildFeed={build}
      onClose={onClose}
    />
  );
}
