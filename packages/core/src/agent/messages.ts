import type { EditorialKind } from "./editorial.ts";
import { normalizeLocale, type SupportedLocale } from "../i18n.ts";

/**
 * Resolves the locale used for agent-facing copy. Unknown or missing locales
 * fall back to English so non-Chinese interfaces never receive mixed Chinese text.
 */
export function resolveAgentLocale(input?: string | null): SupportedLocale {
  return normalizeLocale(input, "en");
}

export interface AgentRuntimeCopy {
  toolBudgetExhausted: string;
  toolDuplicate: string;
  toolTimeout: string;
  unknownTool: (name: string) => string;
  toolFailed: (message: string) => string;
}

export interface AgentToolCopy {
  offlineReadme: string;
  noReadme: string;
  readmeLoaded: (length: number) => string;
  offlineManifest: string;
  projectRoot: string;
  manifestDetected: (manifest: string, names: string) => string;
  rootFiles: (names: string) => string;
  noVisibleFiles: string;
  inspectedManifest: (manifest: string) => string;
  inspectedRoot: (count: number) => string;
  recentCommitsLabel: string;
  archivedRepo: (date: string) => string;
  unknownDate: string;
  recentCommits: (count: number, date: string, message: string) => string;
  lastPushed: (date: string) => string;
  activityChecked: (archived: boolean, count: number) => string;
  libraryLabel: string;
  libraryFound: (count: number, names: string) => string;
  librarySummary: (count: number) => string;
  listSep: string;
  contentOnlyRepo: string;
  communityLabel: string;
  communityChecked: (issues: number, stories: number) => string;
  velocity: (stars: string, days: number, perDay: string) => string;
}

/** License families whose obligations deserve a mention before adoption. */
export type LicenseConcern = "network-copyleft" | "copyleft" | "restricted";

export interface TriageCopy {
  healthContent: string;
  whyVelocity: (stars: string, days: number, perDay: string) => string;
  whyHackerNews: (title: string) => string;
  whyIssue: (title: string) => string;
  whyDescription: (description: string) => string;
  whyMotivation: (motivation: string) => string;
  whyUnconfirmed: string;
  healthDefault: string;
  healthArchived: (date: string) => string;
  healthStale: (days: number) => string;
  healthActive: (date: string, days: number) => string;
  unknownDate: string;
  starsLabel: (count: number) => string;
  starsFallback: (stars: string) => string;
  starredEntry: (login: string, date: string) => string;
  listSep: string;
  activityLabel: string;
  libraryLabel: string;
  libraryComparison: (names: string, shared: string) => string;
  libraryExcerpt: (names: string) => string;
  /** All stars fell within `days`. */
  highlightConsensus: (count: number, days: number) => string;
  /** Stars are spread out or undated, so no burst may be claimed. */
  highlightConsensusSpread: (count: number) => string;
  /** Few stars and recently created. */
  highlightGem: (stars: string) => string;
  /** Few stars, but old or of unknown age. */
  highlightSmall: (stars: string) => string;
  highlightStack: (stack: string) => string;
  highlightPositioning: (kind: string, stack: string) => string;
  highlightAlternative: (target: string) => string;
  highlightClaim: (claim: string) => string;
  highlightLicense: Record<LicenseConcern, (license: string) => string>;
  kindLabels: Record<EditorialKind, string>;
  noDescription: string;
}

export interface ReflectionCopy {
  topicLabel: (topic: string) => string;
  skipLabel: (topic: string) => string;
  fallbackLang: string;
  listSep: string;
  summaryWithTopics: (count: number, langs: string, topics: string) => string;
  summaryLangsOnly: (count: number, langs: string) => string;
}

