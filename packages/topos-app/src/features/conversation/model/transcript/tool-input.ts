/**
 * 工具入参 → 给人看的一行摘要 / 可展开的正文。
 *
 * `ToolStartedEvent.input` 在协议里一直是原样透传的（形状由工具自定），而投影此前
 * 完全没看过它。后果是一屏卡片长得一模一样：三条「派出专家」、五条「按名字找文件」，
 * 谁也不知道派的是谁、找的是什么，点开还是空的——**没有输出的工具连折叠区都没有东西**。
 *
 * 两条纪律：
 *
 *  - **认不出的不硬造。** 与 `process-names.ts` 同一条规矩：编一个摘要比不给更糟，
 *    用户会当真。认不出就返回 `undefined`，标题退回工具名那一档。
 *  - **有上限。** 入参可以是几万字符的文件正文（`Write` 的 `content`），
 *    整段塞进标题栏或折叠区都会把界面顶垮。
 *
 * 第三条是后来实测逼出来的：**入参里的标识是写给模型看的**。`work_update` 传的是
 * 模型自己起的工作项标识、`subagent_wait` 传的是一串 uuid，原样摆进标题栏，用户
 * 读到的是「任务列表 cmsk-research → in_progress」——这一行里没有一个字是给他的。
 * 名字两样都在转录里（工作项有标题、子代理有专家名），摘要按标识回查即可；
 * **查不到就退回标识**，仍然是"认不出的不硬造"。
 */
import { localPageOpen } from '@topos/core/protocol';

import { expertIdentityOf } from '@/shared/lib/agent-identity.js';
import { processState } from '@/shared/lib/process-names.js';

/**
 * 标识 → 名字。**由调用方给**：本模块是纯投影，手里没有转录。
 *
 * 两个函数都允许返回 `undefined`——那是"这一刻还查不到"，不是错误：`tool.started`
 * 可能先于建出那一行到达。
 */
export interface ToolNameLookup {
  /** 工作项标识 → 标题。 */
  readonly workTitle?: ((id: string) => string | undefined) | undefined;
  /** 子代理标识 → 专家名。 */
  readonly expertName?: ((id: string) => string | undefined) | undefined;
}

const NO_LOOKUP: ToolNameLookup = {};

/**
 * 专家标识 → **给人看的称呼**。
 *
 * 少了这一层，同一位专家在同一屏上有两个名字：子代理那张卡显示「调研员」
 * （`processIdentityOf` 早就翻了），紧挨着的「派出专家」「等待专家」两张工具卡
 * 显示 `researcher`。上一轮只做到「uuid → 专家标识」，摘要这一半停在了标识上。
 *
 * **认不出的原样返回**（`expertIdentityOf` 的兜底）：用户自己写的专家、以及回查
 * 没查着而退回来的那个子代理标识，都照原样走——与 `process-names.ts` 同一条规矩。
 */
function expertLabelOf(name: string | undefined): string | undefined {
  return name === undefined ? undefined : expertIdentityOf(name).label;
}

function named(
  lookup: ToolNameLookup,
  key: 'workTitle' | 'expertName',
  id: string | undefined,
): string | undefined {
  if (id === undefined) {
    return undefined;
  }
  const found = lookup[key]?.(id);
  return found === undefined || found === '' ? id : found;
}

/** 标题栏里那一行的长度上限。超过就截断——它是摘要，不是正文。 */
const SUMMARY_LIMIT = 80;

/** 折叠区里入参正文的长度上限。 */
const ARGS_LIMIT = 2_000;

function textOf(input: unknown, key: string): string | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const value = (input as Record<string, unknown>)[key];
  if (typeof value !== 'string' || value.trim() === '') {
    return undefined;
  }
  return value.trim();
}

