/** 预览与桌面发行资源使用同一组母版；系统只接受这些标识。 */
const files: Readonly<Record<string, string>> = {
  default: new URL('../../assets/icons/default.png', import.meta.url).href,
  portrait: new URL('../../assets/icons/portrait.png', import.meta.url).href,
  cat: new URL('../../assets/icons/cat.png', import.meta.url).href,
  wordmark: new URL('../../assets/icons/wordmark.png', import.meta.url).href,
  monogram: new URL('../../assets/icons/monogram.png', import.meta.url).href,
  dark: new URL('../../assets/icons/dark.png', import.meta.url).href,
};
const labels: Readonly<Record<string, string>> = {
  default: '默认图标',
  portrait: '梅莉头像',
  cat: '吉祥物',
  wordmark: '梅莉字标',
  monogram: '字母标记',
  dark: '墨绿剪影',
};
export function dockIconAsset(id: string) {
  return { label: labels[id] ?? '应用图标', url: files[id] };
}
