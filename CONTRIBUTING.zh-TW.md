# 參與 Asterism 開發

[English](CONTRIBUTING.md) | **繁體中文**

感謝你協助改進 Asterism。這份指南說明本機環境設定、送出 Pull Request 前要跑的檢查，以及每項變更都必須遵守的隱私與安全規則。

- [開始之前](#開始之前)
- [設定開發環境](#設定開發環境)
- [指令](#指令)
- [隱私與安全規則](#隱私與安全規則)
- [測試](#測試)
- [介面文案與翻譯](#介面文案與翻譯)
- [Pull Request](#pull-request)
- [行為準則](#行為準則)
- [回報漏洞](#回報漏洞)

## 開始之前

- 回報錯誤或提出功能建議，請用對應的範本開 issue。較大的變更請先開 issue 討論做法，再動手寫程式。
- 安全問題請私下回報，不要開公開 issue，做法見[回報漏洞](#回報漏洞)。
- 程式架構見 [docs/architecture.md](docs/architecture.md)，視覺慣例見 [docs/design-system.md](docs/design-system.md)。

## 設定開發環境

| 工具 | 版本 | 用途 |
| --- | --- | --- |
| Node.js | 22 以上 | 全部 |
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

端對端測試會在埠 5199 啟動自己的伺服器，可用 `ASTERISM_E2E_PORT` 改用其他埠。

CI 會在 Ubuntu、macOS 與 Windows 執行 `pnpm typecheck`、`pnpm test`、`pnpm eval` 與 `pnpm build`，並在 Ubuntu 執行 `pnpm e2e`。桌面版的 `cargo check`、`cargo clippy` 與 `cargo test` 也會在這三個系統上執行，只要有 Rust 警告就會失敗。`pnpm desktop:check` 會在本機執行同樣三項檢查，改動 Rust 程式碼時請執行它。

## 隱私與安全規則

Asterism 以本機優先為原則：除非使用者開啟會對外傳送資料的功能，否則資料都留在使用者的電腦上。完整模型見 [SECURITY.md](SECURITY.md)。每項變更都必須遵守以下規則：

- **不新增使用者資料的去處。** 不要加入遙測、分析或託管後端。程式只與 GitHub 及使用者設定的 LLM 供應商通訊。
- **倉庫與輸出中不得出現秘密。** Token 與 API Key 只透過環境變數提供，不可寫進原始碼、fixture、日誌、截圖、錯誤訊息或匯出的備份。本機橋接只回報有哪些變數，絕不回傳變數值。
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

介面支援五種語言：`zh-TW`、`zh-CN`、`en`、`ja` 與 `ko`。新增或修改文案時，五種都要補齊。

- **網頁介面文案**放在 `apps/web/src/i18n/locales/`。先改定義訊息鍵的 `zh-TW.ts`，再把同一個鍵加到其他四個檔案，缺鍵時型別檢查與測試會失敗。執行期程式碼不要匯入 `apps/web/src/i18n/messages.ts`，它只供測試與工具使用，匯入後會把所有語言打包進主 bundle。
- **Core 的錯誤與進度**是 `packages/core/src/errorCodes.ts` 中的穩定代碼，不是介面文案。新增代碼時，請在 `apps/web/src/i18n/coreErrors.ts` 加上對應，並補齊五種翻譯。
- **Core 在沒有 LLM 時產生的文字**，例如啟發式簡報與 Agent 軌跡標籤，放在 `packages/core/src/agent/messages.ts`。修改時請一併更新 `packages/core/tests/i18n.test.ts`。

若不熟悉其中某種語言，請先盡力翻譯，並在 Pull Request 中註明。細節見 [docs/architecture.md](docs/architecture.md#8-internationalization) 的 Internationalization 章節。

簡報與報告中，事實與推論要分開標示，star 數只當作弱訊號。

## Pull Request

- 每個 Pull Request 保持小而聚焦，只處理一件事。無關的重構與格式調整請另外送。
- 說明改了什麼、為什麼改，並連結相關 issue。介面有可見變化時請附上截圖。
- 填寫 Pull Request 範本，並確認 `pnpm typecheck`、`pnpm test` 與 `pnpm build` 都通過。
- 改動介面或流程時，另外執行 `pnpm e2e`；改動 `apps/desktop` 時，另外執行 `pnpm desktop:check`。
- 新增或修改介面文案時，補齊五種翻譯。
- 行為、指令或安全規則有變動時，同步更新文件。
- 不要提交個人金鑰或 Token、`.env`、`config/follow.json`、`data/` 內的任何內容、本機資料庫檔案或匯出的備份。`.gitignore` 已涵蓋常見路徑，但推送前仍請檢查 diff。

貢獻內容將依本專案的 [MIT License](LICENSE) 釋出。

## 行為準則

請互相尊重，並以善意理解他人。討論程式與想法，不針對個人。騷擾、人身攻擊與公開他人隱私都不被接受，維護者可移除這類內容或封鎖相關人員。

## 回報漏洞

請勿開公開 issue，並依照 [SECURITY.md](SECURITY.md#reporting-a-vulnerability) 的步驟私下回報。
