import {
  Files,
  ListChecks,
  Scale,
  NotebookPen,
  TextSearch,
  Languages,
  MessageSquare,
  Waypoints,
} from 'lucide-react';

/** 随应用提供的本机提示模板；只处理用户提供的内容，不冒充扫描或推荐结果。 */
export const HOME_PROMPT_TEMPLATES = [
  {
    label: '整理资料，生成摘要并保留出处',
    prompt: '请整理我接下来提供的资料，提炼摘要并保留出处；缺少依据的地方请明确标注。',
    Icon: Files,
  },
  {
    label: '梳理一个项目，制定下一步计划',
    prompt: '请根据我接下来提供的项目背景，梳理目标、约束和当前进展，制定可执行的下一步计划。',
    Icon: ListChecks,
  },
  {
    label: '比较不同方案的依据与风险',
    prompt: '请比较我接下来提供的方案，分别列出依据、关键假设、成本与风险，并指出还需确认的信息。',
    Icon: Scale,
  },
  {
    label: '润色一段文字，保留原意',
    prompt: '请润色我接下来提供的文字，使表达清晰、简洁，保留原意，不添加未经提供的事实。',
    Icon: NotebookPen,
  },
  {
    label: '核对内容中的矛盾与遗漏',
    prompt: '请核对我接下来提供的内容，找出前后矛盾、遗漏和需要澄清的地方，并说明判断依据。',
    Icon: TextSearch,
  },
  {
    label: '翻译文字并解释关键术语',
    prompt: '请翻译我接下来提供的文字，先确认目标语言，保留准确含义，并解释关键术语。',
    Icon: Languages,
  },
  {
    label: '把记录整理成待确认事项',
    prompt:
      '请把我接下来提供的记录整理为已确认结论、待确认事项和下一步行动，不补写未提及的人名或期限。',
    Icon: MessageSquare,
  },
  {
    label: '把复杂问题拆成可执行步骤',
    prompt:
      '请根据我接下来描述的问题，识别目标与限制，拆分为可执行步骤，并说明每一步需要的输入与验收条件。',
    Icon: Waypoints,
  },
] as const;
