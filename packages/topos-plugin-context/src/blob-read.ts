/**
 * `blob_read`：按定位符回读溢出到对象库的完整内容（`topos-context` 的 spill 规格）。
 *
 * 溢出策略给模型的是一段预览加一个定位符，那句「完整内容可经定位符回读」在本文件
 * 落地之前只是一句话。四条取舍写在这里，因为每一条错了都不会立刻显形：
 *
 *  1. **白名单只能来自会话日志，不能是进程内缓存。** 对象库是进程级、内容寻址、
 *     跨会话去重的，它没有访问控制；「哪些内容属于本会话」的唯一真相来源是会话日志
 *     （design §7）。用一个 `Set` 在进程里记着的话，进程一重启全部回读作废，
 *     而单进程的测试永远看不见这种失效。所以本文件定义 `RecordedLocators` 端口，
 *     由装配方注入；随本文件附带的实现每次调用都重读日志投影。
 *  2. **拒绝不得泄露对象是否存在。** 否则拿定位符挨个试就能问出别的会话往库里放过
 *     什么。因此未记录的定位符在**任何一次对象库访问之前**就被挡下，回答的措辞
 *     也与「压根不存在」逐字相同——连一次时序差异都不留。
 *  3. **回读共用分发层的输出额度。** 先形成完整的有界页再返回，页头坐标与
 *     实际正文一致，复用原件引用；不把页头和预览再次保存成“全文”。
 *  4. **越界是入参错误，走返回值。** 与整个工具面同一条铁律（见 `types.ts` 头部）：
 *     模型给错范围是它自己能改对的事，抛出去只会被裹成一句泛化的「工具失败」。
 */
import type {
  BlobLocator,
  SessionEvent,
  StoredRecord,
  Tool,
  ToolContext,
  ToolInputSchema,
  ToolResult,
} from '@topos/core';
import { fieldOf, stringField, toolFailure, matchesContextAudience } from '@topos/core/extension';
import { messageOf } from '@topos/core/tool-guard';
import { readBlobPage } from './blob-read-page.js';

export const BLOB_READ_TOOL_NAME = 'blob_read';

export { BLOB_MORE_NOTE, BLOB_END_NOTE } from './blob-read-page.js';
/**
 * `length` 的说明要写出再次截断的阈值：模型据此决定每段取多大。
 * 阈值由装配方给（与溢出策略同一个数），工具自己不知道也不该猜。
 */
function schemaOf(outputLimit: number | undefined): ToolInputSchema {
  const again =
    outputLimit === undefined
      ? '返回受当前输出额度限制，请按响应的字节范围续读。'
      : `默认页额度约 ${String(outputLimit)} 个 UTF-16 码元，实际还受并行批次预算限制。`;
  return {
    properties: {
      length: {
        description: `本次最多返回多少字节，缺省按当前输出额度分页。${again}必须是正整数。`,
        type: 'integer',
      },
      locator: {
        description: '定位符，来自工具结果末尾那条截断附注里的 locator=…。',
        type: 'string',
      },
      offset: {
        description: '起始字节偏移，从 0 起，缺省 0。',
        type: 'integer',
      },
    },
    required: ['locator'],
    type: 'object',
  };
}

/** 一次被记进日志的溢出。`bytes` 可能缺省——外部写入的日志不保证两个字段齐全。 */
export interface RecordedSpill {
  readonly callId: string;
  readonly name: string;
  readonly locator: BlobLocator;
  readonly bytes: number | undefined;
}

/**
 * 从一段会话事件里**机械地**枚举出全部溢出。
 *
 * 只看工具结果及 core 收据的结构化引用，一个字的正文都不解析。正文里那句
 * `locator=…` 是给模型看的自由文本：换个措辞、多个前缀、被工具自己的输出撞上，
 * 解析正文的实现就会漏掉或多出定位符，**而不会有任何东西报错**。
 */
export function recordedSpillsOf(
  events: readonly SessionEvent[],
  audience?: Readonly<Record<string, string>>,
): readonly RecordedSpill[] {
  const spills: RecordedSpill[] = [];
  for (const event of events) {
    if (
      'audience' in event &&
      !matchesContextAudience(event, audience === undefined ? {} : { audience })
    ) {
      continue;
    }
    if (event.type === 'session.view-commit' && event.version === 1) {
      for (const edit of event.edits) {
        if ('archive' in edit) {
          spills.push({
            ...edit.archive,
            callId: `source-${edit.sources[0]?.seq}`,
            name: '历史原文',
          });
        }
      }
    }
    if (event.type === 'session.tool-output-receipts' && event.version === 1) {
      for (const receipt of event.receipts) {
        spills.push({
          locator: receipt.locator,
          bytes: receipt.bytes,
          callId: `receipt-${receipt.targetSeq}`,
          name: '历史工具结果',
        });
      }
    }
    if (event.type !== 'tool.result') {
      continue;
    }
    if (event.locator !== undefined) {
      spills.push({
        bytes: event.bytes,
        callId: event.callId,
        locator: event.locator,
        name: event.name,
      });
    }
    for (const attachment of event.attachments ?? []) {
      spills.push({
        bytes: attachment.bytes,
        callId: event.callId,
        locator: attachment.locator,
        name: event.name,
      });
    }
  }
  return spills;
}

