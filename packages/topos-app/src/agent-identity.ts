import { toolLabelOf } from './process-names.js';
import { appPresentations } from './ui-extensions.js';

export const AGENT_TONES = [
  'slate',
  'blue',
  'violet',
  'teal',
  'amber',
  'green',
  'rose',
  'cyan',
  'indigo',
] as const;

export type AgentTone = (typeof AGENT_TONES)[number];

export const AGENT_ICON_KEYS = [
  'bot',
  'eraser',
  'telescope',
  'list-tree',
  'clipboard-check',
  'shield-check',
  'pen-line',
  'file-text',
  'file-pen',
  'square-pen',
  'terminal',
  'file-search',
  'search',
  'puzzle',
  'list-checks',
  'notebook-pen',
  'database',
  'users-round',
  'messages-square',
  'workflow',
  'message-question',
  'plug',
  'wrench',
  'brain',
  'bug',
  'hammer',
  'compass',
  'package-check',
  'package-open',
  'package-search',
  'paperclip',
  'image',
  'hourglass',
  'user-round-plus',
  'download',
  'circle-stop',
  // 外观那一族。**没有拿现成的凑**：`image` 已经归看图 / 画图，混用会让「换了个
  // 主题」在一屏过程里读成「又生成了一张图」。
  'palette',
  'paintbrush',
  'type',
] as const;

export type AgentIconKey = (typeof AGENT_ICON_KEYS)[number];

export const FALLBACK_ICON: AgentIconKey = 'puzzle';
export const FALLBACK_TONE: AgentTone = 'slate';

export function iconKeyOf(value: unknown): AgentIconKey {
  return AGENT_ICON_KEYS.includes(value as AgentIconKey) ? (value as AgentIconKey) : FALLBACK_ICON;
}

export function toneOf(value: unknown): AgentTone {
  return AGENT_TONES.includes(value as AgentTone) ? (value as AgentTone) : FALLBACK_TONE;
}

export interface AgentIdentity {
  readonly label: string;
  readonly tone: AgentTone;
  readonly icon: AgentIconKey;
}

const NAMED_TONES: readonly AgentTone[] = ['blue', 'violet', 'teal', 'amber', 'green', 'cyan'];

export function toneOfName(name: string): AgentTone {
  let hash = 0;
  for (const ch of name) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) % 1_000_003;
  }
  return NAMED_TONES[hash % NAMED_TONES.length] ?? 'slate';
}

const TOOL_IDENTITY: Readonly<Record<string, Omit<AgentIdentity, 'label'>>> = {
  Read: { tone: 'blue', icon: 'file-text' },
  Write: { tone: 'amber', icon: 'file-pen' },
  Edit: { tone: 'amber', icon: 'square-pen' },
  Bash: { tone: 'violet', icon: 'terminal' },
  PowerShell: { tone: 'violet', icon: 'terminal' },
  // 后台那两件与前台命令同族（同色调），但各自换一个图标：一个还在跑、一个收走它。
  BackgroundOutput: { tone: 'violet', icon: 'hourglass' },
  BackgroundKill: { tone: 'violet', icon: 'circle-stop' },
  Glob: { tone: 'cyan', icon: 'file-search' },
  Grep: { tone: 'cyan', icon: 'search' },

  // 召集与组建与黑板同色：它们是同一件事的三个面（带上谁、写给谁看）。

  // 画图与看图同形不同色：图标闭集里只有 `image` 一枚，为一个工具新增键要同时动
  // 闭集、`AgentIcon.tsx` 的 `Record` 与真实的 Lucide 组件三处，不成比例。
  // 色调担起区分：看图是读、画图是写，与 `memory_search`/`memory_write` 同一条路数。
  // 与 `theme_list` 同规矩：同族共色，列清单那一件用族里已有的图标即可——
  // 三件事在转录里靠中文名区分，不必为一次只读的枚举再占一枚图标。
  ask_user: { tone: 'amber', icon: 'message-question' },
};

export function toolIdentityOf(name: string | undefined): AgentIdentity {
  if (name === undefined) {
    return { label: '', tone: 'slate', icon: 'wrench' };
  }
  const presentation = appPresentations.tool(name);
  const contributed =
    presentation !== undefined &&
    (AGENT_TONES as readonly string[]).includes(presentation.tone) &&
    (AGENT_ICON_KEYS as readonly string[]).includes(presentation.icon)
      ? { tone: presentation.tone as AgentTone, icon: presentation.icon as AgentIconKey }
      : undefined;
  const known = contributed ?? TOOL_IDENTITY[name];
  const label = toolLabelOf(name);
  if (known !== undefined) {
    return { label, ...known };
  }
  return { label, tone: 'slate', icon: 'wrench' };
}

export function processIdentityOf(row: {
  readonly kind: string;
  readonly name?: string | undefined;
  readonly expert?: string | undefined;
}): AgentIdentity {
  // 成员跟着**成员名**走（`name` 是成员名，`expert` 只决定图标）：跟着专家走的话，
  // 同专家的两位在屏幕上撞成同一种颜色，色调就不再是认人的索引。

  if (row.kind === 'think') {
    return { label: '思考', tone: 'amber', icon: 'brain' };
  }

  return toolIdentityOf(row.name);
}

export function firstNonEmpty(...parts: Array<string | undefined>): string {
  for (const part of parts) {
    if (part !== undefined && part !== '') {
      return part;
    }
  }
  return '';
}

export function processTitle(row: {
  readonly kind: string;
  readonly name?: string | undefined;
  readonly preview?: string | undefined;
}): string {
  if (row.kind === 'tool') {
    // 工具名换成给人看的名字。**认不出的原样显示**，见 process-names.ts。
    return row.name === undefined ? firstNonEmpty(row.preview) : processIdentityOf(row).label;
  }
  if (row.kind === 'think') {
    // 思考流的正文归内容区：整段思考塞进标题，折叠头就成了一堵墙。
    return '思考';
  }
  return firstNonEmpty(row.preview, row.name);
}

export function noticeToneOf(level: string | undefined): AgentTone {
  if (level === 'error') {
    return 'rose';
  }
  if (level === 'warn') {
    return 'amber';
  }
  return 'slate';
}

export function requestToneOf(status: string | undefined, pending: boolean): AgentTone {
  if (pending && (status === undefined || status === 'pending')) {
    return 'amber';
  }
  if (status === undefined) {
    return 'slate';
  }
  if (status === 'answered') {
    return 'green';
  }
  if (status === 'rejected') {
    return 'rose';
  }
  return 'slate';
}
