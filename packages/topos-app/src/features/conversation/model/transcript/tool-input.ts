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
 * 插件工具的摘要一律由 owner 给：在 manifest 里声明规格（G2 U4），或者摘要要查表、翻译时由 owner
 * 发同键吸收卡替下工具卡（design §23.9 / §23.15）。这张表只认平台自己的工具。
 */
import { toolSubjectOf, toolSubjectSpecOf, type ToolSummarySpec } from '@topos/core/protocol';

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
const SUMMARIES: Readonly<Record<string, (input: unknown) => string | undefined>> = {
  Read: (input) => textOf(input, 'path'),
  Write: (input) => textOf(input, 'path'),
  Edit: (input) => textOf(input, 'path'),
  Bash: (input) => firstLine(textOf(input, 'command') ?? '') || undefined,
  PowerShell: (input) => firstLine(textOf(input, 'command') ?? '') || undefined,
  Glob: (input) => joined(textOf(input, 'path'), textOf(input, 'pattern')),
  Grep: (input) => joined(textOf(input, 'path'), textOf(input, 'pattern')),
  blackboard_read: (input) => textOf(input, 'team'),
  blackboard_write: (input) => joined(textOf(input, 'team'), textOf(input, 'title')),
  ask_user: (input) => firstLine(textOrFirstOf(input, 'prompt') ?? '') || undefined,
};

/**
 * 这次调用**对什么下手**，一行。给不出就 `undefined`——标题退回工具名那一档。
 */
export function toolSummaryOf(name: string | undefined, input: unknown): string | undefined {
  if (name === undefined) {
    return undefined;
  }
  const make = SUMMARIES[name];
  return make === undefined ? undefined : clamp(make(input));
}

/**
 * 折叠区里的入参正文。
 *
 * **没有输出的工具靠它才有得可展开**：派发类工具从头到尾
 * 一个字的输出都没有，此前点开是空的。
 */
export function toolArgsTextOf(input: unknown): string {
  if (typeof input !== 'object' || input === null || Object.keys(input).length === 0) {
    return '';
  }
  const text = JSON.stringify(input, null, 2);
  return text.length <= ARGS_LIMIT ? text : `${text.slice(0, ARGS_LIMIT - 1)}…`;
}

/** 一行工具行里与入参有关的字段。 */
export interface ToolInputFields {
  readonly summary?: string | undefined;
  readonly argsText?: string | undefined;
  /** 入参里的顶层短字符串，留给晚到的摘要规格重算（`subjectInputOf`）。 */
  readonly subjectInput?: Readonly<Record<string, string>> | undefined;
}

/** 每个顶层字符串字段在行上最多留这么多字——远大于摘要上限，重算结果与直接算一致。 */
const SUBJECT_INPUT_LIMIT = 200;

/**
 * 已记录入参 → 行上留存的有界副本。
 *
 * 回执可能晚于 `tool.started` 到达（回放里它总是晚到），那时入参帧已经过去；整份入参
 * 留在行上会把 `Write` 的整篇正文压进内存，于是只留顶层字符串、每个截到有界长度。
 * 先去掉开头空白再截：摘要本来就去首尾空白，不去的话一段前导空白能把真名字截没。
 */
export function subjectInputOf(input: unknown): Readonly<Record<string, string>> | undefined {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return undefined;
  }
  const kept = Object.entries(input as Record<string, unknown>).flatMap(([key, value]) =>
    typeof value === 'string' && value.trim() !== ''
      ? [[key, value.trimStart().slice(0, SUBJECT_INPUT_LIMIT)] as const]
      : [],
  );
  return kept.length === 0 ? undefined : Object.fromEntries(kept);
}

/** 行上封存的展示（回执原样）里的摘要规格；没有或不合法就 `undefined`。 */
export function summarySpecOf(uiPresentation: unknown): ToolSummarySpec | undefined {
  return typeof uiPresentation === 'object' && uiPresentation !== null
    ? toolSubjectSpecOf((uiPresentation as { readonly summary?: unknown }).summary)
    : undefined;
}

/** 有 owner 规格就只听规格（平台纯函数）；没有才落到本表。 */
function summaryWith(
  spec: ToolSummarySpec | undefined,
  name: string | undefined,
  input: unknown,
): string | undefined {
  return spec === undefined
    ? toolSummaryOf(name, input)
    : toolSubjectOf(spec, input, SUMMARY_LIMIT);
}

/**
 * 从一帧里取出入参那两个字段。
 *
 * **入参只在 `tool.started` 那一帧有**，后续的 progress / finished 不重复带它——
 * 因此这里取「新的有就用新的，没有就留住旧的」。不留的话，结束帧一到，
 * 「对什么下手」当场蒸发，卡片又变回一排一模一样的工具名。
 */
export function toolInputFieldsOf(
  event: Record<string, unknown>,
  previous: (ToolInputFields & { readonly uiPresentation?: unknown }) | undefined,
): ToolInputFields {
  const carried = 'input' in event;
  const name = typeof event.name === 'string' ? event.name : undefined;
  const summary =
    (carried
      ? summaryWith(summarySpecOf(previous?.uiPresentation), name, event.input)
      : undefined) ?? previous?.summary;
  const argsText = (carried ? toolArgsTextOf(event.input) : '') || (previous?.argsText ?? '');
  const subjectInput =
    (carried ? subjectInputOf(event.input) : undefined) ?? previous?.subjectInput;
  return {
    ...(summary === undefined ? {} : { summary }),
    ...(argsText === '' ? {} : { argsText }),
    ...(subjectInput === undefined ? {} : { subjectInput }),
  };
}

/**
 * 回执晚于入参到达：按回执里的规格，从行上留存的入参副本重算摘要。
 *
 * 规格是 owner 的权威：算不出就是没有摘要，不回落到表内那一份。
 * 回执不带规格时原样返回，行为与增补之前一致。
 */
export function summaryAfterReceipt(
  row: ToolInputFields,
  uiPresentation: unknown,
): string | undefined {
  const spec = summarySpecOf(uiPresentation);
  return spec === undefined || row.subjectInput === undefined
    ? row.summary
    : toolSubjectOf(spec, row.subjectInput, SUMMARY_LIMIT);
}