const RUNTIME_COPY: Record<SupportedLocale, AgentRuntimeCopy> = {
  "zh-TW": {
    toolBudgetExhausted: "已達工具呼叫預算上限，跳過此步驟。",
    toolDuplicate: "重複的工具呼叫已沿用前一次結果。",
    toolTimeout: "工具呼叫超出剩餘時間預算，已中止。",
    unknownTool: (name) => `未知工具：${name}`,
    toolFailed: (message) => `工具執行失敗：${message}`,
  },
  "zh-CN": {
    toolBudgetExhausted: "已达工具调用预算上限，跳过此步骤。",
    toolDuplicate: "重复的工具调用已沿用前一次结果。",
    toolTimeout: "工具调用超出剩余时间预算，已中止。",
    unknownTool: (name) => `未知工具：${name}`,
    toolFailed: (message) => `工具执行失败：${message}`,
  },
  en: {
    toolBudgetExhausted: "Tool call budget exhausted; skipping this step.",
    toolDuplicate: "Duplicate tool call reused the previous result.",
    toolTimeout: "Tool call exceeded the remaining time budget and was aborted.",
    unknownTool: (name) => `Unknown tool: ${name}`,
    toolFailed: (message) => `Tool execution failed: ${message}`,
  },
  ja: {
    toolBudgetExhausted: "ツール呼び出しの予算上限に達したため、このステップをスキップします。",
    toolDuplicate: "重複したツール呼び出しは前回の結果を使用しました。",
    toolTimeout: "ツール呼び出しが残りの時間予算を超えたため中止しました。",
    unknownTool: (name) => `不明なツール：${name}`,
    toolFailed: (message) => `ツールの実行に失敗しました：${message}`,
  },
  ko: {
    toolBudgetExhausted: "도구 호출 예산 한도에 도달하여 이 단계를 건너뜁니다.",
    toolDuplicate: "중복된 도구 호출은 이전 결과를 재사용했습니다.",
    toolTimeout: "도구 호출이 남은 시간 예산을 초과하여 중단되었습니다.",
    unknownTool: (name) => `알 수 없는 도구: ${name}`,
    toolFailed: (message) => `도구 실행 실패: ${message}`,
  },
};

