import { normalizeLocale, type SupportedLocale, type Tastemaker } from "@asterism/core";
import { t } from "../i18n";

export type StarterPackId =
  | "ai-infra"
  | "systems-local-first"
  | "frontend-devtools"
  | "indie-self-hosted"
  | "consensus-allstars"
  | "cloud-devops-infra"
  | "security-systems-crypto"
  | "data-databases-analytics"
  | "creative-graphics-gamedev"
  | "mobile-desktop-craft";

export type StarterPackLocalizedText = Record<SupportedLocale, string>;

interface StarterPackDefinition {
  id: StarterPackId;
  title: StarterPackLocalizedText;
  description: StarterPackLocalizedText;
  /** Public, well-known open-source authors. Never include private accounts. */
  authors: string[];
}

export interface StarterPack extends StarterPackDefinition {
  /** Same order as `authors`, with the curator note and default weight. */
  members: Tastemaker[];
  /** Alias of `authors`, convenient for building initial tastemaker lists. */
  tastemakers: string[];
}

/**
 * One profile per curator, shared by every pack that lists them.
 * Each login was checked in December 2026: a personal (non-organization, non-bot)
 * account with at least 30 public stars. `weight` is an editorial default that
 * leans toward recently active starrers; users can tune it after applying a pack.
 */
