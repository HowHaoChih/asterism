/**
 * decisionScorecard.ts
 *
 * 開源選型加權評分矩陣與 ADR 決策紀錄產生引擎。
 *
 * 特性：
 *  - 純本機、零 LLM 呼叫：每一個分數都由公開的儲存庫中繼資料規則推導，規則完全公開。
 *  - 完全可解釋：五個維度的分數、正規化權重、Pros/Cons 全部輸出給人看。
 *  - 確定性：同一組輸入永遠得到同一份輸出（now 可注入，方便測試）。
 *  - 私密：personalNote 絕不進入任何輸出；ADR 只輸出 https://github.com/ 連結並遮罩金鑰。
 *  - 五語系：zh-TW / zh-CN / en / ja / ko，未知語系退回 en。
 *
 * 免責聲明：輸出僅供工程選型參考，非法律意見。
 */

import { classifyLicense } from "./repoComparison.ts";

export type ScorecardPresetId =
  | "balanced"
  | "production_stability"
  | "bleeding_edge"
  | "commercial_safe";

export type SupportedScorecardLocale = "zh-TW" | "zh-CN" | "en" | "ja" | "ko";

export interface ScorecardWeights {
  maintenance: number;
  maturity: number;
  license: number;
  documentation: number;
  endorsement: number;
}

export interface ScorecardCandidateInput {
  /** "owner/repo" */
  fullName: string;
  stars?: number | null;
  forks?: number | null;
  archived?: boolean;
  /** ISO timestamp of the last push. */
  pushedAt?: string | null;
  /** SPDX license identifier. */
  licenseSpdx?: string | null;
  description?: string | null;
  homepage?: string | null;
  topics?: readonly string[];
  /** How many curators (tastemakers) endorsed the repository. */
  curatorCount?: number | null;
  /** How many releases landed in the recent window. */
  releaseCountRecent?: number | null;
  /** The reader's private note. Read by nobody, written nowhere. */
  personalNote?: string | null;
}

export interface CandidateScoreBreakdown {
  fullName: string;
  /** 0..100, always an integer. */
  totalScore: number;
  /** 1-based. */
  rank: number;
  dimensions: {
    maintenance: number;
    maturity: number;
    license: number;
    documentation: number;
    endorsement: number;
  };
  /** Localized; at most three entries. */
  strengths: string[];
  /** Localized; at most three entries. */
  risks: string[];
  archived: boolean;
  licenseSpdx: string | null;
}

export interface DecisionScorecardReport {
  locale: SupportedScorecardLocale;
  preset: ScorecardPresetId;
  presetLabel: string;
  /** The five weights, normalized so that they add up to 100. */
  normalizedWeights: ScorecardWeights;
  evaluatedAt: string;
  /** Sorted by total score, descending; ties break on fullName, ascending. */
  candidates: CandidateScoreBreakdown[];
  winnerFullName: string | null;
  /** Score gap between the first and the second candidate; 0 when there is no runner-up. */
  leadMargin: number;
  /** Two or more candidates and a lead margin of at most five points. */
  isCloseCall: boolean;
  summaryText: string;
}

export interface DecisionScorecardOptions {
  /** "zh-TW", "zh-CN", "en", "ja" or "ko"; anything else falls back to "en". */
  locale?: string;
  preset?: ScorecardPresetId;
  /** Overrides on top of the preset; rejected values fall back to the preset. */
  customWeights?: Partial<ScorecardWeights>;
  /** Evaluation instant; injectable so that the result stays deterministic. */
  now?: Date | string;
  /** Defaults to 8, hard ceiling 16. */
  maxCandidates?: number;
}

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

/** The five scored dimensions, in the order they are reported. */
const DIMENSION_KEYS = [
  "maintenance",
  "maturity",
  "license",
  "documentation",
  "endorsement",
] as const;

type DimensionKey = (typeof DIMENSION_KEYS)[number];

