---
paths:
  - "scripts/monitor/**"
  - "admin/schedule-monitor.jsx"
  - "admin/monitor/**"
  - ".github/workflows/*.yml"
  - "docs/SCHEDULE_MONITOR_SOP.md"
---

# 排程監控

- 排程監控（`schedule-monitor.yml` 每 5 分鐘 → `scripts/monitor/run-monitor.mjs`；邏輯 `core.mjs`、政策 `registry.mjs`，瀏覽器與代理共用）：監控所有 GitHub Actions 排程（解析 yml 的 cron＋台北註解）、`data/*.json` 產出新鮮度、Claude 排程任務的產出；冪等工作失敗自動重跑一次（`autoRetry`）、GitHub 丟棄排程時以 workflow_dispatch 補跑（`catchUp`）、異常開 Issue（label `schedule-monitor`）恢復自動關閉；快照寫 `aurora_ops/schedule_status`。後台「排程監控」（`admin/#monitor`，獨立入口 `admin/monitor/`＝`window.AURORA_MONITOR=true`，面板 `admin/schedule-monitor.jsx`）可重新執行：預設寫 `aurora_ops_requests` 佇列由代理觸發，或在設定貼個人 Fine-grained Token（僅存瀏覽器）即時觸發；`newsletter-send` 不開放。Claude 排程另由「AllenI3Aurora Agent」（Claude 排程 `trig_014J2SYkJeqeJ8S2QvSM4WAH`，台北 07:41／09:41／19:41／21:41／23:41）巡檢產出檔、文案圖卡與三平台發文並自動補跑／重新備稿（不代按發布），報告寫 Drive `ops/agent/status_latest.json`，監控代理以 `GDRIVE_SERVICE_ACCOUNT` 讀入成 `schedule_status.claudeAgent`；新增 workflow 或 Claude 排程時同步更新 `registry.mjs` 與該 Agent 的監控清單；測試 `node --test scripts/monitor/monitor.test.mjs`（含規則白名單比對）；SOP 見 `docs/SCHEDULE_MONITOR_SOP.md`。
