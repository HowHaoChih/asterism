/**
 * Templates for the personal note of a repository: a few prompts to answer and a checklist.
 *
 * A template becomes plain Markdown inside the note, so it needs no storage of its own and goes
 * wherever the note goes: search, exports, backups and gist sync. Pure and deterministic.
 *
 * What the user wrote is never touched. A template is only put in front of the text or after it,
 * and the old text stays in the result letter by letter. The heading marks a template as used, in
 * whatever language it was added, so adding it twice changes nothing. A renamed heading belongs to
 * the user, which leaves room for a second copy.
 */
import { normalizeLocale, SUPPORTED_LOCALES, type SupportedLocale } from "./i18n.ts";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

/** In the order in which they are offered. */
export const NOTE_TEMPLATE_IDS = [
  "starred-reason",
  "trial-plan",
  "production-risk",
  "security-license",
  "first-contribution",
] as const;
export type NoteTemplateId = (typeof NOTE_TEMPLATE_IDS)[number];

export interface NoteTemplatePrompt {
  label: string;
  /** What an answer could be. Shown beside the prompt, never written into the note. */
  hint: string;
}

export interface NoteTemplate {
  id: NoteTemplateId;
  /** The heading in the note. */
  title: string;
  /** When to use it. */
  purpose: string;
  prompts: NoteTemplatePrompt[];
  checklist: string[];
}

export type NoteTemplatePosition = "start" | "end";

export type NoteTemplateStatus =
  | "added"
  /** The note already has the heading of this template. */
  | "already_present"
  /** The note would get longer than `MAX_TEMPLATED_NOTE_LENGTH`. */
  | "too_long"
  | "unknown_template";

export interface NoteTemplateResult {
  status: NoteTemplateStatus;
  /** The new note, or the old one unless the status is `added`. */
  note: string;
  /** Where the first answer goes, as an offset in `note`. Null when nothing was added. */
  caret: number | null;
}

export type NoteTemplateIssue =
  /** Not a template at all, or a part of the wrong type. */
  | "malformed"
  | "unknown_id"
  /** An empty text, or one that would break out of its line. */
  | "invalid_text"
  /** The same prompt or checklist item twice. */
  | "duplicate_text"
  /** Nothing to fill in or to tick. */
  | "empty";

/** How far one template in a note has come. */
export interface NoteTemplateProgress {
  id: NoteTemplateId;
  checked: number;
  total: number;
}

/** Facts about a note without a word of what the user wrote. */
export interface NoteTemplateSummary {
  characters: number;
  /** In the order of `NOTE_TEMPLATE_IDS`. */
  templates: NoteTemplateProgress[];
}

/**
 * The longest note a template may produce. The comparison of two backups reads this much of a note,
 * so a change further down would go unnoticed there.
 */
export const MAX_TEMPLATED_NOTE_LENGTH = 8_000;

/** Keeps a template apart from the text around it. */
export const NOTE_TEMPLATE_SEPARATOR = "---";

/** No heading of a template comes near this; longer lines are not worth comparing. */
const MAX_HEADING_LENGTH = 200;

// ---------------------------------------------------------------------------
// Texts
// ---------------------------------------------------------------------------

interface TemplateText {
  title: string;
  purpose: string;
  /** Label and hint. */
  prompts: ReadonlyArray<readonly [label: string, hint: string]>;
  checklist: readonly string[];
}

interface Copy {
  /** Between a prompt and its answer. */
  colon: string;
  progress: (checked: number, total: number) => string;
  characters: (count: number) => string;
  none: string;
  templates: Record<NoteTemplateId, TemplateText>;
}