/** The four practical weight presets; each one peaks on a different dimension. */
const PRESET_WEIGHTS: Readonly<Record<ScorecardPresetId, ScorecardWeights>> = {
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

const DEFAULT_PRESET: ScorecardPresetId = "balanced";

/** Candidates kept when the caller does not choose a limit. */
export const DEFAULT_MAX_SCORECARD_CANDIDATES = 8;

/** Hard ceiling, so that a typo cannot produce an enormous report. */
export const MAX_SCORECARD_CANDIDATES = 16;

const MS_PER_DAY = 86_400_000;

/** "owner/repo", without spaces or path separators. */
const FULL_NAME_RE = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

/** Names that must never reach a lookup table, even in a Map. */
const RESERVED_NAMES = new Set(["__proto__", "constructor", "prototype"]);

/** Permissive licenses: commercial introduction is cheap. */
const PERMISSIVE_LICENSES = new Set([
  "mit",
  "apache-2.0",
  "bsd-2-clause",
  "bsd-3-clause",
  "bsd-4-clause",
  "isc",
  "unlicense",
  "0bsd",
  "zlib",
  "bsl-1.0",
]);

/** Weak copyleft: linkable, but modified files stay under the same license. */
const WEAK_COPYLEFT_LICENSES = new Set([
  "mpl-2.0",
  "lgpl-2.0",
  "lgpl-2.1",
  "lgpl-3.0",
  "epl-1.0",
  "epl-2.0",
]);

/** Strong copyleft and source-available licenses: obligations come with the code. */
const STRICT_LICENSES = new Set([
  "gpl-2.0",
  "gpl-3.0",
  "agpl-3.0",
  "busl-1.1",
  "sspl-1.0",
]);

/** Written in place of anything that looks like a credential. */
export const SCORECARD_REDACTED = "[REDACTED]";

const SECRET_PATTERNS: readonly RegExp[] = [
  /gh[pousr]_[A-Za-z0-9_]{8,}/g,
  /github_pat_[A-Za-z0-9_]{8,}/g,
  /AIza[A-Za-z0-9_-]{10,}/g,
  /AKIA[0-9A-Z]{8,}/g,
  /(?<![A-Za-z0-9])sk-[A-Za-z0-9]{12,}/g,
  /(?<![A-Za-z0-9])sk-(?=[A-Za-z0-9_-]{0,200}\d)[A-Za-z0-9_-]{12,}/g,
];

const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/g;

/** A code span marker, kept out of the template literals on purpose. */
const CODE = String.fromCharCode(96);

/* ------------------------------------------------------------------ *
 * Localized copy
 * ------------------------------------------------------------------ */

type StrengthKind =
  | "maintenance"
  | "maturity"
  | "license"
  | "documentation"
  | "endorsement";

type RiskKind =
  | "archived"
  | "license_strict"
  | "license_unknown"
  | "stale"
  | "unknown_push"
  | "small_community"
  | "no_endorsement"
  | "missing_endorsement"
  | "thin_docs";

interface AdrLabels {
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

interface SummaryArgs {
  count: number;
  presetLabel: string;
  winner: string | null;
  score: number;
  margin: number;
  closeCall: boolean;
}

interface ScorecardCopy {
  presetLabels: Readonly<Record<ScorecardPresetId, string>>;
  dimensions: Readonly<Record<DimensionKey, string>>;
  strengths: Readonly<Record<StrengthKind, string>>;
  risks: Readonly<Record<RiskKind, string>>;
  adr: AdrLabels;
  summary: (args: SummaryArgs) => string;
}

const COPY: Readonly<Record<SupportedScorecardLocale, ScorecardCopy>> = {
  "zh-TW": {
    presetLabels: {
      balanced: "均衡",
      production_stability: "生產穩定性",
      bleeding_edge: "前瞻創新",
      commercial_safe: "商用安全",
    },
    dimensions: {
      maintenance: "維護活躍度",
      maturity: "社群成熟度",
      license: "授權友善度",
      documentation: "文件完整度",
      endorsement: "伯樂背書",
    },
    strengths: {
      maintenance: "維護活躍，最近仍有提交",
      maturity: "社群成熟，關注度具規模",
      license: "寬鬆授權，商用導入障礙低",
      documentation: "專案資訊完整，說明與主題清楚",
      endorsement: "獲得多位策展者（伯樂）背書",
    },
    risks: {
      archived: "專案已封存，維護與安全更新皆已停止",
      license_strict: "授權為強 Copyleft／原始碼可用，商用散布需注意義務",
      license_unknown: "授權不明或缺失，商用前需人工確認條款",
      stale: "近期維護活動稀少",
      unknown_push: "缺少可用的最後推送時間，無法確認活躍度",
      small_community: "社群規模尚小，支援資源有限",
      no_endorsement: "尚無策展者（伯樂）背書訊號",
      missing_endorsement: "缺少伯樂背書資料，背書維度採保守估計",
      thin_docs: "文件資訊不足，導入成本較高",
    },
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
    summary: (args) => {
      if (args.count === 0) return "沒有可評估的候選方案，無法產生比較結論。";
      if (args.count === 1) {
        return "以「" + args.presetLabel + "」權重評估 1 個候選方案，最終採用 " + args.winner + "（" + args.score + " 分）。";
      }
      return (
        "以「" + args.presetLabel + "」權重評估 " + args.count + " 個候選方案，最終採用 " +
        args.winner + "（" + args.score + " 分），領先次名 " + args.margin + " 分。" +
        (args.closeCall ? " 前兩名差距在 5 分以內，建議人工複核。" : "")
      );
    },
  },
  "zh-CN": {
    presetLabels: {
      balanced: "均衡",
      production_stability: "生产稳定性",
      bleeding_edge: "前沿创新",
      commercial_safe: "商用安全",
    },
    dimensions: {
      maintenance: "维护活跃度",
      maturity: "社区成熟度",
      license: "授权友好度",
      documentation: "文档完整度",
      endorsement: "伯乐背书",
    },
    strengths: {
      maintenance: "维护活跃，最近仍有提交",
      maturity: "社区成熟，关注度具规模",
      license: "宽松授权，商用引入门槛低",
      documentation: "项目信息完整，说明与主题清楚",
      endorsement: "获得多位策展者（伯乐）背书",
    },
    risks: {
      archived: "项目已归档，维护与安全更新皆已停止",
      license_strict: "授权为强 Copyleft／源码可用，商用分发需注意义务",
      license_unknown: "授权不明或缺失，商用前需人工确认条款",
      stale: "近期维护活动稀少",
      unknown_push: "缺少可用的最后推送时间，无法确认活跃度",
      small_community: "社区规模尚小，支持资源有限",
      no_endorsement: "尚无策展者（伯乐）背书信号",
      missing_endorsement: "缺少伯乐背书资料，背书维度采用保守估计",
      thin_docs: "文档信息不足，引入成本较高",
    },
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
      monitor: "建议把此决策纳入定期检视清单，候选方案有重大更新时重新评估。",
      reproducibility: "本文件由 Asterism 选型评分引擎生成；每一个维度分数都可由仓库公开元数据重算。",
      freshness: "评分只反映评估当下的元数据；候选方案更新后请重新评估。",
    },
    summary: (args) => {
      if (args.count === 0) return "没有可评估的候选方案，无法产生比较结论。";
      if (args.count === 1) {
        return "以「" + args.presetLabel + "」权重评估 1 个候选方案，最终采用 " + args.winner + "（" + args.score + " 分）。";
      }
      return (
        "以「" + args.presetLabel + "」权重评估 " + args.count + " 个候选方案，最终采用 " +
        args.winner + "（" + args.score + " 分），领先次名 " + args.margin + " 分。" +
        (args.closeCall ? " 前两名差距在 5 分以内，建议人工复核。" : "")
      );
    },
  },
  en: {
    presetLabels: {
      balanced: "Balanced",
      production_stability: "Production Stability",
      bleeding_edge: "Bleeding Edge",
      commercial_safe: "Commercial Safety",
    },
    dimensions: {
      maintenance: "Maintenance",
      maturity: "Maturity",
      license: "License",
      documentation: "Documentation",
      endorsement: "Endorsement",
    },
    strengths: {
      maintenance: "Actively maintained, with recent commits",
      maturity: "Mature community with a large following",
      license: "Permissive license, with low commercial friction",
      documentation: "The project describes itself well in its public details",
      endorsement: "Endorsed by multiple curators",
    },
    risks: {
      archived: "The project is archived; maintenance and security updates have stopped",
      license_strict:
        "Strong copyleft or source-available license, with obligations for commercial distribution",
      license_unknown: "License is unknown or missing; confirm the terms manually before commercial use",
      stale: "Little maintenance activity lately",
      unknown_push: "No usable last-push time, so the activity level cannot be confirmed",
      small_community: "The community is still small, with limited support",
      no_endorsement: "No curator endorsement signal yet",
      missing_endorsement: "No curator endorsement data available, so the dimension stays conservative",
      thin_docs: "Documentation is thin, which raises the onboarding cost",
    },
    adr: {
      title: "Architecture Decision Record",
      defaultContext: "Open-source option selection",
      status: "Status",
      statusAccepted: "Accepted",
      date: "Date",
      preset: "Evaluation preset",
      weights: "Weights",
      evaluatedAt: "Evaluated at",
      context: "Context",
      decision: "Decision",
      adopt: "Adopt",
      considered: "Considered options",
      rationale: "Rationale",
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
      closeCall: "The top two candidates are within five points; review manually before deciding.",
      noCandidates: "There are no candidates to evaluate.",
      consequenceSuffix: "; upstream maintenance and security responses stay with the project community.",
      monitor: "Put the decision on a regular review list and re-evaluate once a candidate changes materially.",
      reproducibility:
        "This document was produced by the Asterism selection scorecard; every dimension score can be recomputed from public repository metadata.",
      freshness:
        "The scores only reflect the metadata at evaluation time; re-run the evaluation once a candidate changes.",
    },
    summary: (args) => {
      if (args.count === 0) return "There are no candidates to evaluate, so no comparison can be made.";
      if (args.count === 1) {
        return "Evaluated 1 candidate with the " + args.presetLabel + " weights and adopted " + args.winner + " (" + args.score + " points).";
      }
      return (
        "Evaluated " + args.count + " candidates with the " + args.presetLabel + " weights and adopted " +
        args.winner + " (" + args.score + " points), leading the runner-up by " + args.margin + " points." +
        (args.closeCall ? " The top two are within five points, so a manual review is recommended." : "")
      );
    },
  },
  ja: {
    presetLabels: {
      balanced: "バランス",
      production_stability: "本番安定性",
      bleeding_edge: "先読み",
      commercial_safe: "商用安全",
    },
    dimensions: {
      maintenance: "メンテナンス",
      maturity: "成熟度",
      license: "ライセンス",
      documentation: "ドキュメント",
      endorsement: "評価者の推薦",
    },
    strengths: {
      maintenance: "メンテナンスが活発で、最近もコミットがあります",
      maturity: "コミュニティが成熟し、多くの支持を集めています",
      license: "パーミッシブライセンスで、商用利用の障壁が低いです",
      documentation: "公開情報が充実しており、内容がよく分かります",
      endorsement: "複数のキュレーターから評価を得ています",
    },
    risks: {
      archived: "プロジェクトはアーカイブ済みで、メンテナンスとセキュリティ更新は停止しています",
      license_strict: "強いコピーレフトまたはソース利用可能なライセンスで、商用配布時の義務に注意が必要です",
      license_unknown: "ライセンスが不明または未記載です。商用前に条項を手動で確認してください",
      stale: "最近のメンテナンス活動が少ないです",
      unknown_push: "最終プッシュ日時が利用できないため、活動状況を確認できません",
      small_community: "コミュニティはまだ小さく、サポート資源が限られます",
      no_endorsement: "キュレーターの評価シグナルはまだありません",
      missing_endorsement: "評価データが取得できないため、この次元は保守的に見積もっています",
      thin_docs: "ドキュメント情報が不足しており、導入コストが高くなります",
    },
    adr: {
      title: "アーキテクチャ決定記録",
      defaultContext: "オープンソース候補の選定",
      status: "ステータス",
      statusAccepted: "採用",
      date: "日付",
      preset: "評価プリセット",
      weights: "重み",
      evaluatedAt: "評価日時",
      context: "背景",
      decision: "決定",
      adopt: "採用",
      considered: "検討した候補",
      rationale: "評価の根拠",
      pros: "長所",
      cons: "リスク",
      consequences: "影響",
      notes: "備考",
      rank: "順位",
      candidate: "候補",
      total: "総合",
      score: "スコア",
      leadMargin: "差分",
      projectPage: "プロジェクトページ",
      closeCall: "上位2候補の差が5点以内です。決定前に人手で確認してください。",
      noCandidates: "評価できる候補がありません。",
      consequenceSuffix: "。以後のメンテナンスとセキュリティ対応は上流コミュニティが担います。",
      monitor: "この決定を定期レビュー一覧に載せ、候補に大幅な更新があれば再評価してください。",
      reproducibility:
        "この文書は Asterism の選定スコアカードが生成しました。各次元のスコアは公開リポジトリ情報から再計算できます。",
      freshness: "スコアは評価時点の情報のみを反映します。候補が更新されたら再評価してください。",
    },
    summary: (args) => {
      if (args.count === 0) return "評価できる候補がないため、比較結論が出ません。";
      if (args.count === 1) {
        return "「" + args.presetLabel + "」の重みで 1 件の候補を評価し、" + args.winner + " を採用しました（" + args.score + " 点）。";
      }
      return (
        "「" + args.presetLabel + "」の重みで " + args.count + " 件の候補を評価し、" +
        args.winner + " を採用しました（" + args.score + " 点、2 位との差 " + args.margin + " 点）。" +
        (args.closeCall ? " 上位2件は5点以内なので、人手での確認を推奨します。" : "")
      );
    },
  },
  ko: {
    presetLabels: {
      balanced: "균형",
      production_stability: "운영 안정성",
      bleeding_edge: "선도 기능",
      commercial_safe: "상용 안전",
    },
    dimensions: {
      maintenance: "유지보수",
      maturity: "성숙도",
      license: "라이선스",
      documentation: "문서",
      endorsement: "추천 신호",
    },
    strengths: {
      maintenance: "유지보수가 활발하며 최근 커밋이 있습니다",
      maturity: "커뮤니티가 성숙하며 많은 관심을 받고 있습니다",
      license: "퍼미시브 라이선스로 상업적 도입 장벽이 낮습니다",
      documentation: "공개 정보가 충실해 프로젝트를 이해하기 쉽습니다",
      endorsement: "여러 큐레이터의 평가를 받았습니다",
    },
    risks: {
      archived: "프로젝트가 보관(아카이브)되어 유지보수와 보안 업데이트가 중단되었습니다",
      license_strict: "강한 카피레프트 또는 소스 이용 가능 라이선스로 상업적 배포 시 의무 사항에 주의해야 합니다",
      license_unknown: "라이선스가 없거나 알 수 없으므로 상업적 이용 전에 조건을 직접 확인하세요",
      stale: "최근 유지보수 활동이 적습니다",
      unknown_push: "사용 가능한 마지막 푸시 시각이 없어 활동 수준을 확인할 수 없습니다",
      small_community: "커뮤니티 규모가 아직 작아 지원 자원이 제한적입니다",
      no_endorsement: "아직 큐레이터 추천 신호가 없습니다",
      missing_endorsement: "추천 데이터를 얻지 못해 이 차원은 보수적으로 산정했습니다",
      thin_docs: "문서 정보가 부족해 도입 비용이 높습니다",
    },
    adr: {
      title: "아키텍처 결정 기록",
      defaultContext: "오픈 소스 후보 선정",
      status: "상태",
      statusAccepted: "채택",
      date: "날짜",
      preset: "평가 가중치 프리셋",
      weights: "가중치",
      evaluatedAt: "평가 시각",
      context: "배경",
      decision: "결정",
      adopt: "채택",
      considered: "검토한 후보",
      rationale: "평가 근거",
      pros: "장점",
      cons: "리스크",
      consequences: "결과",
      notes: "비고",
      rank: "순위",
      candidate: "후보",
      total: "총점",
      score: "점수",
      leadMargin: "점수 차이",
      projectPage: "프로젝트 페이지",
      closeCall: "상위 두 후보의 차이가 5점 이내입니다. 결정 전에 직접 확인하세요.",
      noCandidates: "평가할 후보가 없습니다.",
      consequenceSuffix: ". 이후 유지보수와 보안 대응은 상위 커뮤니티가 담당합니다.",
      monitor: "이 결정을 정기 검토 목록에 넣고 후보가 크게 변하면 다시 평가하세요.",
      reproducibility:
        "이 문서는 Asterism 선정 점수 카드가 생성했습니다. 모든 차원 점수는 공개 저장소 정보로 다시 계산할 수 있습니다.",
      freshness: "점수는 평가 시점의 정보만 반영합니다. 후보가 바뀌면 다시 평가하세요.",
    },
    summary: (args) => {
      if (args.count === 0) return "평가할 후보가 없어 비교 결론을 내릴 수 없습니다.";
      if (args.count === 1) {
        return "'" + args.presetLabel + "' 가중치로 후보 1개를 평가하고 " + args.winner + "을(를) 채택했습니다(" + args.score + "점).";
      }
      return (
        "'" + args.presetLabel + "' 가중치로 후보 " + args.count + "개를 평가하고 " +
        args.winner + "을(를) 채택했습니다(" + args.score + "점, 2위와의 차이 " + args.margin + "점). " +
        (args.closeCall ? "상위 두 후보가 5점 이내이므로 직접 검토를 권장합니다. " : "")
      );
    },
  },
};

/* ------------------------------------------------------------------ *
 * Small helpers
 * ------------------------------------------------------------------ */

/** A trimmed string, or an empty string for anything that is not a string. */
function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A count that is never NaN, never negative and never fractional. */
function count(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 0;
  if (value <= 0) return 0;
  return Math.min(Math.floor(value), Number.MAX_SAFE_INTEGER);
}

/** A number inside the inclusive range. */
function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

/** An integer inside the inclusive range. */
function clampScore(value: number): number {
  return Math.round(clamp(value, 0, 100));
}

/** Milliseconds of a parseable timestamp, or null. */
function parseMs(value: unknown): number | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const ms = Date.parse(value.trim());
  return Number.isFinite(ms) ? ms : null;
}

