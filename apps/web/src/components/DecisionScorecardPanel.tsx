import { memo, useEffect, useId, useMemo, useState } from "react";

/**
 * DecisionScorecardPanel — the transparent face of the open-source selection scorecard.
 *
 * The panel is a pure view. It declares its own copy of the shapes the engine
 * (`decisionScorecard.ts`) produces and never imports it; the host passes the report in.
 *
 * Everything the panel shows is defensive: a broken number shows a dash, a repository
 * name that is not a plain `owner/repo` is shown as text and never becomes a control,
 * every progress bar is clamped into 0..100, and an unknown locale falls back to English.
 *
 * The ADR export is local on purpose: the panel can render a complete decision record
 * without the engine, and every link it writes is a public `https://github.com/owner/repo`
 * page while every credential-shaped string is masked.
 */

/* ============================================================================
 * Types (mirrors of the engine shapes, kept local on purpose)
 * ========================================================================== */

export type ScorecardPresetId =
  | "balanced"
  | "production_stability"
  | "bleeding_edge"
  | "commercial_safe";

export interface ScorecardWeightsView {
  maintenance: number;
  maturity: number;
  license: number;
  documentation: number;
  endorsement: number;
}

export interface CandidateScoreBreakdownView {
  fullName: string;
  totalScore: number;
  rank: number;
  dimensions: {
    maintenance: number;
    maturity: number;
    license: number;
    documentation: number;
    endorsement: number;
  };
  strengths: readonly string[];
  risks: readonly string[];
  archived: boolean;
  licenseSpdx: string | null;
}

export interface DecisionScorecardReportView {
  preset: ScorecardPresetId;
  presetLabel?: string;
  normalizedWeights: ScorecardWeightsView;
  evaluatedAt: string;
  candidates: readonly CandidateScoreBreakdownView[];
  winnerFullName: string | null;
  leadMargin: number;
  isCloseCall: boolean;
  summaryText?: string;
}

export interface DecisionScorecardPanelProps {
  report: DecisionScorecardReportView;
  locale?: string;
  /** Leaves out the title and lowers the other headings, for a host that shows its own h3. */
  embedded?: boolean;
  onPresetChange?: (preset: ScorecardPresetId) => void;
  onSelectCandidate?: (fullName: string) => void;
  onFormatAdrMarkdown?: (report: DecisionScorecardReportView, contextTitle?: string) => string;
  onCopyAdr?: (markdown: string) => void | Promise<void>;
  onDownloadAdr?: (markdown: string, filename: string) => void;
}

/* ============================================================================
 * Constants
 * ========================================================================== */

/** The four practical weight presets, in the order the switcher shows them. */
export const SCORECARD_PRESET_ORDER: readonly ScorecardPresetId[] = [
  "balanced",
  "production_stability",
  "bleeding_edge",
  "commercial_safe",
];

/** The five scored dimensions, in the order the report and the bars use. */
export const SCORECARD_DIMENSION_ORDER = [
  "maintenance",
  "maturity",
  "license",
  "documentation",
  "endorsement",
] as const;

export type ScorecardDimensionKey = (typeof SCORECARD_DIMENSION_ORDER)[number];

/**
 * The preset weights, mirrored from the engine so that the panel can show the
 * weights of a freshly pressed preset before the host answers with a new report.
 */
export const SCORECARD_PRESET_WEIGHTS: Readonly<Record<ScorecardPresetId, ScorecardWeightsView>> = {
  balanced: { maintenance: 20, maturity: 25, license: 20, documentation: 15, endorsement: 20 },
  production_stability: {
    maintenance: 35,
    maturity: 25,
    license: 20,
    documentation: 10,
    endorsement: 10,
  },
  bleeding_edge: {
    maintenance: 15,
    maturity: 15,
    license: 10,
    documentation: 20,
    endorsement: 40,
  },
  commercial_safe: {
    maintenance: 20,
    maturity: 10,
    license: 40,
    documentation: 10,
    endorsement: 20,
  },
};

/** A dash for a figure that is not a number at all. */
const MISSING = "\u2014";

/** Written in place of anything that looks like a credential. */
export const SCORECARD_REDACTED = "[REDACTED]";

/* ============================================================================
 * Copy
 * ========================================================================== */

export interface DecisionScorecardAdrCopy {
  title: string;
  defaultContext: string;
  status: string;
  statusAccepted: string;
  date: string;
  preset: string;
  weights: string;
  evaluatedAt: string;
  context: string;
  decision: string;
  adopt: string;
  considered: string;
  rationale: string;
  pros: string;
  cons: string;
  consequences: string;
  notes: string;
  rank: string;
  candidate: string;
  total: string;
  score: string;
  leadMargin: string;
  projectPage: string;
  closeCall: string;
  noCandidates: string;
  consequenceSuffix: string;
  monitor: string;
  reproducibility: string;
  freshness: string;
}

export interface DecisionScorecardCopy {
  title: string;
  subtitle: string;
  presetGroupLabel: string;
  presets: Record<ScorecardPresetId, string>;
  weightsTitle: string;
  dimensions: Record<ScorecardDimensionKey, string>;
  winnerTitle: string;
  winnerLabel: string;
  totalScoreLabel: string;
  leadMarginLabel: string;
  closeCallTitle: string;
  closeCallBody: string;
  candidatesTitle: string;
  emptyTitle: string;
  emptyBody: string;
  rankLabel: string;
  licenseLabel: string;
  noLicenseLabel: string;
  archivedLabel: string;
  strengthsLabel: string;
  risksLabel: string;
  noStrengths: string;
  noRisks: string;
  viewRepoLabel: string;
  unsafeRepoLabel: string;
  summaryLabel: string;
  adrTitle: string;
  adrContextLabel: string;
  adrContextPlaceholder: string;
  adrHint: string;
  copyAdrLabel: string;
  downloadAdrLabel: string;
  copiedLabel: string;
  copyFailedLabel: string;
  copyUnavailableLabel: string;
  adr: DecisionScorecardAdrCopy;
}