function textOrFirstOf(input: unknown, key: string): string | undefined {
  const text = textOf(input, key);
  if (text !== undefined || typeof input !== 'object' || input === null) {
    return text;
  }
  const value = (input as Record<string, unknown>)[key];
  const first = Array.isArray(value)
    ? value.find((item): item is string => typeof item === 'string' && item.trim() !== '')
    : undefined;
  return first?.trim();
}

function firstLine(value: string): string {
  return value.split('\n')[0]?.trim() ?? '';
}

function joined(...parts: Array<string | undefined>): string | undefined {
  const kept = parts.filter((part): part is string => part !== undefined && part !== '');
  return kept.length === 0 ? undefined : kept.join(' · ');
}

function countOf(input: unknown, key: string): number | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const value = (input as Record<string, unknown>)[key];
  return Array.isArray(value) ? value.length : undefined;
}

function clamp(value: string | undefined): string | undefined {
  if (value === undefined || value === '') {
    return undefined;
  }
  return value.length <= SUMMARY_LIMIT ? value : `${value.slice(0, SUMMARY_LIMIT - 1)}…`;
}

/**
 * 一段正文 → **标题栏里那一行摘要**：只取第一行，且按同一个上限截断。
 *
 * 转出去是为了让上限只有一处：子代理那张卡的摘要（`ProcessCard.tsx`）取的是它领的
 * 任务 / 它给出的结论，与这里的工具摘要摆在同一格、受同一条排版约束。各写一份的话，
 * 两处的上限迟早不一样，而现象是同一行字在两类卡上一处截断一处顶垮界面。
 *
 * 空（或只有空白）就是 `undefined`——"没有可摆的"与"摆一个空框"是两件事。
 */
export function summaryLineOf(value: string | undefined): string | undefined {
  return clamp(firstLine(value ?? '') || undefined);
}

/** 每个工具**自己说**它的摘要怎么写。认不出的落到 `undefined`。 */
const SUMMARIES: Readonly<
  Record<string, (input: unknown, lookup: ToolNameLookup) => string | undefined>
> = {
  subagent_start: (input) =>
    joined(
      expertLabelOf(textOf(input, 'expert')),
      firstLine(textOf(input, 'task') ?? '') || undefined,
    ),
  subagent_wait: (input, lookup) =>
    expertLabelOf(named(lookup, 'expertName', textOf(input, 'id'))) ?? '全部',
  Read: (input) => textOf(input, 'path'),
  Write: (input) => textOf(input, 'path'),
  Edit: (input) => textOf(input, 'path'),
  Bash: (input) => commandSummaryOf(input),
  PowerShell: (input) => commandSummaryOf(input),
  Glob: (input) => joined(textOf(input, 'path'), textOf(input, 'pattern')),
  Grep: (input) => joined(textOf(input, 'path'), textOf(input, 'pattern')),
  Skill: (input) => textOf(input, 'name') ?? textOf(input, 'id'),
  work_create: (input) => {
    const count = countOf(input, 'items');
    return count === undefined ? textOf(input, 'title') : `${String(count)} 项`;
  },
  work_update: (input, lookup) => {
    const title = named(lookup, 'workTitle', textOf(input, 'id'));
    const raw = textOf(input, 'status');
    const status = raw === undefined ? undefined : processState(raw);
    if (title !== undefined && status !== undefined) {
      return `${title} → ${status}`;
    }
    return title ?? status;
  },
  work_query: (input) => {
    const raw = textOf(input, 'status');
    return raw === undefined ? textOf(input, 'id') : processState(raw);
  },
  work_waive: (input, lookup) => named(lookup, 'workTitle', textOf(input, 'id')),
  memory_write: (input) => textOf(input, 'title') ?? textOf(input, 'key'),
  memory_search: (input) => textOf(input, 'query'),
  memory_update: (input) => textOf(input, 'id'),
  /*
   * 删掉的那条**只有标识可摆**——入参就一个 `id`，正文在盘上（而且马上就不在了）。
   * 摆标识不好看，但比空着强：一屏过程里连着几条「删掉记忆」而分不出删的是不同的东西，
   * 那条留痕就等于没有。
   */
  memory_remove: (input) => textOf(input, 'id'),
  blackboard_read: (input) => textOf(input, 'team'),
  blackboard_write: (input) => joined(textOf(input, 'team'), textOf(input, 'title')),
  workflow_load: (input) => textOf(input, 'name') ?? textOf(input, 'id'),
  workflow_start: (input) => textOf(input, 'name') ?? textOf(input, 'id'),
  ask_user: (input) => firstLine(textOrFirstOf(input, 'prompt') ?? '') || undefined,
};

