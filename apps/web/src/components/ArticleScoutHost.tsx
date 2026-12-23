import { extractGitHubSignalsFromText, type SupportedLocale } from "@asterism/core";
import { ARTICLE_SCOUT_LABEL } from "../lib/curationLabels";
import type { QuickCaptureInput } from "../store/quickCapture";
import { ArticleScoutDialog } from "./ArticleScoutDialog";

const FOLLOWED_TOAST: Record<SupportedLocale, string> = {
  "zh-TW": "已將 {count} 位伯樂加入追蹤",
  "zh-CN": "已将 {count} 位伯乐加入追踪",
  en: "Curators added to your list: {count}",
  ja: "{count} 人のキュレーターを追加しました",
  ko: "큐레이터 {count}명을 추가했습니다",
};

export interface ArticleScoutHostProps {
  locale: SupportedLocale;
  /** Saves repositories, reports the result and returns how many were new. */
  onCapture: (input: QuickCaptureInput) => number;
  /** False when the person is already followed or the login is invalid. */
  onFollow: (login: string, note: string) => boolean;
  onNotify: (message: string) => void;
  onClose: () => void;
}

/** Connects the article scout to the library and the followed curators. Parsing stays local. */
export function ArticleScoutHost({
  locale,
  onCapture,
  onFollow,
  onNotify,
  onClose,
}: ArticleScoutHostProps) {
  return (
    <ArticleScoutDialog
      open
      locale={locale}
      onExtract={extractGitHubSignalsFromText}
      onAddRepos={(fullNames) =>
        onCapture({ fullNames, destination: "library", tags: [], note: "" })
      }
      onFollowCurators={(logins) => {
        const added = logins.filter((login) => onFollow(login, ARTICLE_SCOUT_LABEL[locale])).length;
        // With nobody new, the reason given for the last login stays on screen.
        if (added > 0) onNotify(FOLLOWED_TOAST[locale].replace("{count}", String(added)));
        return added;
      }}
      onClose={onClose}
    />
  );
}
