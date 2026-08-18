/**
 * 一行过程**是谁在干、是哪一类事**：中文名 + 色调 + 图标。
 *
 * 从 `process-names.ts` 分出来是因为两件事不一样：那份管的是"工具标识 → 给人看的
 * 名字"，这份管的是**辨识度**——一屏十几条过程全是同一种灰，用户得逐条读字才知道
 * 哪条是派出去的专家、哪条是在读文件。色调与图标是给眼睛的索引，名字是给脑子的。
 *
 * 三条纪律，与 `process-names.ts` 同源：
 *
 *  1. **认不出的原样显示**。硬造一个中文名比露出标识更糟——用户至少还能拿原名去搜。
 *  2. **色调只出 token 名**，不出色值。真正的颜色在 `tokens.css` 里按亮暗两套定义，
 *     这里只说"它属于哪一档"（见 rules/frontend-theming.md：颜色不进组件）。
 *  3. **同一件事同一个身份**。`work_create` / `work_update` / `work_query` 是同一份
 *     清单的三种动作，Windows 的 `PowerShell` 与 `Bash` 是同一件事——它们必须同色，
 *     否则色调就成了噪音而不是索引。
 */
import { toolLabelOf } from './process-names.js';

/** 色调档位。**与 `tokens.css` 的 `--tone-*` 一一对应**，多一档少一档都要两边一起改。 */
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

/**
 * 图标键。**不是组件**——这份模块要能被纯函数用例直接跑，不该拖进 React。
 * 键到 Lucide 组件的映射在 `AgentIcon.tsx` 那一处。
 */
export type AgentIconKey =
  | 'bot'
  | 'telescope'
  | 'list-tree'
  | 'clipboard-check'
  | 'shield-check'
  | 'pen-line'
  | 'file-text'
  | 'file-pen'
  | 'square-pen'
  | 'terminal'
  | 'file-search'
  | 'search'
  | 'puzzle'
  | 'list-checks'
  | 'notebook-pen'
  | 'database'
  | 'users-round'
  | 'messages-square'
  | 'workflow'
  | 'message-question'
  | 'wrench'
  | 'brain'
  | 'bug'
  | 'hammer'
  | 'compass'
  | 'package-check'
  | 'package-open'
  | 'package-search'
  | 'paperclip'
  | 'image'
  | 'hourglass';

export interface AgentIdentity {
  /** 给人看的名字。认不出时是原标识，**不是**编出来的中文名。 */
  readonly label: string;
  readonly tone: AgentTone;
  readonly icon: AgentIconKey;
}

/**
 * 内置专家的中文名**不是这里发明的**：`packages/topos-core/assets/experts/*.json` 的
 * 描述第一句就是「调研员：把一个模糊问题查清楚……」。这里只是把那个称呼接到界面上，
 * 因为 `subagent.started` 只发得出 `expert` 标识，发不出描述。
 *
 * 因此这张表的**唯一合法扩充方式**是：内置资产里新增了一位专家，且它的描述自带称呼。
 * 用户自己写的专家走兜底——原样显示标识、按名字定色。
 */
const EXPERTS: Readonly<Record<string, AgentIdentity>> = {
  researcher: { label: '调研员', tone: 'cyan', icon: 'telescope' },
  planner: { label: '拆解员', tone: 'violet', icon: 'list-tree' },
  reviewer: { label: '审阅员', tone: 'blue', icon: 'clipboard-check' },
  'fact-checker': { label: '核查员', tone: 'green', icon: 'shield-check' },
  writer: { label: '撰稿员', tone: 'amber', icon: 'pen-line' },
  debugger: { label: '排障员', tone: 'rose', icon: 'bug' },
  implementer: { label: '实施员', tone: 'teal', icon: 'hammer' },
  explorer: { label: '勘察员', tone: 'indigo', icon: 'compass' },
};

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

