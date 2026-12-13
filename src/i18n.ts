import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { readStoredLanguage, type Language } from './storage'

export const supportedLanguages: Language[] = ['zh-Hant', 'en']

export function detectBrowserLanguage(): Language {
  const languages = typeof navigator === 'undefined'
    ? []
    : navigator.languages?.length > 0
      ? navigator.languages
      : [navigator.language]

  for (const language of languages) {
    const normalized = language.toLowerCase()
    if (normalized.startsWith('zh')) return 'zh-Hant'
    if (normalized.startsWith('en')) return 'en'
  }

  return 'zh-Hant'
}

const resources = {
  'zh-Hant': {
    translation: {
      language: {
        label: '語言',
        chinese: '繁體中文',
        english: 'English',
      },
      brand: {
        subtitle: '本機排列 YouTube 串流',
      },
      consent: {
        title: '首次使用告知',
        intro: '在載入 YouTube 播放器前，請閱讀條款與隱私政策並選擇是否同意。',
        agree: '同意並繼續',
        decline: '不同意',
        declined: '你選擇不同意；播放器與配置功能目前不會載入。你可以稍後重新選擇。',
        storageLanguageFailure: '語言偏好無法儲存；這次切換仍會在本分頁生效。',
        storageConsentFailure: '同意紀錄無法儲存；本次選擇只會在這個工作階段生效。',
        dismissNotice: '關閉',
      },
      policy: {
        entry: '條款與隱私政策',
        termsTitle: '使用條款',
        termsBeforeLink: 'StreamGrid 讓你在同一畫面排列並逐格播放 YouTube 影片與直播。使用 StreamGrid 即表示你同意受',
        termsLink: 'YouTube 服務條款',
        termsAfterLink: '約束。影片能否播放或嵌入取決於 YouTube 和內容提供者的限制。',
        privacyTitle: '隱私政策',
        p1Label: 'P1 開啟網站',
        p1: '網站主機會收到提供頁面所需的連線請求，可能記錄 IP 位址與請求時間。本站只使用主機內建流量統計，不加裝分析程式。同意前，本站不會自動連線至 YouTube 或 Google 載入播放器或影片資料。若你點選外部政策連結，瀏覽器會連到該網站。',
        p2Label: 'P2 載入與觀看',
        p2BeforeLink: 'StreamGrid 使用 YouTube API Services。同意後，即使尚未按播放，載入播放器時 YouTube 就會收到影片 ID 等資料，用來顯示標題與縮圖、檢查播放限制及防止濫用。播放時還會傳送觀看互動資料，用於個人化播放器。Google 可能取得 IP 位址、瀏覽器資訊與來源網站。YouTube 等第三方可提供內容與廣告，也可能在裝置上讀寫 Cookie 或使用類似技術。詳閱',
        p2Link: 'Google 隱私權政策',
        p2AfterLink: '。',
        p3Label: 'P3 本機儲存',
        p3: '本站使用這個瀏覽器的 localStorage 記住同意紀錄，並還原配置與偏好。配置含版面、格位、影片 ID、自訂名稱、主格及暫存清單。偏好含上次工作區、音量、語系及效能提醒狀態。本站不提供帳號或雲端同步。無法寫入時，本次變更只留在記憶體中。',
        p4Label: 'P4 分享與備份',
        p4: '分享連結的 # 後方含固定快照。任何取得連結的人都能看到版面、主格、格位、影片 ID 與自訂名稱，也能轉傳。請避免填入個資。開啟分享後，編輯內容另存於收件者的本機工作區。JSON 備份含已存配置與偏好，不含同意紀錄，請妥善保管。',
        p5Label: 'P5 清除與撤回',
        p5: '可在站內刪除個別配置。若要清除全部本機紀錄並撤回同意，請關閉本站所有分頁與視窗，在瀏覽器設定中清除此網站的網站資料。下次開啟須重新同意。這不會收回已分享的連結，也不會刪除備份、他人的副本或 YouTube 留存的資料。請到 YouTube 管理或刪除其留存的資料。',
        p6Label: 'P6 聯絡方式',
        p6: '隱私問題、申訴或刪除請求請洽 StreamGrid 維護者。公開聯絡方式待補，發佈前必填。',
        choiceTitle: '你的選擇',
        choice: '選「同意並繼續」表示你同意上述使用條款與隱私政策，並允許載入 YouTube 播放器。選「不同意」會停留在告知頁，無法使用觀看或配置功能。',
        youtubeTerms: 'https://www.youtube.com/t/terms',
        googlePrivacy: 'https://policies.google.com/privacy',
      },
      workspace: {
        layoutSettings: '版面設定',
        layoutMode: '版面模式',
        fixedLayout: '固定版面',
        autoLayout: '自動排列',
        rows: '列',
        columns: '欄',
        layoutSummary: '{{name}} · {{columns}} × {{rows}} · {{mode}}',
        defaultName: '預設配置',
        streamCount: '已加入 {{count}} 路',
        fixedLimit: '／固定上限 {{count}} 路',
        performanceWarning: '已超過六路串流，較多格位可能影響裝置效能。',
        closeNotice: '關閉提醒',
        gridHint: '每格至少 200 × 200px；視窗較小時可捲動。播放器會在同意後逐格載入，請使用各格原生控制項開始播放；工具列可全部暫停、調整全域音量，每格喇叭可選擇唯一音源。',
        playbackControls: '播放控制',
        pauseAll: '全部暫停',
        volume: '全域音量',
        audioSource: '目前聲音：{{name}}',
        noAudioSource: '目前全靜音',
        enableSlotAudio: '啟用第 {{number}} 格聲音',
        muteSlotAudio: '靜音第 {{number}} 格',
        slot: '第 {{number}} 格',
        joined: '已加入',
        remove: '移除',
        playerWaiting: '等待你使用播放器控制項開始播放',
        playerBuffering: '載入中',
        playerPlaying: '播放中',
        playerPaused: '已暫停',
        playerEnded: '已結束；可用播放器控制項重播',
        playerLoadFailed: '播放器載入失敗',
        playerEmbeddingBlocked: '這部影片禁止嵌入播放器',
        playerAutoplayBlocked: '瀏覽器阻止了自動播放，請重試或使用播放器控制項',
        retryPlayer: '重試載入',
        openOnYouTube: '前往 YouTube 播放',
        youtubeUrl: 'YouTube 網址',
        urlPlaceholder: 'watch、youtu.be 或 live',
        name: '名稱',
        namePlaceholder: '例如：台北',
        add: '加入這格',
        update: '更新這格',
        invalidUrl: '請輸入有效的 YouTube watch、youtu.be 或 live 網址。',
        duplicate: '這部影片已在其他格，請使用不同的 YouTube 網址。',
        fixedLimitError: '固定版面最多保留六路，未新增第七路。',
        missingSlot: '這個格位目前沒有可更新的串流。',
        blocked: '固定版面最多六格可加入串流。',
        overflowTitle: '待恢復串流',
        overflowDescription: '目前格位較少，以下項目保留原位置；擴大版面後會恢復，不會建立暫存播放器。',
        overflowItem: '第 {{number}} 格：{{name}}',
        unnamedStream: '未命名串流',
      },
    },
  },
  en: {
    translation: {
      language: {
        label: 'Language',
        chinese: '繁體中文',
        english: 'English',
      },
      brand: {
        subtitle: 'Arrange YouTube streams locally',
      },
      consent: {
        title: 'Before you start',
        intro: 'Please read the Terms of Use and Privacy Policy and choose whether to agree before YouTube players load.',
        agree: 'Agree and continue',
        decline: 'Decline',
        declined: 'You declined; players and configuration features will not load. You can choose again later.',
        storageLanguageFailure: 'Your language preference could not be saved; this choice still applies in this tab.',
        storageConsentFailure: 'Your consent choice could not be saved; it applies only for this session.',
        dismissNotice: 'Dismiss',
      },
      policy: {
        entry: 'Terms and Privacy Policy',
        termsTitle: 'Terms of Use',
        termsBeforeLink: 'StreamGrid lets you arrange YouTube videos and live streams on one screen and start each player individually. By using StreamGrid, you agree to be bound by the',
        termsLink: 'YouTube Terms of Service',
        termsAfterLink: '. YouTube and content providers may restrict playback or embedding.',
        privacyTitle: 'Privacy Policy',
        p1Label: 'P1 Opening the site',
        p1: 'The web host receives requests to serve the page and may log your IP address and request time. We use only the host’s built-in traffic statistics and add no analytics scripts. Before you agree, StreamGrid does not automatically contact YouTube or Google to load players or video data. Opening an external policy link connects your browser to that site.',
        p2Label: 'P2 Loading and watching',
        p2BeforeLink: 'StreamGrid uses YouTube API Services. Once you agree, loading a player sends data such as the video ID to YouTube even before you press play. YouTube uses this data to show titles and thumbnails, check playback restrictions and prevent abuse. Playback sends additional interaction data to personalize the player. Google may receive your IP address, browser information and referring site. Third parties such as YouTube may serve content and ads and may read or set cookies or use similar technologies on your device. See the',
        p2Link: 'Google Privacy Policy',
        p2AfterLink: '.',
        p3Label: 'P3 Local storage',
        p3: 'We use this browser’s localStorage to remember your consent and restore your configurations and preferences. Configurations include layouts, tile positions, video IDs, custom names, the main tile and overflow items. Preferences include your last workspace, volume, language and performance warning settings. StreamGrid offers no accounts or cloud sync. If storage fails, changes stay in memory only for this session.',
        p4Label: 'P4 Sharing and backups',
        p4: 'The part of a share link after # contains a fixed snapshot. Anyone with the link can see the layout, main tile, tile positions, video IDs and custom names and can forward the link. Avoid personal details. Recipients’ edits are saved in a separate local workspace. Keep JSON backups safe. They contain saved configurations and preferences but exclude consent records.',
        p5Label: 'P5 Clearing data and withdrawing consent',
        p5: 'You can delete individual configurations in StreamGrid. To clear all local records and withdraw consent, close all StreamGrid tabs and windows and clear this site’s data in your browser settings. You’ll need to agree again on your next visit. This does not revoke shared links or delete backups, other people’s copies or data held by YouTube. Use YouTube to manage or delete data it holds.',
        p6Label: 'P6 Contact',
        p6: 'For privacy questions, complaints or deletion requests, contact the StreamGrid maintainer. Public contact details are still required before publication.',
        choiceTitle: 'Your choice',
        choice: 'Select “Agree and continue” to accept these Terms of Use and Privacy Policy and allow YouTube players to load. Select “Decline” to stay on this page without access to viewing or configuration features.',
        youtubeTerms: 'https://www.youtube.com/t/terms',
        googlePrivacy: 'https://policies.google.com/privacy',
      },
      workspace: {
        layoutSettings: 'Layout settings',
        layoutMode: 'Layout mode',
        fixedLayout: 'Fixed layout',
        autoLayout: 'Auto arrange',
        rows: 'Rows',
        columns: 'Columns',
        layoutSummary: '{{name}} · {{columns}} × {{rows}} · {{mode}}',
        defaultName: 'Default configuration',
        streamCount: '{{count}} streams added',
        fixedLimit: '／fixed limit {{count}} streams',
        performanceWarning: 'More than six streams are added; additional tiles may affect device performance.',
        closeNotice: 'Dismiss notice',
        gridHint: 'Each tile is at least 200 × 200px; scroll on smaller windows. Players load one tile at a time after consent; use each player’s native controls to start playback. The toolbar pauses all players and changes global volume; each tile speaker selects the only audio source.',
        playbackControls: 'Playback controls',
        pauseAll: 'Pause all',
        volume: 'Global volume',
        audioSource: 'Audio: {{name}}',
        noAudioSource: 'All audio muted',
        enableSlotAudio: 'Enable audio for tile {{number}}',
        muteSlotAudio: 'Mute audio for tile {{number}}',
        slot: 'Tile {{number}}',
        joined: 'Added',
        remove: 'Remove',
        playerWaiting: 'Waiting for you to start playback with the player controls',
        playerBuffering: 'Loading',
        playerPlaying: 'Playing',
        playerPaused: 'Paused',
        playerEnded: 'Ended; use the player controls to play again',
        playerLoadFailed: 'The player failed to load',
        playerEmbeddingBlocked: 'This video does not allow embedded playback',
        playerAutoplayBlocked: 'The browser blocked autoplay; retry or use the player controls',
        retryPlayer: 'Retry loading',
        openOnYouTube: 'Play on YouTube',
        youtubeUrl: 'YouTube URL',
        urlPlaceholder: 'watch, youtu.be or live',
        name: 'Name',
        namePlaceholder: 'For example: Taipei',
        add: 'Add to tile',
        update: 'Update tile',
        invalidUrl: 'Enter a valid YouTube watch, youtu.be or live URL.',
        duplicate: 'This video is already in another tile. Use a different YouTube URL.',
        fixedLimitError: 'Fixed layouts support up to six streams; the seventh was not added.',
        missingSlot: 'This tile has no stream to update.',
        blocked: 'Fixed layouts support up to six tiles.',
        overflowTitle: 'Streams to restore',
        overflowDescription: 'These items keep their original positions and return when the layout grows; no temporary player is created.',
        overflowItem: 'Tile {{number}}: {{name}}',
        unnamedStream: 'Unnamed stream',
      },
    },
  },
} as const

const initialLanguage = readStoredLanguage() ?? detectBrowserLanguage()

void i18n
  .use(initReactI18next)
  .init({
    resources,
    lng: initialLanguage,
    fallbackLng: 'zh-Hant',
    supportedLngs: supportedLanguages,
    interpolation: { escapeValue: false },
  })

export default i18n
