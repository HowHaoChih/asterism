import { useMemo, useState } from "react";
import {
  evaluateSupplyChainPosture,
  formatSupplyChainTicketMarkdown,
  type Repo,
  type SupportedLocale,
} from "@asterism/core";
import { downloadTextFile } from "../lib/download";
import { SupplyChainPostureCard, repoProjectUrl } from "./SupplyChainPostureCard";

const COPY: Record<SupportedLocale, { unread: string; unsynced: string; link: string }> = {
  "zh-TW": {
    unread: "Asterism 目前不讀取專案的安全政策與資安警示，這兩項固定標為警告，請到 GitHub 查證。",
    unsynced: "授權、官網或 Fork 資訊尚未取得；連接 GitHub 並同步後會更新。",
    link: "在 GitHub 開啟安全性頁面",
  },
  "zh-CN": {
    unread: "Asterism 目前不读取项目的安全政策与安全警告，这两项固定标为警告，请到 GitHub 查证。",
    unsynced: "授权、官网或 Fork 信息尚未取得；连接 GitHub 并同步后会更新。",
    link: "在 GitHub 打开安全性页面",
  },
  en: {
    unread:
      "Asterism does not read a project's security policy or advisories, so those two checks always show a warning. Look them up on GitHub.",
    unsynced: "The license, homepage or fork details are not known yet. Connect GitHub and sync to update them.",
    link: "Open the security page on GitHub",
  },
  ja: {
    unread:
      "Asterism はセキュリティポリシーとアドバイザリを取得しないため、この 2 項目は常に要確認になります。GitHub で確認してください。",
    unsynced:
      "ライセンス、公式サイトまたはフォークの情報が未取得です。GitHub に接続して同期すると更新されます。",
    link: "GitHub のセキュリティページを開く",
  },
  ko: {
    unread:
      "Asterism은 보안 정책과 보안 권고를 읽지 않으므로 이 두 항목은 항상 주의로 표시됩니다. GitHub에서 확인하세요.",
    unsynced:
      "라이선스, 홈페이지 또는 포크 정보를 아직 가져오지 못했습니다. GitHub에 연결해 동기화하면 갱신됩니다.",
    link: "GitHub에서 보안 페이지 열기",
  },
};

/** The supply chain checks of one repository, folded until the reader asks for the details. */
export function SupplyChainPostureSection({ repo, locale }: { repo: Repo; locale: SupportedLocale }) {
  const [expanded, setExpanded] = useState(false);
  // GitHub reports the license together with the homepage, so without the homepage a missing
  // license means "not asked yet". After that it means that the project declares none.
  const unsynced = repo.homepage === undefined || repo.isFork === undefined;
  const report = useMemo(
    () =>
      evaluateSupplyChainPosture(
        {
          fullName: repo.fullName,
          archived: repo.archived,
          isFork: repo.isFork,
          pushedAt: repo.pushedAt,
          licenseSpdx: repo.license ?? (repo.homepage === undefined ? undefined : null),
          hasHomepage: Boolean(repo.homepage?.trim()),
          hasDescription: Boolean(repo.description?.trim()),
        },
        { locale },
      ),
    [locale, repo],
  );
  const copy = COPY[locale] ?? COPY.en;
  const projectUrl = repoProjectUrl(repo.fullName);
  return (
    <div>
      <SupplyChainPostureCard
        embedded
        report={report}
        locale={locale}
        defaultExpanded={false}
        onToggleExpanded={setExpanded}
        onFormatTicketMarkdown={() => formatSupplyChainTicketMarkdown(report)}
        onDownloadTicket={(content, filename) =>
          downloadTextFile({ content, filename, mimeType: "text/markdown;charset=utf-8" })
        }
      />
      {expanded && (
        <div
          data-testid="posture-data-note"
          className="px-4 pb-4 text-[12px] leading-[1.5] text-[var(--ink-muted)]"
        >
          <p className="m-0">{copy.unread}</p>
          {unsynced && (
            <p data-testid="posture-unsynced" className="m-0 mt-1">
              {copy.unsynced}
            </p>
          )}
          {projectUrl && (
            <a
              href={`${projectUrl}/security`}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="posture-security-link"
              className="mt-1 inline-flex min-h-6 items-center text-[var(--ink-secondary)] underline underline-offset-2"
            >
              {copy.link}
            </a>
          )}
        </div>
      )}
    </div>
  );
}
