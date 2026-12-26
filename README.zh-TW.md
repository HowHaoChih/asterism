# Asterism

**別讓 GitHub 星標變成再也不會打開的墳場。追蹤你信得過眼光的開發者，看他們最近都收了什麼，再用本機優先的工具把收藏整理好。支援網頁版與桌面版（Tauri v2）。**

[![MIT 授權](https://img.shields.io/badge/license-MIT-64748b)](LICENSE)

[下載穩定版 v0.2.7](https://github.com/HowHaoChih/asterism/releases/tag/v0.2.7) · [v0.3.0-beta.1 預發行版說明](CHANGELOG.md#030-beta1---2026-12-27)

[English](README.md) · **繁體中文** · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

![Asterism 探索頁，列出你追蹤的策展人最近加星的專案](docs/screenshots/hero-explore-dark.png)

GitHub Trending 太吵，隨手按下的星標又常常從此沉底。Asterism 把這件事拉回比較舒服的節奏：追蹤幾個眼光跟你合拍的開發者，看出哪些專案正在形成共識，把值得看的認真讀一遍，再收進會跟 GitHub 雙向同步的收藏庫。

不必註冊帳號、沒有雲端後台，也不做遙測。資料留在自己的裝置上，要不要接 AI 全由你決定。

## 為什麼值得一試

### 1. 看訊號，不追雜訊

「探索」把你追蹤的開發者最近加的星標收斂成四條資訊流：

- **共識訊號**：同一段時間內有多人加星的專案（預設看 14 天）。
- **獨家寶藏**：星數不高、只有一個人發現的好東西。
- **為你推薦**：根據共同星標、主題與可自行編輯的品味記憶推薦。
- **趨勢前沿**：快速升溫的專案，可切全站或只看跟你口味相近的。

按 `F` 進入**專注分診**，一次只留一個專案：`S` 收錄、`X` 略過、`Z` 復原。時間有限時，**每日策展簡報**會挑出今天最值得處理的最多三件事；**本週週報**把這週重點整理成一頁；**訊號守望**則照你的語言、主題與人數規則送出未讀提醒（桌面版可選開系統通知，預設關閉）。

不知道先追誰？直接從 **10 組 Starter Packs（共 205 位開源策展人）** 起步，或匯入你在 GitHub 追蹤的人，再透過**發掘人物**往外找兩層。

![星群圖，呈現你與追蹤策展人之間的品味重疊](docs/screenshots/constellation-dark.png)

星群圖把品味相近的人拉得更近，點一下連線就能看到你們共同加星的專案。想跟特定人對照？**品味雙生**可以直接比較你的收藏庫與對方的公開星標。

### 2. 讀得進去，也記得住

在任一專案上按 `Enter` 就能拉開深度解讀抽屜。如果你有自備 API 金鑰（或跑本機 Ollama），代理會在固定的工具預算內查閱 README、套件清單、近期 commit 與你的收藏庫，寫出附依據的簡報；沒接模型也沒關係，規則版簡報會直接補位。

- **五種原生 AI 協定**：OpenAI Responses、OpenAI 相容 Chat、Anthropic、Gemini 與本機 Ollama。
- **安全的 README 閱讀器**：一律渲染成純 React 元素，原文夾帶的 HTML 不會被執行。
- **個人筆記範本**：內建五種結構化 Markdown 範本（收藏原因、試用計畫、上線風險、資安與授權、首次貢獻），插入時絕不會蓋掉你原本寫好的內容。
- **不靠模型也能評估**：專案生命力評級（A+ 到 F）、供應鏈檢查清單（查不到的項目會誠實標出來）、可匯出 ADR 的選型評分表、`package.json`／`Cargo.toml`／`pyproject.toml`／`go.mod` 相依比對與 CycloneDX／SPDX SBOM 匯出、版本更新紀錄閱讀器，還有找新手 Issue 的貢獻雷達與貢獻藍圖。
- **真的會回頭看的研讀清單**：用 **專注時段**（15 分鐘到 2 小時）配計時器與閱讀紀錄把專案讀完；靠 **間隔複習** 提醒你當初為何收藏；用 **每週回顧精靈** 或 **上次造訪後的變化** 快速收尾。

> 健康度與供應鏈評分只是判斷起點，不能取代正式資安稽核或法律意見。

![深度解讀抽屜，顯示結論、看點與社群討論](docs/screenshots/triage-drawer-dark.png)

### 3. 撐得住 5,000+ 星標的本機收藏庫

「我的清單」把 GitHub 星標與你在 Asterism 收錄的專案合在一起管理。透過視窗化列表渲染與最佳化後的重疊分析，就算收藏超過 **5,000 顆星**，捲動與篩選一樣滑順。

- **規則式智慧合集**：用主題、語言、授權類型、星數、更新時間、是否有筆記、標籤或清單訂規則，收藏庫一變動就自動更新，而且不會動到你手動整理的合集。
- **快速收錄**：把 Markdown、清單、表格、聊天紀錄甚至終端機輸出整段貼進來。單次最多抽出 **500 個 GitHub 專案**（支援完整網址、SSH remote、Issue／PR／Discussion 連結與 `owner/repo`），句子裡不確定的純文字名稱會先標示給你確認，疑似金鑰的內容也會先遮罩，再批次送進收藏庫、探索或研讀清單。
- **搜尋與整理**：本機語意＋條件式搜尋（例如 `lang:rust #cli stars:>500`）、語言光譜篩選、處理封存／久未更新／重疊工具的清理工作室，以及套用前可預覽、套用後可復原的自動規則。
- **匯入、版本雷達與同步**：支援先預覽再匯入 GitHub Star Lists（可選建立或併入合集）、Awesome List、瀏覽器書籤、CSV、OPML 與 Astral 匯出檔。**版本雷達**幫你盯新版本；星標、追蹤、可選啟用的 Star Lists 與私人 Gist（含刪除墓碑紀錄、絕不含金鑰）都能保持同步。Gist 同步對話框會先預覽差異，也能一併帶上研讀清單、智慧合集與介面偏好。

![星標管理畫面，含智慧清單、健康度分數與條件搜尋](docs/screenshots/star-manager-dark.png)

幾個工具長得很像、不確定留哪一個？拉開並排比較，星數、更新狀況、授權與主題一目了然。

![並排比較相似專案的星數、更新狀況、授權與主題](docs/screenshots/compare-matrix-dark.png)

### 4. 分享、換裝置與隱私掌控，都照你的步調來

- **分享與匯出**：三款主題的分享卡與開源品味護照（SVG／2× PNG）、12 週策展熱力圖、Awesome List README、靜態展示頁、RSS／Atom／JSON 訂閱源、Collection Bundle、CSV／JSON 資料匯出、Obsidian／Logseq 筆記庫、OPML，以及第三方授權聲明草稿。
- **偏好包（Preferences Pack）**：把語言、主題、強調色、閱讀字級、減少動態、列表密度、每週目標與新手清單狀態打包成極小的 JSON 檔（`asterism.preferences.v1`），跨裝置搬移前可先預覽。格式裡沒有自由文字、沒有憑證，也不會開啟任何 GitHub 寫入開關。
- **隱私足跡**：**設定 → 本機資料與隱私**會列出裝置上存了什麼、占多少空間，並提醒值得留意的項目（例如瀏覽器裡未加密的金鑰）；純讀取、不外傳。
- **Tauri v2 桌面版**：共用同一套介面，額外提供系統金鑰圈、可先預覽的本機快照輪替、儲存健康與清理、去識別化診斷報告、筆記庫直接匯出資料夾、系統匣、原生通知與可自訂的全域快捷鍵（預設關閉）。
- **五語系一鍵切換**：介面與 AI 輸出同步支援繁體中文、简体中文、English、日本語與 한국어。

## 快速開始

環境需求：**Node.js 22.12+**、**pnpm 12.10+**；桌面版另需 Rust stable 與[各平台前置元件](apps/desktop/README.md#prerequisites)。

```bash
git clone https://github.com/HowHaoChih/asterism.git
cd asterism && pnpm install
pnpm dev            # 網頁版：http://127.0.0.1:5173
```

想直接跑桌面版，把最後一行換成 `pnpm desktop:dev`。

Asterism 內建示範快照，沒有 Token 也能先逛一圈。要接自己的資料時：

1. 到「**設定**」填入 GitHub 使用者名稱（建議順便設定 Token）。
2. 到「**人物**」挑一組 Starter Pack，或匯入你在 GitHub 追蹤的人。
3. 點「**同步星標**」，切回「**探索**」按 `F` 就能開始分診。

從其他工具搬家過來？到「**我的清單**」點「**匯入星標**」即可。

## 日常快捷鍵與主題

| 按鍵 | 功能 |
| --- | --- |
| `J`／`K` | 往下／往上移動 |
| `Enter` | 開啟深度解讀抽屜 |
| `F` | 在探索頁開始專注分診 |
| `S`／`X`／`Z` | 在探索頁收錄／略過／復原 |
| `V` | 選取項目做批次操作 |
| `Cmd`／`Ctrl` + `K` | 開啟命令面板（每週回顧、上次造訪後的變化、各類工具） |
| `Alt` + `1`–`4` | 切換探索、我的清單、人物、設定 |
| `?` | 搜尋全部快捷鍵 |

側邊欄隨時可以切換深色與淺色主題。

![暖色調淺色主題下的探索頁](docs/screenshots/explore-light.png)

## 設定

### GitHub Token

加上 Token 後，GitHub API 額度會從每小時 60 次提升到 5,000 次。若只讀取資料，用「公開儲存庫唯讀」的 fine-grained token 就夠；要寫回變更，再打開 **Starring**、**Followers** 與 **Gists** 的讀寫權限。同步 Star Lists 則需要具備 `user` scope 的 classic token。剩餘額度與重置時間可在「**設定 → GitHub 同步額度**」查看。

### AI 供應商與環境變數

在「**設定**」選擇供應商後，可直接輸入金鑰，或在啟動前透過終端機／系統環境變數注入（Asterism **不會**自動讀取 `.env` 檔）：

| 供應商 | 協定 | 環境變數 |
| --- | --- | --- |
| OpenAI | `openai-responses` | `OPENAI_API_KEY` |
| Anthropic | `anthropic` | `ANTHROPIC_API_KEY` |
| Google Gemini | `gemini` | `GEMINI_API_KEY`（或 `GOOGLE_API_KEY`） |
| DeepSeek | `openai-chat` | `DEEPSEEK_API_KEY` |
| MiniMax | `openai-chat` | `MINIMAX_API_KEY` |
| OpenRouter | `openai-chat` | `OPENROUTER_API_KEY` |
| xAI | `openai-chat` | `XAI_API_KEY` |
| Ollama | `ollama` | 不需要（可設 `OLLAMA_HOST`） |
| 自訂端點 | 自行選擇 | `ASTERISM_LLM_API_KEY` |

若將自訂 OpenAI 相容端點指向 `https://api.groq.com`，代理層也會自動限定並支援 `GROQ_API_KEY`。完整變數（含 `ASTERISM_ALLOW_CUSTOM_ORIGIN_OFFICIAL_KEYS` 與桌面版專用的 `ASTERISM_FOLLOW_CONFIG`）請見 [`.env.example`](.env.example)。想用檔案管理追蹤名單與 AI 設定，可將 [`config/follow.example.json`](config/follow.example.json) 複製為 `config/follow.json`（已列入 `.gitignore`）。

### 執行模式

| | 靜態網頁 | 本機網頁 | 桌面版 |
| --- | --- | --- | --- |
| **啟動方式** | `pnpm build` 後部署 `apps/web/dist` | `pnpm dev` 或 `pnpm start` | `pnpm desktop:dev` 或安裝檔 |
| **資料位置** | IndexedDB | IndexedDB | 應用程式資料夾中的檔案 |
| **手動輸入金鑰** | 瀏覽器儲存空間（未加密） | 瀏覽器儲存空間（未加密） | 作業系統金鑰圈 |
| **環境變數金鑰** | 不支援 | 由本機伺服器注入 | 由原生層注入 |
| **網路連線** | 瀏覽器直連（受 CORS 限制） | 經本機代理 | 經原生代理 |

本機伺服器沒有登入機制，請只在 `localhost` 使用，切勿對外網開放。

## 備份、隱私與安全邊界

- **不含憑證的備份**：JSON 備份包含收藏庫、筆記與決定，絕不含 API 金鑰或 Token。**備份檔體檢與修復**會在匯入前檢查、修補並遮罩疑似金鑰的內容。JSON 備份不含研讀清單、複習進度、訊號守望等本機紀錄；Gist 同步對話框可帶上研讀清單、智慧合集與介面偏好，複習進度、訊號守望等其他紀錄仍留在本機。若兩個分頁／視窗同時編輯，較舊的一端會暫停寫入並保留復原副本，不會覆蓋較新的內容。
- **哪些資料會離開裝置**：Asterism 只會向 GitHub 查詢儲存庫、公開星標與 Issue，進行 AI 深度解讀時也會搜尋 Hacker News 公開討論。AI 請求只會送給你選的供應商；用 Ollama 則全程留在本機。
- **私人 Gist 提醒**：GitHub 私人 Gist 只是「不公開列出」，並**未加密**——拿到連結的人都能讀取。
- **共用代理安全護欄**（本機伺服器與桌面版一致）：SSRF 防護搭配 DNS Pinning、限定憑證作用域（`GITHUB_TOKEN` 只送給 `api.github.com`；官方 AI 金鑰預設只送給對應供應商），並以白名單嚴格限制寫入範圍（星標、追蹤、Gist、Star Lists），每個 GraphQL 操作送出前都會先解析驗證。

完整信任模型與漏洞回報流程請見[安全政策](SECURITY.md)。

## 開發

| 指令 | 用途 |
| --- | --- |
| `pnpm build` | 建置核心與網頁版（含 bundle 預算檢查） |
| `pnpm start` | 在 `http://127.0.0.1:4173` 預覽正式版 |
| `pnpm typecheck` | 檢查核心與網頁套件型別 |
| `pnpm test` | 執行離線單元與整合測試 |
| `pnpm eval` | 執行代理評估測試組 |
| `pnpm e2e` | 以 Chromium 執行 Playwright 測試 |
| `pnpm desktop:check` | 執行 Rust check、clippy 與測試 |
| `pnpm desktop:build` | 建置桌面版安裝檔 |

Windows 安裝檔目前尚未進行程式碼簽章，也不支援自動更新；建置與驗證說明請見[發行指南](docs/releasing.md)。

```text
apps/web         React 19 + Vite 8 網頁應用程式與本機伺服器
apps/desktop     Tauri v2 桌面外殼（Rust）
packages/core    不綁定平台的 TypeScript 核心（訊號、同步、搜尋、AI）
shared           兩套代理共用的安全測試向量
docs             架構、設計系統與發行指南
```

## 文件

- [架構](docs/architecture.md) · [設計系統](docs/design-system.md) · [桌面版](apps/desktop/README.md) · [貢獻指南](CONTRIBUTING.zh-TW.md) · [安全政策](SECURITY.md) · [更新紀錄](CHANGELOG.md)

## 授權

[MIT](LICENSE) © 2026 HowHaoChih
