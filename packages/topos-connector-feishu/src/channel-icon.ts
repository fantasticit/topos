/** 飞书消息通道品牌标识，透明背景可用于通道卡片与任务标题。 */
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<path fill="#00D0B6" d="M12 8h22c7 0 11 8 15 18L34 39C27 25 20 15 12 8Z"/>
<path fill="#133DAB" d="M29 37c9-8 15-17 25-17h10C53 43 44 55 25 55L14 45Z"/>
<path fill="#3370FF" d="M2 23c10 12 20 18 31 18 6 0 12-2 18-5C39 52 23 59 10 55 3 53 0 39 2 23Z"/>
</svg>`;
export const FEISHU_ICON = `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`;