/** Maps a BCP 47 tag onto a supported locale; unknown tags fall back to English. */
export function resolveScorecardLocale(locale?: string | null): SupportedScorecardLocale {
  const raw = typeof locale === "string" ? locale.trim().toLowerCase().replace(/_/g, "-") : "";
  if (!raw) return "en";
  if (raw === "zh-tw" || raw.startsWith("zh-hant") || raw === "zh-hk" || raw === "zh-mo") {
    return "zh-TW";
  }
  if (raw === "zh-cn" || raw.startsWith("zh-hans") || raw === "zh-sg" || raw === "zh-my") {
    return "zh-CN";
  }
  if (raw === "zh") return "zh-TW";
  if (raw === "en" || raw.startsWith("en-")) return "en";
  if (raw === "ja" || raw.startsWith("ja-")) return "ja";
  if (raw === "ko" || raw.startsWith("ko-")) return "ko";
  return "en";
}

/** The weights of one preset; every preset already adds up to 100. */
export function getScorecardPresetWeights(preset: ScorecardPresetId): ScorecardWeights {
  const weights = PRESET_WEIGHTS[preset];
  if (!weights) return { ...PRESET_WEIGHTS[DEFAULT_PRESET] };
  return { ...weights };
}

/** Resolves the evaluation instant; an unusable value falls back to the clock. */
function resolveNow(now?: Date | string): number {
  if (now instanceof Date) {
    const ms = now.getTime();
    return Number.isFinite(ms) ? ms : Date.now();
  }
  if (typeof now === "string") {
    const ms = Date.parse(now);
    return Number.isFinite(ms) ? ms : Date.now();
  }
  return Date.now();
}