/**
 * 回读白名单端口：**本会话产生过哪些定位符、各有多大**。
 *
 * 刻意不挂到 `ToolContext` 上：那是所有工具共享的东西，而这份能力只有回读工具需要；
 * 挂上去等于让每个装配点都得为一个自己用不到的字段找个值。
 */
export interface RecordedLocators {
  has(locator: BlobLocator): Promise<boolean>;
  /** 日志里记下的完整内容字节数；没记就是 `undefined`（此时按实际内容长度作答）。 */
  sizeOf(locator: BlobLocator): Promise<number | undefined>;
}

/** 日志侧的最小依赖：本端口只要「把事件全取回来」这一件事。 */
export interface RecordedLocatorSource {
  records(): Promise<readonly StoredRecord<SessionEvent>[]>;
}

/**
 * 会话日志支撑的白名单实现。
 *
 * **每次调用都重读**，不留快照：白名单要随会话增长（这一步刚溢出的东西，下一步就该
 * 能读），也要跨进程重启成立。代价是每次回读多一次日志读——回读本就是低频动作，
 * 而一个"快但重启后全废"的缓存换来的麻烦要大得多。真需要提速时，缓存的失效键
 * 只能是日志的末尾序号，不能是进程生命周期。
 */
export function createSessionRecordedLocators(
  source: RecordedLocatorSource,
  audience?: Readonly<Record<string, string>>,
): RecordedLocators {
  const snapshot = async (): Promise<Map<BlobLocator, number | undefined>> => {
    const found = new Map<BlobLocator, number | undefined>();
    const events = (await source.records()).map((record) => record.value);
    for (const spill of recordedSpillsOf(events, audience)) {
      found.set(spill.locator, spill.bytes);
    }
    return found;
  };

  return {
    async has(locator: BlobLocator): Promise<boolean> {
      return (await snapshot()).has(locator);
    },
    async sizeOf(locator: BlobLocator): Promise<number | undefined> {
      return (await snapshot()).get(locator);
    },
  };
}

/**
 * 未记录的定位符统一用这一句回绝。
 *
 * **它只依赖入参**：对象在不在库里、格式合不合法，回答一个字都不变。
 * 任何一处"更有帮助"的区分（「这个对象不存在」／「格式非法」）都是一条侧信道。
 */
function unknownLocatorNote(locator: BlobLocator): string {
  return (
    `定位符 ${locator} 不在本次会话的记录里。` +
    '只能回读本会话此前产生过的内容——请用工具结果里给出的那个定位符。'
  );
}

/** 可选的非负整数字段：给了就必须是非负整数，「给了个 -1」是入参错误而不是缺省。 */
function integerField(
  input: unknown,
  name: string,
  min: number,
): { readonly ok: true; readonly value: number | undefined } | { readonly ok: false } {
  const raw = fieldOf(input, name);
  if (raw === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < min) {
    return { ok: false };
  }
  return { ok: true, value: raw };
}

export interface BlobReadToolOptions {
  readonly locators: RecordedLocators;
  /** 溢出策略的单条输出上限（字符）；回读的默认页额度；本次调用的分发预算优先。 */
  readonly outputLimit?: number | undefined;
}

export function createBlobReadTool(options: BlobReadToolOptions): Tool {
  return {
    description:
      '按定位符回读此前被截断的完整内容，可用 offset / length 分段取回。' +
      '响应说明完整内容共多少字节、本次返回哪一段、后面还有没有。只能读本次会话产生过的定位符。',
    inputSchema: schemaOf(options.outputLimit),
    kind: 'read',
    name: BLOB_READ_TOOL_NAME,
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const locator = stringField(input, 'locator');
      if (locator === undefined || locator === '') {
        return toolFailure('invalid-input', 'locator 必须是非空字符串。');
      }
      const offset = integerField(input, 'offset', 0);
      const length = integerField(input, 'length', 1);
      if (!offset.ok || !length.ok) {
        return toolFailure(
          'invalid-input',
          'offset 必须是非负整数（字节偏移，从 0 起），length 必须是正整数（字节数）。',
        );
      }

      // 先问白名单，再碰对象库：顺序反了，一次「拒绝」的耗时就会随对象是否存在而变。
      if (!(await options.locators.has(locator))) {
        return toolFailure('invalid-input', unknownLocatorNote(locator));
      }

      const from = offset.value ?? 0;
      const recorded = await options.locators.sizeOf(locator);
      if (recorded !== undefined && from > recorded) {
        return toolFailure('invalid-input', outOfRangeNote(from, recorded));
      }

      try {
        const page = await readBlobPage(locator, from, length.value, context, options.outputLimit);
        if (page.kind === 'out-of-range') {
          return toolFailure('invalid-input', outOfRangeNote(from, page.total));
        }
        if (page.kind === 'budget-exceeded') {
          return toolFailure(
            'invalid-input',
            '当前输出额度不足以容纳原文读取说明及一个完整字符，请减少并行读取数量后继续。',
          );
        }
        return page.result;
      } catch (error) {
        return toolFailure(
          'read-failed',
          `定位符 ${locator} 的内容已无法读取：${messageOf(error)}`,
        );
      }
    },
  };
}

function outOfRangeNote(from: number, total: number): string {
  return `起始偏移 ${from} 超出了内容长度（共 ${total} 字节）。`;
}