/** 这些工具是**同一件事**的不同动作，必须共用一个身份。 */
const TOOL_IDENTITY: Readonly<Record<string, Omit<AgentIdentity, 'label'>>> = {
  Read: { tone: 'blue', icon: 'file-text' },
  Write: { tone: 'amber', icon: 'file-pen' },
  Edit: { tone: 'amber', icon: 'square-pen' },
  Bash: { tone: 'violet', icon: 'terminal' },
  PowerShell: { tone: 'violet', icon: 'terminal' },
  Glob: { tone: 'cyan', icon: 'file-search' },
  Grep: { tone: 'cyan', icon: 'search' },
  Skill: { tone: 'rose', icon: 'puzzle' },
  work_create: { tone: 'green', icon: 'list-checks' },
  work_update: { tone: 'green', icon: 'list-checks' },
  work_query: { tone: 'green', icon: 'list-checks' },
  work_waive: { tone: 'green', icon: 'list-checks' },
  blackboard_read: { tone: 'teal', icon: 'notebook-pen' },
  blackboard_write: { tone: 'teal', icon: 'notebook-pen' },
  memory_write: { tone: 'teal', icon: 'database' },
  memory_search: { tone: 'teal', icon: 'database' },
  artifact_publish: { tone: 'green', icon: 'package-check' },
  artifact_read: { tone: 'green', icon: 'package-open' },
  artifact_search: { tone: 'green', icon: 'package-search' },
  blob_read: { tone: 'blue', icon: 'paperclip' },
  image_describe: { tone: 'rose', icon: 'image' },
  subagent_start: { tone: 'violet', icon: 'users-round' },
  subagent_ask: { tone: 'violet', icon: 'messages-square' },
  subagent_wait: { tone: 'violet', icon: 'hourglass' },
  workflow_load: { tone: 'cyan', icon: 'workflow' },
  workflow_start: { tone: 'cyan', icon: 'workflow' },
  ask_user: { tone: 'amber', icon: 'message-question' },
};

export function toolIdentityOf(name: string | undefined): AgentIdentity {
  if (name === undefined) {
    return { label: '', tone: 'slate', icon: 'wrench' };
  }
  const known = TOOL_IDENTITY[name];
  const label = toolLabelOf(name);
  return known === undefined ? { label, tone: 'slate', icon: 'wrench' } : { label, ...known };
}

/**
 * 一行过程的身份。**子代理跟着专家走**——它显示的是"派出去的那个人"，
 * 而不是"调用了 subagent_start 这个工具"。
 */
export function processIdentityOf(row: {
  readonly kind: string;
  readonly name?: string | undefined;
}): AgentIdentity {
  if (row.kind === 'subagent') {
    return expertIdentityOf(row.name ?? '');
  }
  if (row.kind === 'think') {
    return { label: '思考', tone: 'amber', icon: 'brain' };
  }
  if (row.kind === 'workflow') {
    return { label: row.name ?? '', tone: 'cyan', icon: 'workflow' };
  }
  return toolIdentityOf(row.name);
}

/**
 * 任务项按状态取色。**干完的不是绿色的胜利**——它该淡下去；这里的绿只用在那枚勾上，
 * 真正抢眼的是受阻与失败两档。
 */
export function taskToneOf(status: string | undefined): AgentTone {
  if (status === 'done' || status === 'completed') {
    return 'green';
  }
  if (status === 'in_progress' || status === 'running') {
    return 'blue';
  }
  if (status === 'blocked') {
    return 'amber';
  }
  if (status === 'failed') {
    return 'rose';
  }
  return 'slate';
}

/**
 * 提示按级别取色。`info` 走中性——它本来就不该抢眼，
 * 一屏黄块会让用户学会无视整类提示（`notice-fields.ts` 记着那次实测）。
 */
export function noticeToneOf(level: string | undefined): AgentTone {
  if (level === 'error') {
    return 'rose';
  }
  if (level === 'warn') {
    return 'amber';
  }
  return 'slate';
}

/**
 * 「谁在干」那枚标签的色调。
 *
 * `self` 不该走到这里（缺省不标签）。其余四类各占一档：后台作业、子代理、团队成员、
 * 待你处理——最后一类必须是暖色，它是**唯一一类等着人动手**的。
 */
export function assigneeToneOf(assignee: string | undefined): AgentTone {
  if (assignee === 'job') {
    return 'teal';
  }
  if (assignee === 'subagent') {
    return 'violet';
  }
  if (assignee === 'member') {
    return 'cyan';
  }
  if (assignee === 'user') {
    return 'amber';
  }
  return 'slate';
}

/** 请求卡按落点取色：等着人点的最要紧，答完的收进中性。 */
export function requestToneOf(status: string | undefined): AgentTone {
  if (status === undefined || status === 'pending') {
    return 'amber';
  }
  if (status === 'answered') {
    return 'green';
  }
  if (status === 'rejected') {
    return 'rose';
  }
  return 'slate';
}
