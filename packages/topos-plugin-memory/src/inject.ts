/**
 * 记忆注入：检索出来的记忆怎么进到模型上下文里。
 *
 * 与工作项视图（`work/view.ts`）、子代理报告（`subagent/report.ts`）同一形态，
 * 三条纪律写在这个文件里，别处不许再有第二份：
 *
 *  1. **注入的全部文本写在事件里**（design §7 推论一）。包裹说明（「你此前记下的事实」）
 *     是 `renderMemoryInjection` 的产物，连同记忆本身一起原样落进 `memory.injected`，
 *     `events.ts` 的投影规则只做一次搬运，不拼任何前缀。否则那段前缀就是"模型看得见却
 *     没被记录"的内容，不变量当场破功。
 *  2. **注入必须幂等**，而幂等的判据是**内容指纹，不是"这个进程注入过没有"**。
 *     进程内标志在 fork、重放、多运行并发这三种情形下都会给出错误答案；日志是共享的
 *     唯一真相源。指纹取自日志里**仍然可见**的注入正文——"仍然可见"三个字接住了压缩：
 *     上一条注入被摘要顶掉之后，同一批记忆必须重发，不然模型记得的事就凭空消失了。
 *     边界问 core 的 `maskBoundaryOf`，**本模块不认识任何具体的压缩事件类型**：
 *     压缩的实现住在另一个插件包里，两个包之间不该有这条边。判据本来也不是
 *     "有没有 `compaction.summary` 这种事件"，而是"投影里有没有一条 `replace`"——
 *     后者是 core 自己的投影形态，问它才问得对。
 *  3. **本模块一个字节都不写记忆**。spec 的 MUST NOT 是「系统不得在每轮对话后自动
 *     提取事实并写入长期记忆」，落到代码上就是：注入这条路上拿到的读取端口**只有
 *     `list`**，结构上够不到写入。自动提取要回潮，得先有人来改这个接口的形状。
 *
 * 两处与 `work/view.ts` 不同的地方，都是被 `MemoryInjectedEvent` 的形状逼出来的：
 *
 *  - **一个作用域一条事件**。事件带 `scope` 字段，于是「这条是用户级还是工作区级」
 *    在结构化字段里就答得出来，不必解析正文（与 `ToolResultEvent.locator` 同一条规矩）。
 *    把四级混进一条事件，那个字段就只能填一个骗人的值。
 *  - **指纹按"条"而不是按"整块"比**。`MemoryInjectedPayload` 没有 `workIds` 那样的
 *    结构化标识数组（v1 冻结的形状，外置时一字未改），因此逐条的判据只能落在渲染出来的
 *    那一行上——所以每条记忆**渲染成恰好一行**，多行正文压成一行。这样"上次注入过的
 *    那几条"是行集合的精确比对，而不是对正文做结构解析。代价是记忆正文里的换行在
 *    注入时会变成空格；记忆本来就是"人写给自己看的那种一句话"（`types.ts`），
 *    而事件里记的**就是模型看到的那段文本**，不变量因此仍然成立。
 *
 * 本模块**不碰任何 I/O**，也不读时钟：落事件经 `MemoryInjectionPort` 这个窄接缝
 * （`SessionLog` 天然满足它），时间戳由调用方给。
 */
import type { MemoryInjectedEvent, SessionEvent, StoredRecord } from '@topos/core';
import { maskBoundaryOf } from '@topos/core/extension';

import { memoryInjectedEvent } from './events.js';
import { searchMemory } from './search.js';
import type { MemoryHit, MemoryRecord, MemoryScope } from './types.js';

/**
 * 注入时扫的作用域，**顺序即它们在上下文里的先后**：从最泛的到最近的。
 *
 * 越具体的越靠后，也就越靠近模型下一步要写的那段话——冲突时后说的那句更该赢。
 */
export const MEMORY_INJECTION_SCOPES: readonly MemoryScope[] = [
  'user',
  'workspace',
  'session',
  'run',
];

/**
 * 注入所需的读取面。**窄到只剩 `list(scope)`**，两个后果都是要的：
 *
 *  - 拿不到 `write`，自动提取就无从谈起（上面第 3 条纪律）；
 *  - 没有第二个参数可以指向别的工作区，跨工作区注入在结构上就寻址不到——
 *    存储层那条 `scope-forbidden` 判定是第二道，不是唯一一道。
 *
 * `FourScopeMemoryStore` 结构上满足它，不需要额外适配。
 */
export interface MemoryReadPort {
  list(scope: MemoryScope): Promise<readonly MemoryRecord[]>;
}

/**
 * 会话日志里注入所需的那两个动作。窄到只剩两个方法，是为了让本模块拿不到删改的能力
 * ——日志只追加。`SessionLog` 结构上满足它。
 */
