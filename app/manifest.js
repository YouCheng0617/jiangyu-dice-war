// 網頁應用程式清單：讓 Chrome（Android／電腦）能「安裝」，並以獨立視窗開啟
export default function manifest() {
  return {
    name: '疆域骰戰',
    short_name: '疆域骰戰',
    description: '2–4 人連線的回合制擲骰征服遊戲',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    orientation: 'any',
    background_color: '#141a1f',
    theme_color: '#141a1f',
    lang: 'zh-Hant',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
