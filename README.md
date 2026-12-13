# StreamGrid 本機執行
讀者：前端開發與測試人員
型別：接入指南

使用 Node.js 26.15.0 和 pnpm 12.21.0，在專案根目錄執行以下指令。安裝套件與瀏覽器需備妥快取或網路。開站與測試不需要後端、API Key 或影音平台帳號。

```sh
pnpm install --frozen-lockfile
pnpm dev
```

在瀏覽器開啟 Vite 印出的網址。畫面會顯示 StreamGrid、預設配置與「尚未加入串流」。按 Ctrl+C 停止開發伺服器。

## 建置與測試

```sh
pnpm build
pnpm test
pnpm exec playwright install chromium
pnpm test:e2e
```

- `pnpm build` 執行 TypeScript 檢查，再將靜態檔案輸出到 `dist/`。
- `pnpm test` 以 Vitest 和播放器替身檢查換位及重開配置的狀態。
- `pnpm test:e2e` 重新建置，用 Chromium 開啟同一份產物的 `/` 與 `/StreamGrid/`。