const TOOL_COPY: Record<SupportedLocale, AgentToolCopy> = {
  "zh-TW": {
    contentOnlyRepo: "文件／條款／內容型儲存庫（非傳統程式碼套件）",
    communityLabel: "社群脈絡與爆發力",
    communityChecked: (i, h) => `已查社群脈絡（${i} 則熱門 Issue／PR、${h} 則 HN 討論）`,
    velocity: (s, d, p) => `${d} 天累積 ${s} ★（日均約 ${p} ★）`,
    offlineReadme: "離線模式未讀取遠端 README",
    noReadme: "此 repo 未提供 README 或無法讀取",
    readmeLoaded: (length) => `已讀取 README（${length} 字）`,
    offlineManifest: "離線模式僅使用已知語言與主題",
    projectRoot: "專案根目錄",
    manifestDetected: (manifest, names) => `偵測到 ${manifest}；根目錄含 ${names}`,
    rootFiles: (names) => `根目錄含 ${names}`,
    noVisibleFiles: "無可見檔案",
    inspectedManifest: (manifest) => `已檢視 ${manifest} 與根目錄結構`,
    inspectedRoot: (count) => `已檢視根目錄（${count} 項）`,
    recentCommitsLabel: "近期提交狀態",
    archivedRepo: (date) => `專案已封存（最後更新 ${date}）`,
    unknownDate: "未知",
    recentCommits: (count, date, message) => `近期有 ${count} 筆提交，最新：${date}「${message}」`,
    lastPushed: (date) => `最後推送日期：${date}`,
    activityChecked: (archived, count) => `已檢查活躍度（archived=${archived}，${count} 筆近期提交）`,
    libraryLabel: "你的收藏庫對比",
    libraryFound: (count, names) => `找到 ${count} 個相關收藏：${names}`,
    librarySummary: (count) => `在你的收藏庫找到 ${count} 個相關項目`,
    listSep: "、",
  },
  "zh-CN": {
    contentOnlyRepo: "文档／条款／内容型仓库（非传统代码包）",
    communityLabel: "社区脉络与爆发力",
    communityChecked: (i, h) => `已查社区脉络（${i} 条热门 Issue／PR、${h} 条 HN 讨论）`,
    velocity: (s, d, p) => `${d} 天累积 ${s} ★（日均约 ${p} ★）`,
    offlineReadme: "离线模式未读取远端 README",
    noReadme: "此 repo 未提供 README 或无法读取",
    readmeLoaded: (length) => `已读取 README（${length} 字）`,
    offlineManifest: "离线模式仅使用已知语言与主题",
    projectRoot: "项目根目录",
    manifestDetected: (manifest, names) => `检测到 ${manifest}；根目录含 ${names}`,
    rootFiles: (names) => `根目录含 ${names}`,
    noVisibleFiles: "无可见文件",
    inspectedManifest: (manifest) => `已查看 ${manifest} 与根目录结构`,
    inspectedRoot: (count) => `已查看根目录（${count} 项）`,
    recentCommitsLabel: "近期提交状态",
    archivedRepo: (date) => `项目已归档（最后更新 ${date}）`,
    unknownDate: "未知",
    recentCommits: (count, date, message) => `近期有 ${count} 次提交，最新：${date}“${message}”`,
    lastPushed: (date) => `最后推送日期：${date}`,
    activityChecked: (archived, count) => `已检查活跃度（archived=${archived}，${count} 次近期提交）`,
    libraryLabel: "你的收藏库对比",
    libraryFound: (count, names) => `找到 ${count} 个相关收藏：${names}`,
    librarySummary: (count) => `在你的收藏库找到 ${count} 个相关项目`,
    listSep: "、",
  },
  en: {
    contentOnlyRepo: "documentation / license / content repository (not a code package)",
    communityLabel: "Community buzz",
    communityChecked: (i, h) => `Checked community buzz (${i} hot issues/PRs, ${h} HN stories)`,
    velocity: (s, d, p) => `${s} stars in ${d} day(s) (~${p} ★/day)`,
    offlineReadme: "Offline mode: remote README was not fetched",
    noReadme: "No README available or it could not be read",
    readmeLoaded: (length) => `Read README (${length} chars)`,
    offlineManifest: "Offline mode: using known language and topics only",
    projectRoot: "Project root",
    manifestDetected: (manifest, names) => `Detected ${manifest}; root contains ${names}`,
    rootFiles: (names) => `Root contains ${names}`,
    noVisibleFiles: "no visible files",
    inspectedManifest: (manifest) => `Inspected ${manifest} and root structure`,
    inspectedRoot: (count) => `Inspected root directory (${count} entries)`,
    recentCommitsLabel: "Recent commit activity",
    archivedRepo: (date) => `Repository archived (last updated ${date})`,
    unknownDate: "unknown",
    recentCommits: (count, date, message) =>
      `${count} recent commit${count === 1 ? "" : "s"}; latest: ${date} "${message}"`,
    lastPushed: (date) => `Last pushed: ${date}`,
    activityChecked: (archived, count) =>
      `Checked activity (archived=${archived}, ${count} recent commit${count === 1 ? "" : "s"})`,
    libraryLabel: "Your library overlap",
    libraryFound: (count, names) =>
      `Found ${count} related item${count === 1 ? "" : "s"} in your library: ${names}`,
    librarySummary: (count) => `Found ${count} related item${count === 1 ? "" : "s"} in your library`,
    listSep: ", ",
  },
  ja: {
    contentOnlyRepo: "ドキュメント／ライセンス／コンテンツ型リポジトリ（コードパッケージではありません）",
    communityLabel: "コミュニティの反応",
    communityChecked: (i, h) => `コミュニティを確認しました（注目の Issue／PR ${i} 件、HN ${h} 件）`,
    velocity: (s, d, p) => `${d} 日で ${s} ★（1 日平均約 ${p} ★）`,
    offlineReadme: "オフラインのためリモート README は取得していません",
    noReadme: "このリポジトリには README がないか読み取れません",
    readmeLoaded: (length) => `README を読み取りました（${length} 文字）`,
    offlineManifest: "オフラインモードでは既知の言語とトピックのみを使用します",
    projectRoot: "プロジェクトルート",
    manifestDetected: (manifest, names) => `${manifest} を検出；ルートには ${names} が含まれます`,
    rootFiles: (names) => `ルートには ${names} が含まれます`,
    noVisibleFiles: "表示できるファイルはありません",
    inspectedManifest: (manifest) => `${manifest} とルート構造を確認しました`,
    inspectedRoot: (count) => `ルートを確認しました（${count} 件）`,
    recentCommitsLabel: "最近のコミット状況",
    archivedRepo: (date) => `アーカイブ済みです（最終更新 ${date}）`,
    unknownDate: "不明",
    recentCommits: (count, date, message) => `最近 ${count} 件のコミットがあります。最新：${date}「${message}」`,
    lastPushed: (date) => `最終プッシュ日：${date}`,
    activityChecked: (archived, count) => `アクティビティを確認しました（archived=${archived}、最近のコミット ${count} 件）`,
    libraryLabel: "保存済みライブラリとの比較",
    libraryFound: (count, names) => `関連する保存項目が ${count} 件見つかりました：${names}`,
    librarySummary: (count) => `保存済みライブラリに関連項目が ${count} 件見つかりました`,
    listSep: "、",
  },
  ko: {
    contentOnlyRepo: "문서/라이선스/콘텐츠형 저장소(코드 패키지 아님)",
    communityLabel: "커뮤니티 반응",
    communityChecked: (i, h) => `커뮤니티 확인 완료 (인기 이슈/PR ${i}개, HN ${h}개)`,
    velocity: (s, d, p) => `${d}일 만에 ${s} ★ (하루 평균 약 ${p} ★)`,
    offlineReadme: "오프라인 모드라 원격 README를 읽지 않았습니다",
    noReadme: "이 저장소에는 README가 없거나 읽을 수 없습니다",
    readmeLoaded: (length) => `README를 읽었습니다 (${length}자)`,
    offlineManifest: "오프라인 모드에서는 알려진 언어와 주제만 사용합니다",
    projectRoot: "프로젝트 루트",
    manifestDetected: (manifest, names) => `${manifest} 감지됨. 루트에 ${names} 포함`,
    rootFiles: (names) => `루트에 ${names} 포함`,
    noVisibleFiles: "표시할 파일 없음",
    inspectedManifest: (manifest) => `${manifest} 및 루트 구조를 확인했습니다`,
    inspectedRoot: (count) => `루트를 확인했습니다 (${count}개 항목)`,
    recentCommitsLabel: "최근 커밋 상태",
    archivedRepo: (date) => `보관됨 (마지막 업데이트 ${date})`,
    unknownDate: "알 수 없음",
    recentCommits: (count, date, message) => `최근 커밋 ${count}개, 최신: ${date} "${message}"`,
    lastPushed: (date) => `마지막 푸시 날짜: ${date}`,
    activityChecked: (archived, count) => `활동 확인 완료 (archived=${archived}, 최근 커밋 ${count}개)`,
    libraryLabel: "보관함 비교",
    libraryFound: (count, names) => `관련 보관 항목 ${count}개를 찾았습니다: ${names}`,
    librarySummary: (count) => `보관함에서 관련 항목 ${count}개를 찾았습니다`,
    listSep: ", ",
  },
};