export interface MemoryInjectionPort {
  records(options?: { readonly upToSeq?: number }): Promise<readonly StoredRecord<SessionEvent>[]>;
  append(events: readonly SessionEvent[]): Promise<{ from: number; to: number }>;
}

const SCOPE_LABEL: Readonly<Record<MemoryScope, string>> = {
  user: '用户级 · 跨工作区长期有效',
  workspace: '工作区级 · 本工作区长期有效',
  session: '会话级 · 随本会话消亡',
  run: '运行级 · 随本次运行消亡',
};

/**
 * 包裹说明。**它是事件正文的一部分**，不是投影时才拼上去的装饰（design §7 推论一）。
 *
 * 那句"检索自记忆、不是本次对话说过的话"是写给模型看的：不写，它会把一条陈年记忆
 * 当成用户刚刚的指示；那句纠错说明则是这里唯一的纠错入口。
 *
 * **它跟着 `memory_remove` 一起改过一次**：记忆没有"更新"操作，纠错原先只能靠再写一条，
 * 而那会让过时的旧条目继续躺在库里、继续被检索出来（正是这次要治的病）。现在正确的
 * 做法是删掉再写，因此这段包裹文本必须跟着说——它与提示词那一节说的是同一件事，
 * 两处说法不一致的话，模型会照着离它更近的那一处做。
 */
export function memoryInjectionHeader(scope: MemoryScope): string {
  return (
    `你此前记下的事实（${SCOPE_LABEL[scope]}）。它们检索自记忆，不是本次对话里说过的话；` +
    '发现哪条不再成立，别照着做——你自己写下的那条先 memory_remove 删掉再写新的，' +
    '用户写下的删不掉，另记一条更正并告诉用户：'
  );
}

/** 把任何空白（含换行）压成一个空格：一条记忆渲染成恰好一行，逐条指纹才立得住。 */
function flatten(text: string): string {
  return text.replace(/\s+/gu, ' ').trim();
}

/**
 * 一条记忆的渲染。**带标识**：用户与模型要据它去改那一条（记忆存储里删改都按 id）。
 *
 * 纯函数，且**输出恰好一行**——它同时是这条记忆在幂等比对里的指纹。
 */
export function memoryLineOf(record: MemoryRecord): string {
  const tags =
    record.tags === undefined || record.tags.length === 0 ? '' : ` #${record.tags.join(' #')}`;
  return `- [${record.id}] ${flatten(record.text)}${tags}`;
}

/**
 * 渲染一个作用域的注入正文：包裹说明 + 每条一行。
 *
 * 纯函数，同样的入参永远得到同样的文本——"事件正文与重放结果逐字相同"才立得住。
 * 没有记录就返回空串：往上下文里塞一句"没有相关记忆"是纯粹的噪音。
 */
export function renderMemoryInjection(
  scope: MemoryScope,
  records: readonly MemoryRecord[],
): string {
  if (records.length === 0) {
    return '';
  }
  return [memoryInjectionHeader(scope), ...records.map(memoryLineOf)].join('\n');
}

/**
 * 日志里**仍然可见**的记忆注入，按作用域拆成行集合——即逐条幂等比对的指纹表。
 *
 * "仍然可见" = 序号在最后一次压缩边界之后。被摘要顶掉的注入对模型来说已经不存在了，
 * 拿它当指纹会得出"已经注入过"的错误结论，模型记得的事就此凭空消失。
 *
 * 按 `scope` 字段分组而不是解析正文：作用域是结构化字段，正是为这种用途留的。
 */
export function visibleMemoryLines(
  records: readonly StoredRecord<SessionEvent>[],
  audience?: Readonly<Record<string, string>>,
): ReadonlyMap<MemoryScope, ReadonlySet<string>> {
  const boundary = maskBoundaryOf(records, audience);
  const byScope = new Map<MemoryScope, Set<string>>();
  for (const record of records) {
    const event = record.value;
    if (event.type !== 'memory.injected' || record.seq <= boundary) {
      continue;
    }
    const lines = byScope.get(event.scope) ?? new Set<string>();
    for (const line of event.text.split('\n')) {
      lines.add(line);
    }
    byScope.set(event.scope, lines);
  }
  return byScope;
}