const COPY: Record<SupportedLocale, Copy> = {
  "zh-TW": {
    colon: "：",
    progress: (checked, total) => `已完成 ${checked}/${total} 項`,
    characters: (count) => `${count} 個字元`,
    none: "沒有使用範本",
    templates: {
      "starred-reason": {
        title: "為什麼加星",
        purpose: "趁還記得，留下當初感興趣的原因。",
        prompts: [
          ["解決的問題", "它回應了什麼需求或困擾"],
          ["吸引我的地方", "某個功能、設計，或是誰推薦的"],
          ["可能用在哪裡", "一個專案或一項工作"],
          ["和現在用的相比", "目前使用的工具，以及差別"],
        ],
        checklist: ["讀過 README", "和目前使用的工具比較", "決定要試用、留作參考或取消加星"],
      },
      "trial-plan": {
        title: "試用計畫",
        purpose: "先訂好目標與期限，再花時間試用。",
        prompts: [
          ["目標", "想知道的一件事"],
          ["試用環境", "側邊專案、分支或沙箱"],
          ["期限", "例如兩小時，或到星期五為止"],
          ["成功的標準", "看到什麼結果才算可行"],
          ["結果", "試用後再填"],
        ],
        checklist: ["安裝並跑過快速上手", "用在一項真實的工作上", "記下缺少或不清楚的地方", "決定要採用、再等等或放棄"],
      },
      "production-risk": {
        title: "正式環境風險評估",
        purpose: "在重要的系統依賴它之前，先想好會出什麼事。",
        prompts: [
          ["會依賴它的部分", "服務、流程或團隊"],
          ["如果停止維護", "自行維護、改用替代方案或移除"],
          ["如果發生故障", "誰會受影響、多快會發現"],
          ["退場方式", "換掉它需要多少工夫"],
          ["結論", "採用、有條件採用或不採用"],
        ],
        checklist: [
          "查看近期的發布與未解決的議題",
          "確認有多少人在維護",
          "鎖定版本並安排升級方式",
          "以接近實際的負載測試效能",
          "準備好監控與回復步驟",
        ],
      },
      "security-license": {
        title: "安全與授權檢查",
        purpose: "確認能不能用，以及用了要遵守什麼。",
        prompts: [
          ["授權與義務", "例如 MIT，需保留著作權聲明"],
          ["會處理的資料", "個人資料、原始碼，或沒有"],
          ["需要的權限", "檔案、網路或帳號範圍"],
          ["待釐清的問題", "要問維護者或法務的事"],
        ],
        checklist: [
          "讀過 LICENSE 檔案",
          "檢查相依套件的授權",
          "查看安全性政策與過去的公告",
          "掃描相依套件的已知漏洞",
          "檢查網路連線與安裝腳本",
        ],
      },
      "first-contribution": {
        title: "首次貢獻計畫",
        purpose: "把第一個 PR 拆成做得到的步驟。",
        prompts: [
          ["議題或想法", "連結，或一句話描述"],
          ["打算修改的內容", "最小而完整的改動"],
          ["測試方式", "指令，或手動檢查的步驟"],
          ["可以問誰", "維護者、討論區或聊天室"],
        ],
        checklist: [
          "讀過貢獻指南",
          "動手前先在議題留言",
          "在本機建置並跑過測試",
          "讓 PR 保持精簡",
          "回覆審查意見",
        ],
      },
    },
  },
  "zh-CN": {
    colon: "：",
    progress: (checked, total) => `已完成 ${checked}/${total} 项`,
    characters: (count) => `${count} 个字符`,
    none: "没有使用模板",
    templates: {
      "starred-reason": {
        title: "为什么加星",
        purpose: "趁还记得，留下当初感兴趣的原因。",
        prompts: [
          ["解决的问题", "它回应了什么需求或困扰"],
          ["吸引我的地方", "某个功能、设计，或是谁推荐的"],
          ["可能用在哪里", "一个项目或一项工作"],
          ["和现在用的相比", "目前使用的工具，以及差别"],
        ],
        checklist: ["读过 README", "和目前使用的工具比较", "决定要试用、留作参考或取消加星"],
      },
      "trial-plan": {
        title: "试用计划",
        purpose: "先定好目标与期限，再花时间试用。",
        prompts: [
          ["目标", "想知道的一件事"],
          ["试用环境", "个人项目、分支或沙箱"],
          ["期限", "例如两小时，或到星期五为止"],
          ["成功的标准", "看到什么结果才算可行"],
          ["结果", "试用后再填"],
        ],
        checklist: ["安装并跑过快速入门", "用在一项真实的工作上", "记下缺少或不清楚的地方", "决定要采用、再等等或放弃"],
      },
      "production-risk": {
        title: "生产环境风险评估",
        purpose: "在重要的系统依赖它之前，先想好会出什么事。",
        prompts: [
          ["会依赖它的部分", "服务、流程或团队"],
          ["如果停止维护", "自行维护、改用替代方案或移除"],
          ["如果发生故障", "谁会受影响、多快会发现"],
          ["退出方式", "换掉它需要多少工夫"],
          ["结论", "采用、有条件采用或不采用"],
        ],
        checklist: [
          "查看近期的发布与未解决的议题",
          "确认有多少人在维护",
          "锁定版本并安排升级方式",
          "以接近实际的负载测试性能",
          "准备好监控与回滚步骤",
        ],
      },
      "security-license": {
        title: "安全与许可证检查",
        purpose: "确认能不能用，以及用了要遵守什么。",
        prompts: [
          ["许可证与义务", "例如 MIT，需保留版权声明"],
          ["会处理的数据", "个人数据、源代码，或没有"],
          ["需要的权限", "文件、网络或账号范围"],
          ["待确认的问题", "要问维护者或法务的事"],
        ],
        checklist: [
          "读过 LICENSE 文件",
          "检查依赖包的许可证",
          "查看安全策略与过去的公告",
          "扫描依赖包的已知漏洞",
          "检查网络连接与安装脚本",
        ],
      },
      "first-contribution": {
        title: "首次贡献计划",
        purpose: "把第一个 PR 拆成做得到的步骤。",
        prompts: [
          ["议题或想法", "链接，或一句话描述"],
          ["打算修改的内容", "最小而完整的改动"],
          ["测试方式", "命令，或手动检查的步骤"],
          ["可以问谁", "维护者、讨论区或聊天室"],
        ],
        checklist: [
          "读过贡献指南",
          "动手前先在议题留言",
          "在本地构建并跑过测试",
          "让 PR 保持精简",
          "回复评审意见",
        ],
      },
    },
  },
  en: {
    colon: ": ",
    progress: (checked, total) => `${checked} of ${total} done`,
    characters: (count) => (count === 1 ? "1 character" : `${count} characters`),
    none: "no template used",
    templates: {
      "starred-reason": {
        title: "Why I starred this",
        purpose: "Keep the reason while you still remember it.",
        prompts: [
          ["Problem it solves", "the need or frustration it answers"],
          ["What caught my eye", "a feature, the design, or who recommended it"],
          ["Where I could use it", "a project or a task"],
          ["Compared with", "the tool you use today, and the difference"],
        ],
        checklist: [
          "Read the README",
          "Compare it with what I use today",
          "Decide: try it, keep it for reference, or unstar it",
        ],
      },
      "trial-plan": {
        title: "Trial plan",
        purpose: "Set a goal and a limit before you spend time on it.",
        prompts: [
          ["Goal", "the one thing you want to find out"],
          ["Where I will try it", "a side project, a branch or a sandbox"],
          ["Time limit", "two hours, or until Friday"],
          ["It works if", "the result that would convince you"],
          ["Result", "fill this in afterwards"],
        ],
        checklist: [
          "Install it and run the quick start",
          "Use it for one real task",
          "Write down what was missing or unclear",
          "Decide: adopt, wait or drop",
        ],
      },
      "production-risk": {
        title: "Production risk review",
        purpose: "Think through what can go wrong before something important depends on it.",
        prompts: [
          ["What would depend on it", "a service, a workflow or a team"],
          ["If it is no longer maintained", "fork it, replace it or remove it"],
          ["If it fails", "who is affected, and how soon you would notice"],
          ["Way out", "how much work replacing it would be"],
          ["Decision", "yes, yes with conditions, or no"],
        ],
        checklist: [
          "Check recent releases and open issues",
          "See how many people maintain it",
          "Pin the version and plan the upgrades",
          "Test performance under a realistic load",
          "Prepare monitoring and a rollback",
        ],
      },
      "security-license": {
        title: "Security and license review",
        purpose: "Check whether you may use it, and what you must do in return.",
        prompts: [
          ["License and obligations", "MIT, for example: keep the copyright notice"],
          ["Data it handles", "personal data, source code, or none"],
          ["Access it needs", "files, network or account scopes"],
          ["Open questions", "for the maintainers or your legal team"],
        ],
        checklist: [
          "Read the LICENSE file",
          "Check the licenses of its dependencies",
          "Look for a security policy and past advisories",
          "Scan the dependencies for known vulnerabilities",
          "Review network calls and install scripts",
        ],
      },
      "first-contribution": {
        title: "First contribution plan",
        purpose: "Break the first pull request into steps you can finish.",
        prompts: [
          ["Issue or idea", "a link, or one sentence"],
          ["Change I will make", "the smallest one that is complete"],
          ["How I will test it", "a command, or steps to check by hand"],
          ["Who to ask", "a maintainer, the discussions or a chat"],
        ],
        checklist: [
          "Read the contributing guide",
          "Comment on the issue before starting",
          "Build it and run the tests locally",
          "Keep the pull request small",
          "Reply to the review comments",
        ],
      },
    },
  },
  ja: {
    colon: "：",
    progress: (checked, total) => `${total} 項目中 ${checked} 項目が完了`,
    characters: (count) => `${count} 文字`,
    none: "テンプレートの使用なし",
    templates: {
      "starred-reason": {
        title: "スターを付けた理由",
        purpose: "覚えているうちに、興味を持った理由を残します。",
        prompts: [
          ["解決する課題", "どんな必要や不満に応えるものか"],
          ["気になった点", "機能、設計、すすめてくれた人など"],
          ["使えそうな場面", "プロジェクトや作業"],
          ["今のツールとの違い", "現在使っているものと比べて"],
        ],
        checklist: [
          "README を読む",
          "今使っているものと比べる",
          "試す、参考に残す、スターを外すのどれかに決める",
        ],
      },
      "trial-plan": {
        title: "お試し計画",
        purpose: "時間をかける前に、目的と期限を決めます。",
        prompts: [
          ["目的", "確かめたいことを一つ"],
          ["試す場所", "個人プロジェクト、ブランチ、サンドボックスなど"],
          ["期限", "2 時間、または金曜日までなど"],
          ["成功の条件", "どんな結果なら納得できるか"],
          ["結果", "試したあとに記入"],
        ],
        checklist: [
          "インストールしてクイックスタートを動かす",
          "実際の作業で一度使う",
          "足りない点や分かりにくい点を書き留める",
          "採用、保留、見送りのどれかに決める",
        ],
      },
      "production-risk": {
        title: "本番利用のリスク確認",
        purpose: "大事なものが依存する前に、起こりうる問題を考えます。",
        prompts: [
          ["依存するもの", "サービス、業務、チームなど"],
          ["保守が止まったら", "フォーク、置き換え、削除のどれか"],
          ["障害が起きたら", "影響を受ける人と、気づくまでの時間"],
          ["やめる方法", "置き換えにかかる手間"],
          ["結論", "採用、条件付きで採用、不採用"],
        ],
        checklist: [
          "最近のリリースと未解決の Issue を確認する",
          "保守している人数を確認する",
          "バージョンを固定し、更新の進め方を決める",
          "実際に近い負荷で性能を試す",
          "監視とロールバックを用意する",
        ],
      },
      "security-license": {
        title: "セキュリティとライセンスの確認",
        purpose: "使ってよいか、使うときに何を守るかを確かめます。",
        prompts: [
          ["ライセンスと義務", "例：MIT なら著作権表示を残す"],
          ["扱うデータ", "個人データ、ソースコード、なし"],
          ["必要な権限", "ファイル、ネットワーク、アカウントの範囲"],
          ["未解決の疑問", "メンテナーや法務に聞くこと"],
        ],
        checklist: [
          "LICENSE ファイルを読む",
          "依存パッケージのライセンスを確認する",
          "セキュリティポリシーと過去の勧告を確認する",
          "依存パッケージの既知の脆弱性を調べる",
          "通信先とインストールスクリプトを確認する",
        ],
      },
      "first-contribution": {
        title: "はじめてのコントリビューション計画",
        purpose: "最初の PR を、終えられる大きさに分けます。",
        prompts: [
          ["Issue またはアイデア", "リンク、または一文で"],
          ["変更する内容", "それだけで完結する最小の変更"],
          ["テスト方法", "コマンド、または手動で確認する手順"],
          ["質問する相手", "メンテナー、ディスカッション、チャットなど"],
        ],
        checklist: [
          "コントリビューションガイドを読む",
          "始める前に Issue にコメントする",
          "手元でビルドしてテストを実行する",
          "PR を小さく保つ",
          "レビューコメントに返信する",
        ],
      },
    },
  },
  ko: {
    colon: ": ",
    progress: (checked, total) => `${total}개 중 ${checked}개 완료`,
    characters: (count) => `${count}자`,
    none: "사용한 템플릿 없음",
    templates: {
      "starred-reason": {
        title: "스타를 준 이유",
        purpose: "기억이 날 때 관심을 가진 이유를 남겨 두세요.",
        prompts: [
          ["해결하는 문제", "어떤 필요나 불편에 답하는지"],
          ["눈에 띈 점", "기능, 설계, 추천한 사람 등"],
          ["쓸 만한 곳", "프로젝트나 작업"],
          ["지금 쓰는 도구와 비교", "현재 쓰는 도구와 다른 점"],
        ],
        checklist: ["README 읽기", "지금 쓰는 도구와 비교하기", "써 보기, 참고용 보관, 스타 취소 중에서 정하기"],
      },
      "trial-plan": {
        title: "시험 사용 계획",
        purpose: "시간을 쓰기 전에 목표와 기한을 정하세요.",
        prompts: [
          ["목표", "알아보고 싶은 한 가지"],
          ["시험할 곳", "개인 프로젝트, 브랜치, 샌드박스 등"],
          ["기한", "두 시간 또는 금요일까지"],
          ["성공 기준", "어떤 결과면 충분한지"],
          ["결과", "써 본 뒤에 작성"],
        ],
        checklist: [
          "설치하고 빠른 시작 따라 하기",
          "실제 작업에 한 번 써 보기",
          "부족하거나 불분명한 점 적어 두기",
          "도입, 보류, 중단 중에서 정하기",
        ],
      },
      "production-risk": {
        title: "운영 환경 위험 검토",
        purpose: "중요한 시스템이 의존하기 전에 생길 수 있는 문제를 따져 보세요.",
        prompts: [
          ["의존하게 될 대상", "서비스, 업무 흐름, 팀 등"],
          ["유지 관리가 중단되면", "포크, 교체, 제거 중 하나"],
          ["장애가 나면", "누가 영향을 받고 얼마나 빨리 알 수 있는지"],
          ["그만두는 방법", "교체에 드는 수고"],
          ["결론", "도입, 조건부 도입, 도입 안 함"],
        ],
        checklist: [
          "최근 릴리스와 열린 이슈 확인하기",
          "유지 관리하는 사람 수 확인하기",
          "버전을 고정하고 업그레이드 계획 세우기",
          "실제와 비슷한 부하로 성능 시험하기",
          "모니터링과 롤백 준비하기",
        ],
      },
      "security-license": {
        title: "보안 및 라이선스 검토",
        purpose: "사용해도 되는지, 사용하면 무엇을 지켜야 하는지 확인하세요.",
        prompts: [
          ["라이선스와 의무", "예: MIT는 저작권 고지 유지"],
          ["다루는 데이터", "개인 데이터, 소스 코드 또는 없음"],
          ["필요한 권한", "파일, 네트워크, 계정 범위"],
          ["남은 질문", "메인테이너나 법무팀에 물어볼 것"],
        ],
        checklist: [
          "LICENSE 파일 읽기",
          "의존성의 라이선스 확인하기",
          "보안 정책과 지난 권고 확인하기",
          "의존성의 알려진 취약점 검사하기",
          "네트워크 호출과 설치 스크립트 검토하기",
        ],
      },
      "first-contribution": {
        title: "첫 기여 계획",
        purpose: "첫 PR을 끝낼 수 있는 단계로 나누세요.",
        prompts: [
          ["이슈 또는 아이디어", "링크 또는 한 문장"],
          ["바꿀 내용", "그 자체로 완결된 가장 작은 변경"],
          ["테스트 방법", "명령어 또는 직접 확인하는 순서"],
          ["물어볼 곳", "메인테이너, 토론 게시판, 채팅 등"],
        ],
        checklist: [
          "기여 가이드 읽기",
          "시작하기 전에 이슈에 댓글 남기기",
          "로컬에서 빌드하고 테스트 실행하기",
          "PR을 작게 유지하기",
          "리뷰 의견에 답하기",
        ],
      },
    },
  },
};

