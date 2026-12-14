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

## 畫面驗證與 Codemode

`computer_use` 只需四個頂層欄位：`action`、`target`、`snapshot`、`args`（只放本次使用的參數，JSON 字串；Codemode 也接受物件）。舊版平面輸入仍可用。`cua` 的 `args` 是原生 MCP 參數，擴充功能另放在 `options`，不啟用時維持原生行為。

Codemode 的回傳改為物件，舊腳本的字串操作請改讀 `.text`。直接讀取同一次回傳的圖片，不必為了顯示圖片再呼叫 state：

```js
const list = await tools.computer_use({ action: 'windows', args: { filter: '小畫家' } });
if (list.windows.length !== 1) throw Error('請先確認唯一目標');
const { target } = list.windows[0];
const r = await tools.computer_use({ action: 'state', target,
  args: { observation: 'pixels', region: [20, 30, 320, 180] } });
if (r.isError) throw Error(r.text);
text({ target: r.target, snapshot: r.snapshot, timing: r.timing });
for (const block of r.content) if (block.type === 'image') image(block);
```

| 選項 | 用法 |
| --- | --- |
| `region: [x,y,width,height]` | 只回傳局部圖片。不改動原生 capture，輸入仍以原始整張截圖左上角為基準；裁切內點位要加上區域原點。若只需圖像，另指定 `observation: "pixels"`，裁切不會過濾 UIA 文字。 |
| `max_image_dimension` | Cua 截圖長邊上限，0 表示原尺寸。驗證前後使用相同尺寸。 |
| `verify: true` | 需同一目標上一張有圖的 Pi snapshot；回傳 `visual.status`、變化像素數及包圍框。`settle_ms` 預設 300，0 只比較一次。穩定取樣只讀圖，不重送操作。 |
| `precision: true` | Cua 拖曳按距離估算步數和時間，保留明確指定的時間和步數。也能用於原生 run_steps 內的拖曳。若版面穩定且允許每段放開按鈕，`computer_use` 的 `drag_segments` 可傳 `points:[[x,y],…]`（2–65 點）一次執行；不是持續按住的單筆曲線。 |
| `fast: true` | 已知批次只在結尾取得像素，省略重複的 JSON 文字，Codemode 仍可讀 `.native`。明確指定的 observe、delay_ms、游標設定與輸入方式不變。 |
| `timing`（輸出） | `calls` 是本次 MCP 呼叫數，`mcpMs` 包括驅動執行與傳輸，`localMs` 是其餘工具時間（含初次連線和等待取樣），不含模型推理。 |

`changed` 只代表區域像素改變，`unchanged` 不證明動作失敗；動畫、游標、延遲更新也會影響結果。`unstable` 或 `unknown` 要重新觀察。需要確認文字或屬性時用原生 `verify_state`。

**路由學習只在明確啟用時生效。** Cua 的 `click_pixel`、`drag`、`scroll` 可搭配相同 `route_key`（如 canvas）、`region` 和 `verify:true`。先走背景；若穩定無變化，仍須檢查是否真的沒有生效。僅在已授權且手動指定前景操作後觀察到穩定變化，下一次 `delivery_mode:"auto"` 才會在同一任務、視窗、尺寸、區域和動作上沿用前景。沒有自動重試；不跨任務保留，明確的背景或前景選擇優先。這與 `/computer-use auto` 選引擎是不同功能。

## Cua 進階操作

仍從 `/computer-use <需求>` 開始。模型可以交替使用以下兩個工具，不必再從 Shell 開另一個 session。

- `computer_use`：`windows` 回傳最小化狀態。`state` 與操作後的讀取支援 `observation: "tree" | "pixels" | "both" | "auto"`（auto 沿用 image）。`pixels` 不走 UIA，可用來讀取畫布或 UIA 逾時的快顯。Cua 可設定 `query` 和 UIA 的 `timeout_ms`。拖曳支援 `duration_ms`、`steps`（單一拖曳的插值步數）。
- `cua`：先 `action: "list"`，接著 `action: "describe", name: "run_steps"` 取得當前 MCP 的原生規格，再 `action: "call"`。`args` 是原生參數物件的 JSON 字串，省略 session。附上 Pi target 時，自動補入原生工具支援的 pid、window_id；視窗輸入要帶最新 Pi snapshot。原生 element_token 則來自同一條連線的 snapshot_id，兩種 ID 不可混用。使用原生參數直接尋址時，請自行指定任務授權的目標。

例如：已確認兩次點擊都不會改變目標按鈕時，可一次執行已知步驟，最後觀察一次。下例按名稱尋找；若版面和元素保持不變，同一批可重複使用已觀察到的 `element_token`，省下每步重新尋找的時間。會改變版面或開啟對話框時要分批：

```json
{
  "action": "call", "name": "run_steps",
  "target": "<Pi target>", "snapshot": "<Pi snapshot>",
  "args": "{\"steps\":[{\"click\":{\"role\":\"button\",\"name\":\"+1\"}},{\"click\":{\"role\":\"button\",\"name\":\"+1\"}}],\"observe\":{\"since\":null}}"
}
```

- 行為以當前驅動為準。0.73.7 的 `run_steps` 一次最多 64 步，原生每個 `drag` 都會按下、移動、放開。多段拖曳不等同於連續按住畫任意曲線。條件流程可用 `run_script`，由 Cua 自己的沙箱執行，程式可跨視窗，請限制在授權範圍內。
- 預設背景輸入。先確認背景無效或不可用，才要求 `delivery_mode: "foreground"`。`bring_to_front` 用於還原最小化或確需持續置前的視窗。Cua 操作不額外彈出 Pi 確認框，避免在派送前迫使使用者切回終端機。這不是自動核准原生授權，Cua 和系統的拒絕仍然有效。一般前景操作會自行暫時啟用目標，不必每次先置前。Pi 管理 session，保留瀏覽器、安裝、全域配置等工具，`list` 標示為 reserved。Sky 模式不會偷偷切回 Cua。
- `dispatched_unverified` 只表示已送出，不代表畫布、控制項已改變。`verify_state` 只對提供的條件判斷；畫布要看截圖。部分完成或逾時時，先查看各步及目前視窗，切勿整批重播。會開啟對話框的最後一步可使用原生 `run_steps` 不附 observe，接著 `windows` 選正確彈窗再 `state`。連線已斷時從 windows 重新取得目標。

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
- `node e2e/install.mjs --native`：延伸驗證共用快照、原生探索與批次、測試腳本、純截圖、背景拖曳和過期快照拒絕。任何額外的 Pi 確認框均會使測試失敗。僅在可授權桌面前景操作的環境加 `--visible`，以測試還原、模態視窗與背景無效後的前景拖曳。
- `node e2e/run.mjs cua`、`node e2e/run.mjs codex`：依序在獨立 WinForms 視窗測繁中表單及色票操作。需要 .NET Framework C# 編譯器與已配置的 Pi 模型。**會使用模型額度，傳送測試畫面，也可能取得焦點。** `--visible` 將測試視窗置頂，結果在 `e2e-report/`。測試限定自身視窗，正式擴充不載入測試入口。
- 測試預設使用 Pi 管理式安裝位置，可設 `PI_TEST_CLI` 指向 `cli.js`。實機測試可另設 `PI_TEST_PROVIDER`、`PI_TEST_MODEL`、`PI_TEST_EXTENSION`（自訂供應商入口）及 `PI_TEST_SKILL`（Cua 的 `SKILL.md` 路徑）。

## 授權

[MIT](LICENSE) · 本專案是第三方 Pi 擴充，不包含 Cua Driver、Codex App 或其授權。
