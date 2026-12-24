import { useCallback, useMemo, useState } from "react";
import { publicLine, type SupportedLocale } from "@asterism/core";
import {
  SYNDICATION_STUDIO_ITEM_LIMITS,
  SyndicationFeedModal,
  type SyndicationFeedBuildRequest,
  type SyndicationStudioItem,
} from "../../components/SyndicationFeedModal";
import { writeFeedDocument } from "./feedDocument";
import type { LibraryEntry } from "./model";

const FEED_COPY: Record<SupportedLocale, { title: string; description: string }> = {
  en: {
    title: "Asterism open-source picks",
    description: "Open-source projects I starred or saved, newest first.",
  },
  "zh-TW": { title: "Asterism 開源精選", description: "我加星或收藏的開源專案，最新的在最前面。" },
  "zh-CN": { title: "Asterism 开源精选", description: "我加星或收藏的开源项目，最新的在最前面。" },
  ja: {
    title: "Asterism オープンソース セレクション",
    description: "スターまたは保存したオープンソースプロジェクトを新しい順に紹介します。",
  },
  ko: {
    title: "Asterism 오픈소스 추천",
    description: "스타를 누르거나 저장한 오픈소스 프로젝트를 최신순으로 소개합니다.",
  },
};

const MAX_ITEMS = Math.max(...SYNDICATION_STUDIO_ITEM_LIMITS);

/**
 * The newest projects as public facts. Notes, tags, lists, briefs and the people behind a project
 * are not even passed on, and without a URL every link is built from the name.
 */
function toFeedItems(entries: readonly LibraryEntry[]): SyndicationStudioItem[] {
  return (
    entries
      .map(({ star }) => ({ star, savedAt: star.starredAt ?? star.keptAt }))
      .map((entry) => ({
        ...entry,
        time: Date.parse(entry.savedAt ?? "") || 0,
        key: entry.star.fullName.toLowerCase(),
      }))
      // The order of the engine, so that the cut never drops an item it would have kept.
      .sort((a, b) => b.time - a.time || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      // The studio rebuilds the feed with every key press; thousands of items would make it lag.
      .slice(0, MAX_ITEMS)
      .map(({ star, savedAt }) => ({
        fullName: star.fullName,
        description: publicLine(star.description),
        language: star.language,
        stars: star.stars ?? undefined,
        topics: star.topics,
        publishedAt: savedAt,
      }))
  );
}

interface SyndicationStudioHostProps {
  locale: SupportedLocale;
  /** The repositories of the current view, saved or only starred. */
  entries: readonly LibraryEntry[];
  /** Suggested as the author; only published when the reader ticks the box. */
  me: string;
  onClose: () => void;
}

/** Turns the current view into a subscription feed. Nothing leaves the device by itself. */
export function SyndicationStudioHost({ locale, entries, me, onClose }: SyndicationStudioHostProps) {
  // One timestamp per opening, so the same settings always give the same document.
  const [generatedAt] = useState(() => new Date().toISOString());
  const items = useMemo(() => toFeedItems(entries), [entries]);
  const build = useCallback(
    (request: SyndicationFeedBuildRequest) =>
      writeFeedDocument(items, request, { locale, generatedAt, feedKey: "library" }),
    [generatedAt, items, locale],
  );
  const copy = FEED_COPY[locale] ?? FEED_COPY.en;
  return (
    <SyndicationFeedModal
      open
      locale={locale}
      items={items}
      defaultTitle={copy.title}
      defaultDescription={copy.description}
      defaultAuthorName={me}
      onBuildFeed={build}
      onClose={onClose}
    />
  );
}
