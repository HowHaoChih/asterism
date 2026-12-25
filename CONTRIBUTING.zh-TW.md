# 參與 Asterism 開發

[English](CONTRIBUTING.md) | **繁體中文**

感謝你協助改進 Asterism。這份指南說明如何回報問題、設定專案，以及準備一個容易審查與合併的 Pull Request。

- [開始之前](#開始之前)
- [Issue](#issue)
- [設定開發環境](#設定開發環境)
- [指令](#指令)
- [分支與 commit](#分支與-commit)
- [隱私與安全規則](#隱私與安全規則)
- [測試](#測試)
- [介面文案與翻譯](#介面文案與翻譯)
- [介面與無障礙](#介面與無障礙)
- [Pull Request](#pull-request)
- [版本號](#版本號)
- [行為準則](#行為準則)
- [回報漏洞](#回報漏洞)

## 開始之前

- **小修正？** 直接送 Pull Request。錯字、失效連結與明顯的錯誤不必先開 issue。
- **較大的變更？** 請先開 issue 討論做法，再動手寫程式。新功能、新的相依套件、儲存資料的變更與安全規則的變更都屬於這一類。
- **安全問題？** 請私下回報，不要開公開 issue，做法見[回報漏洞](#回報漏洞)。
- **剛接觸這份程式碼？** 程式架構見 [docs/architecture.md](docs/architecture.md)，視覺慣例見 [docs/design-system.md](docs/design-system.md)。

## Issue

請先搜尋[現有的 issue](https://github.com/HowHaoChih/asterism/issues)。每個 issue 只談一個錯誤或一個想法，中文與英文都歡迎。

### 選擇正確的管道

| 你要回報的是 | 送到哪裡 | 需要附上 |
| --- | --- | --- |
| 錯誤 | [錯誤回報](https://github.com/HowHaoChih/asterism/issues/new?template=bug_report.yml) | 網頁版或桌面版、作業系統、版本、重現步驟，以及預期與實際行為 |
| 功能想法 | [功能提案](https://github.com/HowHaoChih/asterism/issues/new?template=feature_request.yml) | 遇到的問題與發生情境、解決後的價值，以及這個想法如何符合本機優先的原則 |
| 安全漏洞 | [私下回報](https://github.com/HowHaoChih/asterism/security/advisories/new) | 見[回報漏洞](#回報漏洞)。**嚴禁開公開 issue** |

可以的話，請用範例模式重現錯誤。範例模式不需要 Token，任何人都能照著你的步驟操作。

### 先移除私人資料

Issue 是公開的，編輯後仍會保留歷史紀錄。張貼截圖或日誌前，請先移除：

- GitHub Token（`GITHUB_TOKEN`、`GH_TOKEN`）與 LLM API Key
- 私人 Gist 的 ID 與連結，因為任何人有連結就能讀取
- 含有帳號名稱的本機路徑，例如 `C:\Users\<name>` 或 `/home/<name>`
- 個人筆記，以及 `.env` 或 `config/follow.json` 的內容

如果已經貼出 Token 或金鑰，請立刻撤銷。只編輯 issue 並不夠。

### 標籤

標籤由維護者新增與調整，你不需要自己設定。

| 標籤 | 意義 |
| --- | --- |
| `bug` | 運作不如預期 |
| `enhancement` | 新功能或改進 |
| `documentation` | 指南、參考文件或範本 |
| `security` | 可公開討論的安全強化，不用於尚未揭露的漏洞 |
| `a11y` | 鍵盤、螢幕報讀器、對比等無障礙工作 |
| `desktop` | 僅與 Tauri 桌面版有關 |
| `i18n` | 翻譯與語言行為 |
| `performance` | 速度、記憶體或 bundle 大小 |
| `good first issue` | 範圍小且說明清楚，適合第一次貢獻 |

## 設定開發環境

| 工具 | 版本 | 用途 |
| --- | --- | --- |
| Node.js | 22.12 以上 | 全部 |
| pnpm | 12（12.10.0 以上；倉庫鎖定 `pnpm@12.30.1`） | 全部 |
| Rust | stable，且 `cargo` 在 `PATH` 中 | 僅桌面版 |

桌面版以 Tauri v2 建置，另需各平台的建置工具，例如 Windows 的 Visual Studio Build Tools。詳見 [apps/desktop/README.md](apps/desktop/README.md#prerequisites) 的先決條件。

```bash
pnpm install
pnpm dev
```

`pnpm dev` 會在 `http://127.0.0.1:5173` 啟動網頁版。範例模式不需要 Token 或 API Key。

要使用即時資料，請在啟動程式的 shell 中設定所需的環境變數，支援的名稱列在 [`.env.example`](.env.example)。Asterism 不會載入 `.env` 檔案。

## 指令

請在倉庫根目錄執行。

| 指令 | 說明 |
| --- | --- |
| `pnpm install` | 安裝相依套件。CI 使用 `pnpm install --frozen-lockfile` |
| `pnpm dev` | 啟動網頁版與本機橋接 |
| `pnpm desktop:dev` | 以開發模式啟動桌面版（需要 Rust） |
| `pnpm typecheck` | 檢查 `@asterism/core` 與 `@asterism/web` 的型別 |
| `pnpm test` | 執行兩個套件的離線 Vitest 測試 |
| `pnpm eval` | 只執行 Agent 評估套件，`pnpm test` 也會跑到 |
| `pnpm e2e` | 以 Chromium 執行 Playwright 端對端測試 |
| `pnpm desktop:check` | 對桌面版執行 `cargo check`、`cargo clippy` 與 `cargo test`（需要 Rust） |
| `pnpm build` | 檢查兩個套件的型別，並將網頁版建置到 `apps/web/dist` |

第一次執行 `pnpm e2e` 前，請先安裝瀏覽器：

```bash
pnpm --filter @asterism/web exec playwright install chromium
```

端對端測試會在埠 5199 啟動自己的伺服器，可用 `ASTERISM_E2E_PORT` 改用其他埠。預設使用 Vite 開發伺服器；若要像 CI 一樣測試正式建置（也快得多），請先執行 `pnpm build`，再設定 `ASTERISM_E2E_SERVER=build`。

CI 會在 Ubuntu、macOS 與 Windows 執行 `pnpm typecheck`、`pnpm test`、`pnpm eval` 與 `pnpm build`，並在 Ubuntu 執行 `pnpm e2e`。桌面版的 `cargo check`、`cargo clippy` 與 `cargo test` 也會在這三個系統上執行，只要有 Rust 警告就會失敗。`pnpm desktop:check` 會在本機執行同樣三項檢查，改動 Rust 程式碼時請執行它。

## 分支與 commit

### 分支命名

請從最新的 `main` 建立分支，名稱由類型與簡短描述組成，全部小寫，單字之間用連字號。

| 分支 | 用途 | 範例 |
| --- | --- | --- |
| `feat/<slug>` | 新功能 | `feat/star-export` |
| `fix/<slug>` | 修正錯誤 | `fix/tray-tooltip-length` |
| `docs/<slug>` | 只改文件 | `docs/desktop-setup` |
| `perf/<slug>` | 效能改進 | `perf/lazy-share-card` |
| `refactor/<slug>` | 不改變行為的重構 | `refactor/sync-queue` |
| `chore/<slug>` | 工具、相依套件與維護 | `chore/update-vite` |

### Commit 訊息

請遵循 [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/)：`type(scope): summary`。類型與分支相同，另加只改測試時使用的 `test`。範圍可省略，通常是 `web`、`desktop` 或 `core`。

```text
feat(web): add keyboard shortcut for saved views
fix(desktop): keep the tray tooltip within the Windows limit
docs: explain how to run a single test file
perf(core): reuse the repository event index
```

- 每個 commit 只做一項邏輯變更，摘要簡短而具體。
- 原因不明顯時，請在內文說明為什麼要改。
- 破壞性變更請加上 `!`，例如 `feat(core)!: ...`，並在 `BREAKING CHANGE:` 註腳說明影響。
- 不要把 AI 工具列為作者或共同作者，包括 `Co-Authored-By` 署名。見 [AI 輔助貢獻](#ai-輔助貢獻)。

## 隱私與安全規則

Asterism 以本機優先為原則：除非使用者開啟會對外傳送資料的功能，否則資料都留在使用者的電腦上。完整模型見 [SECURITY.md](SECURITY.md)。每項變更都必須遵守以下規則：

- **不新增使用者資料的去處。** 不要加入遙測、分析或託管後端。程式只與 GitHub 及使用者設定的 LLM 供應商通訊。
- **倉庫與輸出中不得出現秘密。** Token 與 API Key 只透過環境變數提供，不可寫進原始碼、fixture、日誌、截圖、錯誤訊息或匯出的備份。本機橋接只回報有哪些變數，絕不回傳變數值。
- **憑證不得進入儲存的資料。** 不可將 Token 或 API Key 寫入程式狀態、快取、JSON 備份、同步 Gist，或任何使用者可以匯出或分享的內容。
- **對外請求必須經過既有邊界。** 新的請求要透過現有的 adapter、本機橋接與桌面代理送出，SSRF 檢查、DNS pinning、重新導向規則與 GraphQL 白名單才會繼續生效。不要另開繞過它們的網路路徑。
- **憑證綁定來源。** GitHub Token 只送往 `https://api.github.com`。官方 LLM 金鑰只送往該供應商的官方來源，除非使用者明確允許自訂來源。
- **GitHub 寫入不得超出白名單。** 除了單純的 `GET` 讀取，本機橋接與桌面代理只接受以下四類 GitHub 請求：

  | 請求 | 用途 |
  | --- | --- |
  | `PUT` / `DELETE` `/user/starred/{owner}/{repo}` | 為倉庫加上或取消 star |
  | `PUT` / `DELETE` `/user/following/{username}` | 追蹤或取消追蹤某人 |
  | `POST /gists`、`PATCH /gists/{id}` | 建立或更新私人同步 Gist |
  | `POST /graphql` | 批次讀取，以及可選的 Star Lists 雙向同步 |

  Asterism 不得寫入倉庫內容、Pull Request、issue 或設定。若認為白名單需要調整，請先開 issue。
- **橋接與桌面代理保持一致。** 相同的規則分別寫在 `apps/web/server/local-bridge.ts` 與 `apps/desktop/src-tauri/src/http.rs`。改動其中一邊的白名單、SSRF、重新導向或憑證規則時，另一邊也要一起改，並為兩邊補上測試。

## 測試

凡是改變行為，都要新增或更新測試。單元與整合測試必須能離線執行，使用 fixture 與 mock，不呼叫真實的 GitHub 或 LLM API。

- `packages/core` 與 `apps/web` 的測試各放在兩處：`tests/` 是較大的整合式測試，`src/` 內則是與模組同目錄的單元測試。`pnpm test` 兩者都會執行，新測試沿用最近資料夾的慣例即可。
- 網頁測試預設在 Node 環境執行。需要 DOM 的測試，請在檔案第一行加上 `// @vitest-environment happy-dom`。
- 端對端測試放在 `apps/web/e2e/`。

開發時只執行單一檔案：

```bash
pnpm --filter @asterism/web exec vitest run tests/i18n.test.ts
```

## 介面文案與翻譯

介面支援五種語言：`zh-TW`、`zh-CN`、`en`、`ja` 與 `ko`。新增或修改文案時，五種都要補齊，而且訊息鍵必須完全一致。

- **網頁介面文案**放在 `apps/web/src/i18n/locales/`。先改定義訊息鍵的 `zh-TW.ts`，再把同一個鍵加到其他四個檔案，缺鍵時型別檢查與測試會失敗。執行期程式碼不要匯入 `apps/web/src/i18n/messages.ts`，它只供測試與工具使用，匯入後會把所有語言打包進主 bundle。
- **Core 的錯誤與進度**是 `packages/core/src/errorCodes.ts` 中的穩定代碼，不是介面文案。新增代碼時，請在 `apps/web/src/i18n/coreErrors.ts` 加上對應，並補齊五種翻譯。
- **Core 在沒有 LLM 時產生的文字**，例如啟發式簡報與 Agent 軌跡標籤，放在 `packages/core/src/agent/messages.ts`。修改時請一併更新 `packages/core/tests/i18n.test.ts`。

若不熟悉其中某種語言，請先盡力翻譯，並在 Pull Request 中註明。細節見 [docs/architecture.md](docs/architecture.md#8-internationalization) 的 Internationalization 章節。

簡報與報告中，事實與推論要分開標示，star 數只當作弱訊號。

## 介面與無障礙

請遵循 [docs/design-system.md](docs/design-system.md)，並依下列項目檢查每項介面變更：

- **對比**：淺色與深色主題的文字都要符合 WCAG AA，一般文字為 4.5:1。請使用現有的色彩 token。
- **名稱**：控制項的無障礙名稱要包含畫面上看得到的標籤（[WCAG 2.5.3 Label in Name](https://www.w3.org/WAI/WCAG22/Understanding/label-in-name.html)）。只有圖示的按鈕需要 `aria-label`。
- **鍵盤**：每個操作不用滑鼠也能到達並使用，焦點清楚可見，對話框關閉後焦點會回到原處。
- **小螢幕**：寬度 390px 時，五種語言都不得出現橫向捲動。
- **安全渲染**：嚴禁使用 `dangerouslySetInnerHTML`。不受信任的文字請以 React 節點呈現。

## Pull Request

### 保持小而聚焦

- 每個 Pull Request 只有一個明確目標。無關的重構與格式調整請另外送。
- 大型功能請先在 issue 討論再動工，並拆成可以分開審查的步驟。
- 想早點得到意見時，可以先開草稿。

### 說明變更

請填寫 [Pull Request 範本](.github/pull_request_template.md)。審查者需要知道：

- **改了什麼、為什麼改**：變更內容、原因，以及相關 issue 的連結。
- **如何測試**：執行過的指令與結果，以及手動檢查的項目。
- **畫面如何**：介面有可見變化時，附上淺色、深色與 390px 寬的截圖。
- **影響範圍**：破壞性變更，以及儲存資料的遷移。沒有的話請寫「無」。

行為、指令或安全規則有變動時，請同步更新文件。

### 必過檢查

下列檢查全部通過後，Pull Request 才能合併。

| 檢查 | 本機執行 | CI |
| --- | --- | --- |
| 型別、測試、Agent 評估與建置 | `pnpm typecheck`、`pnpm test`、`pnpm eval`、`pnpm build` | `verify`：Ubuntu、macOS 與 Windows |
| 端對端測試 | `pnpm e2e`，改動介面或流程時 | `e2e`：Ubuntu 上的 Chromium |
| Rust 的 check、clippy 與測試 | `pnpm desktop:check`，改動 `apps/desktop` 時 | `desktop`：Ubuntu、macOS 與 Windows |
| 正式環境相依套件沒有已知漏洞 | `pnpm audit --prod`，改動相依套件時 | 不在 CI 中，於審查時確認 |
| 主 bundle 沒有變大 | 與 `main` 比較 `pnpm build` 的輸出，改動網頁版時。入口 chunk 達到 150 kB 或其他任一 chunk 達到 450 kB 時建置會失敗；`pnpm check:bundle` 可單獨重跑這項檢查 | `verify` 檢查上限；較小的增長於審查時確認 |

龐大或少用的程式碼請以動態 `import()` 載入，避免進入主 chunk。若主 chunk 非變大不可，請在 Pull Request 中說明原因。

不要提交個人金鑰或 Token、`.env`、`config/follow.json`、`data/` 內的任何內容、本機資料庫檔案或匯出的備份。`.gitignore` 已涵蓋常見路徑，但推送前仍請檢查 diff。

### AI 輔助貢獻

你可以使用 AI 工具協助研究與寫程式。無論內容由什麼產生，都由你負責：

- 理解、審查並實測你提交的每一行，並能在審查時說明。
- 不要提交大量未經審查的生成程式碼或文字。維護者可以直接關閉這類 Pull Request，不另做詳細審查。
- 不要在 commit 中把 AI 工具列為作者或共同作者。

### 審查與合併

每個 Pull Request 都由維護者審查，[CODEOWNERS](.github/CODEOWNERS) 會自動提出審查請求。請以修改或理由回應每則意見，審查期間請新增 commit，方便他人查看變更。

貢獻內容將依本專案的 [MIT License](LICENSE) 釋出。

## 版本號

Asterism 自 `0.1.0` 起遵循 [Semantic Versioning](https://semver.org/spec/v2.0.0.html)。

| 版本 | 用途 |
| --- | --- |
| Patch，`0.2.x` | 修正與小幅精修 |
| Minor，`0.x.0` | 新功能 |
| Major，`x.0.0` | 重大變更，由專案維護者決定 |

在 `1.0.0` 之前，minor 版本可能包含破壞性變更，且必須在 [CHANGELOG](CHANGELOG.md) 中註明。

請不要在 Pull Request 中修改版本號。維護者會依照[釋出檢查清單](docs/releasing.md#release-checklist)更新版本號與 CHANGELOG。

## 行為準則

本專案遵循[行為準則](CODE_OF_CONDUCT.md)。請互相尊重，並以善意理解他人。討論程式與想法，不針對個人。騷擾、人身攻擊與公開他人隱私都不被接受，維護者可移除這類內容或封鎖相關人員。

## 回報漏洞

**請勿開公開的 issue、Pull Request 或討論。** 請使用 GitHub Private Vulnerability Reporting：開啟[私下回報表單](https://github.com/HowHaoChih/asterism/security/advisories/new)，或在本倉庫前往 **Security → Advisories → Report a vulnerability**。

[SECURITY.md](SECURITY.md#reporting-a-vulnerability) 列出回報時要附上的內容與後續流程。概念驗證請使用測試用憑證，不要使用真實憑證。