const CURATORS: Record<string, readonly [note: string, weight: number]> = {
  "karpathy": ["nanoGPT / llm.c", 1.3],
  "ggerganov": ["llama.cpp / whisper.cpp / ggml", 1.3],
  "simonw": ["Datasette / SQLite / LLM CLI", 1.3],
  "lucidrains": ["PyTorch paper implementations", 1.2],
  "hwchase17": ["LangChain", 1],
  "jxnl": ["Instructor / structured outputs", 1],
  "ngxson": ["llama.cpp / wllama", 1.1],
  "slaren": ["llama.cpp backends", 1.1],
  "jmorganca": ["Ollama", 1.1],
  "mudler": ["LocalAI / LocalAGI", 1.1],
  "EricLBuehler": ["mistral.rs / Candle", 1],
  "winglian": ["Axolotl fine-tuning", 1.1],
  "hiyouga": ["LlamaFactory / EasyR1", 1.2],
  "WoosukKwon": ["vLLM", 1],
  "merrymercy": ["SGLang / FastChat", 1],
  "danielhanchen": ["Unsloth fine-tuning", 1],
  "tridao": ["FlashAttention / Mamba", 1],
  "steipete": ["Peekaboo / agent tooling", 1.1],
  "jlowin": ["FastMCP / Prefect", 1],
  "dsp": ["Model Context Protocol", 1],
  "samuelcolvin": ["Pydantic / Pydantic AI", 1.1],
  "pcuenca": ["Diffusers / Core ML", 1.2],
  "xenova": ["Transformers.js", 1],
  "ivanfioravanti": ["Local LLMs on MLX", 1.2],
  "sayakpaul": ["Hugging Face Diffusers", 1.1],
  "mitchellh": ["Ghostty / Terraform", 1.3],
  "BurntSushi": ["ripgrep / regex / jiff", 1.3],
  "dtolnay": ["serde / anyhow / cxx", 1],
  "steveklabnik": ["Rust / Jujutsu", 1],
  "mitsuhiko": ["Flask / MiniJinja / insta", 1],
  "andrewrk": ["Zig", 1.1],
  "kristoff-it": ["Zine / SuperHTML / Zig", 1],
  "Jarred-Sumner": ["Bun", 1],
  "penberg": ["Turso database", 1.1],
  "pvh": ["Automerge / Ink & Switch", 1],
  "zxch3n": ["Loro CRDT", 1.1],
  "dmonad": ["Yjs / y-crdt", 1],
  "josephg": ["Diamond Types / ShareJS", 1],
  "jonhoo": ["Rust for Rustaceans / inferno", 1],
  "sharkdp": ["fd / bat / hyperfine", 1],
  "ajeetdsouza": ["zoxide", 1.1],
  "justinmk": ["Neovim", 1],
  "wez": ["WezTerm", 1],
  "folke": ["lazy.nvim / LazyVim", 1],
  "tjdevries": ["Neovim / Telescope", 1],
  "orhun": ["Ratatui / git-cliff", 1.2],
  "Byron": ["gitoxide / dua-cli", 1.2],
  "joshka": ["Ratatui", 1.2],
  "kovidgoyal": ["kitty / calibre", 1],
  "antfu": ["Vite / Vue / UnoCSS", 1.3],
  "sindresorhus": ["Node.js utilities / macOS apps", 1],
  "evanw": ["esbuild", 1],
  "yyx990803": ["Vue / Vite", 1],
  "developit": ["Preact", 1.2],
  "sapphi-red": ["Vite / Rolldown", 1],
  "bluwy": ["Vite / publint", 1],
  "Boshen": ["Oxc / Rolldown", 1],
  "kdy1": ["SWC", 1.1],
  "posva": ["Pinia / Vue Router", 1.2],
  "danielroe": ["Nuxt", 1.2],
  "pi0": ["Nitro / UnJS", 1.1],
  "gaearon": ["React / Bluesky app", 1],
  "kentcdodds": ["Testing Library / Epic Web", 1],
  "TkDodo": ["TanStack Query", 1],
  "colinhacks": ["Zod", 1.2],
  "ai": ["PostCSS / Autoprefixer", 1.1],
  "argyleink": ["Open Props / CSS", 1.2],
  "devongovett": ["Parcel / Lightning CSS", 1],
  "sheremet-va": ["Vitest", 1],
  "ematipico": ["Biome / Astro", 1.1],
  "natemoo-re": ["Astro / Clack", 1.1],
  "ryansolid": ["SolidJS", 1],
  "kazupon": ["Vue I18n / gunshi", 1.2],
  "mattpocock": ["TypeScript education / ts-reset", 1],
  "dhh": ["Rails / Omarchy", 1],
  "tiangolo": ["FastAPI / Typer", 1],
  "miguelgrinberg": ["Flask / Python-SocketIO", 1],
  "louislam": ["Uptime Kuma / Dockge", 1.1],
  "dgtlmoon": ["changedetection.io", 1],
  "alextran1502": ["Immich", 1.1],
  "stonith404": ["Pocket ID / Pingvin Share", 1.1],
  "MohamedBassem": ["Karakeep", 1],
  "lissy93": ["Dashy / web-check", 1.1],
  "ChristianLempa": ["Homelab boilerplates", 1],
  "geerlingguy": ["Ansible / Raspberry Pi homelab", 1.2],
  "khuedoan": ["GitOps homelab", 1.1],
  "binwiederhier": ["ntfy", 1.1],
  "zefhemel": ["SilverBullet", 1.2],
  "tiensonqin": ["Logseq", 1.2],
  "Alkarex": ["FreshRSS", 1.1],
  "CorentinTh": ["IT Tools / Enclosed", 1.1],
  "andrasbacsai": ["Coolify", 1.1],
  "thomiceli": ["Opengist", 1],
  "m1k1o": ["neko virtual browser", 1.1],
  "transitive-bullshit": ["Agentic TypeScript tools", 1.2],
  "davidkpiano": ["XState / Stately", 1.2],
  "mrexodia": ["x64dbg / IDA Pro MCP", 1.2],
  "dguido": ["Trail of Bits / Algo VPN", 1.2],
  "insidegui": ["VirtualBuddy / WWDC for macOS", 1.2],
  "kylebarron": ["GeoArrow / lonboard", 1.2],
  "swisskyrepo": ["PayloadsAllTheThings", 1.2],
  "sundy-li": ["Databend / ClickHouse", 1.2],
  "migueldeicaza": ["SwiftTerm / SwiftGodot", 1.2],
  "patriciogonzalezvivo": ["The Book of Shaders / LYGIA", 1.2],
  "jedisct1": ["libsodium / DNSCrypt", 1.2],
  "Calinou": ["Godot Engine", 1.2],
  "aojea": ["Kubernetes networking / kind", 1.1],
  "dims": ["Kubernetes maintainer", 1],
  "jbeda": ["Kubernetes co-creator", 1],
  "jpetazzo": ["Container training", 1],
  "AkihiroSuda": ["containerd / Lima / nerdctl", 1.3],
  "crazy-max": ["Docker Buildx / Diun", 1.2],
  "tonistiigi": ["BuildKit", 1],
  "lizrice": ["eBPF / Cilium", 1],
  "javierhonduco": ["lightswitch eBPF profiler", 1],
  "bwplotka": ["Thanos / Prometheus", 1.1],
  "beorn7": ["Prometheus histograms", 1],
  "mholt": ["Caddy", 1.2],
  "francislavoie": ["Caddy", 1.1],
  "emilevauge": ["Traefik", 1],
  "ahmetb": ["kubectx / krew", 1.1],
  "stefanprodan": ["Flux / Timoni / podinfo", 1.1],
  "antonbabenko": ["Terraform AWS modules", 1.1],
  "rakyll": ["hey / gops / observability", 1.1],
  "bradfitz": ["Tailscale / Go / Perkeep", 1],
  "crawshaw": ["Tailscale", 1],
  "caniszczyk": ["CNCF landscape", 1.1],
  "saschagrunert": ["CRI-O / Kubernetes", 1],
  "FiloSottile": ["age / mkcert / Go crypto", 1.3],
  "tarcieri": ["RustCrypto", 1.1],
  "cpu": ["rustls", 1.1],
  "veorq": ["BLAKE3 / SipHash", 1.1],
  "rot256": ["Cryptography / zero-knowledge", 1],
  "drwetter": ["testssl.sh", 1],
  "domenukk": ["LibAFL / AFL++", 1],
  "vanhauser-thc": ["AFL++ / THC-Hydra", 1],
  "disconnect3d": ["pwndbg", 1],
  "ret2libc": ["Rizin / Cutter", 1],
  "williballenthin": ["capa / FLOSS", 1.2],
  "horsicq": ["Detect It Easy", 1.1],
  "WerWolv": ["ImHex", 1],
  "hasherezade": ["PE-bear / PE-sieve", 1],
  "stevemk14ebr": ["PolyHook / reversing", 1],
  "saelo": ["Exploit research / Fuzzilli", 1],
  "mimoo": ["Applied cryptography", 1],
  "ZehMatt": ["x64dbg / zasm", 1],
  "hannes": ["DuckDB", 1.1],
  "Mytherin": ["DuckDB", 1],
  "carlopi": ["DuckDB-Wasm", 1],
  "Maxxen": ["DuckDB spatial", 1],
  "alexey-milovidov": ["ClickHouse", 1.1],
  "asg017": ["sqlite-vec", 1],
  "psanford": ["SQLite VFS / wormhole-william", 1.1],
  "otoolep": ["rqlite", 1],
  "ankane": ["pgvector / PgHero", 1.1],
  "michelp": ["pgsodium / pgjwt", 1],
  "NikolayS": ["Postgres tooling", 1.1],
  "jwills": ["dbt-duckdb", 1.1],
  "wesm": ["pandas / Apache Arrow", 1.3],
  "ritchie46": ["Polars", 1],
  "MarcoGorelli": ["Narwhals / Polars", 1],
  "xhochy": ["Apache Arrow / Parquet", 1],
  "skyzh": ["mini-lsm", 1],
  "sunng87": ["GreptimeDB / pgwire", 1.1],
  "eatonphil": ["Database internals", 1],
  "mrdoob": ["three.js", 1.3],
  "donmccurdy": ["glTF Transform / three.js", 1],
  "gkjohnson": ["three-mesh-bvh / path tracing", 1.1],
  "sunag": ["three.js TSL", 1.1],
  "CodyJasonBennett": ["three.js / react-three-fiber", 1.1],
  "greggman": ["WebGPU Fundamentals / twgl.js", 1],
  "mrDIMAS": ["Fyrox engine", 1],
  "kvark": ["wgpu / blade", 1],
  "grovesNL": ["wgpu / glow / glyphon", 1.2],
  "cwfitzgerald": ["wgpu", 1],
  "raysan5": ["raylib", 1.1],
  "floooh": ["sokol", 1],
  "ocornut": ["Dear ImGui", 1.1],
  "bkaradzic": ["bgfx", 1],
  "SaschaWillems": ["Vulkan samples", 1.1],
  "BrunoLevy": ["learn-fpga / Geogram", 1.1],
  "isaac-mason": ["recast-navigation-js", 1.1],
  "erincatto": ["Box2D", 1.1],
  "keijiro": ["Unity graphics experiments", 1],
  "emilk": ["egui / Rerun", 1],
  "lucasfernog": ["Tauri", 1],
  "FabianLars": ["Tauri plugins", 1],
  "amrbashir": ["Tauri", 1.2],
  "JakeWharton": ["Android / Kotlin libraries", 1],
  "chrisbanes": ["Haze / Jetpack Compose", 1.1],
  "skydoves": ["Compose libraries", 1],
  "swankjesse": ["OkHttp / Okio", 1],
  "filiph": ["Flutter / Dart", 1],
  "leoafarias": ["FVM / Mix for Flutter", 1],
  "kmagiera": ["React Native Gesture Handler", 1.1],
  "tomekzaw": ["React Native Reanimated", 1.1],
  "mrousavy": ["VisionCamera / MMKV", 1.1],
  "nandorojo": ["Solito / Moti / Zeego", 1.1],
  "mattt": ["Swift libraries / iMCP", 1.1],
  "onevcat": ["Kingfisher", 1.1],
  "nikitabobko": ["AeroSpace window manager", 1.1],
  "p0deje": ["Maccy", 1.1],
  "krzyzanowskim": ["CryptoSwift / STTextView", 1.1],
  "mattmassicotte": ["Swift concurrency", 1.1],
  "Caldis": ["Mos", 1.2],
};