export const DECISION_SCORECARD_COPY: Record<string, DecisionScorecardCopy> = {
  "zh-TW": {
    title: "開源選型評分矩陣",
    subtitle: "五個維度、四種實務權重預設，公開每一個分數的來源。",
    presetGroupLabel: "權重預設",
    presets: {
      balanced: "均衡",
      production_stability: "生產穩定性",
      bleeding_edge: "前瞻創新",
      commercial_safe: "商用安全",
    },
    weightsTitle: "目前正規化權重",
    dimensions: {
      maintenance: "維護活躍度",
      maturity: "社群成熟度",
      license: "授權友善度",
      documentation: "文件完整度",
      endorsement: "伯樂背書",
    },
    winnerTitle: "評分結果",
    winnerLabel: "目前第一名",
    totalScoreLabel: "總分",
    leadMarginLabel: "領先差距",
    closeCallTitle: "分數接近，建議細看取捨（Close Call）",
    closeCallBody: "前兩名的分數差距在 5 分以內，建議再確認授權條款與維護狀況後再定案。",
    candidatesTitle: "候選方案評分卡",
    emptyTitle: "還沒有可比較的候選方案",
    emptyBody: "先挑兩個以上的開源專案加入比較，這裡就會列出五大維度的分數與取捨。",
    rankLabel: "排名",
    licenseLabel: "授權",
    noLicenseLabel: "未標示授權",
    archivedLabel: "已封存",
    strengthsLabel: "優勢",
    risksLabel: "風險",
    noStrengths: "本輪沒有特別優勢",
    noRisks: "本輪沒有特別風險",
    viewRepoLabel: "檢視方案",
    unsafeRepoLabel: "格式不符，無法開啟",
    summaryLabel: "摘要",
    adrTitle: "ADR 決策紀錄",
    adrContextLabel: "決策標題（選填）",
    adrContextPlaceholder: "例如：2026 Q3 前端快取方案選型",
    adrHint: "匯出的 ADR 只會包含公開的 GitHub 專案頁面連結，憑證樣式的字串會被遮罩。",
    copyAdrLabel: "複製 ADR Markdown",
    downloadAdrLabel: "下載 ADR（.md）",
    copiedLabel: "已複製到剪貼簿",
    copyFailedLabel: "複製失敗，請改用下載。",
    copyUnavailableLabel: "這個環境沒有剪貼簿權限，請改用下載。",
    adr: {
      title: "架構決策紀錄",
      defaultContext: "開源方案選型",
      status: "狀態",
      statusAccepted: "已採納",
      date: "日期",
      preset: "評分權重",
      weights: "權重",
      evaluatedAt: "評估時間",
      context: "背景",
      decision: "決策",
      adopt: "採用",
      considered: "考慮過的方案",
      rationale: "評分理由",
      pros: "優點",
      cons: "風險",
      consequences: "影響",
      notes: "備註",
      rank: "排名",
      candidate: "候選方案",
      total: "總分",
      score: "分數",
      leadMargin: "領先差距",
      projectPage: "專案頁面",
      closeCall: "前兩名差距在 5 分以內，建議人工複核後再定案。",
      noCandidates: "沒有可評估的候選方案。",
      consequenceSuffix: "，後續維護與安全回應由上游社群負責。",
      monitor: "建議將此決策納入定期檢視清單，候選方案有重大更新時重新評估。",
      reproducibility: "本文件由 Asterism 選型評分引擎產生；每一個維度分數都可由儲存庫公開中繼資料重算。",
      freshness: "評分只反映評估當下的中繼資料；候選方案更新後請重新評估。",
    },
  },
  "zh-CN": {
    title: "开源选型评分矩阵",
    subtitle: "五个维度、四种实务权重预设，公开每一个分数的来源。",
    presetGroupLabel: "权重预设",
    presets: {
      balanced: "均衡",
      production_stability: "生产稳定性",
      bleeding_edge: "前沿创新",
      commercial_safe: "商用安全",
    },
    weightsTitle: "当前归一化权重",
    dimensions: {
      maintenance: "维护活跃度",
      maturity: "社区成熟度",
      license: "授权友好度",
      documentation: "文档完整度",
      endorsement: "伯乐背书",
    },
    winnerTitle: "评分结果",
    winnerLabel: "当前第一名",
    totalScoreLabel: "总分",
    leadMarginLabel: "领先差距",
    closeCallTitle: "分数接近，建议细看取舍（Close Call）",
    closeCallBody: "前两名的分差在 5 分以内，建议再确认授权条款与维护状况后再定案。",
    candidatesTitle: "候选方案评分卡",
    emptyTitle: "还没有可比较的候选方案",
    emptyBody: "先挑两个以上的开源项目加入比较，这里就会列出五个维度的分数与取舍。",
    rankLabel: "排名",
    licenseLabel: "授权",
    noLicenseLabel: "未标注授权",
    archivedLabel: "已归档",
    strengthsLabel: "优势",
    risksLabel: "风险",
    noStrengths: "本轮没有特别优势",
    noRisks: "本轮没有特别风险",
    viewRepoLabel: "查看方案",
    unsafeRepoLabel: "格式不符，无法打开",
    summaryLabel: "摘要",
    adrTitle: "ADR 决策记录",
    adrContextLabel: "决策标题（选填）",
    adrContextPlaceholder: "例如：2026 Q3 前端缓存方案选型",
    adrHint: "导出的 ADR 只包含公开的 GitHub 项目页链接，凭据样式的字符串会被遮罩。",
    copyAdrLabel: "复制 ADR Markdown",
    downloadAdrLabel: "下载 ADR（.md）",
    copiedLabel: "已复制到剪贴簿",
    copyFailedLabel: "复制失败，请改用下载。",
    copyUnavailableLabel: "这个环境没有剪贴簿权限，请改用下载。",
    adr: {
      title: "架构决策记录",
      defaultContext: "开源方案选型",
      status: "状态",
      statusAccepted: "已采纳",
      date: "日期",
      preset: "评分权重",
      weights: "权重",
      evaluatedAt: "评估时间",
      context: "背景",
      decision: "决策",
      adopt: "采用",
      considered: "考虑过的方案",
      rationale: "评分理由",
      pros: "优点",
      cons: "风险",
      consequences: "影响",
      notes: "备注",
      rank: "排名",
      candidate: "候选方案",
      total: "总分",
      score: "分数",
      leadMargin: "领先差距",
      projectPage: "项目页面",
      closeCall: "前两名差距在 5 分以内，建议人工复核后再定案。",
      noCandidates: "没有可评估的候选方案。",
      consequenceSuffix: "，后续维护与安全响应由上游社区负责。",
      monitor: "建议将此决策纳入定期复看清单，候选方案有重大更新时重新评估。",
      reproducibility: "本文件由 Asterism 选型评分引擎产生；每一个维度分数都可由仓库公开元数据重算。",
      freshness: "评分只反映评估当下的元数据；候选方案更新后请重新评估。",
    },
  },
  en: {
    title: "Open-source selection scorecard",
    subtitle: "Five dimensions, four practical weight presets, and every score open for inspection.",
    presetGroupLabel: "Weight preset",
    presets: {
      balanced: "Balanced",
      production_stability: "Production stability",
      bleeding_edge: "Bleeding edge",
      commercial_safe: "Commercial safe",
    },
    weightsTitle: "Current normalized weights",
    dimensions: {
      maintenance: "Maintenance",
      maturity: "Maturity",
      license: "License",
      documentation: "Documentation",
      endorsement: "Endorsement",
    },
    winnerTitle: "Result",
    winnerLabel: "Current leader",
    totalScoreLabel: "Total score",
    leadMarginLabel: "Lead margin",
    closeCallTitle: "Scores are close — read the trade-offs (Close Call)",
    closeCallBody:
      "The top two are within 5 points. Confirm the license terms and the maintenance state before you commit.",
    candidatesTitle: "Candidate scorecards",
    emptyTitle: "Nothing to compare yet",
    emptyBody:
      "Add two or more open-source projects to the comparison and their five dimension scores show up here.",
    rankLabel: "Rank",
    licenseLabel: "License",
    noLicenseLabel: "No license declared",
    archivedLabel: "Archived",
    strengthsLabel: "Strengths",
    risksLabel: "Risks",
    noStrengths: "No standout strength this round",
    noRisks: "No standout risk this round",
    viewRepoLabel: "View project",
    unsafeRepoLabel: "Malformed name, cannot be opened",
    summaryLabel: "Summary",
    adrTitle: "ADR decision record",
    adrContextLabel: "Decision title (optional)",
    adrContextPlaceholder: "For example: 2026 Q3 frontend cache selection",
    adrHint:
      "The exported ADR only carries public GitHub project links, and credential-shaped strings are masked.",
    copyAdrLabel: "Copy ADR Markdown",
    downloadAdrLabel: "Download ADR (.md)",
    copiedLabel: "Copied to the clipboard",
    copyFailedLabel: "Copy failed, use the download instead.",
    copyUnavailableLabel: "No clipboard access here, use the download instead.",
    adr: {
      title: "Architecture Decision Record",
      defaultContext: "Open-source selection",
      status: "Status",
      statusAccepted: "Accepted",
      date: "Date",
      preset: "Scoring weights",
      weights: "Weights",
      evaluatedAt: "Evaluated at",
      context: "Context",
      decision: "Decision",
      adopt: "Adopt",
      considered: "Options considered",
      rationale: "Scoring rationale",
      pros: "Pros",
      cons: "Cons",
      consequences: "Consequences",
      notes: "Notes",
      rank: "Rank",
      candidate: "Candidate",
      total: "Total",
      score: "Score",
      leadMargin: "Lead margin",
      projectPage: "Project page",
      closeCall: "The top two are within 5 points; review by hand before deciding.",
      noCandidates: "There is no candidate to evaluate.",
      consequenceSuffix: "; upstream owns the maintenance and the security response from here.",
      monitor: "Keep this decision on a review list and re-evaluate when a candidate changes.",
      reproducibility:
        "This document comes from the Asterism selection scorecard engine; every dimension score can be recomputed from public repository metadata.",
      freshness:
        "The scores only reflect the metadata at evaluation time; re-evaluate once the candidates move on.",
    },
  },
  ja: {
    title: "オープンソース選定スコアカード",
    subtitle: "5つの軸と4つの実務向け重みプリセットで、スコアの根拠をすべて公開します。",
    presetGroupLabel: "重みプリセット",
    presets: {
      balanced: "バランス",
      production_stability: "本番安定性",
      bleeding_edge: "先端重視",
      commercial_safe: "商用安全",
    },
    weightsTitle: "現在の正規化重み",
    dimensions: {
      maintenance: "メンテナンス",
      maturity: "成熟度",
      license: "ライセンス",
      documentation: "ドキュメント",
      endorsement: "推薦",
    },
    winnerTitle: "評価結果",
    winnerLabel: "現在の1位",
    totalScoreLabel: "合計スコア",
    leadMarginLabel: "首位差",
    closeCallTitle: "スコアが近い——トレードオフを確認（Close Call）",
    closeCallBody:
      "上位2件の差が5点以内です。ライセンス条件とメンテナンス状況を確認してから決めてください。",
    candidatesTitle: "候補のスコアカード",
    emptyTitle: "比較できる候補がまだありません",
    emptyBody:
      "2つ以上のオープンソースプロジェクトを比較に追加すると、5つの軸のスコアとトレードオフがここに表示されます。",
    rankLabel: "順位",
    licenseLabel: "ライセンス",
    noLicenseLabel: "ライセンス表記なし",
    archivedLabel: "アーカイブ済み",
    strengthsLabel: "強み",
    risksLabel: "リスク",
    noStrengths: "今回の目立った強みはありません",
    noRisks: "今回の目立ったリスクはありません",
    viewRepoLabel: "プロジェクトを見る",
    unsafeRepoLabel: "形式が不正のため開けません",
    summaryLabel: "要約",
    adrTitle: "ADR 決定記録",
    adrContextLabel: "決定タイトル（任意）",
    adrContextPlaceholder: "例: 2026 Q3 フロントエンドキャッシュ選定",
    adrHint:
      "出力される ADR には公開の GitHub プロジェクトリンクのみが含まれ、認証情報らしき文字列はマスクされます。",
    copyAdrLabel: "ADR Markdown をコピー",
    downloadAdrLabel: "ADR をダウンロード（.md）",
    copiedLabel: "クリップボードにコピーしました",
    copyFailedLabel: "コピーに失敗しました。ダウンロードを使ってください。",
    copyUnavailableLabel: "この環境ではクリップボードを使えません。ダウンロードを使ってください。",
    adr: {
      title: "アーキテクチャ決定記録",
      defaultContext: "オープンソース選定",
      status: "ステータス",
      statusAccepted: "採用",
      date: "日付",
      preset: "評価の重み",
      weights: "重み",
      evaluatedAt: "評価日時",
      context: "背景",
      decision: "決定",
      adopt: "採用",
      considered: "検討した案",
      rationale: "評価理由",
      pros: "長所",
      cons: "リスク",
      consequences: "影響",
      notes: "備考",
      rank: "順位",
      candidate: "候補",
      total: "合計",
      score: "スコア",
      leadMargin: "首位差",
      projectPage: "プロジェクトページ",
      closeCall: "上位2件の差が5点以内です。決定前に手動で確認してください。",
      noCandidates: "評価できる候補がありません。",
      consequenceSuffix: "。以後のメンテナンスとセキュリティ対応は上流コミュニティが担います。",
      monitor: "この決定を定期レビュー欄に登録し、候補が動いたら再評価してください。",
      reproducibility:
        "この文書は Asterism の選定スコアカードエンジンが出力しています。各スコアは公開リポジトリのメタデータから再計算できます。",
      freshness: "スコアは評価時点のメタデータのみを反映します。候補が更新されたら再評価してください。",
    },
  },
  ko: {
    title: "오픈소스 선정 스코어카드",
    subtitle: "다섯 개 축과 네 가지 실무 가중치 프리셋, 모든 점수 근거를 공개합니다.",
    presetGroupLabel: "가중치 프리셋",
    presets: {
      balanced: "균형",
      production_stability: "운영 안정성",
      bleeding_edge: "최신성 우선",
      commercial_safe: "상업 안전",
    },
    weightsTitle: "현재 정규화 가중치",
    dimensions: {
      maintenance: "유지보수",
      maturity: "성숙도",
      license: "라이선스",
      documentation: "문서",
      endorsement: "추천",
    },
    winnerTitle: "평가 결과",
    winnerLabel: "현재 1위",
    totalScoreLabel: "총점",
    leadMarginLabel: "1위 차이",
    closeCallTitle: "점수가 비슷합니다 — 절충점을 보세요 (Close Call)",
    closeCallBody:
      "상위 두 후보의 차이가 5점 이내입니다. 라이선스 조건과 유지보수 상태를 확인한 뒤 결정하세요.",
    candidatesTitle: "후보 스코어카드",
    emptyTitle: "아직 비교할 후보가 없습니다",
    emptyBody:
      "오픈소스 프로젝트를 두 개 이상 비교에 추가하면 다섯 개 축의 점수와 절충점이 여기에 표시됩니다.",
    rankLabel: "순위",
    licenseLabel: "라이선스",
    noLicenseLabel: "라이선스 표기 없음",
    archivedLabel: "보관됨",
    strengthsLabel: "장점",
    risksLabel: "위험",
    noStrengths: "이번 회차에서 눈에 띄는 장점이 없습니다",
    noRisks: "이번 회차에서 눈에 띄는 위험이 없습니다",
    viewRepoLabel: "프로젝트 보기",
    unsafeRepoLabel: "형식이 잘못되어 열 수 없습니다",
    summaryLabel: "요약",
    adrTitle: "ADR 결정 기록",
    adrContextLabel: "결정 제목 (선택)",
    adrContextPlaceholder: "예: 2026 Q3 프론트엔드 캐시 선정",
    adrHint:
      "내보낸 ADR에는 공개 GitHub 프로젝트 링크만 담기고, 자격 증명처럼 보이는 문자열은 가려집니다.",
    copyAdrLabel: "ADR Markdown 복사",
    downloadAdrLabel: "ADR 다운로드 (.md)",
    copiedLabel: "클립보드에 복사했습니다",
    copyFailedLabel: "복사에 실패했습니다. 다운로드를 사용하세요.",
    copyUnavailableLabel: "이 환경에서는 클립보드를 쓸 수 없습니다. 다운로드를 사용하세요.",
    adr: {
      title: "아키텍처 결정 기록",
      defaultContext: "오픈소스 선정",
      status: "상태",
      statusAccepted: "채택",
      date: "날짜",
      preset: "평가 가중치",
      weights: "가중치",
      evaluatedAt: "평가 시각",
      context: "배경",
      decision: "결정",
      adopt: "채택",
      considered: "검토한 후보",
      rationale: "평가 근거",
      pros: "장점",
      cons: "위험",
      consequences: "영향",
      notes: "비고",
      rank: "순위",
      candidate: "후보",
      total: "총점",
      score: "점수",
      leadMargin: "1위 차이",
      projectPage: "프로젝트 페이지",
      closeCall: "상위 두 후보의 차이가 5점 이내입니다. 결정 전에 직접 검토하세요.",
      noCandidates: "평가할 후보가 없습니다.",
      consequenceSuffix: ", 이후 유지보수와 보안 대응은 상위 커뮤니티가 맡습니다.",
      monitor: "이 결정을 정기 점검 목록에 두고 후보가 바뀌면 다시 평가하세요.",
      reproducibility:
        "이 문서는 Asterism 선정 스코어카드 엔진이 만들었습니다. 모든 축 점수는 공개 저장소 메타데이터로 다시 계산할 수 있습니다.",
      freshness: "점수는 평가 시점의 메타데이터만 반영합니다. 후보가 갱신되면 다시 평가하세요.",
    },
  },
};

