import type { ListedModel } from '@/platform/host/contracts/model-listings.js';
import type { UiSession } from '@/features/conversation/model/session.js';
/** 初稿专用本地样例；不作为宿主数据或产品缺省值。 */
export const NOW = Date.UTC(2026, 10, 27, 8);
export const WORKSPACES = [{ id: 'preview-project', name: '产品交付' }];
export const QUESTIONS = [
  '梳理上线检查项，标出需要确认的安排。',
  '把确认事项整理成可执行的交付清单。',
  '补充验证方法，保留尚未确认的问题。',
];
export const ANSWERS = [
  '## 上线范围已整理\n\n已核对需求、交付物和验证安排。\n\n- 交付说明由项目负责人确认。\n- 上线前完成核心流程验证。\n- 发现异常时保留当前版本并暂停发布。',
  '## 交付清单\n\n| 事项 | 下一步 |\n| --- | --- |\n| 需求范围 | 确认本次交付边界 |\n| 验证记录 | 补齐失败与恢复路径 |\n| 上线安排 | 确认负责人和回退方案 |\n\n建议先确认验证范围，再安排上线。',
  '## 验证安排\n\n先验证主流程，再核对失败与恢复路径。尚未确认的上线时间保留为待确认事项，不据此启动发布。',
];
export const SESSIONS: UiSession[] = [
  '整理上线检查项',
  '补齐交付验收记录',
  '检查恢复流程',
  '更新操作说明',
].map((title, i) => ({
  sessionId: `preview-task-${i}`,
  workspaceId: 'preview-project',
  phase: i === 1 ? 'running' : 'idle',
  pendingRequests: [],
  title,
  preview: title,
  createdAt: NOW - i * 3600000,
}));
export const SCENES = [
  ['history', '消息操作'],
  ['branches', '任务分支'],
  ['fork', '创建分叉'],
  ['branch-result', '新分支对话'],
  ['rewind', '回退预览'],
  ['navigation', '对话导航'],
  ['image', '图片分享'],
  ['controls', '任务控制'],
  ['recovery', '中断恢复'],
  ['search', '正文检索'],
  ['inbox', '任务收件箱'],
  ['organization', '标签与视图'],
  ['assistance', '辅助模型'],
  ['language', '显示语言'],
] as const;
export type PreviewState = 'main' | 'empty' | 'loading' | 'error' | 'unconnected';
export const STATES = [
  { value: 'main', label: '主态' },
  { value: 'empty', label: '空态' },
  { value: 'loading', label: '加载' },
  { value: 'error', label: '失败' },
  { value: 'unconnected', label: '未连接' },
];
export interface PreviewFork {
  index: number;
  role: 'user' | 'assistant';
}

export const MODELS: readonly ListedModel[] = [
  {
    id: 'preview-text',
    channelId: 'preview-local',
    channelDisplayName: '本地演示来源',
    displayName: '文本模型',
    remoteModelId: 'preview-text',
    purpose: 'chat',
    inputModalities: ['text'],
    outputModalities: ['text'],
    defaults: { purpose: 'chat' },
    references: [],
  },
];
