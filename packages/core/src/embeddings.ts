import type { HttpPort, HttpResponse } from "./ports.ts";
import { extractRepoFeatures } from "./signals.ts";
import type { Repo } from "./types.ts";

/**
 * Local semantic similarity between repositories.
 *
 * Two engines share one API: a deterministic sparse TF-IDF vector that needs no
 * model, and optional dense vectors from a local Ollama server. Whenever a pair of
 * repos lacks comparable dense vectors, that pair is scored with the sparse engine.
 */

export type SparseVector = Map<string, number>;

// ---------------------------------------------------------------------------
// Text features
// ---------------------------------------------------------------------------

/** Relative importance of where a term was found. */
const TOPIC_WEIGHT = 2;
const DESCRIPTION_WEIGHT = 1;
/** Project names are mostly unique brand words, so they count less. */
const NAME_WEIGHT = 0.7;
/** Compounds inferred from adjacent words, as opposed to ones the author hyphenated. */
const INFERRED_BIGRAM_FACTOR = 0.6;
const LANGUAGE_WEIGHT = 0.4;
/** Prefix keeps the language hint apart from domain terms (and out of labels). */
const LANGUAGE_PREFIX = "lang:";
const MAX_DESCRIPTION_CHARS = 1000;

/** Technical compounds that must survive although their parts are generic words. */
const TECH_COMPOUNDS = new Set([
  "api-client",
  "api-gateway",
  "code-agent",
  "code-editor",
  "code-review",
  "file-manager",
  "local-first",
  "note-taking",
  "package-manager",
  "password-manager",
  "self-hosted",
  "state-management",
  "task-runner",
  "text-editor",
  "text-to-speech",
  "time-series",
  "web-framework",
  "web-scraping",
]);

/** Spelling variants folded together on top of the normalization in signals.ts. */
const TERM_SYNONYMS = new Map<string, string>([
  ["db", "database"],
  ["dbs", "database"],
  ["k8s", "kubernetes"],
  ["postgres", "postgresql"],
  ["emulators", "emulator"],
  ["embeddings", "embedding"],
  ["models", "model"],
  ["vectors", "vector"],
  ["coding-agent", "code-agent"],
  ["coding-agents", "code-agent"],
  ["code-agents", "code-agent"],
  ["vector-db", "vector-database"],
  ["vector-databases", "vector-database"],
  ["vectordb", "vector-database"],
  ["selfhosted", "self-hosted"],
  ["self-hostable", "self-hosted"],
]);

const BLANK_REPO: Repo = {
  fullName: "",
  description: "",
  language: "",
  stars: 0,
  topics: [],
  createdAt: "",
  pushedAt: "",
  archived: false,
  htmlUrl: "",
};

const MAX_MEMO_ENTRIES = 50_000;

/** Libraries repeat the same words thousands of times, so each spelling is normalized once. */
function memoize(compute: (raw: string) => string | null): (raw: string) => string | null {
  const known = new Map<string, string | null>();
  return (raw) => {
    let value = known.get(raw);
    if (value === undefined) {
      value = compute(raw);
      if (known.size >= MAX_MEMO_ENTRIES) known.clear();
      known.set(raw, value);
    }
    return value;
  };
}

/** Normalizes one unhyphenated word with the shared vocabulary; null for generic words. */
const normalizeWord = memoize((word) => {
  const [term] = extractRepoFeatures("", { ...BLANK_REPO, description: word }, true).terms;
  return term === undefined ? null : (TERM_SYNONYMS.get(term) ?? term);
});

/** Canonical topic spelling; null for noise such as `hacktoberfest` or `open-source`. */
const canonicalTopic = memoize((raw) => {
  const [topic] = extractRepoFeatures("", { ...BLANK_REPO, topics: [raw] }, true).topics;
  return topic === undefined ? null : (TERM_SYNONYMS.get(topic) ?? topic);
});

function shortName(repo: Repo): string {
  return repo.fullName.split("/", 2)[1] ?? repo.fullName;
}