const STARTER_PACK_DEFINITIONS: readonly StarterPackDefinition[] = [
  {
    id: "ai-infra",
    title: {
      "zh-TW": "AI 基礎設施與本機推論",
      "zh-CN": "AI 基础设施与本地推理",
      en: "AI Infrastructure & Local Inference",
      ja: "AI インフラとローカル推論",
      ko: "AI 인프라 및 로컬 추론",
    },
    description: {
      "zh-TW": "追蹤模型訓練、推論引擎、Agent 框架與 LLM 工具鏈的核心開源作者。",
      "zh-CN": "追踪模型训练、推理引擎、Agent 框架与 LLM 工具链的核心开源作者。",
      en: "Follow core open-source builders behind model training, inference engines, agents, and LLM tooling.",
      ja: "モデル学習、推論エンジン、エージェント、LLM ツールの主要なオープンソース開発者をフォローします。",
      ko: "모델 학습, 추론 엔진, 에이전트, LLM 도구를 만드는 핵심 오픈소스 개발자를 팔로우합니다.",
    },
    authors: [
      "karpathy",
      "ggerganov",
      "simonw",
      "lucidrains",
      "hwchase17",
      "jxnl",
      "ngxson",
      "slaren",
      "jmorganca",
      "mudler",
      "EricLBuehler",
      "winglian",
      "hiyouga",
      "WoosukKwon",
      "merrymercy",
      "danielhanchen",
      "tridao",
      "steipete",
      "jlowin",
      "dsp",
      "samuelcolvin",
      "pcuenca",
      "xenova",
      "ivanfioravanti",
      "sayakpaul",
    ],
  },
  {
    id: "systems-local-first",
    title: {
      "zh-TW": "系統程式與本地優先",
      "zh-CN": "系统编程与本地优先",
      en: "Systems Programming & Local-First",
      ja: "システムプログラミングとローカルファースト",
      ko: "시스템 프로그래밍 및 로컬 우선",
    },
    description: {
      "zh-TW": "聚焦 Rust、資料庫、終端機工具與本地優先架構的實務派作者。",
      "zh-CN": "聚焦 Rust、数据库、终端工具与本地优先架构的务实作者。",
      en: "Practitioners building Rust tooling, databases, terminals, and local-first architecture.",
      ja: "Rust、データベース、ターミナルツール、ローカルファースト設計を実践する開発者。",
      ko: "Rust, 데이터베이스, 터미널 도구, 로컬 우선 아키텍처를 만드는 실무 개발자.",
    },
    authors: [
      "mitchellh",
      "BurntSushi",
      "dtolnay",
      "steveklabnik",
      "mitsuhiko",
      "andrewrk",
      "kristoff-it",
      "Jarred-Sumner",
      "penberg",
      "pvh",
      "zxch3n",
      "dmonad",
      "josephg",
      "jonhoo",
      "sharkdp",
      "ajeetdsouza",
      "justinmk",
      "wez",
      "folke",
      "tjdevries",
      "orhun",
      "Byron",
      "joshka",
      "kovidgoyal",
    ],
  },
  {
    id: "frontend-devtools",
    title: {
      "zh-TW": "前端工程與開發者工具",
      "zh-CN": "前端工程与开发者工具",
      en: "Frontend Engineering & Developer Tools",
      ja: "フロントエンド工学と開発者ツール",
      ko: "프론트엔드 엔지니어링 및 개발자 도구",
    },
    description: {
      "zh-TW": "涵蓋建置工具、框架、CLI 與 DX 生態的活躍前端開源作者。",
      "zh-CN": "涵盖构建工具、框架、CLI 与 DX 生态的活跃前端开源作者。",
      en: "Active frontend maintainers across bundlers, frameworks, CLIs, and developer experience.",
      ja: "バンドラ、フレームワーク、CLI、開発者体験を支えるアクティブなフロントエンド開発者。",
      ko: "번들러, 프레임워크, CLI, 개발자 경험을 만드는 활발한 프론트엔드 메인테이너.",
    },
    authors: [
      "antfu",
      "sindresorhus",
      "evanw",
      "yyx990803",
      "developit",
      "sapphi-red",
      "bluwy",
      "Boshen",
      "kdy1",
      "posva",
      "danielroe",
      "pi0",
      "gaearon",
      "kentcdodds",
      "TkDodo",
      "colinhacks",
      "ai",
      "argyleink",
      "devongovett",
      "sheremet-va",
      "ematipico",
      "natemoo-re",
      "ryansolid",
      "kazupon",
      "mattpocock",
    ],
  },
  {
    id: "indie-self-hosted",
    title: {
      "zh-TW": "獨立開發與自架服務",
      "zh-CN": "独立开发与自托管服务",
      en: "Indie Builders & Self-Hosted Services",
      ja: "インディー開発とセルフホストサービス",
      ko: "인디 개발자 및 셀프 호스팅 서비스",
    },
    description: {
      "zh-TW": "關注自架服務、生活化工具與獨立維護專案的長期主義作者。",
      "zh-CN": "关注自托管服务、生活化工具与独立维护项目的长期主义作者。",
      en: "Long-term maintainers focused on self-hosted services, practical tools, and independent projects.",
      ja: "セルフホスト、実用的なツール、個人で長く維持されるプロジェクトに取り組む開発者。",
      ko: "셀프 호스팅 서비스, 실용 도구, 독립적으로 오래 유지되는 프로젝트를 만드는 개발자.",
    },
    authors: [
      "simonw",
      "sindresorhus",
      "dhh",
      "tiangolo",
      "miguelgrinberg",
      "louislam",
      "dgtlmoon",
      "alextran1502",
      "stonith404",
      "MohamedBassem",
      "lissy93",
      "ChristianLempa",
      "geerlingguy",
      "khuedoan",
      "binwiederhier",
      "zefhemel",
      "tiensonqin",
      "Alkarex",
      "CorentinTh",
      "andrasbacsai",
      "thomiceli",
      "m1k1o",
    ],
  },
  {
    id: "consensus-allstars",
    title: {
      "zh-TW": "跨領域共識精選",
      "zh-CN": "跨领域共识精选",
      en: "Consensus All-Stars",
      ja: "分野横断コンセンサス精鋭",
      ko: "분야 통합 컨센서스 올스타",
    },
    description: {
      "zh-TW": "近期頻繁按星的跨領域開源作者，套用後第一次同步就更容易出現多人共同星標的共識訊號。",
      "zh-CN": "近期频繁加星的跨领域开源作者，应用后首次同步就更容易出现多人共同星标的共识信号。",
      en: "Frequent recent starrers from many fields, chosen so overlapping stars are more likely to show up from your first sync.",
      ja: "最近よくスターを付けている各分野の開発者。初回同期から複数人のスターが重なるシグナルが出やすくなります。",
      ko: "최근 스타를 자주 누르는 여러 분야의 개발자. 첫 동기화부터 겹치는 컨센서스 신호가 나올 가능성을 높입니다.",
    },
    authors: [
      "simonw",
      "lucidrains",
      "transitive-bullshit",
      "antfu",
      "danielroe",
      "orhun",
      "davidkpiano",
      "mrexodia",
      "dguido",
      "ivanfioravanti",
      "insidegui",
      "kylebarron",
      "joshka",
      "swisskyrepo",
      "colinhacks",
      "sundy-li",
      "migueldeicaza",
      "patriciogonzalezvivo",
      "geerlingguy",
      "Byron",
      "hiyouga",
      "kazupon",
      "jedisct1",
      "developit",
      "Calinou",
    ],
  },
  {
    id: "cloud-devops-infra",
    title: {
      "zh-TW": "雲原生、DevOps 與分散式系統",
      "zh-CN": "云原生、DevOps 与分布式系统",
      en: "Cloud Native, DevOps & Distributed Systems",
      ja: "クラウドネイティブ・DevOps・分散システム",
      ko: "클라우드 네이티브·DevOps·분산 시스템",
    },
    description: {
      "zh-TW": "Kubernetes、容器、eBPF、網路、可觀測性與基礎設施即程式碼的核心維護者。",
      "zh-CN": "Kubernetes、容器、eBPF、网络、可观测性与基础设施即代码的核心维护者。",
      en: "Maintainers across Kubernetes, containers, eBPF, networking, observability, and infrastructure as code.",
      ja: "Kubernetes、コンテナ、eBPF、ネットワーク、可観測性、IaC を支えるメンテナー。",
      ko: "Kubernetes, 컨테이너, eBPF, 네트워킹, 관측성, IaC를 이끄는 메인테이너.",
    },
    authors: [
      "aojea",
      "dims",
      "jbeda",
      "jpetazzo",
      "AkihiroSuda",
      "crazy-max",
      "tonistiigi",
      "lizrice",
      "javierhonduco",
      "bwplotka",
      "beorn7",
      "mholt",
      "francislavoie",
      "emilevauge",
      "ahmetb",
      "stefanprodan",
      "antonbabenko",
      "rakyll",
      "bradfitz",
      "crawshaw",
      "caniszczyk",
      "saschagrunert",
    ],
  },
  {
    id: "security-systems-crypto",
    title: {
      "zh-TW": "資安、逆向工程與密碼學",
      "zh-CN": "安全、逆向工程与密码学",
      en: "Security, Reverse Engineering & Cryptography",
      ja: "セキュリティ・リバースエンジニアリング・暗号",
      ko: "보안·리버스 엔지니어링·암호학",
    },
    description: {
      "zh-TW": "專注二進位分析、模糊測試、防禦工具與現代密碼學實作的工程師。",
      "zh-CN": "专注二进制分析、模糊测试、防御工具与现代密码学实现的工程师。",
      en: "Engineers working on binary analysis, fuzzing, defensive tooling, and modern cryptography.",
      ja: "バイナリ解析、ファジング、防御ツール、現代暗号の実装に取り組むエンジニア。",
      ko: "바이너리 분석, 퍼징, 방어 도구, 현대 암호 구현에 집중하는 엔지니어.",
    },
    authors: [
      "FiloSottile",
      "tarcieri",
      "cpu",
      "jedisct1",
      "veorq",
      "rot256",
      "drwetter",
      "domenukk",
      "vanhauser-thc",
      "disconnect3d",
      "dguido",
      "ret2libc",
      "mrexodia",
      "williballenthin",
      "horsicq",
      "WerWolv",
      "swisskyrepo",
      "hasherezade",
      "stevemk14ebr",
      "saelo",
      "mimoo",
      "ZehMatt",
    ],
  },
  {
    id: "data-databases-analytics",
    title: {
      "zh-TW": "資料工程、資料庫與分析引擎",
      "zh-CN": "数据工程、数据库与分析引擎",
      en: "Data Engineering, Databases & Analytics",
      ja: "データエンジニアリング・データベース・分析",
      ko: "데이터 엔지니어링·데이터베이스·분석",
    },
    description: {
      "zh-TW": "DuckDB、ClickHouse、SQLite、Postgres、Arrow 與 DataFrame 生態的活躍作者。",
      "zh-CN": "DuckDB、ClickHouse、SQLite、Postgres、Arrow 与 DataFrame 生态的活跃作者。",
      en: "Active builders across DuckDB, ClickHouse, SQLite, Postgres, Arrow, and dataframe libraries.",
      ja: "DuckDB、ClickHouse、SQLite、Postgres、Arrow、DataFrame 周辺の開発者。",
      ko: "DuckDB, ClickHouse, SQLite, Postgres, Arrow, DataFrame 생태계의 활발한 개발자.",
    },
    authors: [
      "simonw",
      "hannes",
      "Mytherin",
      "carlopi",
      "Maxxen",
      "alexey-milovidov",
      "asg017",
      "psanford",
      "otoolep",
      "ankane",
      "michelp",
      "NikolayS",
      "jwills",
      "wesm",
      "ritchie46",
      "MarcoGorelli",
      "xhochy",
      "skyzh",
      "sunng87",
      "sundy-li",
      "eatonphil",
      "kylebarron",
    ],
  },
  {
    id: "creative-graphics-gamedev",
    title: {
      "zh-TW": "圖形學、創意程式與遊戲引擎",
      "zh-CN": "图形学、创意编程与游戏引擎",
      en: "Graphics, Creative Coding & Game Engines",
      ja: "グラフィックス・クリエイティブコーディング・ゲームエンジン",
      ko: "그래픽스·크리에이티브 코딩·게임 엔진",
    },
    description: {
      "zh-TW": "WebGL／WebGPU、three.js、Shader、遊戲引擎與視覺工具的作者。",
      "zh-CN": "WebGL/WebGPU、three.js、Shader、游戏引擎与视觉工具的作者。",
      en: "Builders of WebGL/WebGPU, three.js, shaders, game engines, and visual tools.",
      ja: "WebGL/WebGPU、three.js、シェーダー、ゲームエンジン、ビジュアルツールの開発者。",
      ko: "WebGL/WebGPU, three.js, 셰이더, 게임 엔진, 비주얼 도구를 만드는 개발자.",
    },
    authors: [
      "mrdoob",
      "donmccurdy",
      "gkjohnson",
      "sunag",
      "CodyJasonBennett",
      "greggman",
      "mrDIMAS",
      "kvark",
      "grovesNL",
      "cwfitzgerald",
      "raysan5",
      "floooh",
      "ocornut",
      "bkaradzic",
      "SaschaWillems",
      "BrunoLevy",
      "patriciogonzalezvivo",
      "Calinou",
      "isaac-mason",
      "erincatto",
      "keijiro",
      "emilk",
    ],
  },
  {
    id: "mobile-desktop-craft",
    title: {
      "zh-TW": "桌面與行動端開發",
      "zh-CN": "桌面与移动端开发",
      en: "Mobile & Desktop Craft",
      ja: "モバイル・デスクトップ開発",
      ko: "모바일·데스크톱 개발",
    },
    description: {
      "zh-TW": "Tauri、Swift、Kotlin、Flutter、React Native 與原生桌面工具的開發者。",
      "zh-CN": "Tauri、Swift、Kotlin、Flutter、React Native 与原生桌面工具的开发者。",
      en: "Developers working with Tauri, Swift, Kotlin, Flutter, React Native, and native desktop utilities.",
      ja: "Tauri、Swift、Kotlin、Flutter、React Native、ネイティブデスクトップツールの開発者。",
      ko: "Tauri, Swift, Kotlin, Flutter, React Native, 네이티브 데스크톱 도구 개발자.",
    },
    authors: [
      "lucasfernog",
      "FabianLars",
      "amrbashir",
      "JakeWharton",
      "chrisbanes",
      "skydoves",
      "swankjesse",
      "filiph",
      "leoafarias",
      "kmagiera",
      "tomekzaw",
      "mrousavy",
      "nandorojo",
      "mattt",
      "onevcat",
      "insidegui",
      "nikitabobko",
      "p0deje",
      "migueldeicaza",
      "krzyzanowskim",
      "mattmassicotte",
      "Caldis",
    ],
  },
] as const;

