// WeLink 连接器图标。
const SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 192"><rect x="18" y="18" width="156" height="156" rx="34" fill="#fff"/><path d="M52 100c0-25 22-45 50-45s50 20 50 45-22 45-50 45c-7 0-14-1-20-3l-22 10 5-20c-8-8-13-19-13-32Z" fill="none" stroke="#1a7ee8" stroke-width="11" stroke-linejoin="round"/><circle cx="92" cy="100" r="6" fill="#1a7ee8"/><circle cx="112" cy="100" r="6" fill="#1a7ee8"/><circle cx="132" cy="100" r="6" fill="#1a7ee8"/></svg>`;
export const WELINK_ICON = `data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`;
