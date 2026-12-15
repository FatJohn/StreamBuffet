# StreamGrid 桌面驗證紀錄
讀者：前端開發與測試人員
型別：參考

2026-12-15 在 macOS 本機測試。**真實六路同步觀看仍待驗證**。公開版沿用[逐格啟動政策](youtube-policy.md)，設定 `autoplay: 0`，提供全部暫停，退出單格後提示逐格恢復。沒有啟用多路啟動。

## 瀏覽器與播放器替身

| 瀏覽器 | 四路固定 | 六路固定 | 九路自動 | 首訪及拒絕 |
| --- | --- | --- | --- | --- |
| Chrome 159.0.8154.59 | 通過 | 通過 | 通過 | 通過 |
| Edge 159.0.4402.55 | 通過 | 通過 | 通過 | 通過 |
| macOS Safari 27.2 | 未實測 | 未實測 | 未實測 | 私密視窗通過，未量網路 |
| Playwright Firefox 159.0（次優先） | 通過 | 通過 | 通過 | 通過 |

Chrome、Edge 使用已安裝的瀏覽器，與 Firefox 均以 headless 執行。每種路數都在 `/StreamGrid/` 檢查以下操作。

- 同意後加入串流，全格靜音待播。第一格注入受阻事件，確認只有該格提示。逐格模擬播放後，提示消失。
- 第一格發聲，第二格進入瀏覽器全螢幕，其他格暫停。退出後恢復第一格音源，沒有自動重播。拖曳交換前兩格，確認播放器實例數、銷毀狀態及播放次數。
- 等換位寫入本機後重整，再下載及匯入 JSON。開啟產生的分享網址，重整後比對順序及靜音。未知版本顯示錯誤，本機配置不變。
- 自動排列九路時額外顯示新增用空格。分享只編碼配置中的格位，實際第十路仍拒絕。換位後立即重整可能早於非同步保存，本輪只驗證寫入完成後的重整。

另測根路徑和子路徑的靜態資產，以及帶分享連結首次進站切換英文並拒絕。替身流程未觀察到外站請求。Safari 在子路徑開啟 `#share/v2/broken`，顯示繁中告知，按不同意後顯示不載入播放器及配置的提示。WebDriver 未獲遠端自動化權限，原生視窗同意操作受阻，未實測後續。

## 真實 YouTube

Chrome、Edge 和 Playwright Firefox 各用相同六格分享快照。首次告知時只觀察到 127.0.0.1。同意後六秒各有六個 iframe，第一、二、三、五、六格顯示等待操作，第四格禁止嵌入。探針未找到可見的原生大播放按鈕，沒有確認任何一路開始播放。另測 dQw4w9WgXcQ，API 和嵌入頁均回 HTTP 200，介面仍顯示禁止嵌入並提供外部播放連結。

同意後看到 YouTube、Google 及 DoubleClick 等請求。本機原始碼與替身流程未發現額外分析碼。未實測部署主機注入、實際音訊、真實播放攔截、直播穩定度、觸控及跨瀏覽器從分享產生到接收的完整操作。

## 重跑

安裝 Chrome、Edge 及對應的 Playwright Chromium、Firefox 後，在專案根目錄依序執行。當次 Vitest 43 項、Chromium 159.0.8154.6 全套 48 項、跨瀏覽器選測 18 項通過。兩組瀏覽器案例有重疊。

```sh
pnpm install --frozen-lockfile
pnpm test
pnpm build
pnpm exec playwright test --workers=1
pnpm exec playwright test -c tests/desktop.config.ts -g '桌面整合|尚未同意|載入本機靜態入口'
pnpm exec vite preview --base /StreamGrid/ --host 127.0.0.1 --port 51836 --strictPort
```

真實播放器測試需另行取得同意。六支影片的 ID 依序為  M7lc1UVf-VE、aqz-KE-bpKQ、jNQXAC9IVRw、ysz5S6PUM-U、ScMzIvxBSi4、LXb3EKWsInQ。建立三欄兩列分享，於乾淨瀏覽器開啟。核對同意前後的網路與各格狀態。取得同意後才載入播放器。若影片受限，換用允許嵌入的直播，逐格操作原生控制項並記錄播放狀態、音源和全螢幕往返。