/** The copy for a locale, with English as the fallback for anything unknown. */
export function decisionScorecardCopy(locale?: string | null): DecisionScorecardCopy {
  if (typeof locale !== "string") return DECISION_SCORECARD_COPY.en;
  const direct = DECISION_SCORECARD_COPY[locale];
  if (direct) return direct;
  const base = locale.split("-")[0];
  const byBase = DECISION_SCORECARD_COPY[base];
  return byBase ?? DECISION_SCORECARD_COPY.en;
}

/* ============================================================================
 * Numbers
 * ========================================================================== */

/** 0..100 as a whole number, clamped. Anything that is not a number shows a dash. */
export function formatScore(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  return String(Math.round(Math.min(100, Math.max(0, value))));
}

/** The same clamp, but for the number a progress bar reports. */
export function clampScore(value: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, value));
}

/** A weight as a whole percentage. Anything that is not a number shows a dash. */
export function formatWeightPercent(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  return `${Math.round(Math.min(100, Math.max(0, value)))}%`;
}

/** A count, clamped to whole numbers. Anything that is not a number shows a dash. */
export function formatCount(value: number): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return MISSING;
  return String(Math.round(value));
}

/**
 * Scales the five weights so that they add up to 100. A weight that is not a
 * number counts as zero, so a broken report never produces a broken percentage.
 */
