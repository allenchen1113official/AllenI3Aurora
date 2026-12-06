---
paths:
  - "firebase/**"
  - "scripts/firebase/**"
  - ".github/workflows/firestore-rules-deploy.yml"
  - "scripts/mail/rules-shape.test.mjs"
---

# Firestore 安全規則：版次與部署

- **修改 `firebase/firestore.rules` 時**：檔頭「規則版次：rN」+1，「最後更新」改為 commit 當下的台北時間（`TZ=Asia/Taipei date "+%Y-%m-%d %H:%M"`）並簡述本次變更。首行 `rules_version = '2'` 是 Firestore 語法版本，只接受 1／2，**不可遞增**。`firestore-rules-deploy.yml` 部署前會檢查版次是否遞增；部署本身由 `scripts/firebase/deploy-rules.mjs` 直接呼叫 Firebase Rules REST API（服務帳戶只需 Firebase Rules Admin），測試 `node --test scripts/firebase/deploy-rules.test.mjs`。
