# Asterism

**本機優先的 GitHub 伯樂訊號觀測站、AI 策展閱讀器與星標管理工具，提供網頁版與桌面版（Tauri v2）。**

[![版本 0.1.0](https://img.shields.io/badge/version-0.1.0-f59e0b)](CHANGELOG.md) [![MIT 授權](https://img.shields.io/badge/license-MIT-64748b)](LICENSE)

[English](README.md) · **繁體中文** · [简体中文](README.zh-CN.md) · [日本語](README.ja.md) · [한국어](README.ko.md)

![Asterism 探索頁，列出你追蹤的開發者最近加星的專案](docs/screenshots/hero-explore-dark.png)

追蹤你信得過眼光的開發者，其餘交給 Asterism：它會留意他們為哪些專案加星，找出眾人的共同選擇，陪你讀懂每個專案，再把你留下的收進收藏庫，並與 GitHub 星標保持同步。

不必註冊 Asterism 帳號，沒有雲端後台，也不蒐集使用資料。所有資料都留在你的裝置上，AI 功能用不用由你決定。

## 功能特色

### 訊號觀測與專注分診

「探索」把你追蹤的人所加的星標整理成四種訊號：

- **共識訊號**：同一段時間內有多人加星的專案，預設看最近 14 天。
- **獨家寶藏**：星數不高、只有一個人發現的專案。
- **為你推薦**：依共同星標、主題與可自行編輯的品味記憶推薦。
- **趨勢前沿**：正在快速成長的專案，可看全站排行，也可依你的興趣排序。

按 `F` 進入**專注分診**，畫面一次只留一個專案：`S` 收錄、`X` 略過、`Z` 復原，一路處理到收件匣清空。沒時間細看時，**本週週報**會把當週的共識、寶藏、升溫主題與重要新版本整理成一頁。

第一次使用，可以從 10 組 Starter Packs 挑選，共收錄 205 位開源策展人，也可以直接匯入你在 GitHub 追蹤的人。之後，**發掘人物**會再往外看兩層，從策展人追蹤的對象中推薦新面孔。

![星群圖，把你與追蹤的策展人放在同一張圖上](docs/screenshots/constellation-dark.png)

星群圖呈現你的品味圈：離你越近的人，品味與你越接近。點一下連線，就能看到你們共同加星的專案。

### AI 深度解讀與閱讀器

在任何專案上按 `Enter`，就會開啟深度解讀抽屜。AI 代理會在固定的工具用量內查閱 README、套件設定、近期提交與你的收藏庫，寫成一份簡報，包含結論、看點、維護狀況與引用依據。沒有設定模型時，則改用規則產生簡報。

- **自備金鑰**：原生支援五種協定，涵蓋 OpenAI Responses、OpenAI 相容 Chat、Anthropic、Gemini 與本機 Ollama。
- **README 閱讀器**：不必離開 Asterism 就能讀完專案的 README。內容一律以純 React 元素呈現，原文夾帶的 HTML 不會執行。
- **五種語言**：一個設定同時切換介面與 AI 輸出，支援英文、繁體中文、簡體中文、日文與韓文。

![深度解讀抽屜，顯示結論、看點與社群討論](docs/screenshots/triage-drawer-dark.png)

### 本機優先的星標管理

「我的清單」把你所有的 GitHub 星標，與你在 Asterism 收錄的專案放在一起管理。

- **語意搜尋**：先列出完全符合的結果，再補上意思相近的專案，全程在你的裝置上計算。也能用 `lang:rust #cli stars:>500` 這類條件縮小範圍。
- **整理收藏**：點選語言光譜就能篩選，再由清理精靈帶你逐一檢視已封存、久未更新與用途重疊的專案。
- **自動規則**：設定哪些專案該加上哪些標籤、放進哪些清單。套用前可以預覽所有變更，套用後也能復原。
- **快速收錄**：一次最多貼上 10 個 GitHub 連結或 `owner/repo`。
- **版本雷達**：掌握追蹤專案的新版本，並依影響程度分類。
- **同步**：星標、追蹤名單與選擇啟用的 Star Lists 都能與 GitHub 保持一致。私人 Gist 可在不同裝置間同步收藏庫，連刪除紀錄也會一併帶上，但絕不包含 API 金鑰或 Token。

![星標管理畫面，包含智慧清單、健康度分數與條件搜尋](docs/screenshots/star-manager-dark.png)

幾個工具用途相近，不知道該留哪一個？並排比較就清楚了。

![並排比較相似工具的星數、更新狀況、授權與主題](docs/screenshots/compare-matrix-dark.png)

### 分享與展示

- **視覺分享卡**：把專案做成卡片，有三種主題可選，可存成 SVG 或 2× PNG。
- **開源品味護照**：用一張卡片呈現你的開源品味，也可以隱藏帳號名稱。
- **策展動能**：以熱力圖回顧 12 週的策展紀錄。
- **多種匯出格式**：Obsidian 筆記、Atom 訂閱源、OPML 訂閱清單、Awesome List，以及對方可先預覽再匯入的 Collection Bundle。

### 桌面版與安全設計

Tauri v2 桌面版與網頁版共用同一套介面，另外支援作業系統金鑰圈、系統匣、原生通知，以及可自行啟用的全域快捷鍵。

桌面版與本機網頁伺服器遵守同一套網路規則：

- **SSRF 防護與 DNS Pinning**：封鎖內部網路位址，而且只會連往已通過檢查的位址。
- **限定憑證用途**：環境變數中的 GitHub Token 只會傳給 `api.github.com`；各家官方 AI 金鑰預設也只會傳給該供應商。
- **寫入白名單**：只能變更星標、追蹤、Gist 與 Star Lists，每個 GraphQL 操作送出前都會先經過解析。

## 快速開始

### 系統需求

- Node.js 22.12 以上
- pnpm 12.10 以上
- 桌面版另需 Rust stable 與[各平台的必要元件](apps/desktop/README.md#prerequisites)

### 啟動 Asterism

```bash
git clone https://github.com/HowHaoChih/asterism.git
cd asterism && pnpm install
pnpm dev            # 網頁版：http://127.0.0.1:5173
```

要啟動桌面版，請把最後一行換成 `pnpm desktop:dev`。

### 第一次使用

Asterism 內建示範資料，不需要 Token 就能先逛一圈。想換成自己的資料時：

1. 在「**設定**」填入 GitHub 使用者名稱，建議一併設定 Token。
2. 在「**人物**」選一組 Starter Pack，或匯入你在 GitHub 追蹤的人。
3. 按下「**同步星標**」，再到「**探索**」按 `F` 開始分診。

## 日常使用

### 鍵盤快捷鍵

| 按鍵 | 功能 |
| --- | --- |
| `J`／`K` | 往下／往上移動 |
| `Enter` | 開啟深度解讀抽屜 |
| `F` | 在探索頁開始專注分診 |
| `S`／`X`／`Z` | 在探索頁收錄／略過／復原 |
| `V` | 選取項目，進行批次處理 |
| `Cmd`／`Ctrl` + `K` | 開啟命令面板 |
| `Alt` + `1`–`4` | 切換探索、我的清單、人物與設定 |
| `?` | 顯示所有快捷鍵 |

### 淺色與深色主題

隨時都能從側邊欄切換主題。

![暖色調淺色主題下的探索頁](docs/screenshots/explore-light.png)

## 設定

### GitHub Token

設定 Token 後，GitHub 的請求上限會從每小時 60 次提高到 5,000 次。只要讀取資料的話，用具備公開儲存庫唯讀權限的 fine-grained token 即可。若要把變更同步回 GitHub，請開啟 **Starring**、**Followers** 與 **Gists** 的讀寫權限。Star Lists 則需要具備 `user` 範圍的 classic token。

### AI 供應商

在「**設定**」選擇供應商，再輸入金鑰，或直接使用環境變數中的金鑰：

| 供應商 | 協定 | 環境變數 |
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
| 自訂端點 | 自行選擇 | `ASTERISM_LLM_API_KEY` |

### 環境變數

請在啟動 Asterism 前，先於終端機或作業系統設定環境變數；Asterism 不會讀取 `.env` 檔。所有支援的名稱都列在 [`.env.example`](.env.example)。若想用檔案管理策展人與 AI 設定，請把 [`config/follow.example.json`](config/follow.example.json) 複製為 `config/follow.json`，Git 會忽略這個檔案。

### 資料與備份

「**設定**」可以匯出與還原 JSON 備份，也能重設回示範資料。備份包含你的筆記與決定，但絕不包含 API 金鑰或 Token。如果兩個分頁同時編輯同一份資料，較舊的分頁會停止儲存並保留復原副本，不會蓋掉較新的內容。

## 執行模式

| | 靜態網頁 | 本機網頁 | 桌面版 |
| --- | --- | --- | --- |
| **啟動方式** | 執行 `pnpm build` 後部署 `apps/web/dist` | `pnpm dev` 或 `pnpm start` | `pnpm desktop:dev` 或已安裝的版本 |
| **資料位置** | IndexedDB | IndexedDB | 應用程式資料夾中的檔案 |
| **手動輸入的金鑰** | 瀏覽器儲存空間，未加密 | 瀏覽器儲存空間，未加密 | 作業系統金鑰圈 |
| **環境變數中的金鑰** | 無法使用 | 由本機伺服器加入 | 由原生層加入 |
| **網路連線** | 由瀏覽器直接連線，受 CORS 限制 | 經由本機代理 | 經由原生代理 |

本機伺服器沒有登入機制，請只在 localhost 使用，切勿對外開放。

## 隱私

Asterism 會向 GitHub 取得專案資料；進行 AI 深度解讀時，也會查詢 Hacker News 上的公開討論。使用 AI 功能時，專案資訊、README 摘錄與你的品味偏好會傳給你選擇的供應商。改用 Ollama 的話，這個步驟就只在你的電腦上進行。

私人 Gist 只是不公開列出，並未加密，拿到連結的人都能讀取。完整的信任模型與漏洞回報方式，請見[安全政策](SECURITY.md)。

## 開發

### 常用指令

| 指令 | 用途 |
| --- | --- |
| `pnpm build` | 建置網頁版 |
| `pnpm start` | 在 `http://127.0.0.1:4173` 預覽正式版 |
| `pnpm typecheck` | 檢查核心與網頁套件的型別 |
| `pnpm test` | 執行離線單元測試與整合測試 |
| `pnpm e2e` | 以 Chromium 執行瀏覽器測試 |
| `pnpm desktop:check` | 執行 Rust 檢查、lint 與測試 |
| `pnpm desktop:build` | 建置桌面版安裝程式 |

Windows 安裝程式目前尚未簽章，應用程式也不會自動更新。建置與驗證方式請見[發行指南](docs/releasing.md)。

### 專案結構

```text
apps/web         React 19 與 Vite 網頁應用程式，內含本機伺服器
apps/desktop     以 Rust 撰寫的 Tauri v2 桌面外殼
packages/core    不綁定平台的 TypeScript 核心：訊號、同步、搜尋、AI
shared           兩套代理共用的安全測試案例
docs             架構、設計系統與發行指南
```

## 文件

- [架構](docs/architecture.md)：分層、儲存、同步與安全邊界
- [設計系統](docs/design-system.md)：設計代號、字體與版面
- [桌面版](apps/desktop/README.md)：必要元件與原生整合
- [貢獻指南](CONTRIBUTING.zh-TW.md)：環境設定、測試與 Pull Request
- [更新紀錄](CHANGELOG.md)：各版本的內容

## 授權

[MIT](LICENSE) © 2026 HowHaoChih
