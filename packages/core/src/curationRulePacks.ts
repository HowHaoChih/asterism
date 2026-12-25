/**
 * Built-in curation rule packs and a static linter for curation rules.
 *
 * Writing the first auto-curation rule is the hardest part of using the rule
 * engine, and writing the tenth is where the mistakes start: a rule with no
 * condition matches the whole library, a two-letter keyword matches half of
 * it, and two rules with the same conditions fight each other. This module
 * ships twelve ready-made packs that cover the usual corners of a developer's
 * starred list, plus a linter that reports those mistakes before the rules
 * are applied.
 *
 * Everything here is local and deterministic: no I/O, no network, no
 * randomness. The packs are plain data, the linter only reads the rules it
 * is given, and the rules reuse the condition and action shapes of
 * `curationRules.ts` so they can be handed to `evaluateCurationRulesForRepo`
 * or `previewCurationRulesBatch` without any conversion.
 */
import type { CurationRule, CurationRuleAction, CurationRuleCondition } from "./curationRules.ts";
import { normalizeLocale, type SupportedLocale } from "./i18n.ts";

/* ------------------------------------------------------------------ *
 * Types
 * ------------------------------------------------------------------ */

/** One text per supported locale. */
type LocalizedText = Record<SupportedLocale, string>;

/** A ready-made group of rules the user can install in one step. */
export interface CurationRulePack {
  /** Stable identifier, also the key used to install the pack. */
  id: string;
  /** Human readable domain, in English. */
  category: string;
  /** Localized pack name. */
  name: string;
  /** Localized pack description. */
  description: string;
  /** The rules of the pack; every id is unique across all packs. */
  rules: CurationRule[];
}

export type RuleLintSeverity = "error" | "warning" | "info";

export type RuleLintIssueCode =
  | "empty_conditions"
  | "empty_actions"
  | "duplicate_rule"
  | "broad_keyword"
  | "conflicting_actions"
  | "disabled_rule";

export interface RuleLintIssue {
  /** The rule the issue belongs to. */
  ruleId: string;
  code: RuleLintIssueCode;
  severity: RuleLintSeverity;
  /** Localized, human readable explanation. */
  message: string;
}

/* ------------------------------------------------------------------ *
 * Pack definitions
 * ------------------------------------------------------------------ */

interface RuleDefinition {
  id: string;
  names: LocalizedText;
  enabled?: boolean;
  stopOnMatch?: boolean;
  conditions: CurationRuleCondition;
  actions: CurationRuleAction;
}

interface PackDefinition {
  id: string;
  category: string;
  names: LocalizedText;
  descriptions: LocalizedText;
  rules: RuleDefinition[];
}