export const STARTER_PACKS: readonly StarterPack[] = STARTER_PACK_DEFINITIONS.map((pack) => ({
  ...pack,
  authors: [...pack.authors],
  tastemakers: [...pack.authors],
  members: pack.authors.map((login) => {
    const [note, weight] = CURATORS[login];
    return { login, note, weight };
  }),
}));

export const STARTER_PACKS_BY_ID: Record<string, StarterPack> = Object.fromEntries(
  STARTER_PACKS.map((pack) => [pack.id, pack]),
);

export const MAX_FOLLOWING_IMPORT = 50;

const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;

function normalizeLogin(raw: unknown): string {
  return String(raw ?? "")
    .trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, "")
    .replace(/^@/, "")
    .replace(/\/.*$/, "");
}

function isValidLogin(login: string): boolean {
  return GITHUB_LOGIN_RE.test(login);
}

export function getStarterPack(id: string): StarterPack | undefined {
  return STARTER_PACKS_BY_ID[id];
}

export function getStarterPackText(
  pack: StarterPack,
  field: "title" | "description",
  locale: SupportedLocale | string,
): string {
  const norm = normalizeLocale(locale, "zh-TW");
  return pack[field][norm] ?? pack[field]["zh-TW"] ?? pack[field].en;
}

export function listStarterPacks(locale: SupportedLocale | string): Array<{
  id: StarterPackId;
  title: string;
  description: string;
  authors: string[];
  members: Tastemaker[];
}> {
  return STARTER_PACKS.map((pack) => ({
    id: pack.id,
    title: getStarterPackText(pack, "title", locale),
    description: getStarterPackText(pack, "description", locale),
    authors: [...pack.authors],
    members: pack.members.map((member) => ({ ...member })),
  }));
}

