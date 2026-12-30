# StreamBuffet

<!-- 型別：入口 -->

StreamBuffet 讓你在同一個瀏覽器分頁同時看多路 YouTube 直播，打開 <https://streambuffet.everbegin.net/> 就能用，不必註冊。

**English:** StreamBuffet plays multiple YouTube live streams side by side in one browser tab. Arrange the tiles, pick which one you hear, and share the layout as a link. No sign-up needed; the interface is available in English and Traditional Chinese. Try it at <https://streambuffet.everbegin.net/>.

[![StreamBuffet 以 2 × 2 版面同時排列四路 NASA 的 YouTube 影片](docs/images/grid.webp)](https://streambuffet.everbegin.net/)

- 貼上 YouTube 網址加入畫面，拖曳調整位置；選主副版面時，可以指定哪一格放大。
- 一次聽一格的聲音，點格內的喇叭切換。
- 版面存在瀏覽器裡，可以用連結分享，或匯出成 JSON 備份。

它是用 React 與 Vite 寫的靜態網站，也可以自己架一份。建置產物位於 `dist/`，不需要後端、API Key 或自有網域；部署平台仍需要各自的帳號與寫入權限。

## 本機建置與預覽

自架時，請將 `.env` 的 `VITE_SITE_URL` 改成網站的完整公開網址，包含部署子路徑，結尾不加斜線。例如 GitHub Pages 可設為 `https://<owner>.github.io/StreamBuffet`。建置時會用它產生 canonical、Open Graph 網址與分享縮圖網址。所有分享連結共用同一張品牌圖。

在乾淨 checkout 的專案根目錄執行：

```sh
pnpm install --frozen-lockfile
pnpm build
```

`pnpm build` 先執行 TypeScript 檢查，再將可部署的靜態檔案輸出到 `dist/`。Vite preview 將 `dist/` 掛在根路徑，預覽建置結果：

```sh
pnpm exec vite preview --host 127.0.0.1 --port 4173
```

檢查根路徑與帶 hash 的入口：

- 根路徑：`http://127.0.0.1:4173/`
- 帶 hash 的根路徑：`http://127.0.0.1:4173/#share`

`pnpm test` 執行單元測試。`pnpm test:e2e` 會重建產物，分別以根路徑與 `/StreamBuffet/` 啟動 preview 並檢查首頁與分享、備份等流程。

若本機尚未安裝 Playwright 瀏覽器，先執行 `pnpm exec playwright install chromium`。部署完成後，再以平台網址檢查 `/`、`/StreamBuffet/`、`/#share` 與 `/StreamBuffet/#share`。帶 hash 的檢查只確認靜態入口可載入且資源沒有 404；分享與還原由 `pnpm test:e2e` 檢查。

## 發佈路徑

同一份 `dist/` 可放在主機根路徑或 GitHub Pages 的專案子路徑。專案的 `base: './'` 會產生相對資源 URL；四個入口已實測（2026-12-13，macOS arm64）。

| 平台 | 網址形狀 | 發佈內容 | 公開路徑 |
| --- | --- | --- | --- |
| Cloudflare Pages | `https://<project>.pages.dev/` | `dist/` | `/` |
| GitHub Pages 專案網站 | `https://<owner>.github.io/<repository>/` | `gh-pages` 分支根目錄放 `dist/` 內容 | `/<repository>/` |

## Cloudflare Pages

使用 dashboard 的 Direct Upload 可上傳已建置的 `dist/`，不需要 Wrangler 或 API token。

1. 執行本頁的安裝與 `pnpm build` 指令。
2. 開啟 Cloudflare dashboard 的 Workers & Pages，選擇 **Create application → Get started → Drag and drop your files**。
3. 輸入 project name，拖曳 `dist/`，選擇 **Deploy site**。
4. 更新網站時，在同一個 Pages project 選擇 **Create a new deployment**，上傳新的 `dist/`，再選擇 **Save and Deploy**。

網站會從 `https://<project>.pages.dev/` 提供。這份流程不需要自有網域；Cloudflare 帳號登入與 project 權限仍是必要條件。操作細節見 [Cloudflare Pages Direct Upload 官方文件](https://developers.cloudflare.com/pages/get-started/direct-upload/)。

Vite 專案的輸出目錄可核對 [Cloudflare Pages build configuration 官方文件](https://developers.cloudflare.com/pages/configuration/build-configuration/)。

## GitHub Pages

先用一次性 `gh-pages` CLI 將本機建置的 `dist/` 發佈到 `gh-pages` 分支：

```sh
pnpm build
pnpm dlx gh-pages -d dist -b gh-pages --nojekyll
```

這個指令使用本機 `origin` 的 Git 認證建立或更新 `gh-pages`；不需要 API Key，也不會把 CLI 寫入 `package.json`。

在 GitHub repository 開啟 **Settings → Pages**。將 **Source** 設為 **Deploy from a branch**，選 `gh-pages` 與 `/(root)`，再選擇 **Save**。

GitHub Pages 會以 `https://<owner>.github.io/<repository>/` 提供專案網站；`--nojekyll` 讓 `dist/` 直接作為靜態檔案發佈。

步驟細節見 [GitHub Pages 設定 publishing source 官方文件](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) 與 [`gh-pages` CLI 文件](https://github.com/tschaub/gh-pages)。若 repository 使用者或組織網站位於網域根路徑，仍可使用同一份產物。

## 避免額外注入分析碼

這個 repository 不加入分析套件、追蹤 script 或外部 CDN；部署前應保留這個條件。

- Cloudflare Pages 的 **Metrics → Web Analytics** 保持關閉。Cloudflare Pages 在啟用後會於下一次部署自動加入 JavaScript snippet；請依 [Cloudflare Web Analytics 官方文件](https://developers.cloudflare.com/pages/how-to/web-analytics/) 檢查設定。
- GitHub Pages 只發佈 `gh-pages` 根目錄的靜態檔案；不要在 `dist/` 或發佈分支加入第三方分析 `<script>`。
- 建置後可用 `rg -n -i 'analytics|beacon|__cfBeacon|googletagmanager|plausible|umami' dist index.html` 檢查來源與產物；瀏覽器 Network 面板也應只看到本站的 HTML、CSS 與 JavaScript。
- 若選定主機提供內建流量統計，先核實其收集項目、保存期限與公開政策，再同步更新隱私政策與同意介面；不要把主機政策當成已核實的聯絡或保存資料。

## 發佈前必做

網站內的條款與隱私政策寫的是線上版的情況：主機是 Cloudflare Pages（P1），聯絡方式是這個 repository 的 GitHub Issues（P6）。自架時，發佈前必須：

- 把 P6 換成自己可公開使用的聯絡方式，繁中與英文都要改。文案在 `src/i18n.ts`，連結在 `src/main.tsx`，`tests/start.spec.ts` 裡檢查這個連結的斷言也要跟著改。
- 依選定主機的公開政策與帳戶設定，核實並改寫 P1 所述的存取紀錄項目、保存期限與流量統計方式。
- 同步更新 [首次使用條款與隱私政策草稿](docs/first-use.md) 的對應段落。
- 重新檢查部署網址的根路徑或專案子路徑、帶 hash 的入口、靜態資源狀態碼，以及分析碼設定。