function cleanDescription(repo: Repo): string {
  return (repo.description ?? "")
    .slice(0, MAX_DESCRIPTION_CHARS)
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Compact text describing a repo; the recommended input for an embedding model. */
export function buildRepoSemanticText(repo: Repo): string {
  const topics = [...new Set((repo.topics ?? []).map(canonicalTopic))].filter(
    (t): t is string => t !== null,
  );
  const lines = [shortName(repo).replace(/[-_.]+/g, " ").trim() || repo.fullName];
  const description = cleanDescription(repo);
  if (description) lines.push(description);
  if (topics.length > 0) lines.push(`Topics: ${topics.join(", ")}`);
  const language = (repo.language ?? "").trim();
  if (language) lines.push(`Language: ${language}`);
  return lines.join("\n");
}

function addCount(counts: SparseVector, term: string, amount: number): void {
  counts.set(term, (counts.get(term) ?? 0) + amount);
}

/** Counts words, hyphenated compounds and adjacent-word bigrams of free text. */
function countText(counts: SparseVector, text: string, weight: number): void {
  let previous: { raw: string; term: string | null } | null = null;
  let previousEnd = -1;

  for (const match of text.toLowerCase().matchAll(/[a-z0-9][a-z0-9+#._-]*/g)) {
    const token = match[0].replace(/[._-]+$/, "");
    const start = match.index;
    // Punctuation ends a phrase: "terminal, database" is not a compound.
    if (previousEnd < 0 || text.slice(previousEnd, start).trim() !== "") previous = null;
    previousEnd = start + token.length;

    const parts = token.split(/[-_]+/).filter(Boolean);
    const partTerms = parts.map(normalizeWord);
    for (const term of partTerms) if (term) addCount(counts, term, weight);

    if (parts.length > 1) {
      const compound = parts.join("-");
      if (TECH_COMPOUNDS.has(compound) || partTerms.some(Boolean)) {
        const canonical = canonicalTopic(compound);
        if (canonical) addCount(counts, canonical, weight);
      }
    }

    const first = { raw: parts[0], term: partTerms[0] };
    if (previous) {
      const rawPair = `${previous.raw}-${first.raw}`;
      const known = TECH_COMPOUNDS.has(rawPair) || TERM_SYNONYMS.has(rawPair);
      if (known || (previous.term && first.term && previous.term !== first.term)) {
        const compound = canonicalTopic(known ? rawPair : `${previous.term}-${first.term}`);
        if (compound) addCount(counts, compound, known ? weight : weight * INFERRED_BIGRAM_FACTOR);
      }
    }
    previous = { raw: parts[parts.length - 1], term: partTerms[partTerms.length - 1] };
  }
}

function countRepoTerms(repo: Repo): SparseVector {
  const counts: SparseVector = new Map();

  const topicTerms = new Set<string>();
  for (const raw of repo.topics ?? []) {
    const topic = canonicalTopic(raw);
    if (!topic) continue;
    const parts = topic.split(/[-_]+/).filter(Boolean);
    const partTerms = parts.map(normalizeWord);
    // A one-word topic that normalizes away is a language or a generic word.
    if (parts.length > 1) topicTerms.add(topic);
    for (const term of partTerms) if (term) topicTerms.add(term);
  }
  for (const term of topicTerms) addCount(counts, term, TOPIC_WEIGHT);

  countText(counts, cleanDescription(repo), DESCRIPTION_WEIGHT);
  countText(counts, shortName(repo), NAME_WEIGHT);

  const language = (repo.language ?? "").trim().toLowerCase();
  if (language) counts.set(LANGUAGE_PREFIX + language, LANGUAGE_WEIGHT);
  return counts;
}

function weightAndNormalize(
  counts: SparseVector,
  corpusIdf: ReadonlyMap<string, number> | undefined,
): SparseVector {
  const vector: SparseVector = new Map();
  let squared = 0;
  for (const [term, count] of counts) {
    // Sublinear term frequency: repeating a word has diminishing value.
    const weight = Math.log1p(count) * (corpusIdf?.get(term) ?? 1);
    if (!(weight > 0) || !Number.isFinite(weight)) continue;
    vector.set(term, weight);
    squared += weight * weight;
  }
  const norm = Math.sqrt(squared);
  for (const [term, weight] of vector) vector.set(term, weight / norm);
  return vector;
}

/**
 * L2-normalized TF-IDF vector over words and technical compounds. `corpusIdf` may
 * come from `buildSemanticIdf` (covers bigrams) or `buildCorpusIdf`; terms absent
 * from it weigh 1.
 */
export function computeSparseFeatureVector(
  repo: Repo,
  corpusIdf?: ReadonlyMap<string, number>,
): SparseVector {
  return weightAndNormalize(countRepoTerms(repo), corpusIdf);
}

function idfFromCounts(corpus: SparseVector[]): Map<string, number> {
  const idf = new Map<string, number>();
  for (const counts of corpus) for (const term of counts.keys()) addCount(idf, term, 1);
  for (const [term, df] of idf) idf.set(term, 1 + Math.log((1 + corpus.length) / (1 + df)));
  return idf;
}

/** Smoothed IDF over the exact features used by `computeSparseFeatureVector`. */
export function buildSemanticIdf(repos: Record<string, Repo>): Map<string, number> {
  return idfFromCounts(Object.values(repos).map(countRepoTerms));
}

// ---------------------------------------------------------------------------
// Vector math
// ---------------------------------------------------------------------------

function dotSparse(a: SparseVector, b: SparseVector): number {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [term, weight] of small) dot += weight * (large.get(term) ?? 0);
  return dot;
}

/** Cosine similarity of two sparse vectors; 0 when either is empty. */
export function cosineSimilaritySparse(a: SparseVector, b: SparseVector): number {
  const norm = Math.sqrt(dotSparse(a, a) * dotSparse(b, b));
  return norm > 0 ? Math.max(-1, Math.min(1, dotSparse(a, b) / norm)) : 0;
}

/** Cosine similarity of two dense vectors; 0 for empty, zero or mismatched ones. */
export function cosineSimilarityDense(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const similarity = dot / (Math.sqrt(normA) * Math.sqrt(normB));
  return Number.isFinite(similarity) ? Math.max(-1, Math.min(1, similarity)) : 0;
}

// ---------------------------------------------------------------------------
// Similar repos
// ---------------------------------------------------------------------------

/**
 * Default cut-offs differ per engine: dense models give even unrelated texts a
 * sizeable cosine, while sparse vectors of unrelated repos are close to 0.
 */
const DEFAULT_MIN_SIMILARITY = { sparse: 0.12, dense: 0.6 };
const DEFAULT_CLUSTER_THRESHOLD = { sparse: 0.25, dense: 0.78 };
const DEFAULT_TOP_K = 5;
const MAX_SHARED_TERMS = 6;
const MAX_LABEL_TERMS = 4;

export interface SimilarRepo {
  /** Full name (key in the `repos` record). */
  repo: string;
  similarity: number;
  /** Strongest shared domain terms; can be empty for a purely dense match. */
  sharedTerms: string[];
}

export interface FindSimilarReposOptions {
  topK?: number;
  /** Applied to both engines when set. */
  minSimilarity?: number;
  /** Full name -> embedding, all produced by the same model. */
  denseVectors?: Record<string, number[]>;
  /** Defaults to an IDF computed from `repos`; pass one in to reuse it across calls. */
  corpusIdf?: ReadonlyMap<string, number>;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** Best-scoring terms, dropping words already covered by the chosen ones. */
function pickTerms(scores: Map<string, number>, limit: number): string[] {
  const ranked = [...scores].sort((a, b) => b[1] - a[1] || compareText(a[0], b[0]));
  const picked: string[] = [];
  const usedWords = new Set<string>();
  for (const [term] of ranked) {
    if (picked.length >= limit) break;
    const words = term.split("-");
    if (words.every((w) => usedWords.has(w))) continue;
    picked.push(term);
    for (const word of words) usedWords.add(word);
  }
  return picked;
}

function sharedTermsOf(a: SparseVector, b: SparseVector): string[] {
  const scores = new Map<string, number>();
  for (const [term, weight] of a) {
    const other = b.get(term);
    if (other !== undefined && !term.startsWith(LANGUAGE_PREFIX)) scores.set(term, weight * other);
  }
  return pickTerms(scores, MAX_SHARED_TERMS);
}

function denseVectorOf(
  denseVectors: Record<string, number[]> | undefined,
  name: string,
): number[] | undefined {
  if (!denseVectors || !Object.hasOwn(denseVectors, name)) return undefined;
  const vector = denseVectors[name];
  return Array.isArray(vector) && vector.length > 0 ? vector : undefined;
}

/**
 * Repos most similar to `targetFullName`, best first. The target itself and repos
 * under the cut-off are left out; an unknown target yields an empty list.
 */
export function findSimilarRepos(
  targetFullName: string,
  repos: Record<string, Repo>,
  opts: FindSimilarReposOptions = {},
): SimilarRepo[] {
  const topK = Math.floor(opts.topK ?? DEFAULT_TOP_K);
  const names = Object.keys(repos);
  const wanted = targetFullName.toLowerCase();
  const targetName = Object.hasOwn(repos, targetFullName)
    ? targetFullName
    : names.find((name) => name.toLowerCase() === wanted);
  if (targetName === undefined || !(topK > 0)) return [];

  const counts = names.map((name) => countRepoTerms(repos[name]));
  const idf = opts.corpusIdf ?? idfFromCounts(counts);
  const targetSparse = weightAndNormalize(counts[names.indexOf(targetName)], idf);
  const targetDense = denseVectorOf(opts.denseVectors, targetName);

  const results: SimilarRepo[] = [];
  names.forEach((name, i) => {
    if (name.toLowerCase() === wanted) return;
    const sparse = weightAndNormalize(counts[i], idf);
    const dense = denseVectorOf(opts.denseVectors, name);
    const useDense = targetDense !== undefined && dense?.length === targetDense.length;
    const similarity = useDense
      ? cosineSimilarityDense(targetDense, dense)
      : dotSparse(targetSparse, sparse);
    const minimum = opts.minSimilarity ?? DEFAULT_MIN_SIMILARITY[useDense ? "dense" : "sparse"];
    if (similarity < minimum) return;

    const sharedTerms = sharedTermsOf(targetSparse, sparse);
    // Without a model, sharing nothing but a programming language is not similarity.
    if (!useDense && sharedTerms.length === 0) return;
    results.push({ repo: name, similarity: round(similarity), sharedTerms });
  });

  results.sort((a, b) => b.similarity - a.similarity || compareText(a.repo, b.repo));
  return results.slice(0, topK);
}

// ---------------------------------------------------------------------------
// Concepts: the same idea in other words
// ---------------------------------------------------------------------------

/**
 * `[concept, equivalents, related]`, phrases separated by `|`. Equivalents name the
 * concept itself (or a project that is nothing else); related words only hint at it.
 * The link works both ways: any phrase of a concept finds repos using any other one.
 */
const CONCEPTS: ReadonlyArray<readonly [id: string, equivalents: string, related: string]> = [
  ["terminal-multiplexer", "terminal multiplexer|tmux|zellij|gnu screen|終端多工|終端機多工|终端复用|ターミナルマルチプレクサ|터미널 멀티플렉서", "terminal workspace|split panes|panes|terminal sessions|persistent sessions"],
  ["terminal-emulator", "terminal emulator|alacritty|wezterm|kitty terminal|ghostty|終端模擬器|终端模拟器|ターミナルエミュレータ|터미널 에뮬레이터", "gpu accelerated terminal|vt100|xterm"],
  ["vector-database", "vector database|vector db|vectordb|vector store|vector search|vector similarity|similarity search|nearest neighbor|nearest neighbour|ann search|hnsw|faiss|qdrant|milvus|weaviate|pgvector|向量資料庫|向量数据库|向量檢索|向量检索|ベクトルデータベース|벡터 데이터베이스", "embedding|semantic search|retrieval"],
  ["semantic-search", "semantic search|neural search|語意搜尋|语义搜索|セマンティック検索|시맨틱 검색", "embedding|vector search|retrieval|reranker"],
  ["rag", "rag|retrieval augmented generation|retrieval augmented|檢索增強|检索增强|検索拡張生成|검색 증강", "chat with documents|knowledge base|retrieval"],
  ["static-site-generator", "static site generator|static site|static website|static website generator|ssg|jamstack|eleventy|11ty|jekyll|docusaurus|vitepress|靜態網站|静态网站|静态站点|静的サイト|정적 사이트", "blog generator|documentation site|docs site|markdown to html|markdown website|blogging"],
  ["pdf-parser", "pdf parser|parse pdf|pdf parsing|pdf extraction|pdf text extraction|extract pdf|pdf extractor|pdf to markdown|pdf to text|document parser|document parsing|document extraction|document conversion|解析 pdf|pdf 解析|pdf 파서", "pdf|ocr|scanned documents|document layout|layout analysis"],
  ["ocr", "ocr|optical character recognition|text recognition|tesseract|文字辨識|文字识别|文字認識|문자 인식", "scanned documents|document layout"],
  ["fuzzy-finder", "fuzzy finder|fuzzy search|fuzzy matching|fuzzy matcher|fzf|模糊搜尋|模糊搜索|あいまい検索|퍼지 검색", "approximate string matching|typo tolerant"],
  ["full-text-search", "full text search|search engine|elasticsearch|lucene|meilisearch|typesense|全文檢索|全文搜尋|全文检索|全文搜索|全文検索|전문 검색", "inverted index|typo tolerant|indexing"],
  ["code-editor", "code editor|text editor|neovim|vim|emacs|程式碼編輯器|代码编辑器|文字編輯器|文本编辑器|コードエディタ|코드 편집기", "ide|editor"],
  ["coding-agent", "coding agent|code agent|coding assistant|ai pair programmer|ai pair programming|code assistant|編程助手|编程助手|程式助理|コーディングエージェント|코딩 에이전트", "code generation|agentic|copilot|claude code|codex"],
  ["ai-agent", "ai agent|agent framework|autonomous agent|multi agent|agentic|智慧代理|智能体|aiエージェント|ai 에이전트", "tool calling|function calling|agent"],
  ["llm-inference", "llm inference|llm serving|model serving|inference engine|llama cpp|ollama|vllm|gguf|本地模型|大模型推理|推論エンジン|추론 엔진", "local llm|run llm|quantization"],
  ["speech-to-text", "speech to text|speech recognition|automatic speech recognition|asr|voice recognition|transcription|transcribe|whisper|語音辨識|语音识别|音声認識|음성 인식", "dictation|subtitle"],
  ["text-to-speech", "text to speech|speech synthesis|tts|voice synthesis|voice cloning|語音合成|语音合成|音声合成|음성 합성", "voice generation"],
  ["image-generation", "image generation|text to image|stable diffusion|diffusion model|comfyui|圖像生成|图像生成|画像生成|이미지 생성", "diffusion|generative art"],
  ["package-manager", "package manager|dependency manager|dependency management|homebrew|套件管理|包管理器|パッケージマネージャ|패키지 관리자", "package registry|lockfile|install dependencies"],
  ["version-manager", "version manager|runtime manager|asdf|nvm|pyenv|版本管理工具", "toolchain|switch versions"],
  ["bundler", "bundler|module bundler|webpack|rollup|esbuild|rspack|打包工具|バンドラ|번들러", "build tool|tree shaking"],
  ["linter", "linter|linting|static analysis|static analyzer|eslint|程式碼檢查|代码检查|静态分析|靜態分析|静的解析|정적 분석", "formatter|code quality"],
  ["container-orchestration", "container orchestration|kubernetes|k8s|nomad|容器編排|容器编排|コンテナオーケストレーション|컨테이너 오케스트레이션", "helm|cluster management"],
  ["container-runtime", "container runtime|podman|containerd|容器|コンテナ|컨테이너", "oci image|docker|container"],
  ["reverse-proxy", "reverse proxy|load balancer|load balancing|api gateway|nginx|traefik|caddy|haproxy|反向代理|負載平衡|负载均衡|リバースプロキシ|리버스 프록시", "proxy|ingress"],
  ["observability", "observability|monitoring|application performance monitoring|apm|distributed tracing|opentelemetry|prometheus|grafana|可觀測性|可观测性|監控|监控|監視|모니터링", "metrics|telemetry|tracing|log aggregation|alerting|uptime"],
  ["message-queue", "message queue|message broker|job queue|task queue|event streaming|pub sub|pubsub|kafka|rabbitmq|訊息佇列|消息队列|メッセージキュー|메시지 큐", "background jobs|event bus|stream processing"],
  ["key-value-store", "key value store|key value database|kv store|in memory database|in memory cache|redis|valkey|memcached|鍵值|键值|キーバリュー|키 값", "cache|caching|lsm tree"],
  ["relational-database", "relational database|sql database|postgresql|postgres|mysql|sqlite|mariadb|關聯式資料庫|关系型数据库|リレーショナルデータベース|관계형 데이터베이스", "sql|database"],
  ["orm", "orm|object relational mapper|object relational mapping|query builder|prisma|drizzle", "database toolkit|database client|schema migrations"],
  ["time-series-database", "time series database|timeseries database|tsdb|influxdb|timescaledb|時序資料庫|时序数据库|時系列データベース|시계열 데이터베이스", "time series"],
  ["workflow-automation", "workflow automation|workflow engine|workflow orchestration|n8n|airflow|zapier|工作流程自動化|工作流自动化|ワークフロー自動化|워크플로 자동화", "low code|no code|workflow|scheduler"],
  ["web-scraping", "web scraping|web scraper|web crawler|web crawling|crawler|scraper|scraping|spider|爬蟲|爬虫|クローラー|크롤러", "headless browser|data extraction"],
  ["browser-automation", "browser automation|headless browser|end to end testing|e2e testing|playwright|puppeteer|selenium|瀏覽器自動化|浏览器自动化|ブラウザ自動化|브라우저 자동화", "ui testing|browser testing"],
  ["note-taking", "note taking|notes app|personal knowledge management|knowledge management|pkm|second brain|zettelkasten|obsidian|筆記|笔记|ノートアプリ|노트", "knowledge base|markdown notes|outliner|wiki"],
  ["password-manager", "password manager|password vault|secret manager|secrets management|bitwarden|密碼管理|密码管理|パスワードマネージャ|비밀번호 관리", "credentials|vault"],
  ["authentication", "authentication|single sign on|sso|identity provider|oauth|oauth2|openid connect|oidc|身分驗證|身份验证|认证|認証|인증", "authorization|login|passkeys|identity"],
  ["vpn", "vpn|wireguard|mesh network|overlay network|tailscale|虛擬私人網路|虚拟专用网", "tunnel|nat traversal"],
  ["file-sync", "file sync|file synchronization|file syncing|syncthing|rsync|檔案同步|文件同步|ファイル同期|파일 동기화", "file sharing|cloud storage"],
  ["backup", "backup|restic|borg|備份|备份|バックアップ|백업", "deduplication|disaster recovery"],
  ["state-management", "state management|state manager|state container|redux|zustand|mobx|狀態管理|状态管理|状態管理|상태 관리", "global state|reactive store"],
  ["ui-components", "ui components|component library|ui library|ui kit|design system|headless ui|shadcn|元件庫|组件库|コンポーネントライブラリ|컴포넌트 라이브러리", "accessible components|react components|components"],
  ["data-visualization", "data visualization|data visualisation|charting library|chart library|charting|plotting|資料視覺化|数据可视化|データ可視化|데이터 시각화", "graphs|dashboards|dashboard"],
  ["game-engine", "game engine|game development|godot|bevy|unity engine|遊戲引擎|游戏引擎|ゲームエンジン|게임 엔진", "gamedev|ecs|physics engine"],
  ["remote-desktop", "remote desktop|remote control|screen sharing|rustdesk|vnc|遠端桌面|远程桌面|リモートデスクトップ|원격 데스크톱", "remote access|rdp"],
  ["tui", "tui|terminal ui|terminal user interface|text user interface|ncurses|bubbletea|ratatui|終端介面|终端界面", "terminal interface|terminal dashboard"],
  ["git-client", "git client|git gui|git tui|lazygit|git interface|gitui", "git|version control"],
  ["security-scanner", "security scanner|vulnerability scanner|vulnerability scanning|penetration testing|pentesting|pentest|弱點掃描|漏洞扫描|滲透測試|渗透测试|脆弱性スキャン|취약점 스캔", "vulnerability|exploit|security audit"],
  ["fine-tuning", "fine tuning|finetuning|fine tune|lora|qlora|微調|微调|ファインチューニング|파인튜닝", "model training|training"],
  ["media-server", "media server|media streaming|jellyfin|plex|影音伺服器|媒体服务器|メディアサーバー|미디어 서버", "movies|tv shows|streaming"],
  ["photo-management", "photo management|photo gallery|photo library|photo backup|immich|相簿|相册|写真管理|사진 관리", "photos|image gallery"],
  ["diagramming", "diagram|diagramming|whiteboard|flowchart|mermaid|excalidraw|流程圖|流程图|白板|ダイアグラム|다이어그램", "sketch|canvas drawing"],
  ["api-client", "api client|http client|rest client|api testing|postman|insomnia", "http requests|graphql client"],
];

const EQUIVALENT_STRENGTH = 1;
const RELATED_STRENGTH = 0.65;
/** Several hints together are stronger evidence, but never as good as naming the concept. */
const MAX_RELATED_STRENGTH = 0.85;

const CONCEPT_PREFIX = "concept:";
const CJK_PREFIX = "cjk:";
const CJK_CHARS = "\\u3400-\\u9fff\\u30a0-\\u30ff\\uac00-\\ud7af";
const CJK_CHAR = new RegExp(`[${CJK_CHARS}]`);
const CJK_RUNS = new RegExp(`[${CJK_CHARS}]+`, "g");
/** Function words: a pair containing one says nothing about the subject. */
const CJK_FUNCTION_CHAR = /[的了是在和與与及或之一個个你我他為为這这可以於于・ー]/;
const CJK_WEIGHT = 0.6;

interface ConceptPhrase {
  words: string[];
  concept: string;
  strength: number;
}

/** Singular form of a plain English plural; other words pass through. */
function singular(word: string): string {
  if (word.length < 4 || !word.endsWith("s") || /(?:ss|us|is|os|js|ws|ics|netes)$/.test(word)) {
    return word;
  }
  return word.endsWith("ies") && word.length > 4 ? `${word.slice(0, -3)}y` : word.slice(0, -1);
}

/** Words for phrase matching. Punctuation stays as an entry, so no phrase spans it. */
function conceptWords(text: string): string[] {
  const words: string[] = text.match(/[a-z0-9]+|[.,;:!?()|]+(?=\s|$)/g) ?? [];
  for (let i = 0; i < words.length; i++) words[i] = singular(words[i]);
  return words;
}

/** Latin phrases by their first word, longest first. CJK phrases have no word breaks. */
const { latinPhrases, cjkPhrases } = (() => {
  const latin = new Map<string, ConceptPhrase[]>();
  const cjk: Array<{ text: string; concept: string; strength: number }> = [];
  for (const [concept, equivalents, related] of CONCEPTS) {
    for (const [list, strength] of [
      [equivalents, EQUIVALENT_STRENGTH],
      [related, RELATED_STRENGTH],
    ] as const) {
      for (const text of list.split("|")) {
        if (CJK_CHAR.test(text)) {
          cjk.push({ text: text.replace(/\s+/g, ""), concept, strength });
          continue;
        }
        const words = conceptWords(text);
        const group = latin.get(words[0]);
        if (group) group.push({ words, concept, strength });
        else latin.set(words[0], [{ words, concept, strength }]);
      }
    }
  }
  for (const group of latin.values()) group.sort((a, b) => b.words.length - a.words.length);
  return { latinPhrases: latin, cjkPhrases: cjk };
})();

const NO_PHRASES: readonly ConceptPhrase[] = [];

function phrasesAt(words: readonly string[], start: number): readonly ConceptPhrase[] {
  const group = latinPhrases.get(words[start]);
  if (!group) return NO_PHRASES;
  return group.filter((phrase) => phrase.words.every((word, i) => words[start + i] === word));
}

/** Text a repo is known by. Anything beyond the name is optional. */
export interface SemanticSource {
  fullName: string;
  description?: string;
  language?: string;
  topics?: readonly string[];
}

/** Corpus-independent features of one repo; compute once and reuse. */
export interface SemanticFeatures {
  /** Damped term frequencies of words, compounds, concepts and CJK character pairs. */
  terms: SparseVector;
  /** Concept -> how clearly the repo is about it, 0 to 1. */
  concepts: Map<string, number>;
}

function addConcept(concepts: Map<string, number>, concept: string, strength: number): void {
  const known = concepts.get(concept);
  if (known === undefined) concepts.set(concept, strength);
  else if (strength === EQUIVALENT_STRENGTH) concepts.set(concept, strength);
  else if (known < EQUIVALENT_STRENGTH) {
    concepts.set(concept, Math.min(MAX_RELATED_STRENGTH, 1 - (1 - known) * (1 - strength)));
  }
}

function cjkPairs(text: string): string[] {
  const pairs: string[] = [];
  for (const [run] of text.matchAll(CJK_RUNS)) {
    for (let i = 0; i + 1 < run.length; i++) {
      const pair = run.slice(i, i + 2);
      if (!CJK_FUNCTION_CHAR.test(pair)) pairs.push(pair);
    }
  }
  return pairs;
}

/** Features of a repo, including the concepts its name, topics and description point to. */
export function computeSemanticFeatures(source: SemanticSource): SemanticFeatures {
  const topics = [...(source.topics ?? [])];
  const repo: Repo = {
    ...BLANK_REPO,
    fullName: source.fullName,
    description: source.description ?? "",
    language: source.language ?? "",
    topics,
  };
  const counts = countRepoTerms(repo);
  for (const [term, count] of [...counts]) {
    const base = singular(term);
    if (base === term) continue;
    counts.delete(term);
    addCount(counts, base, count);
  }

  const concepts = new Map<string, number>();
  // The same hint twice (a topic repeated in the description) is not corroboration.
  const seen = new Set<ConceptPhrase>();
  const description = cleanDescription(repo).toLowerCase();
  const text = [shortName(repo).toLowerCase(), ...topics.map((t) => t.toLowerCase()), description];
  for (const part of text) {
    const words = conceptWords(part);
    for (let i = 0; i < words.length; i++) {
      for (const phrase of phrasesAt(words, i)) {
        if (seen.has(phrase)) continue;
        seen.add(phrase);
        addConcept(concepts, phrase.concept, phrase.strength);
      }
    }
  }
  const joined = text.join("\n");
  if (CJK_CHAR.test(joined)) {
    const compact = joined.replace(/[^\S\n]+/g, "");
    for (const { text: phrase, concept, strength } of cjkPhrases) {
      if (compact.includes(phrase)) addConcept(concepts, concept, strength);
    }
    for (const pair of cjkPairs(joined)) addCount(counts, CJK_PREFIX + pair, CJK_WEIGHT);
  }

  for (const [concept, strength] of concepts) {
    counts.set(CONCEPT_PREFIX + concept, strength * TOPIC_WEIGHT);
  }
  for (const [term, count] of counts) counts.set(term, Math.log1p(count));
  return { terms: counts, concepts };
}

/** IDF and vector lengths of a set of repos, in input order. */
export interface SemanticCorpus {
  features: readonly SemanticFeatures[];
  idf: ReadonlyMap<string, number>;
  norms: Float64Array;
  /** IDF of a term no repo contains. */
  maxIdf: number;
}

export function buildSemanticCorpus(features: readonly SemanticFeatures[]): SemanticCorpus {
  const idf = idfFromCounts(features.map((f) => f.terms));
  const norms = new Float64Array(features.length);
  features.forEach(({ terms }, i) => {
    let squared = 0;
    for (const [term, tf] of terms) squared += (tf * idf.get(term)!) ** 2;
    norms[i] = Math.sqrt(squared);
  });
  return { features, idf, norms, maxIdf: 1 + Math.log(1 + features.length) };
}

/** Unit-length TF-IDF vector of `features`, weighted by the corpus. */
function weightFeatures(features: SemanticFeatures, corpus: SemanticCorpus): SparseVector {
  const vector: SparseVector = new Map();
  let squared = 0;
  for (const [term, tf] of features.terms) {
    const weight = tf * (corpus.idf.get(term) ?? corpus.maxIdf);
    vector.set(term, weight);
    squared += weight * weight;
  }
  const norm = Math.sqrt(squared);
  for (const [term, weight] of vector) vector.set(term, weight / norm);
  return vector;
}

/** Cosine between a unit vector and the corpus repo at `index`. */
function corpusCosine(vector: SparseVector, corpus: SemanticCorpus, index: number): number {
  const norm = corpus.norms[index];
  if (!(norm > 0)) return 0;
  const { terms } = corpus.features[index];
  let dot = 0;
  for (const [term, weight] of vector) {
    const tf = terms.get(term);
    if (tf !== undefined) dot += weight * tf * corpus.idf.get(term)!;
  }
  return Math.min(1, dot / norm);
}

/** One idea of the query: a word, a CJK character pair, or a known phrase. */
interface QueryUnit {
  weight: number;
  terms: string[];
  concepts: Array<{ concept: string; strength: number }>;
}

/** Share of the score that comes from covering the query, the rest is cosine similarity. */
const COVERAGE_SHARE = 0.8;
/** A repo has to answer more than half of the query, whatever its cosine. */
const MIN_COVERAGE = 0.55;
/** A phrase whose words merely all occur somewhere is weaker than the phrase. */
const SCATTERED_WORDS_STRENGTH = 0.85;
const LANGUAGE_UNIT_WEIGHT = 0.5;

function queryUnits(query: string, corpus: SemanticCorpus): QueryUnit[] {
  const units: QueryUnit[] = [];
  const weightOf = (term: string) => (corpus.idf.get(term) ?? corpus.maxIdf) / corpus.maxIdf;

  const raw = query.match(/[a-z0-9][a-z0-9+#]*/g) ?? [];
  const words = raw.map((word) => singular(word));
  for (let i = 0; i < words.length; ) {
    const matches = phrasesAt(words, i);
    const span = matches[0]?.words.length ?? 1;
    const terms = raw.slice(i, i + span).flatMap((word) => {
      const term = normalizeWord(word);
      return term === null ? [] : [singular(term)];
    });
    const concepts = matches.filter((phrase) => phrase.words.length === span);
    const language = LANGUAGE_PREFIX + raw[i];
    if (concepts.length > 0) units.push({ weight: span, terms, concepts });
    else if (terms.length > 0) units.push({ weight: weightOf(terms[0]), terms, concepts });
    else if (corpus.idf.has(language)) {
      units.push({ weight: LANGUAGE_UNIT_WEIGHT, terms: [language], concepts });
    }
    i += span;
  }

  if (CJK_CHAR.test(query)) {
    let rest = query.replace(/\s+/g, "");
    const known = cjkPhrases
      .filter(({ text }) => rest.includes(text))
      .sort((a, b) => b.text.length - a.text.length);
    for (const phrase of known) {
      if (!rest.includes(phrase.text)) continue;
      const same = known.filter(({ text }) => text === phrase.text);
      units.push({ weight: 2, terms: [], concepts: same });
      rest = rest.replaceAll(phrase.text, " ");
    }
    for (const pair of new Set(cjkPairs(rest))) {
      units.push({ weight: weightOf(CJK_PREFIX + pair), terms: [CJK_PREFIX + pair], concepts: [] });
    }
  }
  return units;
}

function unitStrength(unit: QueryUnit, features: SemanticFeatures): number {
  let best = 0;
  for (const { concept, strength } of unit.concepts) {
    best = Math.max(best, strength * (features.concepts.get(concept) ?? 0));
  }
  if (best < 1 && unit.terms.length > 0 && unit.terms.every((term) => features.terms.has(term))) {
    // With a dropped generic word ("static site") the remaining ones prove nothing.
    const complete = unit.terms.length >= unit.weight || unit.concepts.length === 0;
    if (complete) best = Math.max(best, unit.terms.length > 1 ? SCATTERED_WORDS_STRENGTH : 1);
  }
  return best;
}

/**
 * Prepares a free-text query. The returned function scores the corpus repo at an index
 * from 0 to 1; 0 means it does not cover enough of the query. Null when the query holds
 * nothing but generic words.
 */
export function createSemanticScorer(
  query: string,
  corpus: SemanticCorpus,
): ((index: number) => number) | null {
  const text = query.toLowerCase();
  const units = queryUnits(text, corpus);
  const total = units.reduce((sum, unit) => sum + unit.weight, 0);
  // A programming language alone is a filter, not a concept.
  if (!units.some((unit) => !unit.terms[0]?.startsWith(LANGUAGE_PREFIX))) return null;
  const vector = weightFeatures(computeSemanticFeatures({ fullName: "", description: text }), corpus);

  return (index) => {
    let covered = 0;
    for (const unit of units) covered += unit.weight * unitStrength(unit, corpus.features[index]);
    const coverage = covered / total;
    if (coverage < MIN_COVERAGE) return 0;
    return round(
      COVERAGE_SHARE * coverage + (1 - COVERAGE_SHARE) * corpusCosine(vector, corpus, index),
    );
  };
}

/** Readable labels for shared features: concepts first by weight, character pairs rejoined. */
function sharedConceptsOf(vector: SparseVector, features: SemanticFeatures): string[] {
  const scores = new Map<string, number>();
  let run = "";
  let runScore = 0;
  const endRun = () => {
    if (run) scores.set(run, runScore);
    run = "";
    runScore = 0;
  };
  for (const [term, weight] of vector) {
    const tf = features.terms.get(term);
    if (tf === undefined || term.startsWith(LANGUAGE_PREFIX)) continue;
    const score = weight * tf;
    if (term.startsWith(CJK_PREFIX)) {
      // Pairs keep their text order, so overlapping neighbours form the original word.
      const pair = term.slice(CJK_PREFIX.length);
      if (run && run.at(-1) === pair[0]) run += pair[1];
      else {
        endRun();
        run = pair;
      }
      runScore += score;
      continue;
    }
    const label = term.startsWith(CONCEPT_PREFIX) ? term.slice(CONCEPT_PREFIX.length) : term;
    scores.set(label, Math.max(scores.get(label) ?? 0, score));
  }
  endRun();
  return pickTerms(scores, MAX_SHARED_TERMS);
}

export interface SemanticNeighbour {
  /** Position in the corpus. */
  index: number;
  similarity: number;
  /** Strongest shared words and concepts, never empty. */
  sharedConcepts: string[];
}

/** Repos closest to the one at `target`, best first; ties keep corpus order. Linear time. */
export function findSemanticNeighbours(
  target: number,
  corpus: SemanticCorpus,
  opts: { topK: number; minSimilarity: number; exclude?: (index: number) => boolean },
): SemanticNeighbour[] {
  const features = corpus.features[target];
  if (!features || !(opts.topK > 0)) return [];
  const vector = weightFeatures(features, corpus);
  const close: Array<{ index: number; similarity: number }> = [];
  for (let index = 0; index < corpus.features.length; index++) {
    if (index === target) continue;
    const similarity = round(corpusCosine(vector, corpus, index));
    if (similarity > 0 && similarity >= opts.minSimilarity && !opts.exclude?.(index)) {
      close.push({ index, similarity });
    }
  }
  close.sort((a, b) => b.similarity - a.similarity || a.index - b.index);

  const neighbours: SemanticNeighbour[] = [];
  for (const { index, similarity } of close) {
    if (neighbours.length >= opts.topK) break;
    const sharedConcepts = sharedConceptsOf(vector, corpus.features[index]);
    // Sharing nothing but a programming language is not similarity.
    if (sharedConcepts.length > 0) neighbours.push({ index, similarity, sharedConcepts });
  }
  return neighbours;
}

// ---------------------------------------------------------------------------
// Clustering
// ---------------------------------------------------------------------------

/** Longest posting list scanned per term; keeps the strongest repos for that term. */
const MAX_POSTINGS = 200;
/** Candidates scored exactly per repo. */
const MAX_CANDIDATES = 64;
/** One shared word is often a coincidence, so sparse links need more evidence. */
const MIN_CLUSTER_SHARED_TERMS = 2;
/** Up to this many dense vectors every pair is compared; beyond it the index narrows pairs. */
const MAX_EXHAUSTIVE_DENSE = 600;

export interface RepoCluster {
  /** Most starred member, preferring repos that are not archived. */
  representative: string;
  /** All members including the representative, which comes first. */
  repos: string[];
  /** Domain terms shared by at least half of the members, strongest first. */
  labelTerms: string[];
}

export interface ClusterSimilarReposOptions {
  /** Applied to both engines when set. */
  threshold?: number;
  minClusterSize?: number;
  denseVectors?: Record<string, number[]>;
}

/**
 * Candidate pairs from a capped inverted index: O(N * terms * MAX_POSTINGS) instead
 * of comparing all pairs.
 */
function sparseCandidates(vectors: SparseVector[]): number[][] {
  const postings = new Map<string, Array<{ index: number; weight: number }>>();
  vectors.forEach((vector, index) => {
    for (const [term, weight] of vector) {
      if (term.startsWith(LANGUAGE_PREFIX)) continue;
      const list = postings.get(term);
      if (list) list.push({ index, weight });
      else postings.set(term, [{ index, weight }]);
    }
  });
  for (const list of postings.values()) {
    if (list.length <= MAX_POSTINGS) continue;
    list.sort((a, b) => b.weight - a.weight || a.index - b.index);
    list.length = MAX_POSTINGS;
  }

  return vectors.map((vector, index) => {
    const partial = new Map<number, number>();
    for (const [term, weight] of vector) {
      for (const entry of postings.get(term) ?? []) {
        if (entry.index === index) continue;
        partial.set(entry.index, (partial.get(entry.index) ?? 0) + weight * entry.weight);
      }
    }
    return [...partial]
      .sort((a, b) => b[1] - a[1] || a[0] - b[0])
      .slice(0, MAX_CANDIDATES)
      .map(([candidate]) => candidate);
  });
}

function countSharedTerms(a: SparseVector, b: SparseVector): number {
  let shared = 0;
  for (const term of a.keys()) if (b.has(term) && !term.startsWith(LANGUAGE_PREFIX)) shared++;
  return shared;
}

function labelTermsOf(members: SparseVector[]): string[] {
  const support = new Map<string, { count: number; weight: number }>();
  for (const vector of members) {
    for (const [term, weight] of vector) {
      if (term.startsWith(LANGUAGE_PREFIX)) continue;
      const entry = support.get(term) ?? { count: 0, weight: 0 };
      entry.count++;
      entry.weight += weight;
      support.set(term, entry);
    }
  }
  const required = Math.max(2, Math.ceil(members.length / 2));
  const scores = new Map<string, number>();
  for (const [term, { count, weight }] of support) {
    if (count >= required) scores.set(term, weight * count);
  }
  return pickTerms(scores, MAX_LABEL_TERMS);
}

/**
 * Groups competing or near-duplicate projects. Greedy star clustering: the repo with
 * the strongest connections becomes a center and claims its unassigned direct
 * neighbours. Every member is therefore similar to one common center, which avoids
 * the A~B~C chains that connected components would merge. Output does not depend on
 * the key order of `repos`; repos without a group are omitted.
 */
export function clusterSimilarRepos(
  repos: Record<string, Repo>,
  opts: ClusterSimilarReposOptions = {},
): RepoCluster[] {
  const minClusterSize = Math.max(2, Math.floor(opts.minClusterSize ?? 2));
  const names = Object.keys(repos).sort(compareText);
  const counts = names.map((name) => countRepoTerms(repos[name]));
  const idf = idfFromCounts(counts);
  const sparse = counts.map((c) => weightAndNormalize(c, idf));
  const dense = names.map((name) => denseVectorOf(opts.denseVectors, name));

  const neighbours = names.map(() => new Map<number, number>());
  const connect = (a: number, b: number): void => {
    if (a === b || neighbours[a].has(b)) return;
    const va = dense[a];
    const vb = dense[b];
    const useDense = va !== undefined && vb !== undefined && va.length === vb.length;
    const similarity = useDense ? cosineSimilarityDense(va, vb) : dotSparse(sparse[a], sparse[b]);
    if (similarity < (opts.threshold ?? DEFAULT_CLUSTER_THRESHOLD[useDense ? "dense" : "sparse"])) {
      return;
    }
    if (!useDense && countSharedTerms(sparse[a], sparse[b]) < MIN_CLUSTER_SHARED_TERMS) return;
    neighbours[a].set(b, similarity);
    neighbours[b].set(a, similarity);
  };

  sparseCandidates(sparse).forEach((candidates, index) => {
    for (const candidate of candidates) connect(index, candidate);
  });
  const denseIndexes = names.map((_, i) => i).filter((i) => dense[i] !== undefined);
  if (denseIndexes.length <= MAX_EXHAUSTIVE_DENSE) {
    denseIndexes.forEach((a, position) => {
      for (const b of denseIndexes.slice(position + 1)) {
        if (dense[a]?.length === dense[b]?.length) connect(a, b);
      }
    });
  }

  const starsOf = (i: number): number => repos[names[i]].stars || 0;
  const strength = neighbours.map((edges) => {
    let sum = 0;
    for (const similarity of edges.values()) sum += similarity;
    return round(sum);
  });
  const centers = names
    .map((_, i) => i)
    .sort((a, b) => strength[b] - strength[a] || starsOf(b) - starsOf(a) || a - b);

  const assigned = new Set<number>();
  const clusters: RepoCluster[] = [];
  for (const center of centers) {
    if (assigned.has(center)) continue;
    const members = [center, ...[...neighbours[center].keys()].filter((i) => !assigned.has(i))];
    if (members.length < minClusterSize) continue;
    for (const member of members) assigned.add(member);
    members.sort(
      (a, b) =>
        Number(repos[names[a]].archived) - Number(repos[names[b]].archived) ||
        starsOf(b) - starsOf(a) ||
        a - b,
    );
    clusters.push({
      representative: names[members[0]],
      repos: members.map((i) => names[i]),
      labelTerms: labelTermsOf(members.map((i) => sparse[i])),
    });
  }

  return clusters.sort(
    (a, b) => b.repos.length - a.repos.length || compareText(a.representative, b.representative),
  );
}

// ---------------------------------------------------------------------------
// Ollama client
// ---------------------------------------------------------------------------

const OLLAMA_MAX_BATCH = 16;
const DEFAULT_OLLAMA_TIMEOUT_MS = 30_000;

export type OllamaEmbeddingErrorCode =
  | "invalid_config"
  | "network"
  | "timeout"
  | "aborted"
  | "model_not_found"
  | "http_error"
  | "invalid_response";

export interface OllamaEmbeddingOptions {
  baseUrl: string;
  model: string;
  inputs: string[];
  /** Limit per HTTP request, not for the whole run. */
  timeoutMs?: number;
  signal?: AbortSignal;
}

export type OllamaEmbeddingResult =
  | { ok: true; /** One vector per input, in order. */ vectors: number[][] }
  | {
      ok: false;
      code: OllamaEmbeddingErrorCode;
      /** Developer-facing detail; the UI should localize `code` instead. */
      message: string;
      status?: number;
    };

type OllamaFailure = Extract<OllamaEmbeddingResult, { ok: false }>;

function failure(code: OllamaEmbeddingErrorCode, message: string, status?: number): OllamaFailure {
  return status === undefined ? { ok: false, code, message } : { ok: false, code, message, status };
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function isVector(value: unknown): value is number[] {
  return Array.isArray(value) && value.length > 0 && value.every((n) => Number.isFinite(n));
}

/** POSTs JSON; enforces the timeout itself in case the port ignores `timeoutMs`. */
async function postOllama(
  http: HttpPort,
  url: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
  signal: AbortSignal | undefined,
): Promise<{ ok: true; response: HttpResponse } | OllamaFailure> {
  if (signal?.aborted) return failure("aborted", "Embedding request was aborted.");
  const controller = new AbortController();
  let onAbort: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const interrupted = new Promise<OllamaFailure>((resolve) => {
    timer = setTimeout(() => {
      resolve(failure("timeout", `Ollama did not answer within ${timeoutMs} ms.`));
      controller.abort();
    }, timeoutMs);
    onAbort = () => {
      resolve(failure("aborted", "Embedding request was aborted."));
      controller.abort();
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });

  try {
    const request = http
      .request({
        url,
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        timeoutMs,
        signal: controller.signal,
      })
      .then((response) => ({ ok: true as const, response }));
    return await Promise.race([request, interrupted]);
  } catch (err) {
    const name = (err as { name?: unknown } | null)?.name;
    // The port's own timer can fire first; it surfaces as an abort nobody asked for.
    if (name === "AbortError" || name === "TimeoutError") {
      return failure("timeout", `Ollama did not answer within ${timeoutMs} ms.`);
    }
    return failure("network", err instanceof Error ? err.message : String(err));
  } finally {
    clearTimeout(timer);
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  }
}

function httpFailure(response: HttpResponse): OllamaFailure {
  const error = parseJsonObject(response.text)?.error;
  const message =
    typeof error === "string" ? error : response.text.trim().slice(0, 200) || "Empty response";
  // A missing model answers 404 with a JSON error; a missing route answers plain text.
  const missingModel = response.status === 404 && typeof error === "string" && /model/i.test(error);
  return failure(missingModel ? "model_not_found" : "http_error", message, response.status);
}

/**
 * Embeds texts with a local Ollama server. Uses `/api/embed` in batches of up to 16
 * and switches to the one-prompt-per-call `/api/embeddings` when the server predates
 * it. Never rejects: any failure resolves to `ok: false` so callers can stay on the
 * sparse engine.
 */
export async function fetchOllamaEmbeddings(
  http: HttpPort,
  opts: OllamaEmbeddingOptions,
): Promise<OllamaEmbeddingResult> {
  const base = opts.baseUrl
    .trim()
    .replace(/\/+$/, "")
    .replace(/\/(?:v1|api(?:\/(?:embed|embeddings|chat))?)$/i, "")
    .replace(/\/+$/, "");
  const model = opts.model.trim();
  if (!base || !model) return failure("invalid_config", "Ollama base URL and model are required.");

  const requested = opts.timeoutMs ?? DEFAULT_OLLAMA_TIMEOUT_MS;
  const timeoutMs = requested > 0 && Number.isFinite(requested) ? requested : DEFAULT_OLLAMA_TIMEOUT_MS;
  const vectors: number[][] = [];
  let legacy = false;

  for (let start = 0; start < opts.inputs.length; start += OLLAMA_MAX_BATCH) {
    const batch = opts.inputs.slice(start, start + OLLAMA_MAX_BATCH);

    if (!legacy) {
      const sent = await postOllama(http, `${base}/api/embed`, { model, input: batch }, timeoutMs, opts.signal);
      if (!sent.ok) return sent;
      const { response } = sent;
      if (response.status >= 200 && response.status < 300) {
        const embeddings = parseJsonObject(response.text)?.embeddings;
        if (!Array.isArray(embeddings) || embeddings.length !== batch.length || !embeddings.every(isVector)) {
          return failure("invalid_response", "Unexpected /api/embed response.", response.status);
        }
        vectors.push(...embeddings);
        continue;
      }
      const failed = httpFailure(response);
      const routeMissing = response.status === 404 || response.status === 405;
      if (!routeMissing || failed.code === "model_not_found") return failed;
      legacy = true;
    }

    for (const prompt of batch) {
      const sent = await postOllama(http, `${base}/api/embeddings`, { model, prompt }, timeoutMs, opts.signal);
      if (!sent.ok) return sent;
      const { response } = sent;
      if (response.status < 200 || response.status >= 300) return httpFailure(response);
      const embedding = parseJsonObject(response.text)?.embedding;
      if (!isVector(embedding)) {
        return failure("invalid_response", "Unexpected /api/embeddings response.", response.status);
      }
      vectors.push(embedding);
    }
  }

  if (vectors.some((v) => v.length !== vectors[0].length)) {
    return failure("invalid_response", "Embeddings have inconsistent dimensions.");
  }
  return { ok: true, vectors };
}