export function normalizeWeights(
  weights: Partial<ScorecardWeightsView> | null | undefined,
): ScorecardWeightsView {
  const raw: ScorecardWeightsView = {
    maintenance: Number(weights?.maintenance),
    maturity: Number(weights?.maturity),
    license: Number(weights?.license),
    documentation: Number(weights?.documentation),
    endorsement: Number(weights?.endorsement),
  };
  const clean: ScorecardWeightsView = {
    maintenance: Number.isFinite(raw.maintenance) ? raw.maintenance : 0,
    maturity: Number.isFinite(raw.maturity) ? raw.maturity : 0,
    license: Number.isFinite(raw.license) ? raw.license : 0,
    documentation: Number.isFinite(raw.documentation) ? raw.documentation : 0,
    endorsement: Number.isFinite(raw.endorsement) ? raw.endorsement : 0,
  };
  const sum = SCORECARD_DIMENSION_ORDER.reduce((acc, key) => acc + clean[key], 0);
  if (sum <= 0) return { ...SCORECARD_PRESET_WEIGHTS.balanced };
  const scaled: ScorecardWeightsView = { ...clean };
  for (const key of SCORECARD_DIMENSION_ORDER) {
    scaled[key] = (clean[key] / sum) * 100;
  }
  return scaled;
}

/* ============================================================================
 * Repository names
 * ========================================================================== */

/** "owner/repo", without spaces or path separators. */
const FULL_NAME_PATTERN = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Names that must never reach a lookup table, even in a Map. */
const RESERVED_NAMES = new Set(["__proto__", "constructor", "prototype"]);

/** GitHub's own limits, so that a link can never point at something impossible. */
const MAX_OWNER_LENGTH = 39;
const MAX_REPO_LENGTH = 100;

/**
 * Whether a full name is a plain `owner/repo` that may become a link or a control.
 */
export function isSafeRepoFullName(fullName: unknown): fullName is string {
  if (typeof fullName !== "string") return false;
  const raw = fullName.trim();
  if (!raw || raw.length > MAX_OWNER_LENGTH + 1 + MAX_REPO_LENGTH) return false;
  if (!FULL_NAME_PATTERN.test(raw)) return false;
  const parts = raw.split("/");
  if (parts.length !== 2) return false;
  const [owner, repo] = parts;
  if (!owner || !repo) return false;
  if (owner.length > MAX_OWNER_LENGTH || repo.length > MAX_REPO_LENGTH) return false;
  if (owner === "." || owner === ".." || repo === "." || repo === "..") return false;
  for (const part of parts) {
    if (RESERVED_NAMES.has(part.toLowerCase())) return false;
  }
  return true;
}

/** A full name with every character that cannot belong to one removed. */
export function sanitizeRepoFullName(fullName: unknown): string {
  if (typeof fullName !== "string") return "";
  return fullName.replace(/[^A-Za-z0-9_./-]/g, "").slice(0, MAX_OWNER_LENGTH + 1 + MAX_REPO_LENGTH);
}

