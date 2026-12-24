import { useMemo, useState } from "react";
import {
  evaluateSupplyChainPosture,
  formatSupplyChainTicketMarkdown,
  type Repo,
  type SupportedLocale,
} from "@asterism/core";
import { downloadTextFile } from "../lib/download";
import { SupplyChainPostureCard, repoProjectUrl } from "./SupplyChainPostureCard";

interface SectionCopy {
  unread: string;
  unsynced: string;
  noPolicyAnswer: string;
  link: string;
}

const COPY: Record<SupportedLocale, SectionCopy> = {
  "zh-TW": {
    unread:
      "Asterism 不讀取資安警示：GitHub 只讓維護者看到未處理的數量。這項固定標為警告，「可採用」也不代表沒有漏洞，請到 GitHub 查證。",
    unsynced: "授權、官網、Fork 或安全政策資訊尚未取得；連接 GitHub 並同步後會更新。",
    noPolicyAnswer: "尚未取得安全政策資訊；連接 GitHub 並同步後會再次查詢。",
    link: "在 GitHub 開啟安全性頁面",
  },
  "zh-CN": {
    unread:
      "Asterism 不读取安全警告：GitHub 只让维护者看到未处理的数量。这项固定标为警告，“可采用”也不代表没有漏洞，请到 GitHub 查证。",
    unsynced: "授权、官网、Fork 或安全政策信息尚未取得；连接 GitHub 并同步后会更新。",
    noPolicyAnswer: "尚未取得安全政策信息；连接 GitHub 并同步后会再次查询。",
    link: "在 GitHub 打开安全性页面",
  },
  en: {
    unread:
      "Asterism does not read security advisories, because GitHub shows the number of open alerts to maintainers only. That check always shows a warning, and \"Ready to adopt\" does not mean free of vulnerabilities. Look them up on GitHub.",
    unsynced:
      "The license, homepage, fork or security policy details are not known yet. Connect GitHub and sync to update them.",
    noPolicyAnswer: "The security policy is not known yet. Connect GitHub and sync to ask again.",
    link: "Open the security page on GitHub",
  },
  ja: {
    unread:
      "未対応アラートの件数は GitHub がメンテナーにしか公開しないため、Asterism はアドバイザリを取得しません。この項目は常に要確認になり、「採用可」でも脆弱性がないとは限りません。GitHub で確認してください。",
    unsynced:
      "ライセンス、公式サイト、フォークまたはセキュリティポリシーの情報が未取得です。GitHub に接続して同期すると更新されます。",
    noPolicyAnswer:
      "セキュリティポリシーの情報が未取得です。GitHub に接続して同期すると再度照会します。",
    link: "GitHub のセキュリティページを開く",
  },
  ko: {
    unread:
      "GitHub는 미해결 경고 수를 관리자에게만 보여 주므로 Asterism은 보안 권고를 읽지 않습니다. 이 항목은 항상 주의로 표시되며, '도입 가능'이라도 취약점이 없다는 뜻은 아닙니다. GitHub에서 확인하세요.",
    unsynced:
      "라이선스, 홈페이지, 포크 또는 보안 정책 정보를 아직 가져오지 못했습니다. GitHub에 연결해 동기화하면 갱신됩니다.",
    noPolicyAnswer:
      "보안 정책 정보를 아직 가져오지 못했습니다. GitHub에 연결해 동기화하면 다시 조회합니다.",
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
          hasSecurityPolicy: repo.hasSecurityPolicy,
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
          {!unsynced && repo.hasSecurityPolicy === undefined && (
            <p data-testid="posture-policy-unknown" className="m-0 mt-1">
              {copy.noPolicyAnswer}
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