export interface InjectMemoriesOptions {
  readonly log: MemoryInjectionPort;
  readonly memory: MemoryReadPort;
  /** 检索用的查询。通常是本轮用户的话——空查询直接得到空集，于是什么都不注入。 */
  readonly query: string;
  /** 扫哪些作用域。缺省四级全扫：模型不该被要求先猜"这件事当初记在哪一级"。 */
  readonly scopes?: readonly MemoryScope[] | undefined;
  /** 当前请求受众；用于忽略其他运行的受限压缩边界。 */
  readonly audience?: Readonly<Record<string, string>> | undefined;
  readonly tags?: readonly string[] | undefined;
  /** 条数上限。**跨作用域合起来算**，交给 `searchMemory`；本模块不另设一道。 */
  readonly limit?: number | undefined;
  /** 事件时间戳。由调用方给——本模块不读时钟，纯函数性质才守得住。 */
  readonly at?: number | undefined;
}

export type MemoryInjectionSkipReason =
  /** 一条都没检索到。 */
  | 'empty'
  /** 检索到的每一条都已经在上下文里仍然可见。 */
  | 'unchanged';

export interface MemoryInjectionResult {
  /** 本次真的落进日志的事件，一个作用域一条。空数组即这一步什么都没注入。 */
  readonly injected: readonly MemoryInjectedEvent[];
  /**
   * 本次真的注进去的那**几条记录**，按作用域顺序。
   *
   * 与 `injected` 是同一件事的两种粒度，两个都要：`injected` 是一个作用域一条**合并
   * 好的文本**（它就是要落进日志的那个形状），从它**数不出条数**也拿不回单条正文——
   * 包裹说明与每条一行混在同一个串里，要数就得反过来解析自己刚拼出来的东西。
   *
   * 谁要它：转录里那张「这一步模型多读到了什么」的卡（`display.ts`）。给不出条数与
   * 单条正文的话，那张卡就只能说一句"注入了一些记忆"，而那等于没说。
   */
  readonly records: readonly MemoryRecord[];
  /** 本次检索到的全部命中（含已经在上下文里的）。调用方无论注没注入都要知道模型看得见什么。 */
  readonly hits: readonly MemoryHit[];
  /** 未注入时的原因。只供遥测与排查，判定不看它。 */
  readonly skipped?: MemoryInjectionSkipReason | undefined;
}

/** 按作用域分组，保持 `MEMORY_INJECTION_SCOPES` 的顺序——事件顺序必须是确定的。 */
function groupByScope(
  hits: readonly MemoryHit[],
  scopes: readonly MemoryScope[],
): readonly (readonly [MemoryScope, readonly MemoryRecord[]])[] {
  return scopes
    .map(
      (scope) =>
        [scope, hits.filter((hit) => hit.record.scope === scope).map((hit) => hit.record)] as const,
    )
    .filter(([, records]) => records.length > 0);
}

/**
 * 幂等地注入一次检索到的记忆。
 *
 * 流程只有三步：按作用域取快照 → 一次检索（IDF 因此在四级合起来的语料上统计）→
 * 逐作用域剔掉"已经在上下文里的那几条"，剩下的落成事件。
 *
 * **一次 `append` 落一批**：分多次写会给并发写入留下交错的机会，重放时看到的作用域
 * 顺序就不再是这里定的顺序。
 */
export async function injectMemories(
  options: InjectMemoriesOptions,
): Promise<MemoryInjectionResult> {
  const scopes = options.scopes ?? MEMORY_INJECTION_SCOPES;
  const snapshot: MemoryRecord[] = [];
  for (const scope of scopes) {
    snapshot.push(...(await options.memory.list(scope)));
  }

  const { hits } = searchMemory(snapshot, {
    text: options.query,
    ...(options.tags === undefined ? {} : { tags: options.tags }),
    ...(options.limit === undefined ? {} : { limit: options.limit }),
  });
  if (hits.length === 0) {
    return { injected: [], records: [], hits, skipped: 'empty' };
  }

  const visible = visibleMemoryLines(await options.log.records(), options.audience);
  const events: MemoryInjectedEvent[] = [];
  const injectedRecords: MemoryRecord[] = [];
  for (const [scope, records] of groupByScope(hits, scopes)) {
    const seen = visible.get(scope) ?? new Set<string>();
    // 逐条剔除：上一次注入过的那几条不重发，新长出来的那条照发。
    const fresh = records.filter((record) => !seen.has(memoryLineOf(record)));
    const text = renderMemoryInjection(scope, fresh);
    if (text === '') {
      continue;
    }
    events.push(memoryInjectedEvent({ scope, text }, options.at));
    // **与 `text` 取自同一个 `fresh`**：两处各筛一遍必然漂移，而漂移的现象是
    // 卡上说注了三条、模型实际读到四条，两边都不报错。
    injectedRecords.push(...fresh);
  }

  if (events.length === 0) {
    return { injected: [], records: [], hits, skipped: 'unchanged' };
  }
  await options.log.append(events);
  return { injected: events, records: injectedRecords, hits };
}
