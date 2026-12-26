// 依現在時間回傳對應的問候語與圖示
export function getGreeting() {
  const hour = new Date().getHours();

  if (hour < 5) return { text: '夜深了', icon: 'moon' };
  if (hour < 12) return { text: '早安', icon: 'sunny' };
  if (hour < 18) return { text: '午安', icon: 'partly-sunny' };
  return { text: '晚安', icon: 'moon' };
}