export function buildStarterPackTastemakers(
  pack: StarterPack,
  locale: SupportedLocale | string = "zh-TW",
): Tastemaker[] {
  const title = getStarterPackText(pack, "title", locale);
  return pack.members.map(({ login, note, weight }) => ({
    login,
    note: `Starter Pack · ${title} · ${note}`,
    weight,
  }));
}

export interface FollowingImportResult {
  username: string;
  logins: string[];
  totalReturned: number;
  truncated: boolean;
}

export interface FollowingClientLike {
  fetchFollowing(login: string, maxPages?: number): Promise<string[]>;
}

/** Machine-readable codes for failures raised while importing a following list. */
export const FOLLOWING_IMPORT_ERROR_CODES = {
  invalidGithubLogin: "invalidGithubLogin",
} as const;

export type FollowingImportErrorCode =
  (typeof FOLLOWING_IMPORT_ERROR_CODES)[keyof typeof FOLLOWING_IMPORT_ERROR_CODES];

/**
 * Error raised by the following import helpers. It carries a stable `code` so callers can
 * translate it, plus a message that is already localized for the requested locale.
 */
export class FollowingImportError extends Error {
  readonly code: FollowingImportErrorCode;

  constructor(code: FollowingImportErrorCode, locale: SupportedLocale | string) {
    super(followingImportErrorMessage(code, locale));
    this.name = "FollowingImportError";
    this.code = code;
  }
}

