/** 微信绿色与浅灰双气泡标识，透明背景。 */
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<path fill="#20D765" d="M27 6C13.2 6 2 15.1 2 26.3c0 6.4 3.6 12.1 9.3 15.8L8 51l11-5.3c2.5.6 5.2.9 8 .9 13.8 0 25-9.1 25-20.3S40.8 6 27 6Z"/>
<circle cx="18" cy="21" r="3" fill="#168B42"/><circle cx="35" cy="21" r="3" fill="#168B42"/>
<path fill="#EAEAEA" d="M44 26c-11.1 0-20 7.2-20 16.2s8.9 16.2 20 16.2c2.1 0 4.2-.3 6.1-.8L59 62l-2.5-7.2c4.6-3 7.5-7.5 7.5-12.6C64 33.2 55.1 26 44 26Z"/>
<circle cx="37" cy="39" r="2.5" fill="#929292"/><circle cx="51" cy="39" r="2.5" fill="#929292"/>
</svg>`;
export const WEIXIN_ICON = `data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`;
