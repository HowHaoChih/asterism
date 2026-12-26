# Asterism

**别让 GitHub 星标变成再也不会打开的坟场。关注你信得过眼光的开发者，看他们最近都在收藏什么，再用本地优先的工具整理好。支持网页版和桌面版（Tauri v2）。**

[![MIT 许可证](https://img.shields.io/badge/license-MIT-64748b)](LICENSE)

[下载稳定版 v0.2.7](https://github.com/HowHaoChih/asterism/releases/tag/v0.2.7) · [v0.3.0-beta.1 预发行版说明](CHANGELOG.md#030-beta1---2026-12-27)

[English](README.md) · [繁體中文](README.zh-TW.md) · **简体中文** · [日本語](README.ja.md) · [한국어](README.ko.md)

![Asterism 探索页，展示你关注的策展人最近加星的项目](docs/screenshots/hero-explore-dark.png)

GitHub Trending 太吵，随手点的星标又常常石沉大海。Asterism 把这件事拉回更舒服的节奏：关注几位眼光靠谱的开发者，看看大家的关注点在哪里重合，把真正值得看的项目读透，再收进能和 GitHub 双向同步的收藏库。

无需注册账号，没有云端后台，也不做遥测。数据留在自己设备上，用不用 AI 全凭你决定。

## 为什么值得一试

### 1. 看信号，不追噪音

“探索”把你关注的开发者最近加的星标收拢成四条信息流：

- **共识信号**：同一时间段内有多人加星的项目（默认看最近 14 天）。
- **独家宝藏**：星数不高、目前只有一个人发现的项目。
- **为你推荐**：基于共同星标、主题和可编辑的品味记忆推荐。
- **趋势前沿**：快速增长的项目，支持看全站排行或按兴趣排序。

按 `F` 进入**专注分诊**，屏幕上一次只留一个项目：`S` 收录、`X` 跳过、`Z` 撤销。没空细刷时，**每日策展简报**会给出今天最值得做的最多三件事；**本周周报**把一周重点浓缩成一页；**信号守望**则按你的语言、主题和策展人数规则发出未读提醒（桌面版可选系统通知，默认关闭）。

不知道先关注谁？从 **10 组 Starter Packs（共 205 位开源策展人）** 起步，或直接导入你在 GitHub 上关注的人，再用**发掘人物**往外拓展两层。

![星群图，展示你与关注策展人之间的品味重合](docs/screenshots/constellation-dark.png)

星群图会把品味接近的人拉得更近，点击连线就能看到共同加星的项目。想跟某个人对照一下？**品味双生**可以直接对比你的收藏库和对方的公开星标。

### 2. 读得进去，也记得住

在任意项目上按 `Enter` 即可拉开深度解读抽屉。如果配好了 API 密钥（或本地跑着 Ollama），代理会在固定的工具额度内查看 README、依赖清单、近期提交和你的收藏库，生成带依据的简报；不接模型时，也会自动切换成规则简报。

- **五种原生 AI 协议**：OpenAI Responses、OpenAI 兼容 Chat、Anthropic、Gemini 和本地 Ollama。
- **安全的 README 阅读器**：一律渲染为纯 React 元素，原文里夹带的 HTML 不会执行。
- **个人笔记模板**：内置五套结构化 Markdown 模板（收藏原因、试用计划、上线风险、安全与许可、首次贡献），插入时不会覆盖你已经写好的内容。
- **不靠模型也能评估**：项目生命力评级（A+ 到 F）、供应链检查清单（查不到的地方会明说）、支持导出 ADR 的选型评分表、`package.json`／`Cargo.toml`／`pyproject.toml`／`go.mod` 依赖比对及 CycloneDX／SPDX SBOM 导出、更新日志阅读器，以及找新手 Issue 的贡献雷达和贡献蓝图。
- **真正会回看的研读清单**：用**专注时段**（15 分钟到 2 小时）配计时器和阅读记录把项目读完；靠**间隔复习**提醒当初为什么收藏；通过**每周回顾向导**或**上次访问后的变化**快速收尾。

> 健康度与供应链评分只是判断起点，不能替代正式安全审计或法律意见。

![深度解读抽屉，显示结论、亮点与社区讨论](docs/screenshots/triage-drawer-dark.png)

### 3. 扛得住 5,000+ 星标的本地收藏库

“我的清单”把 GitHub 星标和 Asterism 里收录的项目合在一起管理。借助窗口化列表渲染和优化后的重叠计算，就算存了 **5,000 多颗星标**，滚动和筛选依然顺畅。

- **规则式智能合集**：按主题、语言、许可证类型、星数、活跃时间、是否有笔记、标签或列表定规则，自动随收藏库更新，绝不碰你手动维护的合集。
- **快速收录**：把 Markdown、列表、表格、聊天记录甚至终端输出整段粘进来。单次最多提取 **500 个 GitHub 仓库**（支持完整链接、SSH remote、Issue／PR／Discussion 链接和 `owner/repo`），正文中不确定的纯文本名称会先标出来让你确认，疑似密钥的文本会自动打码，再批量放进收藏库、探索或研读清单。
- **搜索与整理**：本地语义 + 条件搜索（如 `lang:rust #cli stars:>500`）、语言光谱筛选、处理归档／陈旧／重复工具的清理工作室，以及先预览后应用、随时可撤销的自动规则。
- **导入、版本雷达与同步**：支持先预览再导入 GitHub Star Lists（可选新建或并入合集）、Awesome List、浏览器书签、CSV、OPML 和 Astral 导出。**版本雷达**帮你盯新版本；星标、关注、可选启用的 Star Lists 和私有 Gist（带删除墓碑记录，不含任何密钥）都能保持同步。Gist 同步对话框会先预览差异，也能一并带上研读清单、智能合集和界面偏好。

![星标管理界面，包含智能列表、健康度评分与条件搜索](docs/screenshots/star-manager-dark.png)

几个工具功能重叠、拿不准留哪个？并排对比星数、更新状态、许可证和主题，马上就有答案。

![并排对比相似仓库的星数、更新状态、许可证与主题](docs/screenshots/compare-matrix-dark.png)

### 4. 分享、换设备与隐私掌控，都由你说了算

- **分享与导出**：三款主题的分享卡和开源品味护照（SVG／2× PNG）、12 周策展热力图、Awesome List README、静态展示页、RSS／Atom／JSON 订阅源、Collection Bundle、CSV／JSON 数据导出、Obsidian／Logseq 笔记库、OPML 以及第三方许可声明草稿。
- **偏好包（Preferences Pack）**：把语言、主题、强调色、阅读字号、减少动效、列表密度、每周目标和引导清单状态打包成不到 1 KB 的 JSON 文件（`asterism.preferences.v1`），跨设备导入前先预览。格式内没有自由文本、没有凭据，也不会打开任何 GitHub 写入开关。
- **隐私足迹**：**设置 → 本地数据与隐私**会列出设备上存了什么、占多少空间，并提示需要留意的地方（例如浏览器中未加密的密钥）；只读取、不外传。
- **Tauri v2 桌面版**：共用同一套界面，额外提供系统密钥链、可预览的本地快照轮换、存储健康与清理、脱敏诊断报告、笔记库直接导出到文件夹、系统托盘、原生通知以及可选全局快捷键（默认关闭）。
- **五种语言一键切换**：界面和 AI 输出同步支持简体中文、繁体中文、English、日本語和 한국어。

## 快速开始

环境要求：**Node.js 22.12+**、**pnpm 12.10+**；桌面版另需 Rust stable 与[各平台前置组件](apps/desktop/README.md#prerequisites)。

```bash
git clone https://github.com/HowHaoChih/asterism.git
cd asterism && pnpm install
pnpm dev            # 网页版：http://127.0.0.1:5173
```

要直接启动桌面版，把最后一行换成 `pnpm desktop:dev`。

Asterism 自带演示快照，没有 Token 也能先体验一圈。想换成自己的数据时：

1. 在“**设置**”里填写 GitHub 用户名（建议顺便配好 Token）。
2. 在“**人物**”里选一组 Starter Pack，或导入你在 GitHub 上关注的人。
3. 点击“**同步星标**”，切到“**探索**”按 `F` 即可开始分诊。

从其他工具迁过来？到“**我的清单**”点“**导入星标**”就行。

## 日常快捷键与主题

| 按键 | 功能 |
| --- | --- |
| `J`／`K` | 向下／向上移动 |
| `Enter` | 打开深度解读抽屉 |
| `F` | 在探索页开始专注分诊 |
| `S`／`X`／`Z` | 在探索页收录／跳过／撤销 |
| `V` | 选中项目用于批量操作 |
| `Cmd`／`Ctrl` + `K` | 打开命令面板（每周回顾、上次访问后的变化、各工具） |
| `Alt` + `1`–`4` | 切换探索、我的清单、人物、设置 |
| `?` | 搜索全部快捷键 |

侧边栏随时可以切换深色与浅色主题。

![暖色调浅色主题下的探索页](docs/screenshots/explore-light.png)

## 配置

### GitHub Token

配置 Token 后，GitHub API 限额会从每小时 60 次提升到 5,000 次。只读数据的话，用具备“公共仓库只读”权限的 fine-grained token 就够；若要同步更改回 GitHub，请开通 **Starring**、**Followers** 和 **Gists** 的读写权限。同步 Star Lists 则需要带 `user` scope 的 classic token。剩余额度与重置时间可在“**设置 → GitHub 同步额度**”查看。

### AI 提供商与环境变量

在“**设置**”中选择提供商后可以直接填写密钥，也可以在启动前通过终端或系统环境变量注入（Asterism **不会**自动加载 `.env` 文件）：

| 提供商 | 协议 | 环境变量 |
| --- | --- | --- |
| OpenAI | `openai-responses` | `OPENAI_API_KEY` |
| Anthropic | `anthropic` | `ANTHROPIC_API_KEY` |
| Google Gemini | `gemini` | `GEMINI_API_KEY`（或 `GOOGLE_API_KEY`） |
| DeepSeek | `openai-chat` | `DEEPSEEK_API_KEY` |
| MiniMax | `openai-chat` | `MINIMAX_API_KEY` |
| OpenRouter | `openai-chat` | `OPENROUTER_API_KEY` |
| xAI | `openai-chat` | `XAI_API_KEY` |
| Ollama | `ollama` | 无需密钥（可选 `OLLAMA_HOST`） |
| 自定义端点 | 自行选择 | `ASTERISM_LLM_API_KEY` |

如果将自定义 OpenAI 兼容端点设为 `https://api.groq.com`，代理层也会自动限定并支持 `GROQ_API_KEY`。完整变量清单（含 `ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS` 与桌面版专用 `ASTERISM_FOLLOW_CONFIG`）见 [`.env.example`](.env.example)。如果想用文件管理关注列表与 AI 配置，把 [`config/follow.example.json`](config/follow.example.json) 复制为 `config/follow.json` 即可（已加入 `.gitignore`）。

### 运行模式

| | 静态网页 | 本地网页 | 桌面版 |
| --- | --- | --- | --- |
| **启动方式** | `pnpm build` 后部署 `apps/web/dist` | `pnpm dev` 或 `pnpm start` | `pnpm desktop:dev` 或安装包 |
| **数据位置** | IndexedDB | IndexedDB | 应用数据目录中的文件 |
| **手动输入密钥** | 浏览器存储（未加密） | 浏览器存储（未加密） | 操作系统密钥链 |
| **环境变量密钥** | 不可用 | 由本地服务器注入 | 由原生层注入 |
| **网络连接** | 浏览器直连（受 CORS 限制） | 经本地代理 | 经原生代理 |

本地服务器没有登录认证，请只在 `localhost` 上运行，不要暴露到外部网络。

## 备份、隐私与安全边界

- **不含凭据的备份**：JSON 备份包含收藏库、笔记和决策记录，绝不含 API 密钥或 Token。**备份文件体检与修复**会在导入前检查、修复并遮盖疑似密钥的内容。JSON 备份不含研读清单、复习进度、信号守望等本地记录；Gist 同步对话框可带上研读清单、智能合集和界面偏好，复习进度、信号守望等其他记录仍留在本机。如果两个标签页／窗口同时编辑，较旧的一端会暂停保存并保留恢复副本，不会覆盖新内容。
- **哪些数据会离开设备**：Asterism 只会向 GitHub 查询仓库、公开星标与 Issue；AI 深度解读时还会检索 Hacker News 公开讨论。AI 请求只发给你选择的提供商，用 Ollama 则全程留在本地。
- **私有 Gist 提示**：GitHub 私有 Gist 只是“不公开列出”，并**未加密**——拿到链接的人都能读取。
- **共用代理安全护栏**（本地服务器与桌面版一致）：SSRF 防护与 DNS Pinning、限定凭据作用域（`GITHUB_TOKEN` 仅发送给 `api.github.com`；官方 AI 密钥默认只发往对应提供商），写入操作严格限定在白名单（星标、关注、Gist、Star Lists），每个 GraphQL 请求在发出前都会经过解析校验。

完整的信任模型与漏洞报告方式见[安全策略](SECURITY.md)。

## 开发

| 命令 | 用途 |
| --- | --- |
| `pnpm build` | 构建核心与网页版（含打包预算检查） |
| `pnpm start` | 在 `http://127.0.0.1:4173` 预览生产构建 |
| `pnpm typecheck` | 检查核心包和网页包类型 |
| `pnpm test` | 运行离线单元和集成测试 |
| `pnpm eval` | 运行代理评估测试 |
| `pnpm e2e` | 使用 Chromium 运行 Playwright 测试 |
| `pnpm desktop:check` | 运行 Rust check、clippy 和测试 |
| `pnpm desktop:build` | 构建桌面版安装包 |

Windows 安装包目前尚未签名，也不支持自动更新；构建与校验步骤见[发布指南](docs/releasing.md)。

```text
apps/web         React 19 + Vite 8 网页应用与本地服务器
apps/desktop     Tauri v2 桌面外壳（Rust）
packages/core    平台无关的 TypeScript 核心（信号、同步、搜索、AI）
shared           两套代理共用的安全测试向量
docs             架构、设计系统与发布指南
```

## 文档

- [架构](docs/architecture.md) · [设计系统](docs/design-system.md) · [桌面版](apps/desktop/README.md) · [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [更新日志](CHANGELOG.md)

## 许可证

[MIT](LICENSE) © 2026 HowHaoChih
