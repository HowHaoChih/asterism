import rawSnapshot from "./snapshot.json";
import { buildHeuristicTasteMemory } from "../agent/reflection.ts";
import { DEFAULT_AGENT_BUDGET } from "../agent/runtime.ts";
import type { AsterismState, Repo, StarEvent, SuggestedPerson, Tastemaker, TriageBrief } from "../types.ts";
import type { DemoTrendingSeed } from "./loader.ts";

interface RawSnapshot {
  me: string;
  tastemakers: Tastemaker[];
  excludedPeople: Record<string, string>;
  repos: Record<string, Repo>;
  events: StarEvent[];
  summaries: Record<string, string>;
  suggestions: SuggestedPerson[];
}

const data = rawSnapshot as RawSnapshot;

const DEMO_CURATED_BRIEFS_ZH_TW: Record<string, TriageBrief> = {
  "pithings/unkernel": {
    repo: "pithings/unkernel",
    oneLiner: "將完整 Linux 核心編譯為 WebAssembly，讓瀏覽器與開發沙盒直接執行真實核心環境。",
    verdict: "strong_fit",
    highlights: [
      "與模擬層（emulation）不同，直接在 WASM 內執行真實 Linux 核心，適合輕量本機沙盒與瀏覽器開發工具。",
      "短期內同時獲得 transitive-bullshit、pirate 與 wong2 三位跨領域大神星標，代表基礎設施圈高度共識。",
    ],
    libraryComparison: "與你收藏的本機 Agent 執行環境與沙盒工具互補，特別適合需要零安裝、跨平台隔離執行的場景。",
    healthSignal: "近期提交頻繁且社群動能強勁（7,500+ ★），專案結構完整而非概念展示。",
    evidence: [
      { source: "stars", label: "3 位追蹤人物星標", excerpt: "@transitive-bullshit、@pirate、@wong2 於 14 天視窗內同步收藏。" },
      { source: "readme", label: "README.md", excerpt: "說明核心編譯流程、瀏覽器執行範例與系統呼叫支援範圍。" },
      { source: "manifest", label: "package.json", excerpt: "含 TypeScript 封裝層與 WASM runtime 建置腳本。" },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:30:00Z",
    model: "demo-curated",
  },
  "vercel-labs/agent-desktop": {
    repo: "vercel-labs/agent-desktop",
    oneLiner: "以 Rust 打造的桌面無障礙 API 層，讓 AI Agent 能穩定讀取與操作原生桌面介面。",
    verdict: "strong_fit",
    highlights: [
      "底層以 Rust 直接串接作業系統 Accessibility API，比純截圖視覺點擊更快速且省 Token。",
      "同時被 DIYgod、wong2 與 transitive-bullshit 收藏，是目前桌面端 Agent 基礎設施的代表性專案。",
    ],
    libraryComparison: "和你關注的 Agent 工具鏈高度一致，相較於傳統瀏覽器自動化方案更貼近原生系統控制。",
    healthSignal: "由 Vercel Labs 持續維護，Rust 程式碼與文件齊備，無封存或長期停更風險。",
    evidence: [
      { source: "stars", label: "3 位追蹤人物星標", excerpt: "@transitive-bullshit、@DIYgod、@wong2 同步收藏。" },
      { source: "manifest", label: "Cargo.toml", excerpt: "Rust workspace 結構，包含跨平台無障礙介面封裝。" },
      { source: "activity", label: "近期提交狀態", excerpt: "近兩週內持續有實質功能與相容性修正提交。" },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:32:00Z",
    model: "demo-curated",
  },
  "x18n-dev/x18n": {
    repo: "x18n-dev/x18n",
    oneLiner: "結合 LSP 語言伺服器的現代 i18n 開發工具鏈，在編輯器內直接校驗與管理多語系文案。",
    verdict: "strong_fit",
    highlights: [
      "獲 antfu、wong2 與 transitive-bullshit 三位前端／工具鏈品味指標同時星標，開發者體驗完成度高。",
      "星數仍未滿千（776★），屬於已具共識但尚未全面爆發的高品質工具。",
    ],
    libraryComparison: "非常適合你正在打造的開源網頁專案，能以極低心智成本接軌多語系維護。",
    healthSignal: "TypeScript 專案結構清晰，近期維持穩定更新節奏。",
    evidence: [
      { source: "stars", label: "3 位追蹤人物星標", excerpt: "@antfu、@transitive-bullshit、@wong2 同步收藏。" },
      { source: "manifest", label: "package.json", excerpt: "TypeScript + LSP 實作，附完整 CLI 與編輯器整合說明。" },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:35:00Z",
    model: "demo-curated",
  },
  "morluto/rea": {
    repo: "morluto/rea",
    oneLiner: "跨平台逆向工程分析工具，將應用層行為與原生二進位剖析整合在統一介面中。",
    verdict: "worth_checking",
    highlights: [
      "近期同時獲三位追蹤人物星標，顯示安全與底層除錯社群對現代化逆向工具的強烈需求。",
      "相較傳統重型工具強調跨平台與現代化操作體驗，適合安全審計與二進位診斷。",
    ],
    libraryComparison: "與你收藏的安全審計與滲透工具（如 shannon）形成互補，補足原生二進位層級的分析能力。",
    healthSignal: "近期提交活躍，專案處於持續功能擴充階段。",
    evidence: [
      { source: "stars", label: "3 位追蹤人物星標", excerpt: "短視窗內獲得 3 位跨領域追蹤人物同步收藏。" },
      { source: "activity", label: "近期提交狀態", excerpt: "近一週內持續有實質程式碼更新。" },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:36:00Z",
    model: "demo-curated",
  },
  "stablyai/orca": {
    repo: "stablyai/orca",
    oneLiner: "多 Agent 協作與排程工作台，讓你用既有訂閱在桌機、手機與遠端同步驅動多個 AI 代理。",
    verdict: "strong_fit",
    highlights: [
      "支援跨裝置與多工作區並行編排多個編碼代理，貼近實際多任務開發節奏。",
      "獲多位 AI 工具鏈觀察者同步收藏，關注度正快速累積。",
    ],
    libraryComparison: "與你已收藏的 hermes-agent 與 Agent 技能工具鏈高度契合，著重於多代理統籌介面。",
    healthSignal: "維護活躍且更新頻率高，產品定位明確。",
    evidence: [
      { source: "stars", label: "2 位追蹤人物星標", excerpt: "於 14 天共識視窗內獲多位追蹤人物同步收藏。" },
      { source: "activity", label: "近期提交狀態", excerpt: "近期持續更新多代理編排與遠端連線能力。" },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:37:00Z",
    model: "demo-curated",
  },
  "slavingia/mote": {
    repo: "slavingia/mote",
    oneLiner: "主打極致節省 Token 的單一開發者編碼 Agent，強調簡潔可理解的架構設計。",
    verdict: "worth_checking",
    highlights: [
      "由 wong2 單獨發掘的 241★ 小眾專案，聚焦在降低 Agent 上下文開銷與工具呼叫成本。",
      "架構精簡，極適合拿來對照研究精準上下文管理與預算控制技巧。",
    ],
    libraryComparison: "與 Asterism 強調「低資源、受控預算」的設計哲學高度契合。",
    healthSignal: "專案尚處早期快速迭代階段，建議閱讀核心設計而非直接用於生產環境。",
    evidence: [
      { source: "stars", label: "1 位追蹤人物星標", excerpt: "@wong2 單獨挖掘（241★）。" },
      { source: "readme", label: "README.md", excerpt: "說明 token-frugal 設計取捨與單一 Agent 迴圈架構。" },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:38:00Z",
    model: "demo-curated",
  },
  "modelcontextprotocol/inspector": {
    repo: "modelcontextprotocol/inspector",
    oneLiner: "Model Context Protocol 官方視覺化除錯與測試工具，快速驗證 MCP Server 的工具、資源與提示詞。",
    verdict: "strong_fit",
    highlights: [
      "官方維護的 MCP 開發必備工作台，可即時檢視 JSON-RPC 請求、回應與 Schema 錯誤。",
      "對正在打造或整合 MCP Server 的開發者能大幅縮短本機聯調時間。",
    ],
    libraryComparison: "與你收藏的 Agent 與技能生態（hermes-agent、taste-skill）完美互補，是開發 MCP 工具的標準配套。",
    healthSignal: "由 modelcontextprotocol 官方組織長期維護，社群採用度與文件完整度極高。",
    evidence: [
      { source: "readme", label: "README.md", excerpt: "支援 stdio、SSE 與 Streamable HTTP 傳輸的互動式測試介面。" },
      { source: "manifest", label: "package.json", excerpt: "TypeScript 專案，提供 npx 零安裝啟動方式。" },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:40:00Z",
    model: "demo-curated",
  },
};

const DEMO_CURATED_BRIEFS_EN: Record<string, TriageBrief> = {
  "pithings/unkernel": {
    repo: "pithings/unkernel",
    oneLiner: "Compiles the full Linux kernel to WebAssembly for zero-install sandboxes in browsers and dev tools.",
    verdict: "strong_fit",
    highlights: [
      "Runs a real Linux kernel directly inside WASM rather than CPU emulation, fitting lightweight local sandboxes.",
      "Starred within 14 days by transitive-bullshit, pirate, and wong2, signaling strong infrastructure consensus.",
    ],
    libraryComparison: "Complements your local agent runtime and sandbox stars when isolated cross-platform execution is needed.",
    healthSignal: "Active recent commits and strong momentum (7,500+ ★) with complete build tooling.",
    evidence: [
      { source: "stars", label: "Starred by 3 tastemakers", excerpt: "@transitive-bullshit, @pirate, @wong2 within a 14-day window." },
      { source: "readme", label: "README.md", excerpt: "Documents kernel compilation pipeline, browser examples, and supported syscalls." },
      { source: "manifest", label: "package.json", excerpt: "Includes TypeScript bindings and WASM runtime build scripts." },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:30:00Z",
    model: "demo-curated",
  },
  "vercel-labs/agent-desktop": {
    repo: "vercel-labs/agent-desktop",
    oneLiner: "Rust accessibility API layer enabling AI agents to inspect and control native desktop UIs reliably.",
    verdict: "strong_fit",
    highlights: [
      "Bridges OS Accessibility APIs natively in Rust, faster and far more token-frugal than screenshot clicking.",
      "Starred by DIYgod, wong2, and transitive-bullshit as a standout desktop agent primitive.",
    ],
    libraryComparison: "Aligns closely with your agent toolchain stars while extending control beyond browser automation.",
    healthSignal: "Actively maintained by Vercel Labs with clean Rust workspace structure and docs.",
    evidence: [
      { source: "stars", label: "Starred by 3 tastemakers", excerpt: "@transitive-bullshit, @DIYgod, @wong2." },
      { source: "manifest", label: "Cargo.toml", excerpt: "Rust workspace wrapping cross-platform native accessibility trees." },
      { source: "activity", label: "Recent commits", excerpt: "Substantive feature and compatibility commits over the past two weeks." },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:32:00Z",
    model: "demo-curated",
  },
  "x18n-dev/x18n": {
    repo: "x18n-dev/x18n",
    oneLiner: "Modern LSP-powered i18n toolchain for validating and managing localized copy directly in your editor.",
    verdict: "strong_fit",
    highlights: [
      "Simultaneously starred by antfu, wong2, and transitive-bullshit for polished developer ergonomics.",
      "Still under 1,000 stars (776★), representing high-consensus tooling before mainstream breakout.",
    ],
    libraryComparison: "Fits your open-source web stack with low cognitive overhead for multilingual maintenance.",
    healthSignal: "Clean TypeScript codebase with steady recent maintenance.",
    evidence: [
      { source: "stars", label: "Starred by 3 tastemakers", excerpt: "@antfu, @transitive-bullshit, @wong2." },
      { source: "manifest", label: "package.json", excerpt: "TypeScript + LSP implementation with CLI and editor integration." },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:35:00Z",
    model: "demo-curated",
  },
  "morluto/rea": {
    repo: "morluto/rea",
    oneLiner: "Cross-platform reverse engineering tool uniting application behavior tracing with native binary inspection.",
    verdict: "worth_checking",
    highlights: [
      "Starred by 3 tastemakers within a tight window, reflecting strong interest in modern reverse-engineering UX.",
      "Bridges high-level app behavior down to native binaries for security analysis and debugging.",
    ],
    libraryComparison: "Complements your security-audit stars (such as shannon) with lower-level binary inspection.",
    healthSignal: "Active recent commits with steady feature development.",
    evidence: [
      { source: "stars", label: "Starred by 3 tastemakers", excerpt: "Collected by 3 tastemakers inside the consensus window." },
      { source: "activity", label: "Recent commits", excerpt: "Substantive code commits within the past week." },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:36:00Z",
    model: "demo-curated",
  },
  "stablyai/orca": {
    repo: "stablyai/orca",
    oneLiner: "Multi-agent orchestration workspace for running parallel coding agents across desktop, mobile, and remote hosts.",
    verdict: "strong_fit",
    highlights: [
      "Coordinates multiple coding agents with your own subscriptions across local worktrees and remote servers.",
      "Picked up by multiple AI tooling tastemakers as multi-agent workflows mature.",
    ],
    libraryComparison: "Pairs naturally with your hermes-agent and agent-skills stars as an orchestration layer.",
    healthSignal: "Actively maintained with frequent releases and clear product scope.",
    evidence: [
      { source: "stars", label: "Starred by 2 tastemakers", excerpt: "Starred by multiple tastemakers within the 14-day window." },
      { source: "activity", label: "Recent commits", excerpt: "Ongoing commits for multi-agent supervision and remote sessions." },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:37:00Z",
    model: "demo-curated",
  },
  "slavingia/mote": {
    repo: "slavingia/mote",
    oneLiner: "Token-frugal coding agent built around a minimal, readable single-loop architecture.",
    verdict: "worth_checking",
    highlights: [
      "Niche 241★ gem surfaced by wong2 focusing on lean context management and minimal tool-call cost.",
      "Small enough to read end-to-end as a reference for bounded agent budgets.",
    ],
    libraryComparison: "Matches Asterism's low-resource, bounded-budget engineering philosophy.",
    healthSignal: "Early-stage rapid iteration; best read for architectural patterns rather than production deployment.",
    evidence: [
      { source: "stars", label: "Starred by 1 tastemaker", excerpt: "Solo discovery by @wong2 (241★)." },
      { source: "readme", label: "README.md", excerpt: "Details token-frugal trade-offs and single-agent loop design." },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:38:00Z",
    model: "demo-curated",
  },
  "modelcontextprotocol/inspector": {
    repo: "modelcontextprotocol/inspector",
    oneLiner: "Official visual developer tool for testing and debugging Model Context Protocol (MCP) servers.",
    verdict: "strong_fit",
    highlights: [
      "Maintained by the official MCP organization to inspect tools, resources, prompts, and raw JSON-RPC payloads.",
      "Eliminates boilerplate when iterating on local stdio or HTTP MCP servers.",
    ],
    libraryComparison: "Directly supports your agent and skill toolchain stars (hermes-agent, taste-skill).",
    healthSignal: "Actively maintained by the official MCP team with zero-install npx usage.",
    evidence: [
      { source: "readme", label: "README.md", excerpt: "Interactive UI supporting stdio, SSE, and Streamable HTTP transports." },
      { source: "manifest", label: "package.json", excerpt: "TypeScript package runnable directly via npx." },
    ],
    mode: "heuristic",
    generatedAt: "2026-12-17T08:40:00Z",
    model: "demo-curated",
  },
};

const DEMO_TRENDING_REPOS: Record<string, Repo> = {
  "shader-slang/slang": {
    fullName: "shader-slang/slang",
    description: "Making it easier to work with shaders across Vulkan, Direct3D, Metal, and WebGPU.",
    language: "C++",
    stars: 4650,
    topics: ["shaders", "graphics", "gpu", "rendering", "compiler"],
    createdAt: "2026-10-28T09:15:00Z",
    pushedAt: "2026-12-16T21:40:00Z",
    archived: false,
    htmlUrl: "https://github.com/shader-slang/slang",
  },
  "livekit/livekit": {
    fullName: "livekit/livekit",
    description: "End-to-end realtime audio and video infrastructure built on WebRTC.",
    language: "Go",
    stars: 13200,
    topics: ["webrtc", "audio", "video", "rtc", "streaming"],
    createdAt: "2026-10-20T14:20:00Z",
    pushedAt: "2026-12-17T04:12:00Z",
    archived: false,
    htmlUrl: "https://github.com/livekit/livekit",
  },
  "duckdb/duckdb": {
    fullName: "duckdb/duckdb",
    description: "In-process analytical SQL database management system for fast OLAP queries over Parquet and Arrow.",
    language: "C++",
    stars: 28400,
    topics: ["duckdb", "analytics", "sql", "olap", "parquet"],
    createdAt: "2026-10-12T11:00:00Z",
    pushedAt: "2026-12-16T18:05:00Z",
    archived: false,
    htmlUrl: "https://github.com/duckdb/duckdb",
  },
  "tigerbeetle/tigerbeetle": {
    fullName: "tigerbeetle/tigerbeetle",
    description: "Distributed financial accounting database designed for mission-critical safety and performance.",
    language: "Zig",
    stars: 12100,
    topics: ["database", "distributed-systems", "storage-engine", "oltp", "zig"],
    createdAt: "2026-10-24T10:10:00Z",
    pushedAt: "2026-12-16T22:10:00Z",
    archived: false,
    htmlUrl: "https://github.com/tigerbeetle/tigerbeetle",
  },
  "e2b-dev/e2b": {
    fullName: "e2b-dev/e2b",
    description: "Open-source secure cloud sandboxes for running AI agents and untrusted code execution.",
    language: "TypeScript",
    stars: 8940,
    topics: ["ai-agents", "sandbox", "docker", "code-interpreter", "llm"],
    createdAt: "2026-11-03T16:00:00Z",
    pushedAt: "2026-12-17T06:50:00Z",
    archived: false,
    htmlUrl: "https://github.com/e2b-dev/e2b",
  },
  "modelcontextprotocol/inspector": {
    fullName: "modelcontextprotocol/inspector",
    description: "Visual testing and debugging tool for Model Context Protocol (MCP) servers.",
    language: "TypeScript",
    stars: 4380,
    topics: ["mcp", "ai-agents", "devtools", "debugging", "inspector"],
    createdAt: "2026-11-08T13:25:00Z",
    pushedAt: "2026-12-17T07:30:00Z",
    archived: false,
    htmlUrl: "https://github.com/modelcontextprotocol/inspector",
  },
  "Aider-AI/aider": {
    fullName: "Aider-AI/aider",
    description: "AI pair programming in your terminal that edits code directly in your local git repository.",
    language: "Python",
    stars: 31500,
    topics: ["ai-agents", "cli", "llm", "coding-assistant", "git"],
    createdAt: "2026-10-18T08:30:00Z",
    pushedAt: "2026-12-16T20:45:00Z",
    archived: false,
    htmlUrl: "https://github.com/Aider-AI/aider",
  },
  "paperless-ngx/paperless-ngx": {
    fullName: "paperless-ngx/paperless-ngx",
    description: "Community-supported self-hosted document management system with local OCR and PDF archiving.",
    language: "Python",
    stars: 26800,
    topics: ["pdf", "self-hosted", "docker", "ocr", "document-management"],
    createdAt: "2026-10-15T09:40:00Z",
    pushedAt: "2026-12-16T19:20:00Z",
    archived: false,
    htmlUrl: "https://github.com/paperless-ngx/paperless-ngx",
  },
  "promptfoo/promptfoo": {
    fullName: "promptfoo/promptfoo",
    description: "Test, evaluate, and red-team LLM prompts, RAG pipelines, and coding agents from the CLI.",
    language: "TypeScript",
    stars: 7240,
    topics: ["cli", "llm", "ai-agents", "ai-security", "testing", "devtools"],
    createdAt: "2026-11-12T12:00:00Z",
    pushedAt: "2026-12-17T03:15:00Z",
    archived: false,
    htmlUrl: "https://github.com/promptfoo/promptfoo",
  },
};

const DEMO_TRENDING_SUMMARIES_ZH_TW: Record<string, string> = {
  "shader-slang/slang": "跨 Vulkan、Direct3D、Metal 與 WebGPU 的現代著色器語言與編譯器，大幅簡化高效能 GPU 渲染開發。",
  "livekit/livekit": "以 Go 與 WebRTC 打造的端對端即時音視訊基礎設施，適用於低延遲串流與互動媒體應用。",
  "duckdb/duckdb": "嵌入式分析型 SQL 資料庫引擎，免架設伺服器即可高速查詢本地 Parquet 與 Arrow 資料集。",
  "tigerbeetle/tigerbeetle": "以 Zig 打造的分散式帳務資料庫，主打極致吞吐量、嚴格一致性與任務關鍵級可靠性。",
  "e2b-dev/e2b": "專為 AI Agent 與程式碼執行設計的開源隔離沙盒環境，安全執行模型產出的動態程式碼。",
  "modelcontextprotocol/inspector": "MCP 官方視覺化測試與除錯介面，即時檢視伺服器工具、資源與協議互動細節。",
  "Aider-AI/aider": "在終端機內與你協作寫程式的開源 AI 編碼助手，原生整合 Git 差異與多檔案重構。",
  "paperless-ngx/paperless-ngx": "可自架的開源文件管理與掃描歸檔系統，內建本機 OCR、PDF 全文檢索與自動分類。",
  "promptfoo/promptfoo": "面向 LLM 提示詞、Agent 與紅隊安全檢測的 CLI 評估與回歸測試框架。",
};

const DEMO_TRENDING_SUMMARIES_EN: Record<string, string> = {
  "shader-slang/slang": "Modern shading language and compiler targeting Vulkan, Direct3D, Metal, and WebGPU.",
  "livekit/livekit": "End-to-end realtime WebRTC audio and video infrastructure for low-latency streaming apps.",
  "duckdb/duckdb": "In-process analytical SQL database engine for blazing-fast local OLAP over Parquet and Arrow.",
  "tigerbeetle/tigerbeetle": "Distributed Zig financial database engineered for strict safety, determinism, and throughput.",
  "e2b-dev/e2b": "Open-source isolated cloud sandboxes built for AI agents and untrusted code execution.",
  "modelcontextprotocol/inspector": "Official visual debugger and test harness for Model Context Protocol (MCP) servers.",
  "Aider-AI/aider": "Terminal-native AI pair programmer with tight Git integration and multi-file refactoring.",
  "paperless-ngx/paperless-ngx": "Self-hosted document management system with local OCR, PDF indexing, and archival workflows.",
  "promptfoo/promptfoo": "CLI evaluation, regression testing, and red-teaming harness for LLM prompts and agents.",
};

const DEMO_TRENDING_REPO_NAMES: string[] = [
  "pithings/unkernel",
  "shader-slang/slang",
  "livekit/livekit",
  "duckdb/duckdb",
  "vercel-labs/tui",
  "tigerbeetle/tigerbeetle",
  "e2b-dev/e2b",
  "modelcontextprotocol/inspector",
  "Aider-AI/aider",
  "made-in-common/img-auto-parallax",
  "paperless-ngx/paperless-ngx",
  "promptfoo/promptfoo",
  "slavingia/mote",
  "osmates/osmates",
];

const DEMO_TRENDING_UPDATED_AT = "2026-12-17T08:15:00Z";

export function getDemoTrendingSeed(): DemoTrendingSeed {
  return {
    repos: structuredClone(DEMO_TRENDING_REPOS),
    summariesZhTw: structuredClone(DEMO_TRENDING_SUMMARIES_ZH_TW),
    summariesEn: structuredClone(DEMO_TRENDING_SUMMARIES_EN),
    trending: {
      repoNames: [...DEMO_TRENDING_REPO_NAMES],
      updatedAt: DEMO_TRENDING_UPDATED_AT,
    },
  };
}

export function createDemoState(): AsterismState {
  const myRepoNames = data.events
    .filter((e) => e.login === data.me)
    .map((e) => e.repo);

  const initialDecisions = {
    "x18n-dev/x18n": {
      repo: "x18n-dev/x18n",
      decision: "keep" as const,
      decidedAt: "2026-12-16T10:20:00Z",
      reason: "輕量且編輯器整合直覺",
      tags: ["devtools", "i18n"],
    },
  };

  const tasteMemory = buildHeuristicTasteMemory({
    myRepoNames,
    repos: data.repos,
    decisions: initialDecisions,
    language: "zh-TW",
  });

  // Add one crisp editorial preference so the Taste Memory page immediately demonstrates manual/agent blend
  tasteMemory.preferences = [
    {
      id: "demo-pref-lightweight",
      label: "偏好輕量、低資源佔用的本機工具",
      kind: "prefer",
      keywords: ["cli", "local", "rust", "wasm", "sqlite", "lightweight"],
      enabled: true,
      origin: "manual",
    },
    ...tasteMemory.preferences,
  ];

  const trendingSeed = getDemoTrendingSeed();
  const summariesZhTw = {
    ...structuredClone(data.summaries),
    ...trendingSeed.summariesZhTw,
  };
  const summariesEn = {
    ...trendingSeed.summariesEn,
  };
  const briefsZhTw = structuredClone(DEMO_CURATED_BRIEFS_ZH_TW);
  const briefsEn = structuredClone(DEMO_CURATED_BRIEFS_EN);

  return {
    version: 2,
    config: {
      mode: "demo",
      me: data.me,
      language: "zh-TW",
      uiLanguage: "zh-TW",
      tastemakers: structuredClone(data.tastemakers),
      excludedPeople: structuredClone(data.excludedPeople),
      gems: {
        minStars: 10,
        maxStars: 1000,
        excludeOwnOrgs: true,
        excludePersonal: true,
        excludeCuratedLists: true,
        excludeImpractical: true,
        personalPatterns: null,
        excludeOwners: [],
      },
      llm: {
        providerPreset: "openrouter",
        protocol: "openai-chat",
        baseUrl: "https://openrouter.ai/api/v1",
        model: "openrouter/auto",
        apiKeyEnv: "OPENROUTER_API_KEY",
        maxTokens: 1024,
        tokenParam: "max_tokens",
        extraJson: "",
      },
      agentBudget: { ...DEFAULT_AGENT_BUDGET },
      lastSyncedAt: "2026-12-17T08:15:00Z",
    },
    repos: {
      ...structuredClone(data.repos),
      ...trendingSeed.repos,
    },
    events: structuredClone(data.events),
    userOrgs: {},
    summaries: structuredClone(summariesZhTw),
    briefs: structuredClone(briefsZhTw),
    summariesByLang: {
      "zh-TW": summariesZhTw,
      en: summariesEn,
    },
    briefsByLang: {
      "zh-TW": briefsZhTw,
      en: briefsEn,
    },
    decisions: initialDecisions,
    suggestions: structuredClone(data.suggestions),
    tasteMemory,
    trending: trendingSeed.trending,
  };
}