/**
 * 一条命令的摘要。**被接管去开本机网页的那一条说人话，其余原样显示。**
 *
 * 那条命令根本没有执行（宿主把它换成了"网页已在预览区打开"这条结果），把
 * `open http://127.0.0.1:56417/?doc=…` 原样摆在过程里，说的是一件没发生的事。
 *
 * **判据读的是协议层那一个**，与宿主决定"拦不拦"同源。界面自己再写一遍的话，两处迟早
 * 对不上——对不上的形态是"这一行说已经在预览区打开了，而命令其实执行了、浏览器也弹出
 * 来了"，反过来则是"宿主接管了、这一行却还在显示原始命令"。
 *
 * 地址原样带着：它是这一行**唯一**说得出的事实（页面标题跨源取不到，见 D8）。
 */
function commandSummaryOf(input: unknown): string | undefined {
  const command = firstLine(textOf(input, 'command') ?? '');
  const page = command === '' ? undefined : localPageOpen(command);
  return page === undefined ? command || undefined : `在预览区打开了网页 ${page.url}`;
}

/**
 * 这次调用**对什么下手**，一行。给不出就 `undefined`——标题退回工具名那一档。
 */
export function toolSummaryOf(
  name: string | undefined,
  input: unknown,
  lookup: ToolNameLookup = NO_LOOKUP,
): string | undefined {
  if (name === undefined) {
    return undefined;
  }
  const make = SUMMARIES[name];
  return make === undefined ? undefined : clamp(make(input, lookup));
}

/**
 * 折叠区里的入参正文。
 *
 * **没有输出的工具靠它才有得可展开**：`subagent_start`、`work_update` 这些从头到尾
 * 一个字的输出都没有，此前点开是空的。
 */
export function toolArgsTextOf(input: unknown): string {
  if (typeof input !== 'object' || input === null || Object.keys(input).length === 0) {
    return '';
  }
  const text = JSON.stringify(input, null, 2);
  return text.length <= ARGS_LIMIT ? text : `${text.slice(0, ARGS_LIMIT - 1)}…`;
}

/** 一行工具行里与入参有关的那两个字段。 */
export interface ToolInputFields {
  readonly summary?: string | undefined;
  readonly argsText?: string | undefined;
}

/**
 * 从一帧里取出入参那两个字段。
 *
 * **入参只在 `tool.started` 那一帧有**，后续的 progress / finished 不重复带它——
 * 因此这里取「新的有就用新的，没有就留住旧的」。不留的话，结束帧一到，
 * 「派的哪个专家」当场蒸发，卡片又变回一排一模一样的「派出专家」。
 */
export function toolInputFieldsOf(
  event: Record<string, unknown>,
  previous: ToolInputFields | undefined,
  lookup: ToolNameLookup = NO_LOOKUP,
): ToolInputFields {
  const carried = 'input' in event;
  const summary =
    (carried
      ? toolSummaryOf(typeof event.name === 'string' ? event.name : undefined, event.input, lookup)
      : undefined) ?? previous?.summary;
  const argsText = (carried ? toolArgsTextOf(event.input) : '') || (previous?.argsText ?? '');
  return {
    ...(summary === undefined ? {} : { summary }),
    ...(argsText === '' ? {} : { argsText }),
  };
}