// ---------------------------------------------------------------------------
// Catalog
// ---------------------------------------------------------------------------

/** Any language the app does not know reads English. */
const copyFor = (locale: string | null | undefined): Copy => COPY[normalizeLocale(locale, "en")];

export function isNoteTemplateId(value: unknown): value is NoteTemplateId {
  return (NOTE_TEMPLATE_IDS as readonly unknown[]).includes(value);
}

/** One template in the given language, or null for an id this version does not know. */
export function getNoteTemplate(id: unknown, locale?: string | null): NoteTemplate | null {
  if (!isNoteTemplateId(id)) return null;
  const { title, purpose, prompts, checklist } = copyFor(locale).templates[id];
  return {
    id,
    title,
    purpose,
    prompts: prompts.map(([label, hint]) => ({ label, hint })),
    checklist: [...checklist],
  };
}

/** Every template, in the order in which they are offered. */
export function listNoteTemplates(locale?: string | null): NoteTemplate[] {
  return NOTE_TEMPLATE_IDS.map((id) => getNoteTemplate(id, locale)!);
}

/** What is wrong with a template, each problem once; an empty list means it can be used. */
export function validateNoteTemplate(value: unknown): NoteTemplateIssue[] {
  if (typeof value !== "object" || value === null) return ["malformed"];
  const { id, title, purpose, prompts, checklist } = value as Record<string, unknown>;
  if (!Array.isArray(prompts) || !Array.isArray(checklist)) return ["malformed"];
  const labels = prompts.map((prompt: Partial<NoteTemplatePrompt> | null) => prompt?.label);
  const hints = prompts.map((prompt: Partial<NoteTemplatePrompt> | null) => prompt?.hint);
  const texts: unknown[] = [title, purpose, ...labels, ...hints, ...checklist];

  const issues: NoteTemplateIssue[] = [];
  if (!isNoteTemplateId(id)) issues.push("unknown_id");
  if (texts.some((text) => typeof text !== "string" || !text.trim() || /[\r\n]/.test(text))) {
    issues.push("invalid_text");
  }
  if ([labels, checklist].some((list) => new Set(list).size < list.length)) {
    issues.push("duplicate_text");
  }
  if (prompts.length + checklist.length === 0) issues.push("empty");
  return issues;
}

