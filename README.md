# Pi Computer Use · Windows

在 Pi 裡操作已開啟的 Windows 原生應用程式。預設使用 Cua Driver 的常駐 MCP 連線；可選用 Codex App 內建的 Sky。**不需要另外註冊 Pi MCP server**，也不會啟動另一個模型代理。網頁請使用專門的瀏覽器工具。

## 安裝

需求：Windows 原生環境、Node.js 22.19 以上、Git 和 Pi（驗證版本 1.10.0）。不支援 WSL、macOS 或 Linux。請先檢查擴充來源；Pi 擴充以你的作業系統權限執行。

從終端機安裝：

```sh
pi install git:github.com/mkioutcc/pi-computer-use
```

回到 Pi，依序執行 `/reload` 和 `/computer-use doctor`。**不用同時安裝兩個引擎**。擴充不會替你下載、執行安裝程式或核准權限。

| 電腦現況 | 下一步 |
| --- | --- |
| 都沒裝 | 建議先依 [Cua Driver 官方說明](https://cua.ai/docs/cua-driver) 安裝 Windows 版，重開 Pi；也能只裝下面的 Codex App |
| 只有 Cua | 用 `cua-driver --version` 檢查版本（驗證版 0.73.7），執行 `/computer-use cua`。無需 Codex 帳號 |
| 只有 Codex | 依 [官方 Windows 說明](https://developers.openai.com/codex/app/windows/) 開啟 App 並啟用 Computer Use，執行 `/computer-use codex`。僅安裝 Codex CLI 不夠 |
| 都有 | 預設優先使用 Cua。可在需求前加 `codex` 單次指定 Sky |

若 Pi 未載入 Cua 的官方 Skill，安裝驅動後可執行 `cua-driver skills install` 並 `/reload`。它會連結偵測到的客戶端；Skill 不是 MCP 安裝程式。

若是從原始碼安裝，請在專案根目錄執行 `npm ci --ignore-scripts`、`pi install .`，再 `/reload`。**Git、原始碼和直接指定 `index.ts` 三選一**，重複註冊會產生同名工具。Pi 從 Git 安裝時會處理相依套件，從本機目錄安裝時不會。

## 指令

```text
/computer-use 查看目前開啟的小算盤，告訴我顯示值
/computer-use cua 在已開啟的測試表單輸入「範例」，不要送出
/computer-use codex 查看記事本的字數，不要修改內容
```

| 輸入 | 效果 |
| --- | --- |
| `/computer-use <需求>` | 用目前模式把需求交給 Pi，不必另外輸入 `/skill:cua-driver` |
| `/computer-use cua <需求>`、`/computer-use codex <需求>`、`/computer-use auto <需求>` | 只為本次任務指定引擎；下一次恢復原設定，必要時重新連線 |
| `/computer-use`、`/computer-use status` | 看模式與目前連線，不啟動服務 |
| `/computer-use doctor` | 短暫連接 Cua MCP 檢查工具清單，檢查 Pi Skill 指令、App 安裝資料、文件與管道；不讀視窗或啟動 ChatGPT |
| `/computer-use auto` | 工作階段預設。優先 Cua；找不到執行檔才詢問是否改用 Sky |
| `/computer-use cua`、`/computer-use codex` | 切換工作階段模式並預熱。檢查失敗保留原模式 |
| `/computer-use start`、`/computer-use stop` | 預熱／釋放目前連線，不關閉共用 Cua 服務或 ChatGPT。下次使用按需重連 |
| `/computer-use help` | 查看用法 |

直接描述桌面需求也可以由模型選用 `computer_use`。任務執行時請等待完成再切換模式；重載或新工作階段回到 `auto`。指定 Sky 不等於同意接管桌面、授予 App 權限或批准敏感操作。

## 找不到引擎？

- **Cua**：按 `CUA_DRIVER_PATH`（可信 `.exe` 絕對路徑）、Windows 使用者與系統標準安裝位置、PATH 順序查找。明確指定錯誤時會停止，不會偷偷換用另一支程式。調整環境變數後請重新啟動 Pi。偵測到標準共用服務時使用它，否則啟動獨立 stdio MCP。
- **Skill**：`doctor` 看的是 Pi 的 `/skill:cua-driver` 指令；停用 Skill 指令或 `--no-skills` 也可能使它不出現。官方文件預設 CLI，但允許現有 MCP；這裡優先使用 `computer_use`，不混用不同連線的快照。
- **Sky（實驗性）**：先自行安裝及開啟官方 Windows Store `OpenAI.Codex` App（部分版本顯示 ChatGPT），啟用 Computer Use。擴充依註冊套件、`CODEX_HOME`（預設 `~/.codex`）的設定與同版本文件尋找 `node_repl`。不隨附原廠程式、不直接執行 helper。缺少服務時，在互動模式詢問是否嘗試最小化啟動；不保證完全隱藏。App 更新後可能須重新開啟 App 讓它刷新設定，再執行 `/computer-use doctor`。偵測到管道不代表權限已核准。

## 操作與資料邊界

- 僅操作已獲授權的視窗。Cua 預設背景輸入，Sky 可能切換焦點。不要同時執行多個桌面控制器。遇到拒絕就停止，不用其他引擎繞過限制。Sky 的原廠 App 授權經 Pi 互動確認；無人可答或不支援的請求會取消。
- `windows` 以 `filter` 篩選目標，`state` 取得快照。輸入要帶最新 Pi `target`、`snapshot`。`click` 使用元素序號，`click_pixel` 使用前一張 `image:true` 截圖的視窗座標。每次操作會重新觀察。`set` 適合繁中輸入，`type` 前需確認焦點。操作逾時或中斷時請先確認實際結果。
- **視窗標題、文字、截圖和任務內容可能傳給你配置的 Pi 模型，並留在 Pi 工作階段記錄。** 避免選取敏感視窗。本擴充不是安全沙箱，也不適合無人監管的高風險操作。

## 更新、移除與測試

`pi update --extensions` 會更新所有已安裝套件；鎖定版本的 Git 來源不會自動移到新標籤。移除時用 `pi remove git:github.com/mkioutcc/pi-computer-use`（或原始安裝來源），再 `/reload`。

在原始碼目錄中：

- `node e2e/install.mjs`：使用暫存 Pi 設定和本機回應模擬器，檢查安裝、引擎切換、獨立 WinForms 視窗的繁中填寫與回讀以及移除。需要已快取的 npm 依賴、Windows tar、.NET Framework C# 編譯器與可用的 Cua。加 `--sky` 測試已在背景執行的 Sky，以及從子程序隱藏 Cua 的情況。加 `--github` 從公開 GitHub 安裝而不是本機打包。`--empty` 和 `--cua-only` 供實際沒有引擎或只有 Cua 的 Windows 測試主機使用。這些測試不需要模型帳號。
- `node e2e/run.mjs cua`、`node e2e/run.mjs codex`：依序在獨立 WinForms 視窗測繁中表單及色票操作。需要 .NET Framework C# 編譯器與已配置的 Pi 模型。**會使用模型額度，傳送測試畫面，也可能取得焦點。** `--visible` 將測試視窗置頂，結果在 `e2e-report/`。測試限定自身視窗，正式擴充不載入測試入口。
- 測試預設使用 Pi 管理式安裝位置，可設 `PI_TEST_CLI` 指向 `cli.js`。實機測試可另設 `PI_TEST_PROVIDER`、`PI_TEST_MODEL`、`PI_TEST_EXTENSION`（自訂供應商入口）及 `PI_TEST_SKILL`（Cua 的 `SKILL.md` 路徑）。

## 授權

[MIT](LICENSE) · 本專案是第三方 Pi 擴充，不包含 Cua Driver、Codex App 或其授權。