/** The public page of a repository, or an empty string when the name is unusable. */
export function repoProjectUrl(fullName: unknown): string {
  return isSafeRepoFullName(fullName) ? `https://github.com/${fullName.trim()}` : "";
}

/* ============================================================================
 * Ordering
 * ========================================================================== */

/** The rank of a candidate, when it is a usable 1-based rank. */
function rankOf(candidate: CandidateScoreBreakdownView): number {
  const rank = candidate?.rank;
  if (typeof rank !== "number" || !Number.isFinite(rank)) return Number.MAX_SAFE_INTEGER;
  const whole = Math.round(rank);
  return whole >= 1 ? whole : Number.MAX_SAFE_INTEGER;
}

/** The total score of a candidate, when it is a usable number. */
function totalOf(candidate: CandidateScoreBreakdownView): number {
  const total = candidate?.totalScore;
  return typeof total === "number" && Number.isFinite(total) ? total : Number.NEGATIVE_INFINITY;
}

/** Best rank first; the total score and the name break the ties. */
export function compareCandidates(
  a: CandidateScoreBreakdownView,
  b: CandidateScoreBreakdownView,
): number {
  const ra = rankOf(a);
  const rb = rankOf(b);
  if (ra !== rb) return ra - rb;
  const ta = totalOf(a);
  const tb = totalOf(b);
  if (ta !== tb) return tb - ta;
  const na = typeof a?.fullName === "string" ? a.fullName : "";
  const nb = typeof b?.fullName === "string" ? b.fullName : "";
  return na.localeCompare(nb);
}

/* ============================================================================
 * Markdown safety
 * ========================================================================== */

const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9_]{8,}/g,
  /github_pat_[A-Za-z0-9_]{8,}/g,
  /AIza[A-Za-z0-9_-]{10,}/g,
  /AKIA[0-9A-Z]{8,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9]{12,}/g,
  /(?<![A-Za-z0-9])sk-(?=[A-Za-z0-9_-]{0,200}\d)[A-Za-z0-9_-]{12,}/g,
];

/**
 * A sentinel that survives the escaping: it uses a private-use code point,
 * which the control-character filter leaves alone.
 */
const REDACTION_SENTINEL = "\uE000REDACTED\uE000";

/** Replaces credential-shaped text with the placeholder. */
export function redactScorecardSecrets(value: string): string {
  if (typeof value !== "string" || !value) return "";
  let out = value.replace(/(?<![A-Za-z])Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, SCORECARD_REDACTED);
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, SCORECARD_REDACTED);
  return out;
}

