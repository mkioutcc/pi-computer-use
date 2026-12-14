# 更新紀錄

## 1.1.0

- 新增共用工作階段的 `cua` 工具，按需查詢 MCP 規格與傳入原生參數，支援批次、腳本和驗證。
- 新增需同意的前景操作與視窗還原、拖曳時間及步數、純截圖、UIA 查詢與逾時控制。
- 區分派送、驗證與部分失敗；讀取不完整時提示可供檢查的同程序視窗。

## 1.0.0

- `/computer-use [auto|cua|codex] <需求>` 可直接交付桌面任務，也保留工作階段的引擎設定。
- `/computer-use doctor` 檢查 Pi、Cua MCP、Skill 與選用的 Codex Sky，不讀取桌面內容。
- 支援標準安裝位置、PATH、`CUA_DRIVER_PATH`、`CODEX_HOME` 及 Windows Store 註冊的 App 位置。
- 操作綁定最新視窗快照，連線中斷不自動重播；Sky 使用原廠確認流程。
