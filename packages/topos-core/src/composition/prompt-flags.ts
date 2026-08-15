/**
 * 能力 → 提示词装配标志的**唯一**翻译处。
 *
 * `when` 只认单个标志名、未声明即抛 `UNKNOWN_FLAG`。因此组合根必须产出一份
 * **覆盖全集**的对象：装了的为真，没装的显式为假。漏一个，对应那一节整节装配失败。
 *
 * 标志之间的蕴含关系也只在这里保证——提示词文件是数据，不该写 `work && approval`。
 */
export const PROMPT_FLAG_NAMES = [
  'work',
  'approval',
  'skills',
  'workflow',
  'artifacts',
  'subagent',
  'compaction',
  'memory',
  'team',
] as const;

export type PromptFlagName = (typeof PROMPT_FLAG_NAMES)[number];

/** 标志全部显式声明。缺键与「值为假」不是一回事。 */
export type PromptFlags = Record<PromptFlagName, boolean>;

/**
 * 翻译入参。字段与 `AgentConfig` / `ToolSuiteConfig` 同名同义，
 * 抽成窄接口是为了让本函数不必拖进整份运行配置。
 */
export interface PromptCapabilityConfig {
  readonly work?: unknown;
  readonly permission?: unknown;
  readonly ask?: unknown;
  readonly tools?: readonly { readonly name: string }[] | undefined;
  readonly extraTools?: readonly { readonly name: string }[] | undefined;
  readonly workflow?: unknown;
  readonly artifactTools?: boolean | undefined;
  readonly subagent?: unknown;
  readonly context?: { readonly mode: string } | undefined;
  readonly memory?: unknown;
  readonly team?: unknown;
}

function hasNamedTool(config: PromptCapabilityConfig, name: string): boolean {
  if (config.tools === undefined) {
    // 内置表含 Skill；宿主整体替换后，只认表里真有这个名字。
    return name === 'Skill' || (config.extraTools ?? []).some((tool) => tool.name === name);
  }
  return [...config.tools, ...(config.extraTools ?? [])].some((tool) => tool.name === name);
}

/**
 * 把本次运行装了哪些能力翻译成装配标志。
 *
 * **此处是唯一判定**：任何第二份「if 装了 work 则 flags.work = true」都会与这里漂移。
 */
export function promptFlagsOf(config: PromptCapabilityConfig): PromptFlags {
  const work = config.work !== undefined;
  return {
    work,
    approval: work && (config.permission !== undefined || config.ask !== undefined),
    skills: hasNamedTool(config, 'Skill'),
    workflow: work && config.workflow !== undefined,
    artifacts: config.artifactTools !== false,
    subagent: config.subagent !== undefined,
    compaction: config.context?.mode === 'auto',
    // 记忆此前不在这张表里：工具装上了，而提示词从头到尾没提过"你有记忆"。
    // 模型只有在扫工具表时才可能注意到它——实测的后果是它转头用 `Write`
    // 把该记住的事写进了工作区的一个文件。
    memory: config.memory !== undefined,
    // 团队与黑板同进同出：`teamTools` 的装配条件就是这一个（没有团队就没有黑板）。
    team: config.team !== undefined,
  };
}