/** Makes a value safe as one piece of Markdown text. */
export function escapeAdrText(value: unknown): string {
  if (typeof value !== "string") return "";
  const guarded = redactScorecardSecrets(value).split(SCORECARD_REDACTED).join(REDACTION_SENTINEL);
  const out = guarded
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g, "")
    .replace(/\r\n|\r|\n/g, " ")
    .replace(/[\\`*_[\]<>|]/g, (character) => "\\" + character)
    .split(REDACTION_SENTINEL)
    .join(SCORECARD_REDACTED);
  return redactScorecardSecrets(out).trim();
}

/** A code span marker, kept out of the template literals on purpose. */
const CODE = String.fromCharCode(96);

/** The file name of an exported ADR. */
export function adrFilename(contextTitle?: string | null): string {
  const raw = typeof contextTitle === "string" ? contextTitle : "";
  const slug = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug ? `adr-${slug}.md` : "adr-decision-scorecard.md";
}

/**
 * The built-in ADR generator: no dependency, no engine, no network.
 *
 * Every link it writes is a public `https://github.com/owner/repo` page, and every
 * credential-shaped string is masked before it can reach the document.
 */
export function buildFallbackAdrMarkdown(
  report: DecisionScorecardReportView,
  contextTitle?: string,
  copy: DecisionScorecardCopy = DECISION_SCORECARD_COPY.en,
): string {
  const labels = copy.adr;
  const candidates = Array.isArray(report?.candidates) ? [...report.candidates] : [];
  candidates.sort(compareCandidates);

  const title = typeof contextTitle === "string" ? contextTitle.trim() : "";
  const heading = labels.title + (title ? ": " + escapeAdrText(title) : "");

  const preset = SCORECARD_PRESET_ORDER.includes(report?.preset) ? report.preset : "balanced";
  const presetLabel =
    (typeof report?.presetLabel === "string" && report.presetLabel.trim()
      ? escapeAdrText(report.presetLabel)
      : copy.presets[preset]) ?? copy.presets.balanced;

  const weights = normalizeWeights(
    report?.normalizedWeights ?? SCORECARD_PRESET_WEIGHTS[preset],
  );
  const weightSummary = SCORECARD_DIMENSION_ORDER.map(
    (key) => `${copy.dimensions[key]} ${formatWeightPercent(weights[key])}`,
  ).join("、");

  const evaluatedAt = typeof report?.evaluatedAt === "string" ? report.evaluatedAt : "";
  const date = evaluatedAt ? evaluatedAt.slice(0, 10) : "";
  const summary = typeof report?.summaryText === "string" ? report.summaryText : "";

  const lines: string[] = [];
  lines.push("# " + heading);
  lines.push("");
  lines.push("- **" + labels.status + "**: " + labels.statusAccepted);
  if (date) lines.push("- **" + labels.date + "**: " + escapeAdrText(date));
  lines.push("- **" + labels.preset + "**: " + presetLabel);
  lines.push("- **" + labels.weights + "**: " + weightSummary);
  if (evaluatedAt) lines.push("- **" + labels.evaluatedAt + "**: " + escapeAdrText(evaluatedAt));
  lines.push("");
  lines.push("## " + labels.context);
  lines.push("");
  lines.push(escapeAdrText(summary || labels.defaultContext));
  lines.push("");
  lines.push("## " + labels.decision);
  lines.push("");

  if (candidates.length === 0) {
    lines.push("_" + labels.noCandidates + "_");
    lines.push("");
  } else {
    const winner = candidates[0];
    const slug = isSafeRepoFullName(winner?.fullName) ? winner.fullName.trim() : "";
    const winnerName = slug ? CODE + slug + CODE : escapeAdrText(winner?.fullName ?? "");
    lines.push(
      labels.adopt + " " + winnerName + " — " + labels.score + " " + formatScore(winner?.totalScore) + " / 100",
    );
    lines.push("");
    lines.push("- " + labels.leadMargin + ": " + formatCount(report?.leadMargin));
    if (slug) lines.push("- " + labels.projectPage + ": " + repoProjectUrl(slug));
    if (report?.isCloseCall === true) {
      lines.push("");
      lines.push("> " + labels.closeCall);
    }
    lines.push("");
  }

  lines.push("## " + labels.considered);
  lines.push("");
  lines.push(
    "| " +
      [
        labels.rank,
        labels.candidate,
        labels.total,
        copy.dimensions.maintenance,
        copy.dimensions.maturity,
        copy.dimensions.license,
        copy.dimensions.documentation,
        copy.dimensions.endorsement,
      ].join(" | ") +
      " |",
  );
  lines.push("| " + ["---", "---", "---", "---", "---", "---", "---", "---"].join(" | ") + " |");
  for (const candidate of candidates) {
    const slug = isSafeRepoFullName(candidate?.fullName) ? candidate.fullName.trim() : "";
    const name = slug ? CODE + slug + CODE : escapeAdrText(candidate?.fullName ?? "");
    const dimensions = candidate?.dimensions ?? {
      maintenance: 0,
      maturity: 0,
      license: 0,
      documentation: 0,
      endorsement: 0,
    };
    lines.push(
      "| " +
        [
          String(rankOf(candidate) === Number.MAX_SAFE_INTEGER ? 0 : rankOf(candidate)),
          name,
          formatScore(candidate?.totalScore),
          formatScore(dimensions.maintenance),
          formatScore(dimensions.maturity),
          formatScore(dimensions.license),
          formatScore(dimensions.documentation),
          formatScore(dimensions.endorsement),
        ].join(" | ") +
        " |",
    );
  }
  lines.push("");

  lines.push("## " + labels.rationale);
  lines.push("");
  for (const candidate of candidates) {
    const slug = isSafeRepoFullName(candidate?.fullName) ? candidate.fullName.trim() : "";
    const name = slug ? CODE + slug + CODE : escapeAdrText(candidate?.fullName ?? "");
    const rank = rankOf(candidate) === Number.MAX_SAFE_INTEGER ? 0 : rankOf(candidate);
    lines.push("### " + rank + ". " + name + " — " + formatScore(candidate?.totalScore) + " / 100");
    lines.push("");
    const strengths = Array.isArray(candidate?.strengths) ? candidate.strengths : [];
    const risks = Array.isArray(candidate?.risks) ? candidate.risks : [];
    lines.push("**" + labels.pros + "**");
    lines.push("");
    if (strengths.length === 0) lines.push("- " + copy.noStrengths);
    else for (const strength of strengths) lines.push("- " + escapeAdrText(strength));
    lines.push("");
    lines.push("**" + labels.cons + "**");
    lines.push("");
    if (risks.length === 0) lines.push("- " + copy.noRisks);
    else for (const risk of risks) lines.push("- " + escapeAdrText(risk));
    lines.push("");
  }

  lines.push("## " + labels.consequences);
  lines.push("");
  if (candidates.length > 0) {
    const winner = candidates[0];
    const slug = isSafeRepoFullName(winner?.fullName) ? winner.fullName.trim() : "";
    const winnerName = slug ? CODE + slug + CODE : escapeAdrText(winner?.fullName ?? "");
    lines.push("- " + labels.adopt + " " + winnerName + labels.consequenceSuffix);
    lines.push("- " + labels.monitor);
  } else {
    lines.push("- " + labels.noCandidates);
  }
  lines.push("");

  lines.push("## " + labels.notes);
  lines.push("");
  lines.push("- " + labels.reproducibility);
  lines.push("- " + labels.freshness);
  lines.push("");

  return redactScorecardSecrets(lines.join("\n"));
}

/* ============================================================================
 * Component
 * ========================================================================== */

/** The chosen preset is told apart from the pressed state by more than colour. */
const PRESSED_STYLE = {
  background: "var(--surface-active)",
  color: "var(--ink)",
  boxShadow: "inset 0 0 0 1px var(--ink-secondary)",
} as const;

type CopyState = "idle" | "copied" | "failed" | "unavailable";

/**
 * Saves the ADR as a file without a dependency: one blob, one anchor, one click.
 * Returns whether the browser could do it; a host without object URLs simply
 * loses the download and keeps the copy path.
 */
export function triggerAdrDownload(markdown: string, filename: string): boolean {
  try {
    if (typeof URL === "undefined" || typeof URL.createObjectURL !== "function") return false;
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    anchor.rel = "noopener";
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    if (typeof URL.revokeObjectURL === "function") URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}

function DecisionScorecardPanelInner({
  report,
  locale = "en",
  embedded = false,
  onPresetChange,
  onSelectCandidate,
  onFormatAdrMarkdown,
  onCopyAdr,
  onDownloadAdr,
}: DecisionScorecardPanelProps) {
  const copy = decisionScorecardCopy(locale);
  const Heading = embedded ? "h4" : "h3";
  const rawId = useId();
  const baseId = rawId.replace(/[^A-Za-z0-9_-]/g, "");
  const inputId = `${baseId}-adr-title`;

  const [activePreset, setActivePreset] = useState<ScorecardPresetId>(report?.preset ?? "balanced");
  const [contextTitle, setContextTitle] = useState("");
  const [copyState, setCopyState] = useState<CopyState>("idle");

  // The host owns the report; when it answers with another preset, follow it.
  useEffect(() => {
    if (report?.preset && SCORECARD_PRESET_ORDER.includes(report.preset)) {
      setActivePreset(report.preset);
    }
  }, [report?.preset]);

  // "Copied" is about the report it was copied from.
  useEffect(() => setCopyState("idle"), [report]);

  const candidates = useMemo<readonly CandidateScoreBreakdownView[]>(() => {
    const list = Array.isArray(report?.candidates) ? [...report.candidates] : [];
    list.sort(compareCandidates);
    return list;
  }, [report]);

  const weights = useMemo(() => {
    if (activePreset === report?.preset) {
      return normalizeWeights(report?.normalizedWeights ?? SCORECARD_PRESET_WEIGHTS[activePreset]);
    }
    return normalizeWeights(SCORECARD_PRESET_WEIGHTS[activePreset]);
  }, [activePreset, report?.preset, report?.normalizedWeights]);

  const winner = candidates.length > 0 ? candidates[0] : null;
  const winnerName =
    typeof report?.winnerFullName === "string" && report.winnerFullName.trim()
      ? report.winnerFullName.trim()
      : (winner?.fullName ?? "");
  const presetLabel = copy.presets[activePreset] ?? copy.presets.balanced;

  const buildMarkdown = (): string => {
    if (typeof onFormatAdrMarkdown === "function") {
      const produced = onFormatAdrMarkdown(report, contextTitle);
      if (typeof produced === "string") return produced;
    }
    return buildFallbackAdrMarkdown(report, contextTitle, copy);
  };

  const handlePresetClick = (preset: ScorecardPresetId) => {
    setActivePreset(preset);
    onPresetChange?.(preset);
  };

  const handleCopy = async () => {
    if (candidates.length === 0) return;
    const markdown = buildMarkdown();
    if (typeof onCopyAdr === "function") {
      try {
        await onCopyAdr(markdown);
        setCopyState("copied");
      } catch {
        setCopyState("failed");
      }
      return;
    }
    const clipboard = typeof navigator === "undefined" ? undefined : navigator.clipboard;
    if (!clipboard || typeof clipboard.writeText !== "function") {
      setCopyState("unavailable");
      return;
    }
    try {
      await clipboard.writeText(markdown);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  };

  const handleDownload = () => {
    if (candidates.length === 0) return;
    const markdown = buildMarkdown();
    const filename = adrFilename(contextTitle);
    if (typeof onDownloadAdr === "function") {
      onDownloadAdr(markdown, filename);
      return;
    }
    triggerAdrDownload(markdown, filename);
  };

  const statusText =
    copyState === "copied"
      ? copy.copiedLabel
      : copyState === "failed"
        ? copy.copyFailedLabel
        : copyState === "unavailable"
          ? copy.copyUnavailableLabel
          : "";

  return (
    <section
      className="@container min-w-0"
      aria-label={copy.title}
      data-testid="decision-scorecard-panel"
    >
      {!embedded && (
        <div className="mb-3 flex min-w-0 flex-wrap items-end justify-between gap-x-4 gap-y-1">
          <div className="min-w-0">
            <h2 className="heading-section m-0">{copy.title}</h2>
            <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
              {copy.subtitle}
            </p>
          </div>
        </div>
      )}

      {/* Weight presets --------------------------------------------------- */}
      <div
        className="card-surface min-w-0 px-4 py-4 sm:px-5"
        data-testid="scorecard-preset-section"
      >
        <div
          role="group"
          aria-label={copy.presetGroupLabel}
          className="flex min-w-0 flex-wrap gap-1.5"
          data-testid="scorecard-presets"
        >
          {SCORECARD_PRESET_ORDER.map((preset) => {
            const selected = activePreset === preset;
            const label = copy.presets[preset];
            return (
              <button
                key={preset}
                type="button"
                aria-pressed={selected}
                aria-label={`${copy.presetGroupLabel}: ${label}`}
                onClick={() => handlePresetClick(preset)}
                className="btn-secondary shrink-0"
                style={{ padding: "5px 10px", ...(selected ? PRESSED_STYLE : {}) }}
                data-testid={`scorecard-preset-${preset}`}
                data-preset={preset}
                data-selected={selected ? "true" : "false"}
              >
                {label}
              </button>
            );
          })}
        </div>

        <div className="mt-3 min-w-0" data-testid="scorecard-weights">
          <Heading className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
            {copy.weightsTitle} · {presetLabel}
          </Heading>
          <ul
            className="m-0 mt-2 flex min-w-0 list-none flex-wrap gap-x-3 gap-y-1 p-0"
            data-testid="scorecard-weight-list"
          >
            {SCORECARD_DIMENSION_ORDER.map((key) => (
              <li
                key={key}
                className="flex min-w-0 items-baseline gap-1 text-[11.5px]"
                style={{ color: "var(--ink-muted)" }}
                data-testid={`scorecard-weight-${key}`}
                data-weight={String(Math.round(weights[key]))}
              >
                <span className="truncate">{copy.dimensions[key]}</span>
                <span className="tabular shrink-0" style={{ color: "var(--ink-secondary)" }}>
                  {formatWeightPercent(weights[key])}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>

      {/* Winner ------------------------------------------------------------ */}
      <div
        className="card-surface mt-3 min-w-0 px-4 py-4 sm:px-5"
        data-testid="scorecard-winner-section"
      >
        <Heading className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
          {copy.winnerTitle}
        </Heading>

        {winnerName ? (
          <div className="mt-2 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
            <span className="min-w-0 max-w-full truncate font-mono-code text-[13px]">
              {winnerName}
            </span>
            <span
              className="tabular shrink-0 text-[12px]"
              style={{ color: "var(--ink-secondary)" }}
              data-testid="scorecard-winner-total"
            >
              {copy.totalScoreLabel} {formatScore(winner?.totalScore ?? 0)}
            </span>
            <span
              className="tabular shrink-0 text-[12px]"
              style={{ color: "var(--ink-muted)" }}
              data-testid="scorecard-lead-margin"
            >
              {copy.leadMarginLabel} {formatCount(report?.leadMargin ?? 0)}
            </span>
          </div>
        ) : (
          <p className="mt-2 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
            {copy.emptyBody}
          </p>
        )}

        {report?.isCloseCall === true ? (
          <div
            className="mt-3 min-w-0 rounded-[var(--radius-xs)] px-3 py-2"
            style={{
              background: "var(--status-warn-soft)",
              boxShadow: "inset 0 0 0 1px var(--status-warn)",
            }}
            data-testid="scorecard-close-call"
            role="note"
          >
            <p className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink)" }}>
              {copy.closeCallTitle}
            </p>
            <p className="mt-0.5 mb-0 text-[12px]" style={{ color: "var(--ink-secondary)" }}>
              {copy.closeCallBody}
            </p>
          </div>
        ) : null}

        {typeof report?.summaryText === "string" && report.summaryText.length > 0 ? (
          <p
            className="mt-3 mb-0 text-[12px] [overflow-wrap:anywhere]"
            style={{ color: "var(--ink-secondary)" }}
            data-testid="scorecard-summary"
          >
            <span className="font-medium">{copy.summaryLabel}</span> {report.summaryText}
          </p>
        ) : null}
      </div>

      {/* Candidates -------------------------------------------------------- */}
      <div className="mt-4 min-w-0" data-testid="scorecard-candidates-section">
        <Heading className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
          {copy.candidatesTitle}
        </Heading>

        {candidates.length === 0 ? (
          <div className="card-surface mt-2 min-w-0 px-6 py-8 text-center" data-testid="scorecard-empty">
            <p className="m-0 text-[13px] font-medium" style={{ color: "var(--ink)" }}>
              {copy.emptyTitle}
            </p>
            <p className="mt-1 mb-0 text-[12.5px]" style={{ color: "var(--ink-muted)" }}>
              {copy.emptyBody}
            </p>
          </div>
        ) : (
          <ul
            className="m-0 mt-2 flex list-none flex-col gap-2 p-0"
            aria-label={copy.candidatesTitle}
            data-testid="scorecard-candidates"
          >
            {candidates.map((candidate, index) => {
              const rawName = typeof candidate?.fullName === "string" ? candidate.fullName : "";
              const safe = isSafeRepoFullName(rawName);
              const displayName = safe ? rawName.trim() : sanitizeRepoFullName(rawName);
              const dimensions = candidate?.dimensions ?? {
                maintenance: 0,
                maturity: 0,
                license: 0,
                documentation: 0,
                endorsement: 0,
              };
              const strengths = Array.isArray(candidate?.strengths) ? candidate.strengths : [];
              const risks = Array.isArray(candidate?.risks) ? candidate.risks : [];
              const license = typeof candidate?.licenseSpdx === "string" ? candidate.licenseSpdx : "";
              return (
                <li
                  key={`${rawName}-${index}`}
                  className="card-surface min-w-0 px-4 py-3.5"
                  data-testid="scorecard-candidate"
                  data-full-name={rawName}
                  data-rank={String(rankOf(candidate) === Number.MAX_SAFE_INTEGER ? index + 1 : rankOf(candidate))}
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
                    <span
                      className="tabular shrink-0 text-[11.5px]"
                      style={{ color: "var(--ink-muted)" }}
                      data-testid="scorecard-candidate-rank"
                    >
                      {copy.rankLabel} {rankOf(candidate) === Number.MAX_SAFE_INTEGER ? index + 1 : rankOf(candidate)}
                    </span>

                    {safe ? (
                      <button
                        type="button"
                        onClick={() => onSelectCandidate?.(rawName.trim())}
                        aria-label={`${copy.viewRepoLabel}: ${rawName.trim()}`}
                        title={rawName.trim()}
                        className="min-w-0 max-w-full cursor-pointer truncate border-0 bg-transparent p-0 font-mono-code text-[13px] hover:underline"
                        data-testid="scorecard-candidate-link"
                      >
                        {rawName.trim()}
                      </button>
                    ) : (
                      <span
                        className="min-w-0 max-w-full truncate font-mono-code text-[13px]"
                        style={{ color: "var(--ink-muted)" }}
                        title={copy.unsafeRepoLabel}
                        data-testid="scorecard-candidate-unsafe"
                        data-unsafe-name="true"
                      >
                        {displayName || copy.unsafeRepoLabel}
                      </span>
                    )}

                    <span
                      className="tabular shrink-0 text-[11.5px]"
                      style={{ color: "var(--ink-secondary)" }}
                      data-testid="scorecard-candidate-total"
                    >
                      {copy.totalScoreLabel} {formatScore(candidate?.totalScore ?? 0)}
                    </span>

                    <span
                      className="inline-flex shrink-0 items-center rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                      style={{
                        background: "var(--surface-active)",
                        color: "var(--ink-secondary)",
                        boxShadow: "inset 0 0 0 1px var(--border)",
                      }}
                      data-testid="scorecard-license"
                      title={copy.licenseLabel}
                    >
                      {license ? `${copy.licenseLabel}: ${license}` : copy.noLicenseLabel}
                    </span>

                    {candidate?.archived === true ? (
                      <span
                        className="inline-flex shrink-0 items-center rounded-[var(--radius-xs)] px-1.5 py-0.5 text-[11px]"
                        style={{
                          background: "var(--status-danger-soft)",
                          color: "var(--ink-secondary)",
                          boxShadow: "inset 0 0 0 1px var(--status-danger)",
                        }}
                        data-testid="scorecard-archived"
                      >
                        {copy.archivedLabel}
                      </span>
                    ) : null}
                  </div>

                  <div className="mt-2 flex min-w-0 flex-col gap-1.5">
                    {SCORECARD_DIMENSION_ORDER.map((key) => {
                      const raw = dimensions[key];
                      const value = clampScore(raw);
                      const valueText = formatScore(raw);
                      return (
                        <div key={key} className="flex min-w-0 items-center gap-2">
                          <span
                            className="w-[92px] shrink-0 truncate text-[11.5px]"
                            style={{ color: "var(--ink-muted)" }}
                          >
                            {copy.dimensions[key]}
                          </span>
                          <div
                            role="progressbar"
                            aria-label={`${copy.dimensions[key]}: ${valueText}`}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-valuenow={value}
                            aria-valuetext={valueText}
                            data-testid={`scorecard-dimension-${key}`}
                            className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full"
                            style={{ background: "var(--surface-subtle)" }}
                          >
                            <div
                              className="h-full rounded-full"
                              style={{ width: `${value}%`, background: "var(--starlight)" }}
                            />
                          </div>
                          <span
                            className="tabular w-[34px] shrink-0 text-right text-[11.5px]"
                            style={{ color: "var(--ink-secondary)" }}
                            data-testid={`scorecard-dimension-${key}-value`}
                          >
                            {valueText}
                          </span>
                        </div>
                      );
                    })}
                  </div>

                  <div className="mt-2 flex min-w-0 flex-col gap-1.5">
                    <div className="min-w-0">
                      <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        {copy.strengthsLabel}
                      </span>
                      <ul
                        className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0 text-[12px]"
                        style={{ color: "var(--ink-secondary)" }}
                        data-testid="scorecard-strengths"
                      >
                        {strengths.length === 0 ? (
                          <li data-testid="scorecard-strength-empty">{copy.noStrengths}</li>
                        ) : (
                          strengths.map((strength, strengthIndex) => (
                            <li key={`${strength}-${strengthIndex}`} className="min-w-0 break-words">
                              {strength}
                            </li>
                          ))
                        )}
                      </ul>
                    </div>

                    <div className="min-w-0">
                      <span className="text-[11px]" style={{ color: "var(--ink-muted)" }}>
                        {copy.risksLabel}
                      </span>
                      <ul
                        className="m-0 mt-0.5 flex list-none flex-col gap-0.5 p-0 text-[12px]"
                        style={{ color: "var(--ink-secondary)" }}
                        data-testid="scorecard-risks"
                      >
                        {risks.length === 0 ? (
                          <li data-testid="scorecard-risk-empty">{copy.noRisks}</li>
                        ) : (
                          risks.map((risk, riskIndex) => (
                            <li key={`${risk}-${riskIndex}`} className="min-w-0 break-words">
                              {risk}
                            </li>
                          ))
                        )}
                      </ul>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* ADR export -------------------------------------------------------- */}
      <div
        className="card-surface mt-4 min-w-0 px-4 py-4 sm:px-5"
        data-testid="scorecard-adr-section"
      >
        <Heading className="m-0 text-[12.5px] font-medium" style={{ color: "var(--ink-secondary)" }}>
          {copy.adrTitle}
        </Heading>

        <label
          className="mt-3 block min-w-0 text-[11.5px]"
          style={{ color: "var(--ink-muted)" }}
          htmlFor={inputId}
        >
          {copy.adrContextLabel}
        </label>
        <input
          id={inputId}
          type="text"
          value={contextTitle}
          onChange={(event) => setContextTitle(event.target.value)}
          placeholder={copy.adrContextPlaceholder}
          aria-label={copy.adrContextLabel}
          className="field-input mt-1 min-w-0 max-w-full"
          data-testid="scorecard-adr-title-input"
        />

        <p className="mt-2 mb-0 text-[11.5px]" style={{ color: "var(--ink-muted)" }}>
          {copy.adrHint}
        </p>

        <div className="mt-3 flex min-w-0 flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              void handleCopy();
            }}
            disabled={candidates.length === 0}
            aria-label={`${copy.copyAdrLabel}: ${copy.adrTitle}`}
            className="btn-secondary shrink-0"
            style={{ padding: "6px 12px" }}
            data-testid="scorecard-copy-adr"
          >
            {copy.copyAdrLabel}
          </button>
          <button
            type="button"
            onClick={handleDownload}
            disabled={candidates.length === 0}
            aria-label={`${copy.downloadAdrLabel}: ${copy.adrTitle}`}
            className="btn-ghost shrink-0"
            style={{ padding: "6px 12px" }}
            data-testid="scorecard-download-adr"
          >
            {copy.downloadAdrLabel}
          </button>
        </div>

        {statusText ? (
          <p
            className="mt-2 mb-0 text-[11.5px]"
            style={{ color: "var(--ink-secondary)" }}
            data-testid="scorecard-copy-status"
            role="status"
          >
            {statusText}
          </p>
        ) : null}
      </div>
    </section>
  );
}

/**
 * The scorecard, made visible: five dimensions, four weight presets and a decision
 * record you can take away.
 *
 * A pure view: it holds no engine state and asks the host for every action.
 */
export const DecisionScorecardPanel = memo(DecisionScorecardPanelInner);