export const TRIAGE_COPY: Record<SupportedLocale, TriageCopy> = {
  "zh-TW": {
    healthContent: "這類文件、條款或研究型儲存庫，價值在內容與社群影響力，不以提交頻率、測試或 CI 衡量。",
    whyVelocity: (s, d, p) => `爆發中：${d} 天累積 ${s} ★（日均約 ${p} ★）。`,
    whyHackerNews: (t) => `HN 熱議「${t}」。`,
    whyIssue: (t) => `社群熱議 Issue「${t}」。`,
    whyDescription: (t) => `專案自述：「${t}」`,
    whyMotivation: (t) => `README 交代的動機：「${t}」`,
    whyUnconfirmed: "目前資料看不出明確的引爆點。",
    healthDefault: "缺少最近更新時間，維護狀態待確認。",
    healthArchived: (d) => `此專案已封存（最後更新 ${d}），建議僅作架構參考。`,
    healthStale: (days) => `已約 ${days} 天未有新提交，導入前建議先確認相容性。`,
    healthActive: (d, days) => `最後更新於 ${d}（約 ${days} 天前），維護狀態健康。`,
    unknownDate: "未知",
    starsLabel: (n) => `${n} 位追蹤人物星標`,
    starsFallback: (s) => `目前共 ${s} ★`,
    starredEntry: (login, date) => `@${login}（${date}）`,
    listSep: "、",
    activityLabel: "維護狀態",
    libraryLabel: "你的收藏庫對比",
    libraryComparison: (names, shared) => `與你收藏過的 ${names} 主題重疊（${shared}），適合直接比較取捨。`,
    libraryExcerpt: (names) => `關鍵字重疊收藏：${names}`,
    highlightConsensus: (n, days) => `${days} 天內有 ${n} 位追蹤人物先後星標，關注相當集中。`,
    highlightGem: (s) => `建立不到一年、目前 ${s}★，仍在早期階段。`,
    highlightStack: (stack) => `核心技術與領域標籤：${stack}。`,
    highlightConsensusSpread: (n) => `共有 ${n} 位追蹤人物收藏，但時間分散，屬長期口碑而非短期熱潮。`,
    highlightSmall: (s) => `目前 ${s}★，採用者不多，導入前建議先看 Issue 與實際案例。`,
    highlightPositioning: (k, stack) => `定位為${k}，技術關鍵字：${stack}。`,
    highlightAlternative: (t) => `主打取代 ${t}，評估重點是功能缺口與遷移成本。`,
    highlightClaim: (c) => `作者宣稱「${c}」，本簡報未獨立驗證此數字，建議用自己的工作負載實測。`,
    highlightLicense: {
      "network-copyleft": (l) => `採 ${l} 授權：以網路服務形式提供修改版，也必須公開原始碼。`,
      copyleft: (l) => `採 ${l} 授權：散布衍生作品時須以相同條款開源，納入閉源產品前要先評估。`,
      restricted: (l) => `採 ${l} 授權：對商業或託管用途設有限制，不屬於 OSI 認可的開源授權。`,
    },
    kindLabels: {
      tool: "可直接使用的工具",
      library: "程式庫",
      framework: "框架或平台",
      manifesto_or_license: "立場宣言或授權條款",
      awesome_or_curated: "資源清單或教學合集",
      research_or_benchmark: "研究或評測",
      template_or_config: "範本或設定",
    },
    noDescription: "尚無描述，可開啟 GitHub 檢視詳情。",
  },
  "zh-CN": {
    healthContent: "这类文档、条款或研究型仓库，价值在内容与社区影响力，不以提交频率、测试或 CI 衡量。",
    whyVelocity: (s, d, p) => `爆发中：${d} 天累积 ${s} ★（日均约 ${p} ★）。`,
    whyHackerNews: (t) => `HN 热议“${t}”。`,
    whyIssue: (t) => `社区热议 Issue“${t}”。`,
    whyDescription: (t) => `项目自述：“${t}”`,
    whyMotivation: (t) => `README 交代的动机：“${t}”`,
    whyUnconfirmed: "现有资料看不出明确的引爆点。",
    healthDefault: "缺少最近更新时间，维护状态待确认。",
    healthArchived: (d) => `该项目已归档（最后更新 ${d}），建议仅作架构参考。`,
    healthStale: (days) => `已约 ${days} 天未有新提交，引入前建议先确认兼容性。`,
    healthActive: (d, days) => `最后更新于 ${d}（约 ${days} 天前），维护状态健康。`,
    unknownDate: "未知",
    starsLabel: (n) => `${n} 位追踪人物星标`,
    starsFallback: (s) => `目前共 ${s} ★`,
    starredEntry: (login, date) => `@${login}（${date}）`,
    listSep: "、",
    activityLabel: "维护状态",
    libraryLabel: "你的收藏库对比",
    libraryComparison: (names, shared) => `与你收藏过的 ${names} 主题重叠（${shared}），适合直接比较取舍。`,
    libraryExcerpt: (names) => `关键词重叠收藏：${names}`,
    highlightConsensus: (n, days) => `${days} 天内有 ${n} 位追踪人物先后加星，关注相当集中。`,
    highlightGem: (s) => `创建不到一年、目前 ${s}★，仍处于早期阶段。`,
    highlightStack: (stack) => `核心技术与领域标签：${stack}。`,
    highlightConsensusSpread: (n) => `共有 ${n} 位追踪人物收藏，但时间分散，属于长期口碑而非短期热潮。`,
    highlightSmall: (s) => `目前 ${s}★，采用者不多，引入前建议先看 Issue 与实际案例。`,
    highlightPositioning: (k, stack) => `定位为${k}，技术关键词：${stack}。`,
    highlightAlternative: (t) => `主打替代 ${t}，评估重点是功能缺口与迁移成本。`,
    highlightClaim: (c) => `作者宣称“${c}”，本简报未独立验证该数字，建议用自己的工作负载实测。`,
    highlightLicense: {
      "network-copyleft": (l) => `采用 ${l} 许可证：以网络服务形式提供修改版，也必须公开源代码。`,
      copyleft: (l) => `采用 ${l} 许可证：分发衍生作品时须以相同条款开源，纳入闭源产品前要先评估。`,
      restricted: (l) => `采用 ${l} 许可证：对商业或托管用途设有限制，不属于 OSI 认可的开源许可证。`,
    },
    kindLabels: {
      tool: "可直接使用的工具",
      library: "程序库",
      framework: "框架或平台",
      manifesto_or_license: "立场宣言或许可证",
      awesome_or_curated: "资源清单或教程合集",
      research_or_benchmark: "研究或评测",
      template_or_config: "模板或配置",
    },
    noDescription: "暂无描述，可打开 GitHub 查看详情。",
  },
  en: {
    healthContent: "A documentation, license or research repository: judge it by content and community impact, not commit cadence, tests or CI.",
    whyVelocity: (s, d, p) => `Surging: ${s}★ in ${d} day(s) (~${p}★/day).`,
    whyHackerNews: (t) => `Hacker News is discussing "${t}".`,
    whyIssue: (t) => `Busiest issue: "${t}".`,
    whyDescription: (t) => `Self-description: "${t}"`,
    whyMotivation: (t) => `The README gives the motive: "${t}"`,
    whyUnconfirmed: "The available data does not show a clear trigger.",
    healthDefault: "No recent update date available; maintenance status is unconfirmed.",
    healthArchived: (d) => `Repository is archived (last updated ${d}); best treated as architectural reference only.`,
    healthStale: (days) => `No new commits for roughly ${days} days; verify compatibility before adopting.`,
    healthActive: (d, days) => `Last updated on ${d} (${days} days ago); maintenance looks healthy.`,
    unknownDate: "unknown",
    starsLabel: (n) => `Starred by ${n} tastemaker${n === 1 ? "" : "s"}`,
    starsFallback: (s) => `${s} ★ total`,
    starredEntry: (login, date) => `@${login} (${date})`,
    listSep: ", ",
    activityLabel: "Maintenance status",
    libraryLabel: "Your library overlap",
    libraryComparison: (names, shared) => `Overlaps with ${names} in your library (${shared}); compare the trade-offs directly.`,
    libraryExcerpt: (names) => `Keyword overlap with: ${names}`,
    highlightConsensus: (n, days) => `${n} tracked tastemakers starred it within ${days} day${days === 1 ? "" : "s"}, a concentrated burst of interest.`,
    highlightGem: (s) => `Under a year old at ${s}★, so still early.`,
    highlightStack: (stack) => `Core stack and domain tags: ${stack}.`,
    highlightConsensusSpread: (n) => `${n} tracked tastemakers starred it at different times: steady reputation, not a spike.`,
    highlightSmall: (s) => `${s}★ and few visible adopters; read the issues before relying on it.`,
    highlightPositioning: (k, stack) => `Positioned as a ${k}; stack and topics: ${stack}.`,
    highlightAlternative: (t) => `Pitched as a replacement for ${t}; check feature gaps and migration cost.`,
    highlightClaim: (c) => `The author claims "${c}"; no independent benchmark was checked, so test it on your own workload.`,
    highlightLicense: {
      "network-copyleft": (l) => `Licensed under ${l}: running a modified version as a network service also requires publishing its source.`,
      copyleft: (l) => `Licensed under ${l}: distributed derivatives must stay under the same terms, which matters for closed-source products.`,
      restricted: (l) => `Licensed under ${l}: commercial or hosted use is restricted, and it is not an OSI-approved open-source license.`,
    },
    kindLabels: {
      tool: "ready-to-run tool",
      library: "library",
      framework: "framework or platform",
      manifesto_or_license: "position statement or license",
      awesome_or_curated: "curated list or tutorial collection",
      research_or_benchmark: "research or benchmark project",
      template_or_config: "template or configuration",
    },
    noDescription: "No description provided; open on GitHub for details.",
  },
  ja: {
    healthContent: "ドキュメント・ライセンス・研究型のリポジトリです。コミット頻度やテスト、CI ではなく、内容と影響力で評価します。",
    whyVelocity: (s, d, p) => `急上昇中：${d} 日で ${s} ★（1 日平均約 ${p} ★）。`,
    whyHackerNews: (t) => `HN で「${t}」が話題です。`,
    whyIssue: (t) => `注目の Issue：「${t}」。`,
    whyDescription: (t) => `プロジェクトの説明：「${t}」`,
    whyMotivation: (t) => `README にある動機：「${t}」`,
    whyUnconfirmed: "現時点の情報では、明確なきっかけは確認できません。",
    healthDefault: "最終更新日が不明なため、メンテナンス状況は確認できていません。",
    healthArchived: (d) => `このリポジトリはアーカイブ済みです（最終更新 ${d}）。設計参考としての閲覧を推奨します。`,
    healthStale: (days) => `約 ${days} 日間新しいコミットがありません。導入前に互換性を確認してください。`,
    healthActive: (d, days) => `最終更新は ${d}（約 ${days} 日前）で、メンテナンス状態は良好です。`,
    unknownDate: "不明",
    starsLabel: (n) => `注目開発者 ${n} 人がスター`,
    starsFallback: (s) => `合計 ${s} ★`,
    starredEntry: (login, date) => `@${login}（${date}）`,
    listSep: "、",
    activityLabel: "メンテナンス状況",
    libraryLabel: "保存済みライブラリとの比較",
    libraryComparison: (names, shared) => `保存済みの ${names} とテーマが重なります（${shared}）。トレードオフを直接比較できます。`,
    libraryExcerpt: (names) => `キーワードが一致した保存済み項目：${names}`,
    highlightConsensus: (n, days) => `${days} 日以内に注目開発者 ${n} 人がスターしており、関心が集中しています。`,
    highlightGem: (s) => `公開から 1 年未満で ${s}★。まだ初期段階です。`,
    highlightStack: (stack) => `主な技術・ドメインタグ：${stack}。`,
    highlightConsensusSpread: (n) => `注目開発者 ${n} 人がスターしていますが時期は分散しており、一時的な流行ではなく継続的な評価です。`,
    highlightSmall: (s) => `現在 ${s}★ で採用例は多くありません。導入前に Issue と事例を確認してください。`,
    highlightPositioning: (k, stack) => `位置づけは${k}。技術キーワード：${stack}。`,
    highlightAlternative: (t) => `${t} の代替を掲げています。機能差と移行コストが評価のポイントです。`,
    highlightClaim: (c) => `作者は「${c}」と主張していますが、第三者による検証は未確認です。実際のワークロードで測定してください。`,
    highlightLicense: {
      "network-copyleft": (l) => `${l} ライセンス：改変版をネットワークサービスとして提供する場合も、ソースコードの公開が必要です。`,
      copyleft: (l) => `${l} ライセンス：派生物を配布する際は同じ条件での公開が必要なため、クローズドソース製品への組み込みは要検討です。`,
      restricted: (l) => `${l} ライセンス：商用利用やホスティングに制限があり、OSI 承認のオープンソースライセンスではありません。`,
    },
    kindLabels: {
      tool: "すぐに使えるツール",
      library: "ライブラリ",
      framework: "フレームワーク／プラットフォーム",
      manifesto_or_license: "声明・ライセンス",
      awesome_or_curated: "リソース集・チュートリアル集",
      research_or_benchmark: "研究・ベンチマーク",
      template_or_config: "テンプレート・設定",
    },
    noDescription: "説明がありません。GitHub で詳細を確認してください。",
  },
  ko: {
    healthContent: "문서·라이선스·연구형 저장소입니다. 커밋 빈도나 테스트, CI가 아니라 내용과 영향력으로 평가하세요.",
    whyVelocity: (s, d, p) => `급상승 중: ${d}일 만에 ${s} ★ (하루 평균 약 ${p} ★).`,
    whyHackerNews: (t) => `HN에서 "${t}" 논의가 뜨겁습니다.`,
    whyIssue: (t) => `가장 뜨거운 이슈: "${t}".`,
    whyDescription: (t) => `프로젝트 설명: "${t}"`,
    whyMotivation: (t) => `README에서 밝힌 동기: "${t}"`,
    whyUnconfirmed: "현재 자료로는 뚜렷한 계기를 확인할 수 없습니다.",
    healthDefault: "최근 업데이트 날짜가 없어 유지보수 상태를 확인할 수 없습니다.",
    healthArchived: (d) => `보관(Archived)된 저장소입니다(마지막 업데이트 ${d}). 구조 참고용으로만 보는 것을 권장합니다.`,
    healthStale: (days) => `약 ${days}일간 새 커밋이 없습니다. 도입 전 호환성을 먼저 확인하세요.`,
    healthActive: (d, days) => `마지막 업데이트는 ${d}(약 ${days}일 전)이며 유지보수 상태가 양호합니다.`,
    unknownDate: "알 수 없음",
    starsLabel: (n) => `주목 개발자 ${n}명이 스타`,
    starsFallback: (s) => `현재 총 ${s} ★`,
    starredEntry: (login, date) => `@${login} (${date})`,
    listSep: ", ",
    activityLabel: "유지보수 상태",
    libraryLabel: "보관함 비교",
    libraryComparison: (names, shared) => `보관함의 다음 저장소와 주제가 겹칩니다: ${names} (${shared}). 장단점을 바로 비교해 볼 수 있습니다.`,
    libraryExcerpt: (names) => `키워드가 겹치는 저장소: ${names}`,
    highlightConsensus: (n, days) => `${days}일 안에 주목 개발자 ${n}명이 스타를 눌러 관심이 집중되었습니다.`,
    highlightGem: (s) => `공개된 지 1년이 안 된 ${s}★ 규모의 초기 프로젝트입니다.`,
    highlightStack: (stack) => `핵심 기술 및 분야 태그: ${stack}.`,
    highlightConsensusSpread: (n) => `주목 개발자 ${n}명이 서로 다른 시기에 스타를 눌렀습니다. 단기 유행보다는 꾸준한 평판에 가깝습니다.`,
    highlightSmall: (s) => `현재 ${s}★로 도입 사례가 많지 않습니다. 도입 전에 이슈와 실제 사례를 확인하세요.`,
    highlightPositioning: (k, stack) => `분류: ${k}. 기술 키워드: ${stack}.`,
    highlightAlternative: (t) => `${t} 대체를 내세웁니다. 기능 차이와 이전 비용이 평가의 핵심입니다.`,
    highlightClaim: (c) => `작성자는 "${c}"라고 주장하지만 독립적인 검증은 확인되지 않았습니다. 실제 워크로드로 측정해 보세요.`,
    highlightLicense: {
      "network-copyleft": (l) => `${l} 라이선스: 수정본을 네트워크 서비스로 제공할 때도 소스 코드를 공개해야 합니다.`,
      copyleft: (l) => `${l} 라이선스: 파생물을 배포할 때 같은 조건으로 공개해야 하므로 비공개 제품에 넣기 전에 검토가 필요합니다.`,
      restricted: (l) => `${l} 라이선스: 상업적 이용이나 호스팅에 제한이 있으며 OSI 승인 오픈소스 라이선스가 아닙니다.`,
    },
    kindLabels: {
      tool: "바로 쓸 수 있는 도구",
      library: "라이브러리",
      framework: "프레임워크·플랫폼",
      manifesto_or_license: "입장문·라이선스",
      awesome_or_curated: "자료 모음·튜토리얼",
      research_or_benchmark: "연구·벤치마크",
      template_or_config: "템플릿·설정",
    },
    noDescription: "설명이 없습니다. GitHub에서 자세한 내용을 확인하세요.",
  },
};

