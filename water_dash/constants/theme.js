// 改版重點：原本的背景是三段式亮藍色漸層，加上到處都是的毛玻璃卡片，
// 是最容易被看出「這是 AI 生成的」那種樣子。現在換成接近單色的深色背景
// （只留很細微的深淺差，不是一眼就看出來的漸層），強調色收斂成一個，
// 卡片也拿掉厚重模糊效果，改用細邊框區分。
export const colors = {
  // 背景用的深色中性色階（由深到淺），取代原本鮮豔的藍色漸層
  bgDeep: '#05080D',
  bgBase: '#0A0F18',
  bgRaised: '#121926',
  gaugeTrack: 'rgba(255,255,255,0.14)',
  gaugeActive: '#5EEAD4',
  gaugeIcon: '#2DD4BF',
  cardBg: 'rgba(255,255,255,0.92)',
  cardBgDark: '#121926',
  cardBorder: 'rgba(255,255,255,0.09)',
  white: '#FFFFFF',
  progressFill: '#22C55E',
  progressTrack: '#E5E7EB',
  textDark: '#1F2937',
  textMuted: 'rgba(230,236,245,0.55)',
  // 唯一的品牌強調色：青綠色，呼應「水」的主題，整個 app 只用這一個顏色
  // 做強調（選中狀態、連結、按鈕），不再讓好幾種藍色互相搶戲
  accent: '#2DD4BF',
  accentSoft: 'rgba(45,212,191,0.16)',
  statusGood: '#34D399',
  statusMedium: '#FBBF24',
  statusBad: '#F87171',
};

export const gradients = {
  // 很細微的深色漸層（幾乎像單色），不是舊版那種一眼看出來的鮮豔漸層
  background: [colors.bgDeep, colors.bgBase, colors.bgRaised],
};