// ---------------------------------------------------------------------------
// Adding a template to a note
// ---------------------------------------------------------------------------

/** The Markdown of a template and the offset at which its first answer goes. */
function render(id: NoteTemplateId, locale: string | null | undefined): { text: string; caret: number } {
  const { colon, templates } = copyFor(locale);
  const { title, prompts, checklist } = templates[id];
  const answers = prompts.map(([label]) => `- ${label}${colon}`);
  const head = `## ${title}\n\n`;
  return {
    text: `${head}${answers.join("\n")}\n\n${checklist.map((item) => `- [ ] ${item}`).join("\n")}`,
    caret: head.length + answers[0].length,
  };
}

/** What a template looks like in an empty note; an empty text for an unknown id. */
export function renderNoteTemplate(id: unknown, locale?: string | null): string {
  return isNoteTemplateId(id) ? render(id, locale).text : "";
}

/** The line breaks missing until a blank line follows `text`. */
const gapAfter = (text: string) => (text.endsWith("\n\n") ? "" : text.endsWith("\n") ? "\n" : "\n\n");
const gapBefore = (text: string) => (text.startsWith("\n\n") ? "" : text.startsWith("\n") ? "\n" : "\n\n");

/**
 * Adds a template before or after what the note already says. The old text stays exactly as it is;
 * a note of nothing but blanks counts as empty. Anything that is not a text is an empty note.
 */
