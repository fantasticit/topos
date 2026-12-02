/** 离线字体注册；消费处仍使用主题 token，用户字体覆盖保持优先。 */
const FONT_SOURCES = [
  [
    'Inter',
    new URL('../../assets/meyli/fonts/Inter-Variable.woff2', import.meta.url).href,
    '100 900',
  ],
  [
    'Noto Sans SC',
    new URL('../../assets/meyli/fonts/NotoSansSC-Variable.ttf', import.meta.url).href,
    '100 900',
  ],
  [
    'Barlow Condensed',
    new URL('../../assets/meyli/fonts/BarlowCondensed-ExtraBold.woff2', import.meta.url).href,
    '800',
  ],
] as const;
let installed = false;

export function installBrandFonts(): void {
  if (installed || typeof FontFace === 'undefined' || document.fonts === undefined) {
    return;
  }
  installed = true;
  for (const [family, url, weight] of FONT_SOURCES) {
    const font = new FontFace(family, `url(${JSON.stringify(url)})`, { weight, display: 'swap' });
    document.fonts.add(font);
    // 字体损坏时保留系统回退，不阻止应用启动。
    void font.load().catch(() => undefined);
  }
}