/** Translates a following-import error code into the message shown to the user. */
export function followingImportErrorMessage(
  code: FollowingImportErrorCode,
  locale: SupportedLocale | string,
): string {
  switch (code) {
    case FOLLOWING_IMPORT_ERROR_CODES.invalidGithubLogin:
      return t(normalizeLocale(locale, "zh-TW"), "toast.invalidGithubLogin");
    default:
      return code;
  }
}

/**
 * Calls the core GitHubClient.fetchFollowing implementation and normalizes/dedupes
 * the logins, capped to protect API budgets and keep cold-start lists focused.
 */
export async function fetchFollowingLogins(
  client: FollowingClientLike,
  rawUsername: string,
  opts: { limit?: number; maxPages?: number; locale?: SupportedLocale | string } = {},
): Promise<FollowingImportResult> {
  const username = normalizeLogin(rawUsername);
  if (!isValidLogin(username)) {
    throw new FollowingImportError(
      FOLLOWING_IMPORT_ERROR_CODES.invalidGithubLogin,
      // Callers should pass their UI locale. The default matches the app-wide
      // fallback locale and keeps the message free of hard-coded text.
      opts.locale ?? "zh-TW",
    );
  }
  const limit = Math.max(1, Math.min(MAX_FOLLOWING_IMPORT, opts.limit ?? MAX_FOLLOWING_IMPORT));
  const fetched = await client.fetchFollowing(username, opts.maxPages ?? 1);
  const seen = new Set<string>();
  const logins: string[] = [];
  const all = Array.isArray(fetched) ? fetched : [];
  for (const raw of all) {
    const login = normalizeLogin(raw);
    if (!isValidLogin(login)) continue;
    const key = login.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    if (logins.length < limit) logins.push(login);
  }
  return {
    username,
    logins,
    totalReturned: all.length,
    truncated: seen.size > logins.length,
  };
}
