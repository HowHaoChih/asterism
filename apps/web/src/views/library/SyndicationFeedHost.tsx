import { useCallback, useMemo } from "react";
import type { ReleaseRadarItem, SupportedLocale } from "@asterism/core";
import {
  SyndicationFeedModal,
  type SyndicationFeedBuildRequest,
  type SyndicationStudioItem,
} from "../../components/SyndicationFeedModal";
import { writeFeedDocument } from "./feedDocument";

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

/** The releases as one feed document. */
export function buildReleaseFeed(
  items: readonly SyndicationStudioItem[],
  request: SyndicationFeedBuildRequest,
  locale: SupportedLocale,
  generatedAt: string,
): string {
  return writeFeedDocument(items, request, { locale, generatedAt, feedKey: "releases" });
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