export function applyNoteTemplate(
  note: unknown,
  id: unknown,
  options: { locale?: string | null; position?: NoteTemplatePosition } = {},
): NoteTemplateResult {
  const existing = typeof note === "string" ? note : "";
  const refuse = (status: NoteTemplateStatus): NoteTemplateResult => ({
    status,
    note: existing,
    caret: null,
  });
  if (!isNoteTemplateId(id)) return refuse("unknown_template");
  if (sectionsOf(existing).has(id)) return refuse("already_present");

  const block = render(id, options.locale);
  let before = "";
  let after = "";
  if (existing.trim()) {
    if (options.position === "start") {
      after = `\n\n${NOTE_TEMPLATE_SEPARATOR}${gapBefore(existing)}${existing}`;
    } else {
      before = `${existing}${gapAfter(existing)}${NOTE_TEMPLATE_SEPARATOR}\n\n`;
    }
  }
  const next = before + block.text + after;
  if (next.length > MAX_TEMPLATED_NOTE_LENGTH) return refuse("too_long");
  return { status: "added", note: next, caret: before.length + block.caret };
}

// ---------------------------------------------------------------------------
// Reading a note
// ---------------------------------------------------------------------------

const foldTitle = (title: string) => title.normalize("NFKC").trim().toLowerCase();

