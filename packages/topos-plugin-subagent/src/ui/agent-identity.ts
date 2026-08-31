export interface AgentIdentity {
  readonly label: string;
  readonly tone: string;
  readonly icon: string;
}
export type AgentTone = string;
export type AgentIconKey = string;
const EXPERTS: Readonly<Record<string, AgentIdentity>> = {
  'chief-editor': { label: '研究主编', tone: 'violet', icon: 'list-tree' },
  researcher: { label: '课题研究员', tone: 'cyan', icon: 'telescope' },
  reviewer: { label: '草稿审稿人', tone: 'blue', icon: 'clipboard-check' },
  writer: { label: '报告撰写人', tone: 'amber', icon: 'pen-line' },
  'product-director': { label: '产品舵手', tone: 'green', icon: 'compass' },
  architect: { label: '架构师', tone: 'indigo', icon: 'brain' },
  engineer: { label: '开发工程师', tone: 'teal', icon: 'hammer' },
  'delivery-lead': { label: '交付总监', tone: 'rose', icon: 'package-check' },
};
export const EXPERT_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(EXPERTS).map(([key, value]) => [key, value.label]),
);

/**
 * 认不出的名字落到哪一档。**中性色不在里面**——那一档留给"认不出的工具"，
 * 而一位用户自己写的专家不该看起来像一次无名调用。
 */
const NAMED_TONES: readonly AgentTone[] = ['blue', 'violet', 'teal', 'amber', 'green', 'cyan'];

/** 同名恒定、跨会话恒定：色调是用来认人的，每次刷新换一个色等于没有。 */
export function toneOfName(name: string): AgentTone {
  let hash = 0;
  for (const ch of name) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) % 1_000_003;
  }
  return NAMED_TONES[hash % NAMED_TONES.length] ?? 'slate';
}

export function expertIdentityOf(name: string): AgentIdentity {
  return EXPERTS[name] ?? { label: name, tone: toneOfName(name), icon: 'bot' };
}

/**
 * 一位**团队成员**的身份：名字是它自己的，图标跟着专家走。
 *
 * 与 `expertIdentityOf` 分开的理由就是这次要修的毛病：成员的显示名必须是**成员名**
 * （团里的哪个位置），否则两个同专家的成员在屏幕上长得一模一样；而"用的是谁的本事"
 * 由图标承担——同一份本事同一个符号，一屏扫过去认得出。
 *
 * 色调按**成员名**取（`toneOfName` 同名恒定）：跟着专家取色的话，同专家的两位又会
 * 撞成同一种颜色，色调就不再是认人的索引了。
 */
export function memberIdentityOf(member: string, expert: string): AgentIdentity {
  return { label: member, tone: toneOfName(member), icon: expertIdentityOf(expert).icon };
}
