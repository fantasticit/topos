import type { AutomationDraft } from './automation-draft.js';

export type AutomationTemplateCategory = '热门推荐' | '金融投资' | '生活服务' | '学习办公';

export interface AutomationTemplate {
  readonly id: string;
  readonly category: AutomationTemplateCategory;
  readonly name: string;
  readonly description: string;
  readonly draft: Partial<AutomationDraft>;
}

export const AUTOMATION_TEMPLATE_CATEGORIES = [
  '热门推荐',
  '金融投资',
  '生活服务',
  '学习办公',
] as const;

export const AUTOMATION_TEMPLATES: readonly AutomationTemplate[] = [
  {
    id: 'daily-brief',
    category: '热门推荐',
    name: '每日简报',
    description: '每天汇总重要进展、待办与风险，生成一份可快速浏览的摘要。',
    draft: {
      name: '每日简报',
      prompt:
        '读取工作区中过去一天新增或修改的记录，汇总重要进展、待办事项与风险，按优先级生成一份简明摘要，作为产物文件发布。没有新变化时也生成产物并写明「无新进展」。',
      triggerKind: 'calendar',
      calendarUnit: 'daily',
      hour: '9',
      minute: '0',
    },
  },
  {
    id: 'weekly-review',
    category: '热门推荐',
    name: '每周回顾',
    description: '整理本周完成事项、未决问题与下周重点。',
    draft: {
      name: '每周回顾',
      prompt:
        '读取工作区中本周的记录，整理已完成事项、未决问题与关键变化，列出下周最重要的三项工作，生成一份周回顾产物文件。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 5,
      hour: '17',
      minute: '30',
    },
  },
  {
    id: 'project-watch',
    category: '热门推荐',
    name: '项目监控',
    description: '定期检查项目进度、阻塞与需要跟进的变化。',
    draft: {
      name: '项目监控',
      prompt:
        '检查工作区中项目的进度、阻塞、近期变化与需要人工跟进的事项，只保留有行动价值的内容，生成一份项目状态产物文件；没有需要跟进的事项时也生成产物并写明。',
      triggerKind: 'calendar',
      calendarUnit: 'daily',
      hour: '10',
      minute: '0',
    },
  },
  {
    id: 'dependency-check',
    category: '学习办公',
    name: '依赖更新检查',
    description: '每周检查依赖更新与潜在兼容风险，不自动修改文件。',
    draft: {
      name: '依赖更新检查',
      prompt:
        '检查工作区中项目依赖的可用更新、已知安全问题与兼容风险，生成一份依赖更新建议产物文件，不修改项目文件。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 1,
      hour: '10',
      minute: '0',
    },
  },
  {
    id: 'file-tidy',
    category: '热门推荐',
    name: '文件整理建议',
    description: '定期找出重复、过期或命名混乱的文件，仅生成整理建议。',
    draft: {
      name: '文件整理建议',
      prompt:
        '检查工作区中重复、过期或命名混乱的文件，生成一份整理建议产物文件，不删除、不移动任何文件。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 5,
      hour: '16',
      minute: '0',
    },
  },
  {
    id: 'knowledge-review',
    category: '热门推荐',
    name: '知识复盘',
    description: '从近期资料中提炼结论、待验证假设与后续问题。',
    draft: {
      name: '知识复盘',
      prompt:
        '读取工作区中近期新增的资料，提炼关键结论、待验证假设与后续值得追踪的问题，生成一份复盘产物文件。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 5,
      hour: '15',
      minute: '0',
    },
  },
  {
    id: 'a-share-watch',
    category: '金融投资',
    name: 'A 股市场晨报',
    description: '开盘前整理公开市场动态、政策与公司公告，仅作信息汇总。',
    draft: {
      name: 'A 股市场晨报',
      prompt:
        '基于公开信息整理 A 股盘前市场动态、政策与公司公告，逐条标明来源与时间，生成一份晨报产物文件。只做资讯汇总，不提供买卖、仓位或收益承诺。',
      triggerKind: 'calendar',
      calendarUnit: 'daily',
      hour: '8',
      minute: '30',
    },
  },
  {
    id: 'global-market-brief',
    category: '金融投资',
    name: '全球市场简报',
    description: '汇总主要市场、宏观数据与财经日程的公开变化。',
    draft: {
      name: '全球市场简报',
      prompt:
        '汇总过去一天全球主要市场、宏观数据与财经日程的公开变化，逐条标明来源，生成一份简报产物文件。只做资讯整理。',
      triggerKind: 'calendar',
      calendarUnit: 'daily',
      hour: '7',
      minute: '30',
    },
  },
  {
    id: 'portfolio-news',
    category: '金融投资',
    name: '关注公司动态',
    description: '跟踪指定公司或行业的公告与重要新闻。',
    draft: {
      name: '关注公司动态',
      prompt:
        '跟踪下列公司与行业（在此填写名单）：整理当天新增的公告、公开新闻与关键事件，逐条注明来源，生成一份动态产物文件。不给出交易建议。',
      triggerKind: 'calendar',
      calendarUnit: 'daily',
      hour: '18',
      minute: '0',
    },
  },
  {
    id: 'finance-calendar',
    category: '金融投资',
    name: '财经日程整理',
    description: '提前整理下一周的重要数据发布、财报与政策日程。',
    draft: {
      name: '财经日程整理',
      prompt:
        '整理下一周公开的重要宏观数据发布、财报与政策日程，按日期排序并附来源，生成一份日程产物文件。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 1,
      hour: '8',
      minute: '0',
    },
  },
  {
    id: 'weather-plan',
    category: '生活服务',
    name: '每日天气与出行',
    description: '结合天气变化整理穿衣、通勤与户外活动建议。',
    draft: {
      name: '每日天气与出行',
      prompt:
        '查询下列城市（在此填写城市）今天的天气、温度变化与可能影响出行的情况，生成一份包含穿衣与通勤建议的简短产物文件。',
      triggerKind: 'calendar',
      calendarUnit: 'daily',
      hour: '7',
      minute: '0',
    },
  },
  {
    id: 'family-reminder',
    category: '生活服务',
    name: '家庭联络事项',
    description: '每周整理一份值得向家人问候或确认的事项清单。',
    draft: {
      name: '家庭联络事项',
      prompt:
        '读取工作区中近期的记录，列出本周值得向家人问候或确认的事项，生成一份联络事项产物文件。不发送任何消息。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 0,
      hour: '10',
      minute: '0',
    },
  },
  {
    id: 'weekly-menu',
    category: '生活服务',
    name: '一周餐食计划',
    description: '按人数、偏好和已有食材生成可调整的一周菜单。',
    draft: {
      name: '一周餐食计划',
      prompt:
        '按下列条件（在此填写人数、饮食偏好与已有食材）生成下一周的餐食计划与采购清单，作为产物文件发布。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 0,
      hour: '16',
      minute: '0',
    },
  },
  {
    id: 'reading-list',
    category: '生活服务',
    name: '每周书影音清单',
    description: '从近期兴趣与记录中整理一份克制的休闲清单。',
    draft: {
      name: '每周书影音清单',
      prompt:
        '读取工作区中近期的兴趣与阅读记录，整理少量书籍、电影或播客候选并说明推荐理由，生成一份清单产物文件。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 5,
      hour: '18',
      minute: '0',
    },
  },
  {
    id: 'meeting-prep',
    category: '学习办公',
    name: '会议准备',
    description: '会前整理议程、背景材料、待确认问题与决策点。',
    draft: {
      name: '会议准备',
      prompt:
        '检查工作区中的会议材料，整理议程、背景、待确认问题与需要做出的决策，生成一份会议准备产物文件。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 1,
      hour: '9',
      minute: '0',
    },
  },
  {
    id: 'work-daily',
    category: '学习办公',
    name: '工作日报草稿',
    description: '根据当天记录整理进展、问题与下一步。',
    draft: {
      name: '工作日报草稿',
      prompt: '读取工作区中今天的记录，整理成一份日报草稿产物文件，包含进展、问题、风险与下一步。',
      triggerKind: 'calendar',
      calendarUnit: 'daily',
      hour: '17',
      minute: '30',
    },
  },
  {
    id: 'study-review',
    category: '学习办公',
    name: '学习复盘',
    description: '提炼近期学习内容、薄弱点和下一阶段练习。',
    draft: {
      name: '学习复盘',
      prompt:
        '读取工作区中近期的学习记录，提炼已掌握内容、薄弱点与下一阶段的练习安排，生成一份学习复盘产物文件。',
      triggerKind: 'calendar',
      calendarUnit: 'weekly',
      weekday: 0,
      hour: '20',
      minute: '0',
    },
  },
  {
    id: 'inbox-triage',
    category: '学习办公',
    name: '待办整理',
    description: '归并重复待办，标出期限、依赖和下一动作。',
    draft: {
      name: '待办整理',
      prompt:
        '整理工作区中的待办，合并重复项，标出期限、依赖、阻塞与明确的下一动作，生成一份待办清单产物文件。',
      triggerKind: 'calendar',
      calendarUnit: 'daily',
      hour: '9',
      minute: '30',
    },
  },
];
