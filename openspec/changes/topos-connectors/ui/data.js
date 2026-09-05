export const paths = {
  chat: '<path d="M21 11.5a8.4 8.4 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.4 8.4 0 0 1-3.8-.9L3 21l1.9-5.7a8.4 8.4 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.4 8.4 0 0 1 3.8-.9h.5a8.5 8.5 0 0 1 8 8z"/><path d="M8 10h8M8 14h5"/>',
  link: '<path d="M10 13a5 5 0 0 0 7 .2l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7-.2l-3 3a5 5 0 0 0 7 7l2-2"/>',
  search: '<circle cx="10.5" cy="10.5" r="7.5"/><path d="m16 16 5 5"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  circle: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7v.1"/>',
  arrow: '<path d="M5 12h14m-5-5 5 5-5 5"/>',
  qr: '<path d="M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5"/><rect x="8" y="8" width="8" height="8" rx="2"/>',
  alert: '<path d="m12 3 10 18H2L12 3zM12 9v5M12 17v.1"/>',
  book: '<path d="M4 4h6l2 2 2-2h6v16h-6l-2 1-2-1H4zM12 6v15"/>',
  code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6m-3-15-2 18"/>',
  team: '<circle cx="9" cy="8" r="3"/><path d="M3 21v-3a6 6 0 0 1 12 0v3M17 4a3 3 0 0 1 0 6M21 21v-3a6 6 0 0 0-3-5"/>',
};
export function icon(name) {
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.link}</svg>`;
}
export const services = [
  {
    id: 'weixin',
    name: '微信',
    type: 'chat',
    desc: '在微信中提交任务，继续对话并接收处理结果。',
    capabilities: '接收任务 · 回复消息',
    features: ['接收已绑定用户的私聊文字任务', '在原对话中回复任务结果'],
    limit: '通过微信 ClawBot 私聊使用。主动通知受会话条件限制，不支持普通好友和微信群。',
    examples: [
      '整理这份资料的关键结论，完成后在微信回复我。',
      '继续刚才的任务，补充需要我确认的问题。',
    ],
  },
  {
    id: 'wecom',
    name: '企业微信',
    type: 'team',
    desc: '通过智能机器人接收私聊或群内任务，将结果发送回原会话。',
    capabilities: '接收任务 · 回复消息 · 主动通知',
    features: ['接收允许成员的私聊及群内 @任务', '向已配置的会话发送结果或通知'],
    limit: '首期仅连接智能机器人，不包含邮件、文档和日程。需要机器人 ID 与密钥。',
    examples: [
      '整理今天的任务进展，发送到已配置的企业微信群。',
      '分析这段需求，列出需要澄清的问题。',
    ],
  },
  {
    id: 'github',
    name: 'GitHub',
    type: 'code',
    desc: '代码协作服务的目录展示示例，用于评审长名称与内容密度。',
    capabilities: '布局示例 · 暂未提供',
    demo: true,
  },
  {
    id: 'notion',
    name: 'Notion',
    type: 'book',
    desc: '知识管理服务的目录展示示例，后续按实际适配能力提供。',
    capabilities: '布局示例 · 暂未提供',
    demo: true,
  },
  {
    id: 'feishu',
    name: '飞书',
    type: 'team',
    desc: '团队协作服务的目录展示示例，当前没有可连接的适配器。',
    capabilities: '布局示例 · 暂未提供',
    demo: true,
  },
  {
    id: 'local',
    name: '本地资料检索',
    type: 'book',
    desc: '自定义工具服务的展示示例，通过已有 MCP 服务入口进行管理。',
    capabilities: '布局示例 · 自定义工具',
    demo: true,
  },
];
export const connections = {};