/**
 * Scales the five weights so that they add up to exactly 100, keeping the
 * integer sum exact by handing the leftover points to the largest fractions.
 */
function normalizeWeights(raw: ScorecardWeights): ScorecardWeights {
  const positive: ScorecardWeights = {
    maintenance: Math.max(0, Number.isFinite(raw.maintenance) ? raw.maintenance : 0),
    maturity: Math.max(0, Number.isFinite(raw.maturity) ? raw.maturity : 0),
    license: Math.max(0, Number.isFinite(raw.license) ? raw.license : 0),
    documentation: Math.max(0, Number.isFinite(raw.documentation) ? raw.documentation : 0),
    endorsement: Math.max(0, Number.isFinite(raw.endorsement) ? raw.endorsement : 0),
  };
  const total = DIMENSION_KEYS.reduce((sum, key) => sum + positive[key], 0);
  if (total <= 0) return { ...PRESET_WEIGHTS[DEFAULT_PRESET] };

  const parts = DIMENSION_KEYS.map((key) => {
    const exact = (positive[key] / total) * 100;
    return { key, base: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  let remainder = 100 - parts.reduce((sum, part) => sum + part.base, 0);
  const order = parts
    .slice()
    .sort((a, b) => b.rest - a.rest || DIMENSION_KEYS.indexOf(a.key) - DIMENSION_KEYS.indexOf(b.key));
  const out: ScorecardWeights = {
    maintenance: 0,
    maturity: 0,
    license: 0,
    documentation: 0,
    endorsement: 0,
  };
  for (const part of parts) out[part.key] = part.base;
  for (const part of order) {
    if (remainder <= 0) break;
    out[part.key] += 1;
    remainder -= 1;
  }
  return out;
}

/**
 * Merges the custom overrides into the preset. A negative, NaN or infinite
 * override is rejected, and an all-zero set falls back to the preset.
 */
function resolveWeights(
  preset: ScorecardPresetId,
  custom?: Partial<ScorecardWeights>,
): ScorecardWeights {
  const base = getScorecardPresetWeights(preset);
  if (!custom || typeof custom !== "object") return normalizeWeights(base);

  let touched = false;
  for (const key of DIMENSION_KEYS) {
    const value = (custom as Record<string, unknown>)[key];
    if (value === undefined || value === null) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
    base[key] = value;
    touched = true;
  }
  if (!touched) return normalizeWeights(base);

  const total = DIMENSION_KEYS.reduce((sum, key) => sum + base[key], 0);
  if (total <= 0) return normalizeWeights(getScorecardPresetWeights(preset));
  return normalizeWeights(base);
}

/** The candidate limit; unusable values fall back to the default. */
function resolveMaxCandidates(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_MAX_SCORECARD_CANDIDATES;
  if (value < 1) return DEFAULT_MAX_SCORECARD_CANDIDATES;
  return Math.min(Math.floor(value), MAX_SCORECARD_CANDIDATES);
}

/* ------------------------------------------------------------------ *
 * Dimension scoring
 * ------------------------------------------------------------------ */

/** How the license reads for a commercial introduction. */
export type ScorecardLicenseTier =
  | "permissive"
  | "weak_copyleft"
  | "strict"
  | "unknown";

/** Classifies a license identifier into the tier the scorecard scores on. */
export function classifyScorecardLicense(licenseSpdx?: string | null): ScorecardLicenseTier {
  const raw = text(licenseSpdx).toLowerCase();
  if (!raw) return "unknown";
  const id = raw.replace(/\s+/g, "");
  if (id === "noassertion" || id === "none" || id === "other" || id === "unknown") {
    return "unknown";
  }
  if (PERMISSIVE_LICENSES.has(id)) return "permissive";
  if (WEAK_COPYLEFT_LICENSES.has(id)) return "weak_copyleft";
  if (STRICT_LICENSES.has(id)) return "strict";
  if (id.startsWith("bsd-")) return "permissive";
  if (id.startsWith("lgpl-") || id.startsWith("mpl-") || id.startsWith("epl-")) {
    return "weak_copyleft";
  }
  if (id.startsWith("gpl-") || id.startsWith("agpl-")) return "strict";
  // The comparison matrix knows more identifiers; both views must agree on them.
  const category = classifyLicense(raw);
  if (category === "copyleft" || category === "source_available") return "strict";
  return category;
}

/** The license score: permissive is free, strict is expensive, unknown is a guess. */
function scoreLicense(tier: ScorecardLicenseTier): number {
  if (tier === "permissive") return 100;
  if (tier === "weak_copyleft") return 70;
  if (tier === "strict") return 35;
  return 45;
}

/** The recency of the last push, expressed as days. */
function daysSincePush(candidate: ScorecardCandidateInput, nowMs: number): number | null {
  const pushedMs = parseMs(candidate.pushedAt);
  if (pushedMs === null) return null;
  // A timestamp in the future is clamped to "just now" instead of going negative.
  const days = Math.floor((nowMs - pushedMs) / MS_PER_DAY);
  return days < 0 ? 0 : days;
}

/** How alive the project is: recency of the last push plus the release cadence. */
function scoreMaintenance(
  candidate: ScorecardCandidateInput,
  nowMs: number,
): { score: number; days: number | null } {
  const days = daysSincePush(candidate, nowMs);
  let base: number;
  if (days === null) {
    base = 30;
  } else if (days <= 3) {
    base = 100;
  } else if (days <= 14) {
    base = 92;
  } else if (days <= 30) {
    base = 82;
  } else if (days <= 90) {
    base = 70;
  } else if (days <= 180) {
    base = 58;
  } else if (days <= 365) {
    base = 42;
  } else if (days <= 730) {
    base = 25;
  } else {
    base = 12;
  }

  let cadence = 0;
  if (typeof candidate.releaseCountRecent === "number" && Number.isFinite(candidate.releaseCountRecent)) {
    const releases = count(candidate.releaseCountRecent);
    if (releases >= 6) cadence = 8;
    else if (releases >= 3) cadence = 5;
    else if (releases >= 1) cadence = 2;
    else cadence = -5;
  }

  let score = clampScore(base + cadence);
  // An archived project cannot score well on maintenance, whatever else it has.
  if (candidate.archived === true) score = Math.min(score, 5);
  return { score, days };
}

/** A log scale: 100 stars is half of the way, 10 000 stars is the ceiling. */
function logScale(value: number, ceiling: number): number {
  if (value <= 0) return 0;
  const score = (Math.log10(value + 1) / Math.log10(ceiling + 1)) * 100;
  return clampScore(score);
}

/** How mature the community around the project looks. */
function scoreMaturity(candidate: ScorecardCandidateInput): number {
  const stars = logScale(count(candidate.stars), 10000);
  const forks = logScale(count(candidate.forks), 1000);
  const topics = Array.isArray(candidate.topics) ? candidate.topics.length : 0;
  const topicScore = clampScore((Math.min(topics, 10) / 10) * 100);
  return clampScore(stars * 0.6 + forks * 0.2 + topicScore * 0.2);
}

/** How well the project explains itself. */
function scoreDocumentation(candidate: ScorecardCandidateInput): number {
  const description = text(candidate.description);
  let descriptionScore = 0;
  if (description.length >= 140) descriptionScore = 50;
  else if (description.length >= 80) descriptionScore = 40;
  else if (description.length >= 40) descriptionScore = 30;
  else if (description.length >= 10) descriptionScore = 15;
  else if (description.length > 0) descriptionScore = 5;

  const homepageScore = text(candidate.homepage) ? 20 : 0;
  const topics = Array.isArray(candidate.topics) ? candidate.topics.length : 0;
  const topicScore = clampScore((Math.min(topics, 6) / 6) * 30);
  return clampScore(descriptionScore + homepageScore + topicScore);
}

/** How many tastemakers vouched for the project. */
function scoreEndorsement(candidate: ScorecardCandidateInput): number {
  const curators = count(candidate.curatorCount);
  if (curators >= 20) return 100;
  if (curators >= 10) return 85;
  if (curators >= 5) return 70;
  if (curators >= 3) return 55;
  if (curators >= 1) return 35;
  return 0;
}

/* ------------------------------------------------------------------ *
 * Markdown safety
 * ------------------------------------------------------------------ */

/** Replaces credential-shaped text with the placeholder. */
export function redactScorecardSecrets(value: string): string {
  if (typeof value !== "string" || !value) return "";
  let out = value.replace(/(?<![A-Za-z])Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, SCORECARD_REDACTED);
  for (const pattern of SECRET_PATTERNS) out = out.replace(pattern, SCORECARD_REDACTED);
  return out;
}

/**
 * A sentinel that survives the escaping: it uses a private-use code point,
 * which the control-character filter leaves alone.
 */
const REDACTION_SENTINEL = "\uE000REDACTED\uE000";

/** Makes a value safe as one piece of Markdown text. */
export function escapeScorecardMarkdown(value: unknown): string {
  if (typeof value !== "string") return "";
  // The placeholder is guarded, so that the escaping does not turn it into
  // "\[REDACTED\]" and the document still shows the plain marker.
  const guarded = redactScorecardSecrets(value)
    .split(SCORECARD_REDACTED)
    .join(REDACTION_SENTINEL);
  let out = guarded.replace(CONTROL_CHARS_RE, "");
  out = out.replace(/\r\n|\r|\n/g, " ");
  out = out.replace(/[\\*_[\]<>!#|()]/g, (character) => "\\" + character);
  out = out.split(REDACTION_SENTINEL).join(SCORECARD_REDACTED);
  return redactScorecardSecrets(out).trim();
}

/** A repository name that is safe to put into a link and into a table cell. */
function safeRepoSlug(fullName: unknown): string {
  const raw = typeof fullName === "string" ? fullName.trim() : "";
  if (!FULL_NAME_RE.test(raw)) return "unknown-candidate";
  const parts = raw.split("/");
  if (parts.length !== 2) return "unknown-candidate";
  for (const part of parts) {
    if (RESERVED_NAMES.has(part.toLowerCase())) return "unknown-candidate";
  }
  return raw;
}

/* ------------------------------------------------------------------ *
 * Evaluation
 * ------------------------------------------------------------------ */

interface ScoredCandidate {
  fullName: string;
  totalScore: number;
  dimensions: {
    maintenance: number;
    maturity: number;
    license: number;
    documentation: number;
    endorsement: number;
  };
  archived: boolean;
  licenseSpdx: string | null;
  licenseTier: ScorecardLicenseTier;
  strengths: StrengthKind[];
  risks: RiskKind[];
}

/**
 * Turns one candidate into its five dimension scores, its strengths and its
 * risks. Every rule is a plain function of the public metadata.
 */
function scoreCandidate(
  candidate: ScorecardCandidateInput,
  nowMs: number,
  weights: ScorecardWeights,
): ScoredCandidate {
  const maintenance = scoreMaintenance(candidate, nowMs);
  const licenseTier = classifyScorecardLicense(candidate.licenseSpdx);
  const license = scoreLicense(licenseTier);
  const maturity = scoreMaturity(candidate);
  const documentation = scoreDocumentation(candidate);
  const endorsement = scoreEndorsement(candidate);

  const pushKnown = maintenance.days !== null;
  const curatorKnown =
    typeof candidate.curatorCount === "number" && Number.isFinite(candidate.curatorCount);
  const curatorCount = count(candidate.curatorCount);

  const strengths: StrengthKind[] = [];
  if (maintenance.score >= 70) strengths.push("maintenance");
  if (maturity >= 60) strengths.push("maturity");
  if (license === 100) strengths.push("license");
  if (documentation >= 70) strengths.push("documentation");
  if (endorsement >= 55) strengths.push("endorsement");

  const risks: RiskKind[] = [];
  if (candidate.archived === true) risks.push("archived");
  if (licenseTier === "strict") risks.push("license_strict");
  if (licenseTier === "unknown") risks.push("license_unknown");
  if (!pushKnown) risks.push("unknown_push");
  if (maintenance.score < 50) risks.push("stale");
  if (maturity < 40) risks.push("small_community");
  if (curatorKnown) {
    if (curatorCount === 0) risks.push("no_endorsement");
  } else {
    risks.push("missing_endorsement");
  }
  if (documentation < 50) risks.push("thin_docs");

  const dimensions = {
    maintenance: maintenance.score,
    maturity,
    license,
    documentation,
    endorsement,
  };

  // The weighted total: every weight is a share of 100, so the sum is 0..100.
  let weighted = 0;
  for (const key of DIMENSION_KEYS) {
    weighted += (dimensions[key] * weights[key]) / 100;
  }
  const totalScore = clampScore(weighted);

  return {
    fullName: candidate.fullName,
    totalScore,
    dimensions,
    archived: candidate.archived === true,
    licenseSpdx: text(candidate.licenseSpdx) || null,
    licenseTier,
    strengths: strengths.slice(0, 3),
    risks: risks.slice(0, 3),
  };
}

/**
 * Scores a set of candidate open-source projects against each other.
 *
 * The result is fully determined by the candidates and the options: the same
 * input always produces the same report. A candidate that repeats, in another
 * casing, is counted once; a name that is not "owner/repo" is dropped.
 */
export function evaluateDecisionScorecard(
  candidates: readonly ScorecardCandidateInput[],
  options?: DecisionScorecardOptions,
): DecisionScorecardReport {
  const opts = options ?? {};
  const locale = resolveScorecardLocale(opts.locale);
  const copy = COPY[locale];
  const preset: ScorecardPresetId =
    typeof opts.preset === "string" && opts.preset in PRESET_WEIGHTS ? opts.preset : DEFAULT_PRESET;
  const weights = resolveWeights(preset, opts.customWeights);
  const nowMs = resolveNow(opts.now);
  const maxCandidates = resolveMaxCandidates(opts.maxCandidates);

  const seen = new Set<string>();
  const selected: ScorecardCandidateInput[] = [];
  if (Array.isArray(candidates)) {
    for (const candidate of candidates) {
      if (!candidate || typeof candidate !== "object") continue;
      const fullName = text(candidate.fullName);
      if (!FULL_NAME_RE.test(fullName)) continue;
      const parts = fullName.split("/");
      if (parts.length !== 2) continue;
      let reserved = false;
      for (const part of parts) {
        if (RESERVED_NAMES.has(part.toLowerCase())) reserved = true;
      }
      if (reserved) continue;
      const key = fullName.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      selected.push(candidate);
      if (selected.length >= maxCandidates) break;
    }
  }

  const scored = selected.map((candidate) => scoreCandidate(candidate, nowMs, weights));

  const ranked = scored
    .slice()
    .sort((a, b) => {
      if (b.totalScore !== a.totalScore) return b.totalScore - a.totalScore;
      const left = a.fullName.toLowerCase();
      const right = b.fullName.toLowerCase();
      if (left !== right) return left < right ? -1 : 1;
      return a.fullName < b.fullName ? -1 : a.fullName > b.fullName ? 1 : 0;
    });

  const results: CandidateScoreBreakdown[] = ranked.map((entry, index) => ({
    fullName: entry.fullName,
    totalScore: entry.totalScore,
    rank: index + 1,
    dimensions: entry.dimensions,
    strengths: entry.strengths.map((kind) => copy.strengths[kind]),
    risks: entry.risks.map((kind) => copy.risks[kind]),
    archived: entry.archived,
    licenseSpdx: entry.licenseSpdx,
  }));

  const winnerFullName = results.length > 0 ? results[0].fullName : null;
  const leadMargin = results.length >= 2 ? results[0].totalScore - results[1].totalScore : 0;
  const isCloseCall = results.length >= 2 && leadMargin <= 5;
  const winnerScore = results.length > 0 ? results[0].totalScore : 0;

  const summaryText = copy.summary({
    count: results.length,
    presetLabel: copy.presetLabels[preset],
    winner: winnerFullName,
    score: winnerScore,
    margin: leadMargin,
    closeCall: isCloseCall,
  });

  return {
    locale,
    preset,
    presetLabel: copy.presetLabels[preset],
    normalizedWeights: weights,
    evaluatedAt: new Date(nowMs).toISOString(),
    candidates: results,
    winnerFullName,
    leadMargin,
    isCloseCall,
    summaryText,
  };
}

/* ------------------------------------------------------------------ *
 * ADR rendering
 * ------------------------------------------------------------------ */

/** One dimension of the weights, written out for a human. */
function weightSummary(
  weights: ScorecardWeights,
  dimensions: Readonly<Record<DimensionKey, string>>,
): string {
  const parts: string[] = [];
  for (const key of DIMENSION_KEYS) {
    const value = Number.isFinite(weights?.[key]) ? Math.max(0, Math.round(weights[key])) : 0;
    parts.push(dimensions[key] + " " + value);
  }
  return parts.join(" / ");
}

/**
 * Renders the report as an Architecture Decision Record in Markdown.
 *
 * The reader's private note is never part of the report, so it can never
 * reach this document. Every link is a public github.com page and every
 * credential-shaped string is masked.
 */
export function formatDecisionAdrMarkdown(
  report: DecisionScorecardReport,
  contextTitle?: string,
): string {
  const locale = resolveScorecardLocale(report?.locale);
  const copy = COPY[locale];
  const labels = copy.adr;

  const rawTitle = typeof contextTitle === "string" ? contextTitle.trim() : "";
  const heading = labels.title + (rawTitle ? ": " + escapeScorecardMarkdown(rawTitle) : "");

  const candidates: CandidateScoreBreakdown[] = Array.isArray(report?.candidates)
    ? report.candidates
    : [];
  const weights = report?.normalizedWeights ?? getScorecardPresetWeights(DEFAULT_PRESET);
  const presetLabel = text(report?.presetLabel) || copy.presetLabels[DEFAULT_PRESET];
  const evaluatedAt = text(report?.evaluatedAt);
  const date = evaluatedAt ? evaluatedAt.slice(0, 10) : "";

  const lines: string[] = [];
  lines.push("# " + heading);
  lines.push("");
  lines.push("- **" + labels.status + "**: " + labels.statusAccepted);
  if (date) lines.push("- **" + labels.date + "**: " + date);
  lines.push("- **" + labels.preset + "**: " + escapeScorecardMarkdown(presetLabel));
  lines.push("- **" + labels.weights + "**: " + weightSummary(weights, copy.dimensions));
  if (evaluatedAt) lines.push("- **" + labels.evaluatedAt + "**: " + escapeScorecardMarkdown(evaluatedAt));
  lines.push("");
  lines.push("## " + labels.context);
  lines.push("");
  const summary = text(report?.summaryText);
  lines.push(escapeScorecardMarkdown(summary || labels.defaultContext));
  lines.push("");

  lines.push("## " + labels.decision);
  lines.push("");
  if (candidates.length === 0) {
    lines.push("_" + labels.noCandidates + "_");
    lines.push("");
  } else {
    const winner = candidates[0];
    const slug = safeRepoSlug(winner.fullName);
    lines.push(
      labels.adopt + " " + CODE + slug + CODE + " — " + labels.score + " " + winner.totalScore + " / 100",
    );
    lines.push("");
    lines.push("- " + labels.leadMargin + ": " + (Number.isFinite(report?.leadMargin) ? report.leadMargin : 0));
    lines.push("- " + labels.projectPage + ": https://github.com/" + slug);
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
  lines.push(
    "| " + ["---", "---", "---", "---", "---", "---", "---", "---"].join(" | ") + " |",
  );
  for (const candidate of candidates) {
    const slug = safeRepoSlug(candidate.fullName);
    const dimensions = candidate.dimensions ?? {
      maintenance: 0,
      maturity: 0,
      license: 0,
      documentation: 0,
      endorsement: 0,
    };
    const cells = [
      String(candidate.rank ?? 0),
      CODE + slug + CODE,
      String(candidate.totalScore ?? 0),
      String(dimensions.maintenance ?? 0),
      String(dimensions.maturity ?? 0),
      String(dimensions.license ?? 0),
      String(dimensions.documentation ?? 0),
      String(dimensions.endorsement ?? 0),
    ];
    lines.push("| " + cells.join(" | ") + " |");
  }
  lines.push("");

  lines.push("## " + labels.rationale);
  lines.push("");
  for (const candidate of candidates) {
    const slug = safeRepoSlug(candidate.fullName);
    lines.push("### " + (candidate.rank ?? 0) + ". " + CODE + slug + CODE + " — " + (candidate.totalScore ?? 0) + " / 100");
    lines.push("");
    const strengths = Array.isArray(candidate.strengths) ? candidate.strengths : [];
    const risks = Array.isArray(candidate.risks) ? candidate.risks : [];
    lines.push("**" + labels.pros + "**");
    lines.push("");
    if (strengths.length === 0) {
      lines.push("- —");
    } else {
      for (const strength of strengths) lines.push("- " + escapeScorecardMarkdown(strength));
    }
    lines.push("");
    lines.push("**" + labels.cons + "**");
    lines.push("");
    if (risks.length === 0) {
      lines.push("- —");
    } else {
      for (const risk of risks) lines.push("- " + escapeScorecardMarkdown(risk));
    }
    lines.push("");
  }

  lines.push("## " + labels.consequences);
  lines.push("");
  if (candidates.length > 0) {
    const slug = safeRepoSlug(candidates[0].fullName);
    lines.push("- " + labels.adopt + " " + CODE + slug + CODE + labels.consequenceSuffix);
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

/** The locales the engine can render. */
export const DECISION_SCORECARD_LOCALES: readonly SupportedScorecardLocale[] = [
  "zh-TW",
  "zh-CN",
  "en",
  "ja",
  "ko",
];
