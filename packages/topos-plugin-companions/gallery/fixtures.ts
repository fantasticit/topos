export type Screen =
  | 'roster'
  | 'main'
  | 'group'
  | 'direct'
  | 'profile'
  | 'memory'
  | 'routines'
  | 'import'
  | 'connection';
export type ViewState = 'ready' | 'empty' | 'loading' | 'failed' | 'disconnected';
export const SCREENS: { value: Screen; label: string }[] = [
  { value: 'roster', label: '伙伴列表' },
  { value: 'main', label: '主对话' },
  { value: 'group', label: '群聊' },
  { value: 'direct', label: '伙伴间私聊' },
  { value: 'profile', label: '资料与能力' },
  { value: 'memory', label: '记忆' },
  { value: 'routines', label: '例行任务' },
  { value: 'import', label: '本机导入' },
  { value: 'connection', label: '连接' },
];
export const STATES: { value: ViewState; label: string }[] = [
  { value: 'ready', label: '主态' },
  { value: 'empty', label: '空态' },
  { value: 'loading', label: '加载' },
  { value: 'failed', label: '失败' },
  { value: 'disconnected', label: '未连接' },
];
export const PARTNERS = [
  {
    id: 'reader',
    name: '文档助理',
    description: '核对文档、整理依据与后续事项',
    preview: '已整理交付清单，仍有两项需要确认。',
    time: '09:42',
    unread: 2,
  },
  {
    id: 'researcher',
    name: '研究助理',
    description: '检索资料、交叉核对与形成结论',
    preview: '参考资料已归类，可以继续核对。',
    time: '昨天',
    unread: 0,
  },
];
export interface ChatMessage {
  id: string;
  author: string;
  role: 'user' | 'assistant';
  text: string;
  time: string;
}
export const MAIN_MESSAGES: ChatMessage[] = [
  {
    id: 'request',
    author: '你',
    role: 'user',
    text: '帮我核对本周的交付记录，列出还需确认的事项。',
    time: '09:40',
  },
  {
    id: 'answer',
    author: '文档助理',
    role: 'assistant',
    text: '交付清单已核对。文档中的范围与验收项一致，仍有两项需要确认：\n\n1. 发布说明是否采用当前整理的版本。\n2. 窄窗口下的截图是否补入交付记录。\n\n建议先确认发布说明，再补齐截图。',
    time: '09:42',
  },
  {
    id: 'followup',
    author: '你',
    role: 'user',
    text: '发布说明单独开一个话题，主对话保留交付进度。',
    time: '09:43',
  },
];
export const GROUP_MESSAGES: ChatMessage[] = [
  {
    id: 'group-request',
    author: '你',
    role: 'user',
    text: '请一起核对交付清单，文档助理先检查范围，研究助理补充依据。',
    time: '10:08',
  },
  {
    id: 'group-reader',
    author: '文档助理',
    role: 'assistant',
    text: '范围与清单对应。建议把验收环境、截图与已知限制写在同一份交付记录里。',
    time: '10:09',
  },
  {
    id: 'group-researcher',
    author: '研究助理',
    role: 'assistant',
    text: '已有依据覆盖主要结论。窄窗口截图还需补齐，当前记录可以保留为待确认项。',
    time: '10:10',
  },
];
export const MEMORIES = [
  {
    id: 'style',
    title: '文档输出习惯',
    body: '先给结论，再列出依据与下一步。保留尚未确认的事项，不把推测写成事实。',
    category: '协作偏好',
    date: '今天 09:32',
  },
  {
    id: 'review',
    title: '交付记录约定',
    body: '交付记录包含范围、验证结果与已知限制；需要确认的内容单独列出。',
    category: '工作约定',
    date: '昨天 16:20',
  },
];
export const ROUTINES = [
  {
    id: 'review',
    name: '交付记录回顾',
    timing: '每个工作日 09:00',
    next: '下次：明天 09:00',
    delivery: '主对话',
    enabled: true,
  },
  {
    id: 'summary',
    name: '资料索引整理',
    timing: '每周五 16:00',
    next: '已暂停',
    delivery: '例行任务记录',
    enabled: false,
  },
];
