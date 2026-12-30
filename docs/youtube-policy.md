# StreamBuffet 公開版六格觀看的 YouTube 政策查核
讀者：產品、前端與測試人員
型別：參考

查核日為 2026-12-13（台北）。公開版採六格各自點播，保留全部暫停。開站、還原配置及開分享連結一律靜音待播。同意條款不代表要求播放。

## 六格觀看

[Required Minimum Functionality 的 Autoplay and scripted playbacks](https://developers.google.com/youtube/terms/required-minimum-functionality#autoplay_and_scripted_playbacks) 限制自動播放。無論使用 autoplay 參數或程式自動啟動，開始前播放器可見面積必須超過一半，同頁或同畫面同時自動播放最多一個播放器。

[Developer Policies 的 III.I Additional Prohibitions](https://developers.google.com/youtube/terms/developer-policies#i.-additional-prohibitions) 另限制觸發觀看、改動播放器與背景播放。以下區分條文明文與對產品的解讀。

| 情境 | 明文依據 | 推定理由 | 未決事項 | 公開版實作建議 |
| --- | --- | --- | --- | --- |
| 使用者按一次「全部播放」 | 上述自動播放限制與 III.I.2 要求的事前具體明示同意 | 按鍵可表達意願，無從據此認定其餘五次程式呼叫都算手動 | 一次操作能否涵蓋六個播放器？未找到明確許可 | 不提供批次啟動，讓觀眾逐格按播放。靜音或錯開呼叫都不作為例外 |
| 退出單格全螢幕 | 同一自動播放限制與 III.I.2 | 退出是切換畫面。依快照呼叫多次播放有自動啟動風險 | 進入前的播放意願能否延續至退出？未找到恢復多路的例外 | 進入時暫停其餘格。退出還原排列與原音源選擇，只提示先前播放且被暫停的格逐格重啟 |
| 不可見播放 | III.I.9 禁止提供背景播放器播放影音的功能，包括只留聲音 | 切到別的分頁或單格放大遮掉其他格，可能留下背景播放 | 局部裁切的持續播放沒有明定比例。過半門檻針對自動啟動 | 分頁隱藏時全停，完全捲出或被遮住的格暫停，移入暫存即釋放。回到可見仍逐格啟動 |
| 原生控制項 | III.I.4–6 禁止干擾連結、廣告及播放器功能，另見下方尺寸與遮蓋規定 | 自訂工具列、焦點框或透明拖曳區也可能遮擋或攔截操作 | 各瀏覽器與縮放比例所需空間須實機核對 | 保留原生控制、品牌、廣告、連結與鍵盤操作。自訂控制與拖曳把手放在播放器外 |

六格逐一點播是保守設計。上述條文沒有對六格同看給予個案核准。整面全螢幕維持可見格，切換失敗維持原狀。遇到 [IFrame Player API 的 onAutoplayBlocked](https://developers.google.com/youtube/iframe_api_reference#onAutoplayBlocked) 時提示該格重試。瀏覽器是否攔截不能證明政策允許。

- [Embedded YouTube Player size](https://developers.google.com/youtube/terms/required-minimum-functionality#embedded_youtube_player_size) 要求播放器視區至少 200 × 200 px，顯示完整控制後仍須達標。小視窗保留捲動空間。
- [YouTube Player attributes](https://developers.google.com/youtube/terms/required-minimum-functionality#youtube_player_attributes) 限於文件明列的調整。[Overlays and frames](https://developers.google.com/youtube/terms/required-minimum-functionality#overlays_and_frames) 禁止在播放器前疊放元素或遮住任何部分。

## 首次同意與資料傳送

[Developer Policies III.A](https://developers.google.com/youtube/terms/developer-policies#a.-api-client-terms-of-use-and-privacy-policies) 要求提供 YouTube 條款連結並在本站條款明示使用者受其約束。開放功能前須取得隱私政策同意，且政策須隨時醒目可查。揭露範圍包含 API 服務、Google 隱私權政策連結、資料用途與分享、第三方內容與廣告，以及裝置儲存與 Cookie。

[III.E.4.i](https://developers.google.com/youtube/terms/developer-policies#III-E-4-i) 明載播放器載入即分享基本資料，播放時另有資料傳送。關閉自動播放只能減少互動前傳送。因此建議把整個播放器載入延到同意後。

| 時點 | 建議行為與驗收觀察 |
| --- | --- |
| 初訪、拒絕或帶分享連結進站 | 只顯示本機告知與語系選擇，可在記憶體驗證輸入。先不寫入分享工作區。網路紀錄不得有自動發出的播放器、API、縮圖、標題或預連線請求 |
| 主動點開政策連結 | 清楚標明外站，避免預抓。使用者自行前往外站與本站自動載入分開檢查 |
| 明示同意後 | 才開放功能及載入嵌入內容，保留播放器要求的 [HTTP Referer](https://developers.google.com/youtube/terms/required-minimum-functionality#youtube_embedded_player_and_video_playback)。確認六格均未自行播放，提供常駐政策入口 |
| 清除後重開 | 回到首次告知，重查網路紀錄。主機提供頁面的請求另計，只用主機內建統計，不注入分析碼 |

[III.E.4 的資料處理規定](https://developers.google.com/youtube/terms/developer-policies#e.-handling-youtube-data-and-content) 要求提供刪除途徑，收到適用的刪除要求須儘快且在七個日曆日內處理，並說明不影響 YouTube 留存。建議只持久保存使用者輸入與偏好，API 回傳標題只供當次顯示。

## 草稿核對與發佈限制

[首次使用條款與隱私政策草稿](first-use.md) 的兩語按相同編號對照。T 對應服務與條款，P1–P2 對應主機與播放器，P3–P5 對應本機、分享與清除，P6 對應聯絡，C 對應同意與拒絕。

v1 不要求 Google 帳戶授權。III.A.2 的授權撤銷及聯絡條款有使用 Authorized Data 的前提。產品仍要求聯絡方式，兩語 P6 用的是 GitHub Issues；換主機時須重新核實主機紀錄與保存政策。這份查核未涵蓋各地法律適用性。

| 驗證項目 | 驗證 |
| --- | --- |
| 公開版六格操作、畫面遮擋及同意前網路請求 | 未實測 |
