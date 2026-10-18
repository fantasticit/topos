/**
 * 装配：把若干节拼成一次运行真正发给模型的系统提示词，并把结果落成会话事件。
 *
 * design §7 的不变量——**模型可见即已记录**——在这里有一个直接后果：装配结果不是
 * 一个"顺手算出来的字符串"，而是一条 `system.prompt` 会话事件。不落这条，重放时
 * 拿不到当时的提示词，一切归因（"质量掉了是不是因为改了提示词"）都是假的。
 *
 * 与之配套的还有一条推论：**投影不得凭空添加内容**。因此节之间的分隔符在**装配期**
 * 加入并写进事件正文，投影函数（`session/derive.ts`）拿到 `event.text` 一个字符都不加。
 * 任何说明性文字（"以下是你此前记住的事实"这一类）同理——写进 md，不要在拼接时补。
 *
 * 指纹覆盖**正文 + 各节来源**，不只是正文：同一段话由核心目录还是某个插件提供，
 * 在归因上是两件事，指纹相同会让这两件事再也分不开。
 */
import { createHash } from 'node:crypto';

import type { SessionLog } from '../session/log.js';
import type { StoredRecord } from '../store/types.js';
import type { SessionEvent, SystemPromptEvent } from '../session/types.js';

import type { PromptSectionOverride } from './override.js';
import { applySectionOverrides } from './override.js';
import type { PromptContext, PromptSection } from './section.js';
import { PromptError, assertUniqueIds, compareSections } from './section.js';

/** 节与节之间的分隔。它写进事件正文，因此对模型可见的每一个字符都在日志里。 */
const SECTION_SEPARATOR = '\n\n';

export interface AssembledSection {
  readonly id: string;
  readonly order: number;
  readonly source: string;
}

export interface AssembledPrompt {
  /** 模型将看到的全文。 */
  readonly text: string;
  /** 指纹：正文 + 各节来源。遥测与会话事件都记它。 */
  readonly hash: string;
  /** 参与装配的节（已按 order 排序），供排障阅读。 */
  readonly sections: readonly AssembledSection[];
  /** 各节来源路径，顺序与 `sections` 一致；事件里存的就是它。 */
  readonly sources: readonly string[];
  /** span 属性（design §13 的 `topos.*` 自加约定）。 */
  readonly telemetry: Readonly<Record<string, string | number>>;
}

/** 指纹算法。公开出来，是为了让"事件里存的东西"能被任何人独立复算核验。 */
export function promptHashOf(text: string, sources: readonly string[]): string {
  return createHash('sha256')
    .update(JSON.stringify({ text, sections: [...sources] }))
    .digest('hex');
}

function isEnabled(section: PromptSection, context: PromptContext): boolean {
  return section.when === undefined || section.when(context);
}

/**
 * 按 order 装配，跳过条件不满足的节。
 *
 * 排序在这里做而不是依赖调用方传进来的顺序：装配结果的指纹必须只由"哪些节 + 什么内容"
 * 决定，与调用方的遍历顺序无关，否则同一份配置在两个进程里会算出两个版本号。
 *
 * **覆盖在这里应用，而不是交给调用方先拼好再传进来**：这是正文变成 `event.text` 的
 * 唯一咽喉，「覆盖了就一定看不见原节」这条不变量只有钉在这里才是全域成立的。
 * 放在调用方那侧的话，第二个调用方一忘就退化成追加，而追加不响
 * （见 `override.ts` 文件头）。
 */
export function assemblePrompt(
  sections: readonly PromptSection[],
  context: PromptContext = {},
  overrides: readonly PromptSectionOverride[] = [],
): AssembledPrompt {
  const merged = applySectionOverrides(sections, overrides);
  assertUniqueIds(merged);
  const enabled = [...merged]
    .sort(compareSections)
    .filter((section) => isEnabled(section, context));
  if (enabled.length === 0) {
    throw new PromptError(
      'EMPTY_ASSEMBLY',
      '没有任何启用的提示词节；空系统提示词是配置事故，不是合法结果',
    );
  }

  const vars = context.vars ?? {};
  const text = enabled.map((section) => section.render(vars).trim()).join(SECTION_SEPARATOR);
  const sources = enabled.map((section) => section.source);
  const hash = promptHashOf(text, sources);

  return {
    text,
    hash,
    sections: enabled.map(({ id, order, source }) => ({ id, order, source })),
    sources,
    telemetry: {
      'topos.prompt.hash': hash,
      'topos.prompt.sections': sources.join(','),
      'topos.prompt.section_count': enabled.length,
      'topos.prompt.chars': text.length,
    },
  };
}

/**
 * 按装配的同一套规则（定序、`when`、插值、分隔符）渲染一批节，**不落事件**。
 *
 * 给延迟加载用：那几节剔出了系统提示词，正文随加载工具的结果送达（结果本身就是
 * 模型可见事件，正文逐字在 `tool.result` 里）。必须与系统提示词用同一份上下文渲染，
 * 否则展开时送达的会是另一套标志与变量下的正文。`when` 为假的节不渲染；全部为假时返回空串。
 */
export function renderSections(
  sections: readonly PromptSection[],
  context: PromptContext = {},
): string {
  const vars = context.vars ?? {};
  return [...sections]
    .sort(compareSections)
    .filter((section) => isEnabled(section, context))
    .map((section) => section.render(vars).trim())
    .join(SECTION_SEPARATOR);
}

/** 装配结果 → 会话事件。单向派生，不掺任何别处来的内容。 */
export function systemPromptEventOf(assembled: AssembledPrompt): SystemPromptEvent {
  return {
    type: 'system.prompt',
    text: assembled.text,
    promptHash: assembled.hash,
    sections: assembled.sources,
  };
}

/** 事件自身的指纹：**现算**而不采信它带的那个，否则改正文就能连指纹一起改。 */
function hashOfEvent(event: SystemPromptEvent): string {
  return promptHashOf(event.text, event.sections ?? []);
}

function latestSystemPrompt(
  records: readonly StoredRecord<SessionEvent>[],
): StoredRecord<SystemPromptEvent> | undefined {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const record = records[index] as StoredRecord<SessionEvent>;
    if (record.value.type === 'system.prompt') {
      return { seq: record.seq, value: record.value };
    }
  }
  return undefined;
}

export interface RecordSystemPromptOptions {
  /** 即使与日志中最新一条同指纹也强制追加。 */
  readonly force?: boolean;
}

export interface RecordSystemPromptResult {
  /** 模型将看到的那条提示词在日志里的位置——无论本次是否真的追加了。 */
  readonly seq: number;
  readonly appended: boolean;
  readonly event: SystemPromptEvent;
}

/**
 * 把装配结果记进会话日志。
 *
 * 指纹未变则**不追加**：装配发生在每一轮，逐轮追加同一份提示词只会把日志撑大，
 * 而投影本来就取最新的那条——旧的那条已经满足"模型可见即已记录"。
 * 判定用的是重新读盘的日志，不是进程内缓存：崩溃重启、别的写者插队都能照常识别。
 */
export async function recordSystemPrompt(
  log: SessionLog,
  assembled: AssembledPrompt,
  options: RecordSystemPromptOptions = {},
): Promise<RecordSystemPromptResult> {
  const event = systemPromptEventOf(assembled);
  if (options.force !== true) {
    const previous = latestSystemPrompt(await log.records());
    if (previous !== undefined && hashOfEvent(previous.value) === assembled.hash) {
      return { seq: previous.seq, appended: false, event: previous.value };
    }
  }
  const range = await log.append([event]);
  return { seq: range.from, appended: true, event };
}
