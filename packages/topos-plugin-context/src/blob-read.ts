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
 *  3. **工具不自己截断。** 不给范围就返回从起点到末尾的全文，截断仍然只发生在
 *     `tools.post-execute` 的溢出策略上。回读因此不是绕过截断的后门：一次贪心的
 *     全量回读会被同一条策略重新截断并重新溢出。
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
import { fieldOf, stringField, toolFailure } from '@topos/core/extension';
import { messageOf } from '@topos/core/tool-guard';

export const BLOB_READ_TOOL_NAME = 'blob_read';

/** 还有后续时的提示前缀，后面紧跟续读起点。**导出**是为了让调用方与用例认它而不是认文案。 */
export const BLOB_MORE_NOTE = '还有后续内容，续读请把 offset 设为';

/** 已经读到末尾时的提示。与上面那句互斥出现。 */
export const BLOB_END_NOTE = '已到内容末尾，没有后续。';

/**
 * `length` 的说明要写出再次截断的阈值：模型据此决定每段取多大。
 * 阈值由装配方给（与溢出策略同一个数），工具自己不知道也不该猜。
 */
function schemaOf(outputLimit: number | undefined): ToolInputSchema {
  const again =
    outputLimit === undefined
      ? '单次返回过长会再次被截断，大内容请分段读。'
      : `单次返回超过约 ${String(outputLimit)} 字符会再次被截断，大内容请分段读。`;
  return {
    properties: {
      length: {
        description: `本次最多返回多少字节，缺省读到末尾。${again}必须是正整数。`,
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
 * 只看 `tool.result` 的结构化字段，一个字的正文都不解析。正文里那句
 * `locator=…` 是给模型看的自由文本：换个措辞、多个前缀、被工具自己的输出撞上，
 * 解析正文的实现就会漏掉或多出定位符，**而不会有任何东西报错**。
 */
export function recordedSpillsOf(events: readonly SessionEvent[]): readonly RecordedSpill[] {
  const spills: RecordedSpill[] = [];
  for (const event of events) {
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
export function createSessionRecordedLocators(source: RecordedLocatorSource): RecordedLocators {
  const snapshot = async (): Promise<Map<BlobLocator, number | undefined>> => {
    const found = new Map<BlobLocator, number | undefined>();
    const events = (await source.records()).map((record) => record.value);
    for (const spill of recordedSpillsOf(events)) {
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

/** UTF-8 续字节（10xxxxxx）：落在这里说明位置切在一个字符中间。 */
function isContinuation(byte: number): boolean {
  return (byte & 0xc0) === 0x80;
}

/** 从 `index` 向后找到最近的字符起点（越过全部续字节）。 */
function forwardBoundary(bytes: Uint8Array, index: number): number {
  let cursor = index;
  while (cursor < bytes.length && isContinuation(bytes[cursor] ?? 0)) {
    cursor += 1;
  }
  return cursor;
}

/** 从 `index` 向前退到最近的字符起点。 */
function backwardBoundary(bytes: Uint8Array, index: number): number {
  let cursor = index;
  while (cursor > 0 && cursor < bytes.length && isContinuation(bytes[cursor] ?? 0)) {
    cursor -= 1;
  }
  return cursor;
}

interface ByteRange {
  readonly from: number;
  readonly to: number;
}

/**
 * 把请求的字节区间对齐到字符边界。
 *
 * 按字节切是因为**记进日志的大小就是字节数**：换成字符口径，模型拿着「共 600 字节」
 * 去请求偏移，两套坐标当场对不上。代价是范围可能切在多字节字符中间，于是这里
 * 两头都向内收——直接解码半个字符只会在预览里塞进替换字符，模型看到的是坏字。
 *
 * **但收缩不得收成空的**：起点在字符中间、长度又不足一个字符时，返回零字节会让
 * 按「上次报的续读起点」循环取回的模型原地打转，永远读不完。所以至少给出起点处
 * 那一个完整字符，并如实报告实际返回的区间。
 */
function alignToChars(bytes: Uint8Array, from: number, to: number): ByteRange {
  const start = forwardBoundary(bytes, from);
  if (start >= bytes.length) {
    return { from: bytes.length, to: bytes.length };
  }
  const oneChar = forwardBoundary(bytes, start + 1);
  return { from: start, to: Math.max(backwardBoundary(bytes, to), oneChar) };
}

/**
 * 说明行放在**正文最前面**。
 *
 * 与 `Bash` 把退出码放第一行同理：截断从尾部下刀，放在末尾的说明会被截掉，
 * 而模型恰恰要靠这一行知道自己看到的是多大一片、还要不要接着读。
 */
function headerOf(locator: BlobLocator, total: number, range: ByteRange): string {
  const tail = range.to < total ? `${BLOB_MORE_NOTE} ${range.to}。` : BLOB_END_NOTE;
  return `[定位符 ${locator}：完整内容共 ${total} 字节；本次返回字节区间 [${range.from}, ${range.to})，共 ${range.to - range.from} 字节。${tail}]`;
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
  /** 溢出策略的单条输出上限（字符）；只用来告诉模型每段取多大，工具自己不截断。 */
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

      let content: Uint8Array;
      try {
        content = await context.blobs.get(locator);
      } catch (error) {
        // 记录在案却读不出来，多半是内容被保留策略清掉了。**说清楚是内容没了**，
        // 而不是回到那句「不在记录里」——后者会让模型以为自己记错了定位符，反复去猜。
        return toolFailure(
          'read-failed',
          `定位符 ${locator} 的内容已无法读取：${messageOf(error)}`,
        );
      }

      const total = content.byteLength;
      if (from > total) {
        return toolFailure('invalid-input', outOfRangeNote(from, total));
      }
      const requestedTo = length.value === undefined ? total : Math.min(from + length.value, total);
      const range = alignToChars(content, from, requestedTo);
      const text = new TextDecoder().decode(content.subarray(range.from, range.to));
      // 全文原样返回：超阈时的截断与再次溢出都由拦截点上的策略负责。
      return { ok: true, output: `${headerOf(locator, total, range)}\n${text}` };
    },
  };
}

function outOfRangeNote(from: number, total: number): string {
  return `起始偏移 ${from} 超出了内容长度（共 ${total} 字节）。`;
}
