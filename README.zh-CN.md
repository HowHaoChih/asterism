# Asterism

**本地优先的 GitHub 伯乐信号观测站、AI 策展阅读器与星标管理工具，提供网页版和桌面版（Tauri v2）。**

[![版本 0.1.0](https://img.shields.io/badge/version-0.1.0-f59e0b)](CHANGELOG.md) [![MIT 许可证](https://img.shields.io/badge/license-MIT-64748b)](LICENSE)

[English](README.md) · [繁體中文](README.zh-TW.md) · **简体中文** · [日本語](README.ja.md) · [한국어](README.ko.md)

![Asterism 探索页，列出你关注的开发者最近加星的项目](docs/screenshots/hero-explore-dark.png)

关注你信得过眼光的开发者，剩下的交给 Asterism：它会留意他们给哪些项目加了星，找出大家的共同选择，帮你读懂每个项目，再把你留下的收进收藏库，并与 GitHub 星标保持同步。

无需注册 Asterism 账号，没有云端后台，也不收集使用数据。所有数据都留在你的设备上，AI 功能用不用由你决定。

## 功能特性

### 信号观测与专注分诊

“探索”把你关注的人所加的星标整理成四类信号：

- **共识信号**：同一时间段内有多人加星的项目，默认查看最近 14 天。
- **独家宝藏**：星数不高、只有一个人发现的项目。
- **为你推荐**：根据共同星标、主题和可自行编辑的品味记忆进行推荐。
- **趋势前沿**：正在快速增长的项目，可以看全站排行，也可以按你的兴趣排序。

按 `F` 进入**专注分诊**，屏幕上一次只显示一个项目：`S` 收录、`X` 略过、`Z` 撤销，一直处理到收件箱清空。没时间细看时，**本周周报**会把当周的共识、宝藏、升温主题和重要新版本汇总成一页。

第一次使用，可以从 10 组 Starter Packs 中挑选，共收录 205 位开源策展人，也可以直接导入你在 GitHub 上关注的人。之后，**发掘人物**会再往外看两层，从策展人关注的对象中推荐新面孔。

![星群图，把你和关注的策展人放在同一张图上](docs/screenshots/constellation-dark.png)

星群图展示你的品味圈：离你越近的人，品味与你越接近。点击连线，就能看到你们共同加星的项目。

### AI 深度解读与阅读器

在任意项目上按 `Enter`，即可打开深度解读抽屉。AI 代理会在固定的工具调用额度内查阅 README、依赖清单、近期提交和你的收藏库，写成一份简报，包含结论、亮点、维护状况和引用依据。没有配置模型时，则改用规则生成简报。

- **自带密钥**：原生支持五种协议，涵盖 OpenAI Responses、OpenAI 兼容 Chat、Anthropic、Gemini 和本地 Ollama。
- **README 阅读器**：不用离开 Asterism 就能读完项目的 README。内容一律以纯 React 元素渲染，原文中夹带的 HTML 不会执行。
- **五种语言**：一个设置同时切换界面和 AI 输出，支持英文、繁体中文、简体中文、日文和韩文。

![深度解读抽屉，显示结论、亮点和社区讨论](docs/screenshots/triage-drawer-dark.png)

### 本地优先的星标管理

“我的清单”把你所有的 GitHub 星标，和你在 Asterism 中收录的项目放在一起管理。

- **语义搜索**：先列出完全匹配的结果，再补充意思相近的项目，全程在你的设备上计算。也可以用 `lang:rust #cli stars:>500` 这样的条件缩小范围。
- **整理收藏**：点击语言光谱即可筛选，再由清理向导带你逐一查看已归档、长期未更新和用途重叠的项目。
- **自动规则**：设定哪些项目该打上哪些标签、放进哪些列表。应用前可以预览所有更改，应用后也能撤销。
- **快速收录**：一次最多粘贴 10 个 GitHub 链接或 `owner/repo`。
- **版本雷达**：掌握所跟踪项目的新版本，并按影响程度分类。
- **同步**：星标、关注列表以及可选启用的 Star Lists 都能与 GitHub 保持一致。私有 Gist 可在不同设备间同步收藏库，删除记录也会一并带上，但绝不包含 API 密钥或 Token。

![星标管理界面，包含智能列表、健康度评分和条件搜索](docs/screenshots/star-manager-dark.png)

几个工具用途相近，不知道该留哪一个？并排对比就清楚了。

![并排对比相似工具的星数、更新状况、许可证和主题](docs/screenshots/compare-matrix-dark.png)

### 分享与展示

- **视觉分享卡**：把项目做成卡片，有三种主题可选，可保存为 SVG 或 2× PNG。
- **开源品味护照**：用一张卡片展示你的开源品味，也可以隐藏账号名称。
- **策展动能**：用热力图回顾 12 周的策展记录。
- **多种导出格式**：Obsidian 笔记、Atom 订阅源、OPML 订阅列表、Awesome List，以及对方可以先预览再导入的 Collection Bundle。

### 桌面版与安全设计

Tauri v2 桌面版与网页版共用同一套界面，另外支持操作系统密钥链、系统托盘、原生通知，以及可自行启用的全局快捷键。

桌面版和本地网页服务器遵守同一套网络规则：

- **SSRF 防护与 DNS Pinning**：拦截内网地址，并且只会连接已通过检查的地址。
- **限定凭据用途**：环境变量中的 GitHub Token 只会发送给 `api.github.com`；各家官方 AI 密钥默认也只会发送给对应的提供商。
- **写入白名单**：只能更改星标、关注、Gist 和 Star Lists，每个 GraphQL 操作发送前都会先经过解析。

## 快速开始

### 环境要求

- Node.js 22.12 或更高版本
- pnpm 12.10 或更高版本
- 桌面版还需要 Rust stable 和[各平台的必要组件](apps/desktop/README.md#prerequisites)

### 启动 Asterism

```bash
git clone https://github.com/HowHaoChih/asterism.git
cd asterism && pnpm install
pnpm dev            # 网页版：http://127.0.0.1:5173
```

要启动桌面版，请把最后一行换成 `pnpm desktop:dev`。

### 首次使用

Asterism 内置演示数据，不需要 Token 就能先逛一圈。想换成自己的数据时：

1. 在“**设置**”中填写 GitHub 用户名，建议同时配置 Token。
2. 在“**人物**”中选择一组 Starter Pack，或导入你在 GitHub 上关注的人。
3. 点击“**同步星标**”，再到“**探索**”按 `F` 开始分诊。

## 日常使用

### 键盘快捷键

| 按键 | 功能 |
| --- | --- |
| `J`／`K` | 向下／向上移动 |
| `Enter` | 打开深度解读抽屉 |
| `F` | 在探索页开始专注分诊 |
| `S`／`X`／`Z` | 在探索页收录／略过／撤销 |
| `V` | 选中项目，进行批量处理 |
| `Cmd`／`Ctrl` + `K` | 打开命令面板 |
| `Alt` + `1`–`4` | 切换探索、我的清单、人物和设置 |
| `?` | 显示所有快捷键 |

### 浅色与深色主题

随时可以从侧边栏切换主题。

![暖色调浅色主题下的探索页](docs/screenshots/explore-light.png)

## 配置

### GitHub Token

配置 Token 后，GitHub 的请求上限会从每小时 60 次提高到 5,000 次。如果只读取数据，使用具备公开仓库只读权限的 fine-grained token 即可。若要把更改同步回 GitHub，请开启 **Starring**、**Followers** 和 **Gists** 的读写权限。Star Lists 则需要具备 `user` 范围的 classic token。

### AI 提供商

在“**设置**”中选择提供商，再输入密钥，或直接使用环境变量中的密钥：

| 提供商 | 协议 | 环境变量 |
| --- | --- | --- |
| OpenAI | `openai-responses` | `OPENAI_API_KEY` |
| Anthropic | `anthropic` | `ANTHROPIC_API_KEY` |
| Google Gemini | `gemini` | `GEMINI_API_KEY` |
| DeepSeek | `openai-chat` | `DEEPSEEK_API_KEY` |
| MiniMax | `openai-chat` | `MINIMAX_API_KEY` |
| OpenRouter | `openai-chat` | `OPENROUTER_API_KEY` |
| xAI | `openai-chat` | `XAI_API_KEY` |
| Groq | `openai-chat` | `GROQ_API_KEY` |
| Ollama | `ollama` | 不需要 |
| 自定义端点 | 自行选择 | `ASTERISM_LLM_API_KEY` |

### 环境变量

请在启动 Asterism 之前，先在终端或操作系统中设置环境变量；Asterism 不会读取 `.env` 文件。所有支持的名称都列在 [`.env.example`](.env.example) 中。如果想用文件管理策展人和 AI 配置，请把 [`config/follow.example.json`](config/follow.example.json) 复制为 `config/follow.json`，Git 会忽略这个文件。

### 数据与备份

“**设置**”可以导出和恢复 JSON 备份，也能重置为演示数据。备份包含你的笔记和决定，但绝不包含 API 密钥或 Token。如果两个标签页同时编辑同一份数据，较旧的标签页会停止保存并保留恢复副本，不会覆盖较新的内容。

## 运行模式

| | 静态网页 | 本地网页 | 桌面版 |
| --- | --- | --- | --- |
| **启动方式** | 运行 `pnpm build` 后部署 `apps/web/dist` | `pnpm dev` 或 `pnpm start` | `pnpm desktop:dev` 或已安装的版本 |
| **数据位置** | IndexedDB | IndexedDB | 应用数据文件夹中的文件 |
| **手动输入的密钥** | 浏览器存储，未加密 | 浏览器存储，未加密 | 操作系统密钥链 |
| **环境变量中的密钥** | 无法使用 | 由本地服务器添加 | 由原生层添加 |
| **网络连接** | 由浏览器直接连接，受 CORS 限制 | 经由本地代理 | 经由原生代理 |

本地服务器没有登录机制，请只在 localhost 上使用，切勿对外开放。

## 隐私

Asterism 会从 GitHub 获取项目数据；进行 AI 深度解读时，还会查询 Hacker News 上的公开讨论。使用 AI 功能时，项目信息、README 摘录和你的品味偏好会发送给你选择的提供商。改用 Ollama 的话，这一步就只在你的电脑上进行。

私有 Gist 只是不公开列出，并未加密，拿到链接的人都能读取。完整的信任模型和漏洞报告方式，请参阅[安全策略](SECURITY.md)。

## 开发

### 常用命令

| 命令 | 用途 |
| --- | --- |
| `pnpm build` | 构建网页版 |
| `pnpm start` | 在 `http://127.0.0.1:4173` 预览生产版本 |
| `pnpm typecheck` | 检查核心包和网页包的类型 |
| `pnpm test` | 运行离线单元测试和集成测试 |
| `pnpm e2e` | 使用 Chromium 运行浏览器测试 |
| `pnpm desktop:check` | 运行 Rust 检查、lint 和测试 |
| `pnpm desktop:build` | 构建桌面版安装程序 |

Windows 安装程序目前尚未签名，应用也不会自动更新。构建和验证方式请参阅[发布指南](docs/releasing.md)。

### 项目结构

```text
apps/web         React 19 和 Vite 网页应用，内含本地服务器
apps/desktop     用 Rust 编写的 Tauri v2 桌面外壳
packages/core    与平台无关的 TypeScript 核心：信号、同步、搜索、AI
shared           两套代理共用的安全测试用例
docs             架构、设计系统和发布指南
```

## 文档

- [架构](docs/architecture.md)：分层、存储、同步和安全边界
- [设计系统](docs/design-system.md)：设计令牌、字体和布局
- [桌面版](apps/desktop/README.md)：必要组件和原生集成
- [贡献指南](CONTRIBUTING.md)：环境配置、测试和 Pull Request
- [更新日志](CHANGELOG.md)：各版本的内容

## 许可证

[MIT](LICENSE) © 2026 HowHaoChih