const PACK_DEFINITIONS: readonly PackDefinition[] = [
  {
    id: "ai-agents-llm",
    category: "AI Agents & LLM",
    names: {
      en: "AI Agents & LLM",
      "zh-TW": "AI Agent 與 LLM",
      "zh-CN": "AI Agent 与 LLM",
      ja: "AIエージェントとLLM",
      ko: "AI 에이전트와 LLM",
    },
    descriptions: {
      en: "Groups agent frameworks, LLM tooling and prompt infrastructure into one collection.",
      "zh-TW": "將 Agent 框架、LLM 工具與 Prompt 基礎設施歸進同一個分類。",
      "zh-CN": "将 Agent 框架、LLM 工具与 Prompt 基础设施归进同一个分类。",
      ja: "エージェントフレームワークやLLMツール、Prompt基盤をひとつのコレクションにまとめます。",
      ko: "에이전트 프레임워크와 LLM 도구, 프롬프트 인프라를 하나의 컬렉션으로 묶습니다.",
    },
    rules: [
      {
        id: "pack-ai-agents-llm-frameworks",
        names: {
          en: "AI agent frameworks",
          "zh-TW": "AI Agent 框架",
          "zh-CN": "AI Agent 框架",
          ja: "AIエージェントフレームワーク",
          ko: "AI 에이전트 프레임워크",
        },
        conditions: {
          topicsAny: [
            "ai-agent",
            "ai-agents",
            "llm-agent",
            "llm-agents",
            "agent-framework",
            "agentic-ai",
            "autonomous-agents",
            "multi-agent",
            "mcp",
            "model-context-protocol",
            "langchain",
            "llmops",
            "rag",
            "prompt-engineering",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["ai-agents"],
          addCollections: ["AI Agents"],
          priorityDelta: 10,
        },
      },
      {
        id: "pack-ai-agents-llm-tooling",
        names: {
          en: "LLM tooling and model APIs",
          "zh-TW": "LLM 工具與模型 API",
          "zh-CN": "LLM 工具与模型 API",
          ja: "LLMツールとモデルAPI",
          ko: "LLM 도구와 모델 API",
        },
        conditions: {
          languages: ["Python", "TypeScript"],
          topicsAll: ["llm"],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["llm", "llm-tooling"],
          addCollections: ["AI Agents"],
          priorityDelta: 5,
        },
      },
    ],
  },
  {
    id: "rust-systems",
    category: "Rust & Systems",
    names: {
      en: "Rust & Systems",
      "zh-TW": "Rust 與系統程式",
      "zh-CN": "Rust 与系统编程",
      ja: "Rustとシステムプログラミング",
      ko: "Rust와 시스템 프로그래밍",
    },
    descriptions: {
      en: "Collects systems work written in Rust or Zig, from async runtimes to compilers.",
      "zh-TW": "收集以 Rust 或 Zig 撰寫的系統層專案，涵蓋 async runtime 到編譯器。",
      "zh-CN": "收集以 Rust 或 Zig 编写的系统层项目，涵盖 async runtime 到编译器。",
      ja: "Rust や Zig で書かれたシステムレベルのプロジェクトをまとめます。",
      ko: "Rust나 Zig로 쓰인 시스템 수준의 프로젝트를 모읍니다.",
    },
    rules: [
      {
        id: "pack-rust-systems-languages",
        names: {
          en: "Rust and Zig codebases",
          "zh-TW": "Rust 與 Zig 程式碼庫",
          "zh-CN": "Rust 与 Zig 代码库",
          ja: "RustとZigのコードベース",
          ko: "Rust와 Zig 코드베이스",
        },
        conditions: {
          languages: ["Rust", "Zig"],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["systems"],
          addCollections: ["Systems"],
        },
      },
      {
        id: "pack-rust-systems-domains",
        names: {
          en: "Systems and low-level domains",
          "zh-TW": "系統與低階領域",
          "zh-CN": "系统与底层领域",
          ja: "システム・低レベル領域",
          ko: "시스템 및 저수준 영역",
        },
        conditions: {
          topicsAny: [
            "rust",
            "systems-programming",
            "no-std",
            "embedded-systems",
            "game-engine",
            "compiler",
            "parser",
            "kernel",
            "operating-system",
            "async-runtime",
            "concurrency",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["rust"],
          addCollections: ["Systems"],
          priorityDelta: 5,
        },
      },
    ],
  },
  {
    id: "frontend-ui",
    category: "Frontend & UI Craft",
    names: {
      en: "Frontend & UI Craft",
      "zh-TW": "前端與 UI 打磨",
      "zh-CN": "前端与 UI 打磨",
      ja: "フロントエンドとUIクラフト",
      ko: "프런트엔드와 UI 크래프트",
    },
    descriptions: {
      en: "Finds design systems, component libraries and UI kits worth keeping close.",
      "zh-TW": "找出值得留在手邊的設計系統、元件函式庫與 UI 套件。",
      "zh-CN": "找出值得留在手边的设计系统、组件库与 UI 工具包。",
      ja: "手元に残しておきたいデザインシステムやコンポーネントライブラリ、UIキットを見つけます。",
      ko: "손에 두고 싶은 디자인 시스템, 컴포넌트 라이브러리, UI 키트를 찾아냅니다.",
    },
    rules: [
      {
        id: "pack-frontend-ui-topics",
        names: {
          en: "Frontend and UI topics",
          "zh-TW": "前端與 UI 主題",
          "zh-CN": "前端与 UI 主题",
          ja: "フロントエンド・UI トピック",
          ko: "프런트엔드·UI 토픽",
        },
        conditions: {
          topicsAny: [
            "frontend",
            "ui",
            "ui-library",
            "ui-components",
            "design-system",
            "css",
            "tailwindcss",
            "react",
            "vue",
            "svelte",
            "web-components",
            "storybook",
            "accessibility",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["frontend"],
          addCollections: ["Frontend & UI"],
          priorityDelta: 5,
        },
      },
      {
        id: "pack-frontend-ui-craft",
        names: {
          en: "Design systems and UI kits",
          "zh-TW": "設計系統與 UI 套件",
          "zh-CN": "设计系统与 UI 工具包",
          ja: "デザインシステムとUIキット",
          ko: "디자인 시스템과 UI 키트",
        },
        conditions: {
          keywordsAny: [
            "design system",
            "component library",
            "ui kit",
            "css framework",
            "frontend framework",
            "motion library",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["ui-craft"],
          addCollections: ["Frontend & UI"],
          priorityDelta: 5,
        },
      },
    ],
  },
  {
    id: "devops-infra",
    category: "DevOps & Infrastructure",
    names: {
      en: "DevOps & Infrastructure",
      "zh-TW": "DevOps 與基礎設施",
      "zh-CN": "DevOps 与基础设施",
      ja: "DevOpsとインフラ",
      ko: "DevOps와 인프라",
    },
    descriptions: {
      en: "Keeps infrastructure-as-code, delivery pipelines and observability projects together.",
      "zh-TW": "把 Infrastructure as Code、交付管線與可觀測性專案放在一起。",
      "zh-CN": "把 Infrastructure as Code、交付流水线与可观测性项目放在一起。",
      ja: "インフラasコード、配信パイプライン、可観測性のプロジェクトをまとめます。",
      ko: "인프라스트럭처 코드, 배포 파이프라인, 관측성 프로젝트를 함께 둡니다.",
    },
    rules: [
      {
        id: "pack-devops-infra-topics",
        names: {
          en: "Infrastructure and delivery topics",
          "zh-TW": "基礎設施與交付主題",
          "zh-CN": "基础设施与交付主题",
          ja: "インフラ・配信トピック",
          ko: "인프라·배포 토픽",
        },
        conditions: {
          topicsAny: [
            "devops",
            "infrastructure",
            "terraform",
            "docker",
            "ci-cd",
            "ansible",
            "helm",
            "observability",
            "sre",
            "gitops",
            "monitoring",
            "deployment",
            "cloudformation",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["devops"],
          addCollections: ["DevOps"],
          priorityDelta: 5,
        },
      },
      {
        id: "pack-devops-infra-practices",
        names: {
          en: "Infrastructure-as-code practices",
          "zh-TW": "Infrastructure as Code 實務",
          "zh-CN": "Infrastructure as Code 实践",
          ja: "インフラasコードの実践",
          ko: "인프라스트럭처 코드 실무",
        },
        conditions: {
          keywordsAny: [
            "infrastructure as code",
            "continuous deployment",
            "container orchestration",
            "disaster recovery",
            "gitops workflow",
            "release pipeline",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["infra"],
          addCollections: ["DevOps"],
          priorityDelta: 5,
        },
      },
    ],
  },
  {
    id: "local-first-databases",
    category: "Local-First & Databases",
    names: {
      en: "Local-First & Databases",
      "zh-TW": "Local-First 與資料庫",
      "zh-CN": "Local-First 与数据库",
      ja: "Local-Firstとデータベース",
      ko: "Local-First와 데이터베이스",
    },
    descriptions: {
      en: "Collects CRDT sync engines, embedded databases and offline-first storage.",
      "zh-TW": "收集 CRDT 同步引擎、嵌入式資料庫與 offline-first 儲存方案。",
      "zh-CN": "收集 CRDT 同步引擎、嵌入式数据库与 offline-first 存储方案。",
      ja: "CRDTの同期エンジン、組み込みデータベース、オフラインファーストのストレージを集めます。",
      ko: "CRDT 동기화 엔진, 임베디드 데이터베이스, 오프라인 우선 저장소를 모읍니다.",
    },
    rules: [
      {
        id: "pack-local-first-databases-topics",
        names: {
          en: "Local-first and storage topics",
          "zh-TW": "Local-first 與儲存主題",
          "zh-CN": "Local-first 与存储主题",
          ja: "Local-first・ストレージトピック",
          ko: "Local-first·스토리지 토픽",
        },
        conditions: {
          topicsAny: [
            "local-first",
            "localfirst",
            "crdt",
            "offline-first",
            "embedded-database",
            "sqlite",
            "duckdb",
            "indexeddb",
            "sync-engine",
            "database-engine",
            "event-sourcing",
            "replication",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["local-first"],
          addCollections: ["Local-First & Databases"],
          priorityDelta: 5,
        },
      },
      {
        id: "pack-local-first-databases-sync",
        names: {
          en: "CRDT and sync engines",
          "zh-TW": "CRDT 與同步引擎",
          "zh-CN": "CRDT 与同步引擎",
          ja: "CRDTと同期エンジン",
          ko: "CRDT와 동기화 엔진",
        },
        conditions: {
          keywordsAny: [
            "local-first",
            "crdt",
            "offline-first",
            "conflict-free replicated",
            "embedded database",
            "replicated data type",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["sync"],
          addCollections: ["Local-First & Databases"],
        },
      },
    ],
  },
  {
    id: "security-auditing",
    category: "Security & Auditing",
    names: {
      en: "Security & Auditing",
      "zh-TW": "資安與稽核",
      "zh-CN": "安全与审计",
      ja: "セキュリティと監査",
      ko: "보안과 감사",
    },
    descriptions: {
      en: "Finds vulnerability research, fuzzing harnesses, SBOM tooling and audits.",
      "zh-TW": "找出漏洞研究、fuzzing 測試工具、SBOM 工具與稽核專案。",
      "zh-CN": "找出漏洞研究、fuzzing 测试工具、SBOM 工具与审计项目。",
      ja: "脆弱性調査、ファジングハーネス、SBOMツール、監査のプロジェクトを見つけます。",
      ko: "취약점 연구, 퍼징 하네스, SBOM 도구, 감사 프로젝트를 찾아냅니다.",
    },
    rules: [
      {
        id: "pack-security-auditing-topics",
        names: {
          en: "Security research topics",
          "zh-TW": "資安研究主題",
          "zh-CN": "安全研究主题",
          ja: "セキュリティ研究トピック",
          ko: "보안 연구 토픽",
        },
        conditions: {
          topicsAny: [
            "security",
            "vulnerability",
            "vulnerabilities",
            "pentesting",
            "fuzzing",
            "sbom",
            "supply-chain",
            "malware-analysis",
            "cve",
            "threat-modeling",
            "sast",
            "security-tools",
            "cryptography",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["security"],
          addCollections: ["Security & Auditing"],
          priorityDelta: 5,
        },
      },
      {
        id: "pack-security-auditing-practice",
        names: {
          en: "Audits and scanners",
          "zh-TW": "稽核與掃描工具",
          "zh-CN": "审计与扫描工具",
          ja: "監査とスキャナ",
          ko: "감사와 스캐너",
        },
        conditions: {
          keywordsAny: [
            "security audit",
            "vulnerability scanner",
            "threat model",
            "supply chain security",
            "secure coding",
            "security posture",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["audit"],
          addCollections: ["Security & Auditing"],
          priorityDelta: 5,
        },
      },
    ],
  },
  {
    id: "python-data-ml",
    category: "Python Data & ML",
    names: {
      en: "Python Data & ML",
      "zh-TW": "Python 資料與機器學習",
      "zh-CN": "Python 数据与机器学习",
      ja: "Pythonデータと機械学習",
      ko: "Python 데이터와 머신러닝",
    },
    descriptions: {
      en: "Groups Python model training, data pipelines and analysis notebooks.",
      "zh-TW": "把 Python 模型訓練、資料管線與分析 Notebook 歸成一類。",
      "zh-CN": "把 Python 模型训练、数据管线与分析 Notebook 归成一类。",
      ja: "Pythonのモデル学習、データパイプライン、分析Notebookをまとめます。",
      ko: "Python 모델 학습, 데이터 파이프라인, 분석 노트북을 묶습니다.",
    },
    rules: [
      {
        id: "pack-python-data-ml-models",
        names: {
          en: "Python machine learning projects",
          "zh-TW": "Python 機器學習專案",
          "zh-CN": "Python 机器学习项目",
          ja: "Python機械学習プロジェクト",
          ko: "Python 머신러닝 프로젝트",
        },
        conditions: {
          languages: ["Python"],
          topicsAny: [
            "machine-learning",
            "deep-learning",
            "pytorch",
            "tensorflow",
            "scikit-learn",
            "transformers",
            "computer-vision",
            "nlp",
            "data-science",
            "data-engineering",
            "etl",
            "data-pipeline",
            "jupyter",
            "pandas",
            "mlops",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["python-ml"],
          addCollections: ["Python Data & ML"],
          priorityDelta: 5,
        },
      },
      {
        id: "pack-python-data-ml-notebooks",
        names: {
          en: "Notebooks and analysis workflows",
          "zh-TW": "Notebook 與分析流程",
          "zh-CN": "Notebook 与分析流程",
          ja: "Notebookと分析ワークフロー",
          ko: "노트북과 분석 워크플로",
        },
        conditions: {
          languages: ["Python", "Jupyter Notebook"],
          topicsAny: [
            "notebook",
            "jupyter",
            "data-analysis",
            "data-visualization",
            "plotting",
            "pandas",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["python-data"],
          addCollections: ["Python Data & ML"],
        },
      },
    ],
  },
  {
    id: "go-cloud-native",
    category: "Go Cloud Native",
    names: {
      en: "Go Cloud Native",
      "zh-TW": "Go 雲原生",
      "zh-CN": "Go 云原生",
      ja: "Go クラウドネイティブ",
      ko: "Go 클라우드 네이티브",
    },
    descriptions: {
      en: "Collects Go controllers, operators, gRPC services and cloud-native tooling.",
      "zh-TW": "收集 Go 語言的 controller、operator、gRPC 服務與雲原生工具。",
      "zh-CN": "收集 Go 语言的 controller、operator、gRPC 服务与云原生工具。",
      ja: "Goのコントローラー、オペレーター、gRPCサービス、クラウドネイティブツールを集めます。",
      ko: "Go 컨트롤러, 오퍼레이터, gRPC 서비스, 클라우드 네이티브 도구를 모읍니다.",
    },
    rules: [
      {
        id: "pack-go-cloud-native-platform",
        names: {
          en: "Go cloud-native projects",
          "zh-TW": "Go 雲原生專案",
          "zh-CN": "Go 云原生项目",
          ja: "Go クラウドネイティブプロジェクト",
          ko: "Go 클라우드 네이티브 프로젝트",
        },
        conditions: {
          languages: ["Go"],
          topicsAny: [
            "kubernetes",
            "cloud-native",
            "microservice",
            "microservices",
            "grpc",
            "service-mesh",
            "distributed-systems",
            "serverless",
            "operator",
            "controller",
            "k8s",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["go-cloud"],
          addCollections: ["Go Cloud Native"],
          priorityDelta: 5,
        },
      },
      {
        id: "pack-go-cloud-native-runtime",
        names: {
          en: "Go operators and services",
          "zh-TW": "Go operator 與微服務",
          "zh-CN": "Go operator 与微服务",
          ja: "Go オペレーターとサービス",
          ko: "Go 오퍼레이터와 서비스",
        },
        conditions: {
          languages: ["Go"],
          keywordsAny: [
            "kubernetes controller",
            "grpc server",
            "service mesh",
            "cloud native",
            "container runtime",
            "operator sdk",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["go-infra"],
          addCollections: ["Go Cloud Native"],
        },
      },
    ],
  },
  {
    id: "cli-terminal",
    category: "CLI & Terminal Craft",
    names: {
      en: "CLI & Terminal Craft",
      "zh-TW": "CLI 與終端機工藝",
      "zh-CN": "CLI 与终端工艺",
      ja: "CLIとターミナルのクラフト",
      ko: "CLI와 터미널 크래프트",
    },
    descriptions: {
      en: "Finds command-line tools, TUI frameworks and shell utilities worth keeping.",
      "zh-TW": "找出值得收藏的命令列工具、TUI 框架與 shell 工具。",
      "zh-CN": "找出值得收藏的命令行工具、TUI 框架与 shell 工具。",
      ja: "命令行ツールやTUIフレームワーク、シェルユーティリティを見つけます。",
      ko: "명령줄 도구, TUI 프레임워크, 셸 유틸리티를 찾아냅니다.",
    },
    rules: [
      {
        id: "pack-cli-terminal-topics",
        names: {
          en: "CLI and terminal topics",
          "zh-TW": "CLI 與終端機主題",
          "zh-CN": "CLI 与终端主题",
          ja: "CLI・ターミナルトピック",
          ko: "CLI·터미널 토픽",
        },
        conditions: {
          topicsAny: [
            "cli",
            "tui",
            "terminal",
            "command-line",
            "shell",
            "terminal-ui",
            "tui-framework",
            "bubbletea",
            "prompt-toolkit",
            "shell-scripting",
            "dotfiles",
            "repl",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["cli"],
          addCollections: ["CLI & Terminal"],
          priorityDelta: 5,
        },
      },
      {
        id: "pack-cli-terminal-craft",
        names: {
          en: "Interactive command-line tools",
          "zh-TW": "互動式命令列工具",
          "zh-CN": "交互式命令行工具",
          ja: "対話型コマンドラインツール",
          ko: "대화형 명령줄 도구",
        },
        conditions: {
          keywordsAny: [
            "command-line tool",
            "terminal ui",
            "shell prompt",
            "keyboard-driven",
            "interactive prompt",
            "cli framework",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["terminal"],
          addCollections: ["CLI & Terminal"],
          priorityDelta: 5,
        },
      },
    ],
  },
  {
    id: "mobile-cross-platform",
    category: "Mobile & Cross-Platform",
    names: {
      en: "Mobile & Cross-Platform",
      "zh-TW": "行動開發與跨平台",
      "zh-CN": "移动开发与跨平台",
      ja: "モバイルとクロスプラットフォーム",
      ko: "모바일과 크로스 플랫폼",
    },
    descriptions: {
      en: "Groups Android, iOS, Flutter and React Native projects by their platform topics.",
      "zh-TW": "依平台主題整理 Android、iOS、Flutter 與 React Native 專案。",
      "zh-CN": "按平台主题整理 Android、iOS、Flutter 与 React Native 项目。",
      ja: "プラットフォームのトピックでAndroid、iOS、Flutter、React Nativeをまとめます。",
      ko: "플랫폼 토픽으로 Android, iOS, Flutter, React Native를 묶습니다.",
    },
    rules: [
      {
        id: "pack-mobile-cross-platform-topics",
        names: {
          en: "Mobile platform topics",
          "zh-TW": "行動平台主題",
          "zh-CN": "移动平台主题",
          ja: "モバイル平台的トピック",
          ko: "모바일 플랫폼 토픽",
        },
        conditions: {
          topicsAny: [
            "android",
            "ios",
            "flutter",
            "react-native",
            "swift",
            "kotlin",
            "mobile",
            "cross-platform",
            "expo",
            "jetpack-compose",
            "xamarin",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["mobile"],
          addCollections: ["Mobile & Cross-Platform"],
          priorityDelta: 5,
        },
      },
      {
        id: "pack-mobile-cross-platform-apps",
        names: {
          en: "Mobile app codebases",
          "zh-TW": "行動應用程式碼庫",
          "zh-CN": "移动应用代码库",
          ja: "モバイルアプリのコードベース",
          ko: "모바일 앱 코드베이스",
        },
        conditions: {
          languages: ["Swift", "Kotlin", "Dart", "Objective-C", "Java"],
          topicsAny: [
            "mobile",
            "android",
            "ios",
            "flutter",
            "cross-platform",
            "jetpack-compose",
            "expo",
          ],
          excludeCuratedLists: true,
        },
        actions: {
          addTags: ["mobile-app"],
          addCollections: ["Mobile & Cross-Platform"],
          priorityDelta: 5,
        },
      },
    ],
  },
  {
    id: "learning-awesome-lists",
    category: "Learning & Awesome Lists",
    names: {
      en: "Learning & Awesome Lists",
      "zh-TW": "學習資源與 Awesome 清單",
      "zh-CN": "学习资源与 Awesome 清单",
      ja: "学習リソースとAwesomeリスト",
      ko: "학습 자료와 Awesome 리스트",
    },
    descriptions: {
      en: "Keeps tutorials, handbooks and curated lists together, curated lists included.",
      "zh-TW": "把教學、手冊與策展清單放在一起，策展清單本身也包含在內。",
      "zh-CN": "把教程、手册与策展清单放在一起，策展清单本身也包含在内。",
      ja: "チュートリアルやハンドブック、キュレーションリストをまとめます（リスト自体も含みます）。",
      ko: "튜토리얼, 핸드북, 큐레이션 리스트를 함께 묶습니다(리스트 자체도 포함).",
    },
    rules: [
      {
        id: "pack-learning-awesome-lists-topics",
        names: {
          en: "Learning resource topics",
          "zh-TW": "學習資源主題",
          "zh-CN": "学习资源主题",
          ja: "学習リソースのトピック",
          ko: "학습 자료 토픽",
        },
        conditions: {
          topicsAny: [
            "awesome",
            "awesome-list",
            "awesome-lists",
            "tutorial",
            "tutorials",
            "course",
            "courses",
            "learning",
            "education",
            "cheatsheet",
            "handbook",
            "roadmap",
            "documentation",
            "books",
            "guide",
          ],
        },
        actions: {
          addTags: ["learning"],
          addCollections: ["Learning & Awesome Lists"],
          priorityDelta: 5,
        },
      },
      {
        id: "pack-learning-awesome-lists-curated",
        names: {
          en: "Curated lists and study notes",
          "zh-TW": "策展清單與讀書筆記",
          "zh-CN": "策展清单与读书笔记",
          ja: "キュレーションリストと学習ノート",
          ko: "큐레이션 리스트와 학습 노트",
        },
        conditions: {
          keywordsAny: [
            "awesome list",
            "curated list",
            "getting started guide",
            "learning path",
            "cheat sheet",
            "study notes",
          ],
        },
        actions: {
          addTags: ["awesome-list"],
          addCollections: ["Learning & Awesome Lists"],
        },
      },
    ],
  },
  {
    id: "stale-archived-hygiene",
    category: "Stale & Archived Hygiene",
    names: {
      en: "Stale & Archived Hygiene",
      "zh-TW": "停更與封存清理",
      "zh-CN": "停更与归档清理",
      ja: "停止とアーカイブの整理",
      ko: "중단과 보관 정리",
    },
    descriptions: {
      en: "Flags archived repositories and projects that have not been touched for years.",
      "zh-TW": "標記已封存的儲存庫，以及多年沒有更新的專案。",
      "zh-CN": "标记已归档的仓库，以及多年没有更新的项目。",
      ja: "アーカイブ済みのリポジトリと2年間更新のないプロジェクトをマークします。",
      ko: "보관된 저장소와 2년간 손대지 않은 프로젝트를 표시합니다.",
    },
    rules: [
      {
        id: "pack-stale-archived-hygiene-archived",
        names: {
          en: "Archived repositories",
          "zh-TW": "已封存的儲存庫",
          "zh-CN": "已归档的仓库",
          ja: "アーカイブ済みリポジトリ",
          ko: "보관된 저장소",
        },
        conditions: { archived: true },
        actions: {
          addTags: ["archived"],
          addCollections: ["Hygiene"],
          priorityDelta: -30,
          flagCleanup: true,
        },
      },
      {
        id: "pack-stale-archived-hygiene-dormant",
        names: {
          en: "Dormant for two years",
          "zh-TW": "閒置超過兩年",
          "zh-CN": "闲置超过两年",
          ja: "2年以上更新なし",
          ko: "2년 이상 방치됨",
        },
        conditions: { archived: false, minDaysSincePush: 730 },
        actions: {
          addTags: ["dormant"],
          addCollections: ["Hygiene"],
          priorityDelta: -15,
          flagCleanup: true,
        },
      },
    ],
  },
];

/** Ids of the built-in packs, in the order the packs are returned. */
export const BUILTIN_CURATION_RULE_PACK_IDS: readonly string[] = PACK_DEFINITIONS.map(
  (pack) => pack.id,
);

/* ------------------------------------------------------------------ *
 * Building the packs
 * ------------------------------------------------------------------ */

/** Unknown locales fall back to English, like the rest of the localization. */
function resolveLocale(locale?: string | null): SupportedLocale {
  return normalizeLocale(locale, "en");
}

function cloneConditions(conditions: CurationRuleCondition): CurationRuleCondition {
  const out: CurationRuleCondition = {};
  if (conditions.languages) out.languages = [...conditions.languages];
  if (conditions.topicsAny) out.topicsAny = [...conditions.topicsAny];
  if (conditions.topicsAll) out.topicsAll = [...conditions.topicsAll];
  if (conditions.keywordsAny) out.keywordsAny = [...conditions.keywordsAny];
  if (conditions.licenses) out.licenses = [...conditions.licenses];
  if (conditions.minStars !== undefined) out.minStars = conditions.minStars;
  if (conditions.maxStars !== undefined) out.maxStars = conditions.maxStars;
  if (conditions.minCurators !== undefined) out.minCurators = conditions.minCurators;
  if (conditions.maxDaysSincePush !== undefined) out.maxDaysSincePush = conditions.maxDaysSincePush;
  if (conditions.minDaysSincePush !== undefined) out.minDaysSincePush = conditions.minDaysSincePush;
  if (conditions.archived !== undefined) out.archived = conditions.archived;
  if (conditions.excludeCuratedLists !== undefined) {
    out.excludeCuratedLists = conditions.excludeCuratedLists;
  }
  if (conditions.negate !== undefined) out.negate = conditions.negate;
  return out;
}

function cloneActions(actions: CurationRuleAction): CurationRuleAction {
  const out: CurationRuleAction = {};
  if (actions.addTags) out.addTags = [...actions.addTags];
  if (actions.addCollections) out.addCollections = [...actions.addCollections];
  if (actions.priorityDelta !== undefined) out.priorityDelta = actions.priorityDelta;
  if (actions.flagCleanup !== undefined) out.flagCleanup = actions.flagCleanup;
  return out;
}

function materializeRule(definition: RuleDefinition, locale: SupportedLocale): CurationRule {
  return {
    id: definition.id,
    name: definition.names[locale] ?? definition.names.en,
    enabled: definition.enabled !== false,
    ...(definition.stopOnMatch === true && { stopOnMatch: true }),
    conditions: cloneConditions(definition.conditions),
    actions: cloneActions(definition.actions),
  };
}

/**
 * The twelve built-in packs. Every call returns fresh objects, so a caller
 * that edits a rule cannot change what the next caller receives.
 */
export function getBuiltinCurationRulePacks(locale?: string): CurationRulePack[] {
  const resolved = resolveLocale(locale);
  return PACK_DEFINITIONS.map((pack) => ({
    id: pack.id,
    category: pack.category,
    name: pack.names[resolved] ?? pack.names.en,
    description: pack.descriptions[resolved] ?? pack.descriptions.en,
    rules: pack.rules.map((rule) => materializeRule(rule, resolved)),
  }));
}

/**
 * Adds the rules of a pack to the user's own rules.
 *
 * The installation is idempotent: a rule whose id is already present is
 * skipped instead of overwritten, so edits the user made to an installed rule
 * survive a second installation. The user's rules keep their order and their
 * content; new rules are appended.
 */
export function mergeRulePackIntoRules(
  existingRules: readonly CurationRule[],
  packId: string,
  locale?: string,
): { nextRules: CurationRule[]; addedCount: number; skippedDuplicateCount: number } {
  const existing = Array.isArray(existingRules) ? existingRules : [];
  const pack = PACK_DEFINITIONS.find((candidate) => candidate.id === packId);
  if (!pack) {
    return { nextRules: [...existing], addedCount: 0, skippedDuplicateCount: 0 };
  }

  const resolved = resolveLocale(locale);
  const known = new Set<string>();
  for (const rule of existing) {
    if (rule && typeof rule.id === "string") known.add(rule.id);
  }

  const nextRules: CurationRule[] = [...existing];
  let addedCount = 0;
  let skippedDuplicateCount = 0;
  for (const definition of pack.rules) {
    if (known.has(definition.id)) {
      skippedDuplicateCount++;
      continue;
    }
    known.add(definition.id);
    nextRules.push(materializeRule(definition, resolved));
    addedCount++;
  }
  return { nextRules, addedCount, skippedDuplicateCount };
}

/* ------------------------------------------------------------------ *
 * Linting
 * ------------------------------------------------------------------ */

/** Keywords that match so much that the rule says almost nothing. */
const GENERIC_KEYWORDS: ReadonlySet<string> = new Set([
  "a",
  "an",
  "and",
  "api",
  "app",
  "apps",
  "application",
  "awesome",
  "best",
  "boilerplate",
  "code",
  "codebase",
  "curated",
  "data",
  "demo",
  "example",
  "examples",
  "free",
  "framework",
  "frameworks",
  "from",
  "guide",
  "helper",
  "helpers",
  "lib",
  "library",
  "list",
  "lists",
  "manager",
  "misc",
  "new",
  "notes",
  "old",
  "or",
  "other",
  "path",
  "project",
  "projects",
  "sample",
  "server",
  "service",
  "services",
  "starter",
  "stuff",
  "template",
  "test",
  "tests",
  "the",
  "this",
  "that",
  "tool",
  "tools",
  "toolkit",
  "top",
  "util",
  "utility",
  "utils",
  "with",
]);

/** Condition keys that actually narrow the match. */
const FILTER_CONDITION_KEYS = [
  "languages",
  "minStars",
  "maxStars",
  "topicsAny",
  "topicsAll",
  "keywordsAny",
  "licenses",
  "minCurators",
  "maxDaysSincePush",
  "minDaysSincePush",
  "archived",
] as const;

const LIST_CONDITION_KEYS = [
  "languages",
  "topicsAny",
  "topicsAll",
  "keywordsAny",
  "licenses",
] as const;

const NUMBER_CONDITION_KEYS = [
  "minStars",
  "maxStars",
  "minCurators",
  "maxDaysSincePush",
  "minDaysSincePush",
] as const;

const BOOLEAN_CONDITION_KEYS = ["archived", "excludeCuratedLists", "negate"] as const;

type ConflictKind = "boost_demote" | "cleanup_mismatch" | "shadowed";

const MESSAGES: Record<SupportedLocale, Record<RuleLintIssueCode, string>> = {
  en: {
    empty_conditions:
      'Rule "{rule}" has no filter condition and would match every repository.',
    empty_actions: 'Rule "{rule}" has no action, so it never changes anything.',
    duplicate_rule: 'Rule id "{rule}" is used more than once; only the first one is kept.',
    broad_keyword:
      'Keyword "{keyword}" in rule "{rule}" is too generic and may match unrelated repositories.',
    conflicting_actions: 'Rule "{rule}" conflicts with rule "{other}": {detail}.',
    disabled_rule: 'Rule "{rule}" is disabled and will not run.',
  },
  "zh-TW": {
    empty_conditions: '規則「{rule}」沒有任何篩選條件，會命中整個收藏庫。',
    empty_actions: '規則「{rule}」沒有任何動作，不會改變任何結果。',
    duplicate_rule: '規則 id「{rule}」重複出現，只有第一條會被保留。',
    broad_keyword: '規則「{rule}」的關鍵字「{keyword}」太籠統，可能誤中無關專案。',
    conflicting_actions: '規則「{rule}」與規則「{other}」互相衝突：{detail}。',
    disabled_rule: '規則「{rule}」目前停用，不會執行。',
  },
  "zh-CN": {
    empty_conditions: '规则「{rule}」没有任何筛选条件，会命中整个收藏库。',
    empty_actions: '规则「{rule}」没有任何动作，不会改变任何结果。',
    duplicate_rule: '规则 id「{rule}」重复出现，只有第一条会被保留。',
    broad_keyword: '规则「{rule}」的关键字「{keyword}」太笼统，可能误中无关项目。',
    conflicting_actions: '规则「{rule}」与规则「{other}」互相冲突：{detail}。',
    disabled_rule: '规则「{rule}」目前停用，不会执行。',
  },
  ja: {
    empty_conditions:
      'ルール「{rule}」に絞り込み条件がないため、すべてのリポジトリに一致します。',
    empty_actions: 'ルール「{rule}」にアクションがないため、何も変化しません。',
    duplicate_rule: 'ルール id「{rule}」が重複しています。最初の1件だけが使われます。',
    broad_keyword:
      'ルール「{rule}」のキーワード「{keyword}」が広すぎ、無関係なリポジトリにも一致します。',
    conflicting_actions: 'ルール「{rule}」はルール「{other}」と衝突しています：{detail}。',
    disabled_rule: 'ルール「{rule}」は無効化されているため実行されません。',
  },
  ko: {
    empty_conditions:
      '규칙 "{rule}"에 필터 조건이 없어 모든 저장소에 일치합니다.',
    empty_actions: '규칙 "{rule}"에 동작이 없어 아무것도 바꾸지 않습니다.',
    duplicate_rule: '규칙 id "{rule}"이(가) 중복되어 첫 번째만 사용됩니다.',
    broad_keyword:
      '규칙 "{rule}"의 키워드 "{keyword}"가 너무 넓어 관련 없는 저장소까지 걸립니다.',
    conflicting_actions: '규칙 "{rule}"이(가) 규칙 "{other}"과(와) 충돌합니다: {detail}.',
    disabled_rule: '규칙 "{rule}"은(는) 비활성화되어 실행되지 않습니다.',
  },
};

const CONFLICT_DETAILS: Record<SupportedLocale, Record<ConflictKind, string>> = {
  en: {
    boost_demote: "one boosts and the other demotes the same repositories",
    cleanup_mismatch: "one flags cleanup and the other does not",
    shadowed: "the earlier rule stops the match, so this rule never runs",
  },
  "zh-TW": {
    boost_demote: "一條提高優先度、另一條降低優先度",
    cleanup_mismatch: "一條標記待清理、另一條沒有",
    shadowed: "前面的規則會中止比對，這條規則永遠不會執行",
  },
  "zh-CN": {
    boost_demote: "一条提高优先级、另一条降低优先级",
    cleanup_mismatch: "一条标记待清理、另一条没有",
    shadowed: "前面的规则会中止匹配，这条规则永远不会执行",
  },
  ja: {
    boost_demote: "一方は優先度を上げ、もう一方は下げています",
    cleanup_mismatch: "片方だけが整理候補として扱っています",
    shadowed: "前のルールが一致を止めるため、このルールは実行されません",
  },
  ko: {
    boost_demote: "한 규칙은 우선순위를 높이고 다른 규칙은 낮춥니다",
    cleanup_mismatch: "한 규칙만 정리 대상으로 표시합니다",
    shadowed: "앞선 규칙이 매칭을 멈추므로 이 규칙은 실행되지 않습니다",
  },
};

function format(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.hasOwn(values, key) ? values[key]! : match,
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readConditions(rule: unknown): Record<string, unknown> {
  if (!isRecord(rule)) return {};
  const conditions = rule.conditions;
  return isRecord(conditions) ? conditions : {};
}

function readActions(rule: unknown): Record<string, unknown> {
  if (!isRecord(rule)) return {};
  const actions = rule.actions;
  return isRecord(actions) ? actions : {};
}

function hasFilterCondition(conditions: Record<string, unknown>): boolean {
  for (const key of FILTER_CONDITION_KEYS) {
    const value = conditions[key];
    if (Array.isArray(value)) {
      if (value.length > 0) return true;
      continue;
    }
    if (typeof value === "number" && Number.isFinite(value)) return true;
    if (typeof value === "boolean") return true;
  }
  return false;
}

function hasAnyAction(actions: Record<string, unknown>): boolean {
  const tags = actions.addTags;
  const collections = actions.addCollections;
  if (Array.isArray(tags) && tags.length > 0) return true;
  if (Array.isArray(collections) && collections.length > 0) return true;
  const delta = actions.priorityDelta;
  if (typeof delta === "number" && Number.isFinite(delta) && delta !== 0) return true;
  if (actions.flagCleanup === true) return true;
  return false;
}

/** Order independent description of the conditions; equal signatures match the same repositories. */
function conditionSignature(conditions: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const key of LIST_CONDITION_KEYS) {
    const value = conditions[key];
    if (!Array.isArray(value) || value.length === 0) continue;
    const items = value
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0)
      .sort();
    if (items.length > 0) parts.push(`${key}=${items.join("|")}`);
  }
  for (const key of NUMBER_CONDITION_KEYS) {
    const value = conditions[key];
    if (typeof value === "number" && Number.isFinite(value)) parts.push(`${key}=${value}`);
  }
  for (const key of BOOLEAN_CONDITION_KEYS) {
    const value = conditions[key];
    if (typeof value === "boolean") parts.push(`${key}=${value}`);
  }
  return parts.sort().join(";");
}

function actionSignature(actions: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const key of ["addTags", "addCollections"] as const) {
    const value = actions[key];
    if (!Array.isArray(value) || value.length === 0) continue;
    const items = value
      .filter((entry): entry is string => typeof entry === "string")
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0)
      .sort();
    if (items.length > 0) parts.push(`${key}=${items.join("|")}`);
  }
  const delta = actions.priorityDelta;
  if (typeof delta === "number" && Number.isFinite(delta) && delta !== 0) {
    parts.push(`priorityDelta=${delta}`);
  }
  if (actions.flagCleanup === true) parts.push("flagCleanup=true");
  return parts.sort().join(";");
}

function readRuleId(rule: unknown, index: number): string {
  if (isRecord(rule) && typeof rule.id === "string" && rule.id.length > 0) return rule.id;
  return `rule-${index}`;
}

function readKeywords(conditions: Record<string, unknown>): string[] {
  const value = conditions.keywordsAny;
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string");
}

/**
 * Reports the mistakes that make a rule set misbehave: rules that match
 * everything, rules that do nothing, duplicated rules, keywords so generic
 * they hit the whole library, and rules that fight each other.
 */
export function lintCurationRules(rules: readonly CurationRule[], locale?: string): RuleLintIssue[] {
  const resolved = resolveLocale(locale);
  const messages = MESSAGES[resolved];
  const details = CONFLICT_DETAILS[resolved];
  const issues: RuleLintIssue[] = [];
  const list = Array.isArray(rules) ? (rules as readonly unknown[]) : [];

  const seenIds = new Set<string>();
  const seenFingerprints = new Map<string, string>();
  const bySignature = new Map<
    string,
    { id: string; stopOnMatch: boolean; delta: number | undefined; cleanup: boolean }[]
  >();

  list.forEach((rule, index) => {
    const ruleId = readRuleId(rule, index);
    const conditions = readConditions(rule);
    const actions = readActions(rule);

    if (!hasFilterCondition(conditions)) {
      issues.push({
        ruleId,
        code: "empty_conditions",
        severity: "error",
        message: format(messages.empty_conditions, { rule: ruleId }),
      });
    }

    if (!hasAnyAction(actions)) {
      issues.push({
        ruleId,
        code: "empty_actions",
        severity: "warning",
        message: format(messages.empty_actions, { rule: ruleId }),
      });
    }

    if (seenIds.has(ruleId)) {
      issues.push({
        ruleId,
        code: "duplicate_rule",
        severity: "error",
        message: format(messages.duplicate_rule, { rule: ruleId }),
      });
    }
    seenIds.add(ruleId);

    const fingerprint = `${conditionSignature(conditions)}|${actionSignature(actions)}`;
    const previousFingerprint = seenFingerprints.get(fingerprint);
    if (previousFingerprint !== undefined) {
      issues.push({
        ruleId,
        code: "duplicate_rule",
        severity: "warning",
        message: format(messages.duplicate_rule, { rule: ruleId }),
      });
    } else {
      seenFingerprints.set(fingerprint, ruleId);
    }

    for (const keyword of readKeywords(conditions)) {
      const folded = keyword.trim().toLowerCase();
      if (folded.length < 3 || GENERIC_KEYWORDS.has(folded)) {
        issues.push({
          ruleId,
          code: "broad_keyword",
          severity: "warning",
          message: format(messages.broad_keyword, { rule: ruleId, keyword: keyword.trim() }),
        });
      }
    }

    const enabled = isRecord(rule) && rule.enabled === true;
    if (!enabled) {
      issues.push({
        ruleId,
        code: "disabled_rule",
        severity: "info",
        message: format(messages.disabled_rule, { rule: ruleId }),
      });
    }

    const signature = conditionSignature(conditions);
    const delta = actions.priorityDelta;
    const entry = {
      id: ruleId,
      stopOnMatch: isRecord(rule) && rule.stopOnMatch === true,
      delta: typeof delta === "number" && Number.isFinite(delta) ? delta : undefined,
      cleanup: actions.flagCleanup === true,
    };
    const group = bySignature.get(signature);
    if (group) group.push(entry);
    else bySignature.set(signature, [entry]);
  });

  for (const group of bySignature.values()) {
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const earlier = group[i]!;
        const later = group[j]!;
        if (earlier.stopOnMatch) {
          issues.push({
            ruleId: later.id,
            code: "conflicting_actions",
            severity: "error",
            message: format(messages.conflicting_actions, {
              rule: later.id,
              other: earlier.id,
              detail: details.shadowed,
            }),
          });
          continue;
        }
        const earlierDelta = earlier.delta;
        const laterDelta = later.delta;
        if (
          typeof earlierDelta === "number" &&
          typeof laterDelta === "number" &&
          earlierDelta * laterDelta < 0
        ) {
          issues.push({
            ruleId: later.id,
            code: "conflicting_actions",
            severity: "error",
            message: format(messages.conflicting_actions, {
              rule: later.id,
              other: earlier.id,
              detail: details.boost_demote,
            }),
          });
          continue;
        }
        if (earlier.cleanup !== later.cleanup) {
          issues.push({
            ruleId: later.id,
            code: "conflicting_actions",
            severity: "error",
            message: format(messages.conflicting_actions, {
              rule: later.id,
              other: earlier.id,
              detail: details.cleanup_mismatch,
            }),
          });
        }
      }
    }
  }

  return issues;
}

