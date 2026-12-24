import { useCallback, useMemo, useState } from "react";
import {
  buildFollowPack,
  parseAndPreviewFollowPack,
  serializeFollowPackJson,
  serializeFollowPackMarkdown,
  serializeFollowPackOpml,
  type SupportedLocale,
  type Tastemaker,
} from "@asterism/core";
import {
  FollowPackDialog,
  type FollowPackBuildOptions,
  type FollowPackCuratorView,
  type FollowPackPreviewResult,
  type FollowPackPreviewSuccess,
} from "../../components/FollowPackDialog";

const DONE: Record<SupportedLocale, (count: string) => string> = {
  "zh-TW": (n) => `已從分享包追蹤 ${n} 位伯樂`,
  "zh-CN": (n) => `已从分享包关注 ${n} 位伯乐`,
  en: (n) => `Tastemakers followed from the pack: ${n}`,
  ja: (n) => `パックから ${n} 人をフォローしました`,
  ko: (n) => `팩에서 큐레이터 ${n}명을 팔로우했습니다`,
};

const DEFAULT_TITLE: Record<SupportedLocale, string> = {
  "zh-TW": "我信服的 GitHub 伯樂",
  "zh-CN": "我信服的 GitHub 伯乐",
  en: "GitHub tastemakers I trust",
  ja: "信頼する GitHub の目利き",
  ko: "내가 신뢰하는 GitHub 큐레이터",
};

const SERIALIZE = {
  json: serializeFollowPackJson,
  markdown: serializeFollowPackMarkdown,
  opml: serializeFollowPackOpml,
};

interface FollowPackHostProps {
  locale: SupportedLocale;
  tastemakers: readonly Tastemaker[];
  /** The reader's own login: offered as the pack's author, never followed. */
  me: string;
  /** People the reader dismissed or removed. A pack does not bring them back. */
  excludedLogins: readonly string[];
  onFollow: (login: string, note: string) => boolean;
  onDone: (text: string) => void;
  onClose: () => void;
}

/** Connects the follow pack dialog with the engine and the roster. */
export function FollowPackHost({
  locale,
  tastemakers,
  me,
  excludedLogins,
  onFollow,
  onDone,
  onClose,
}: FollowPackHostProps) {
  // Notes and weights are private, so only the public name of a person is handed over.
  const curators = useMemo<FollowPackCuratorView[]>(
    () =>
      tastemakers.map(({ login, displayName }) => ({
        login,
        ...(displayName ? { displayName } : {}),
      })),
    [tastemakers],
  );
  const [createdAt] = useState(() => new Date().toISOString());

  const build = useCallback(
    ({ title, summary, includeAuthorHandle, format }: FollowPackBuildOptions) =>
      SERIALIZE[format](
        buildFollowPack({
          title,
          summary,
          includeAuthorHandle,
          authorHandle: me,
          createdAt,
          curators,
        }),
      ),
    [me, createdAt, curators],
  );

  const preview = useCallback(
    (raw: string): FollowPackPreviewResult => {
      const result = parseAndPreviewFollowPack(
        raw,
        tastemakers.map(({ login }) => login),
      );
      if (!result.ok) return result;
      const excluded = new Set([me, ...excludedLogins].map((login) => login.trim().toLowerCase()));
      const newCurators = result.newCurators.filter(
        ({ login }) => !excluded.has(login.toLowerCase()),
      );
      const { totalValid, alreadyFollowing, droppedInvalidCount, duplicateCount } = result.stats;
      return {
        ok: true,
        pack: result.pack,
        stats: {
          totalValid,
          newCount: newCurators.length,
          alreadyFollowingCount: alreadyFollowing,
          droppedInvalidCount,
          duplicateCount,
          excludedCount: result.newCurators.length - newCurators.length,
        },
        newCurators,
        alreadyFollowing: result.alreadyFollowing,
      };
    },
    [tastemakers, me, excludedLogins],
  );

  const confirm = ({ newCurators }: FollowPackPreviewSuccess) => {
    const added = newCurators.filter(({ login, pitch, focusAreas }) =>
      onFollow(login, pitch ?? focusAreas?.join(", ") ?? ""),
    );
    onDone(DONE[locale](added.length.toLocaleString(locale)));
    onClose();
  };

  return (
    <FollowPackDialog
      open
      // With nobody to share yet, the only useful side is the import.
      initialTab={tastemakers.length > 0 ? "export" : "import"}
      defaultTitle={DEFAULT_TITLE[locale]}
      authorHandle={me}
      curators={curators}
      locale={locale}
      onBuildExport={build}
      onPreviewImport={preview}
      onConfirmImport={confirm}
      onClose={onClose}
    />
  );
}
