import type { AutomationDraft } from './automation-draft.js';

export type AutomationTemplateCategory = '常用' | '工作' | '整理';

export interface AutomationTemplate {
  readonly id: string;
  readonly category: AutomationTemplateCategory;
  readonly name: string;
  readonly description: string;
  readonly draft: Partial<AutomationDraft>;
}

export const AUTOMATION_TEMPLATE_CATEGORIES = ['常用', '工作', '整理'] as const;

export const AUTOMATION_TEMPLATES: readonly AutomationTemplate[] = [
  {
    id: 'daily-brief',
    category: '常用',
    name: '每日简报',
    description: '每天汇总重要进展、待办与风险，生成一份可快速浏览的摘要。',
    draft: {
      name: '每日简报',
      prompt: '汇总过去一天的重要进展、待办事项与风险，按优先级生成简明摘要。',
      triggerKind: 'calendar',
      calendarUnit: 'daily',
      hour: '9',
      minute: '0',
    },
  },
  {
    id: 'weekly-review',
    category: '常用',
    name: '每周回顾',
    description: '整理本周完成事项、未决问题与下周重点。',
    draft: {
      name: '每周回顾',
      prompt: '回顾本周完成事项、未决问题和关键变化，并列出下周最重要的三项工作。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 5,
      hour: '17',
      minute: '30',
    },
  },
  {
    id: 'project-watch',
    category: '工作',
    name: '项目监控',
    description: '定期检查项目进度、阻塞与需要跟进的变化。',
    draft: {
      name: '项目监控',
      prompt: '检查当前项目的进度、阻塞、近期变化与需要人工跟进的事项，只报告有行动价值的内容。',
      triggerKind: 'calendar',
      calendarUnit: 'daily',
      hour: '10',
      minute: '0',
    },
  },
  {
    id: 'dependency-check',
    category: '工作',
    name: '依赖更新检查',
    description: '每周检查依赖更新与潜在兼容风险，不自动修改文件。',
    draft: {
      name: '依赖更新检查',
      prompt: '检查项目依赖的可用更新、已知安全问题与兼容风险，给出建议但不要自动修改文件。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 1,
      hour: '10',
      minute: '0',
    },
  },
  {
    id: 'file-tidy',
    category: '整理',
    name: '文件整理建议',
    description: '定期找出重复、过期或命名混乱的文件，仅生成整理建议。',
    draft: {
      name: '文件整理建议',
      prompt: '检查工作区中的重复、过期或命名混乱文件，生成整理建议，不要删除或移动任何文件。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 5,
      hour: '16',
      minute: '0',
    },
  },
  {
    id: 'knowledge-review',
    category: '整理',
    name: '知识复盘',
    description: '从近期资料中提炼结论、待验证假设与后续问题。',
    draft: {
      name: '知识复盘',
      prompt: '复盘近期新增的资料，提炼关键结论、待验证假设和后续值得追踪的问题。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 5,
      hour: '15',
      minute: '0',
    },
  },
];