export const REFLECTION_COPY: Record<SupportedLocale, ReflectionCopy> = {
  "zh-TW": {
    topicLabel: (topic) => `關注主題：${topic}`,
    skipLabel: (topic) => `近期常略過：${topic}`,
    fallbackLang: "跨語言工具",
    listSep: "、",
    summaryWithTopics: (n, langs, topics) =>
      `根據 ${n} 個收藏與收錄紀錄，你的主軸集中在 ${langs}，特別關注 ${topics} 方向的開源專案。`,
    summaryLangsOnly: (n, langs) =>
      `根據 ${n} 個收藏與收錄紀錄，你的關注重心偏向 ${langs} 相關開發工具。`,
  },
  "zh-CN": {
    topicLabel: (topic) => `关注主题：${topic}`,
    skipLabel: (topic) => `近期常跳过：${topic}`,
    fallbackLang: "跨语言工具",
    listSep: "、",
    summaryWithTopics: (n, langs, topics) =>
      `根据 ${n} 个收藏与收录记录，你的主轴集中在 ${langs}，特别关注 ${topics} 方向的开源项目。`,
    summaryLangsOnly: (n, langs) =>
      `根据 ${n} 个收藏与收录记录，你的关注重心偏向 ${langs} 相关开发工具。`,
  },
  en: {
    topicLabel: (topic) => `Focused topic: ${topic}`,
    skipLabel: (topic) => `Frequently skipped: ${topic}`,
    fallbackLang: "cross-language tools",
    listSep: ", ",
    summaryWithTopics: (n, langs, topics) =>
      `Based on ${n} starred and saved repositories, your focus centers on ${langs}, with strong interest in ${topics}.`,
    summaryLangsOnly: (n, langs) =>
      `Based on ${n} starred and saved repositories, your focus leans toward ${langs} developer tools.`,
  },
  ja: {
    topicLabel: (topic) => `注目トピック: ${topic}`,
    skipLabel: (topic) => `最近スキップが多い: ${topic}`,
    fallbackLang: "マルチ言語ツール",
    listSep: "、",
    summaryWithTopics: (n, langs, topics) =>
      `${n} 件のスターおよび保存履歴から、主軸は ${langs} にあり、特に ${topics} 分野のオープンソースに関心が集まっています。`,
    summaryLangsOnly: (n, langs) =>
      `${n} 件のスターおよび保存履歴から、${langs} 関連の開発ツールを中心に関心が集まっています。`,
  },
  ko: {
    topicLabel: (topic) => `관심 주제: ${topic}`,
    skipLabel: (topic) => `최근 자주 건너뜀: ${topic}`,
    fallbackLang: "다국어 도구",
    listSep: ", ",
    summaryWithTopics: (n, langs, topics) =>
      `스타 및 보관 기록 ${n}건을 바탕으로 볼 때 ${langs} 중심으로 탐색하며, 특히 ${topics} 분야의 오픈소스에 관심이 높습니다.`,
    summaryLangsOnly: (n, langs) =>
      `스타 및 보관 기록 ${n}건을 바탕으로 볼 때 ${langs} 관련 개발 도구에 관심이 집중되어 있습니다.`,
  },
};

export function getRuntimeCopy(input?: string | null): AgentRuntimeCopy {
  return RUNTIME_COPY[resolveAgentLocale(input)];
}

export function getToolCopy(input?: string | null): AgentToolCopy {
  return TOOL_COPY[resolveAgentLocale(input)];
}