/** The headings of all languages: a note may have been started in another one. */
const ID_BY_TITLE: ReadonlyMap<string, NoteTemplateId> = /* @__PURE__ */ new Map(
  /* @__PURE__ */ SUPPORTED_LOCALES.flatMap((locale) =>
    NOTE_TEMPLATE_IDS.map((id) => [foldTitle(COPY[locale].templates[id].title), id] as const),
  ),
);

/** The templates in a note. Each one ends at the next heading of its level or at a separator. */
function sectionsOf(note: string): Map<NoteTemplateId, NoteTemplateProgress> {
  const sections = new Map<NoteTemplateId, NoteTemplateProgress>();
  let current: NoteTemplateProgress | undefined;
  for (const line of note.split(/\r\n?|\n/)) {
    const heading = line.length <= MAX_HEADING_LENGTH && /^ {0,3}(#{1,6})[ \t]+(.*)$/.exec(line);
    if (heading) {
      const id = ID_BY_TITLE.get(foldTitle(heading[2]));
      if (id) {
        // The same heading twice counts as one template.
        current = sections.get(id) ?? { id, checked: 0, total: 0 };
        sections.set(id, current);
      } else if (heading[1].length <= 2) current = undefined;
      continue;
    }
    if (line.trim() === NOTE_TEMPLATE_SEPARATOR) current = undefined;
    const box = current && /^[ \t]*[-*+][ \t]+\[([ xX])\](?:[ \t]|$)/.exec(line);
    if (!current || !box) continue;
    current.total += 1;
    if (box[1] !== " ") current.checked += 1;
  }
  return sections;
}

/** Which templates a note uses and how far they are, without anything the user wrote. */
export function summarizeNoteTemplates(note: unknown): NoteTemplateSummary {
  const text = typeof note === "string" ? note : "";
  const sections = sectionsOf(text);
  return {
    characters: text.trim().length,
    templates: NOTE_TEMPLATE_IDS.flatMap((id) => sections.get(id) ?? []),
  };
}

/** For example "2 of 4 done". Empty when the checklist was deleted. */
export function describeNoteTemplateProgress(
  { checked, total }: Pick<NoteTemplateProgress, "checked" | "total">,
  locale?: string | null,
): string {
  return total > 0 ? copyFor(locale).progress(checked, total) : "";
}

/** The summary as one line that is safe to show or share: no answer and no other text of the note. */
export function describeNoteTemplateSummary(summary: NoteTemplateSummary, locale?: string | null): string {
  const copy = copyFor(locale);
  const parts = summary.templates.map((progress) => {
    const done = describeNoteTemplateProgress(progress, locale);
    const { title } = copy.templates[progress.id];
    return done ? `${title}${copy.colon}${done}` : title;
  });
  return [copy.characters(summary.characters), ...(parts.length > 0 ? parts : [copy.none])].join(" · ");
}
