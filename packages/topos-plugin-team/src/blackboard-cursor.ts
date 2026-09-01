/**
 * 黑板的**未读游标**：只追加的流 + 一个可变的「读到哪儿」（`topos-team-orchestration` D3）。
 *
 * ## 为什么必须有它
 *
 * 黑板是纯追加的（`blackboard.ts`），能数的只有累计写入数——**一个只增不减的计数器
 * 答不了「现在该做什么」**。`topos-team-activity` D5 因此把界面上那一格空着。
 * 空着不是终点，是当时没有游标：流上有单调的 `seq`，加一个「读到哪儿」就能数出真正的
 * 未读，而未读**会回落**。
 *
 * ## 为什么落 `DocStore` 而不是那条流
 *
 * 两个存储面各司其职：`EventStore` 只追加、`DocStore` 是可变的具名小文档且原子写。
 * 把游标写进只追加流，就得靠"最后一条"来重建当前值——而那正是只追加流最不擅长的查询，
 * 且每读一次未读数就要把整条流扫到底。
 *
 * ## 键是 `{team, reader}`，不是 `{team}`
 *
 * **成员也读黑板。** 一份全团共用的游标会让团长的未读被成员的读取清掉，那时屏幕上
 * 那一格恒为 0，而团长一条都没看过——比不显示更坏，它是一句假话。
 *
 * ## 值按主题分，不是一个全局水位
 *
 * `blackboard_read` 按主题取是常态（读全部会把上下文吃光），一个全局水位会让一次
 * 「只看 t1」把 t2、t3 一起划成已读。因此值是 `Record<topic, lastReadSeq>`，
 * 而推进**只动本次结果里出现过的那些主题**。
 */
import type { DocStore } from '@topos/core';

import type { TeamActor, TeamName } from './types.js';

/**
 * 一位读者在各主题上读到哪儿。**主题缺席 = 这个主题一条都没读过**（不是读到 0）。
 *
 * 两者今天恰好同义（`seq` 从 1 起），但写清楚是因为判据取的是"大于游标"：
 * 哪天存储的编号从 0 起，`?? 0` 会静默把第一条算成已读。
 */
export type BlackboardCursor = Readonly<Record<string, number>>;

/** 推进游标只需要这两样：哪个主题、读到第几条。 */
export interface CursorMark {
  readonly topic: string;
  readonly seq: number;
}

/** 游标文档的落盘形态。包一层是为了将来加字段时不必改文档的顶层形状。 */
interface CursorDoc {
  readonly topics: Record<string, number>;
}

/** 游标目录名。与黑板同在 `<ws>/work/` 之下，两者一起删、一起搬。 */
export const BLACKBOARD_CURSOR_DIRNAME = 'blackboard-cursors';

/**
 * 这次调用的**读者标识**。
 *
 * **按角色加前缀，不直接用名字**：成员名与团队名各自的取值空间互不相干，
 * 一个恰好与团队同名的成员会与团长共用一份游标——而"团长的未读被成员清掉"
 * 正是这个函数存在的理由。前缀让那件事表达不出来。
 *
 * 与 `blackboard_write` 的署名（`actor.member ?? actor.team`）刻意不同：那是**写在
 * 结论上给人读的名字**，这是**存储的键**。两者共用一个取值会让改一次署名措辞
 * 就把所有人的已读位置作废。
 */
export function blackboardReaderOf(actor: TeamActor): string {
  const member = actor.member;
  return actor.role === 'member' && member !== undefined && member !== ''
    ? `member:${member}`
    : 'leader';
}

/**
 * 还有几条没看。**纯函数**，界面与运行时共用同一套判据。
 *
 * 判据是**严格大于**：等于游标的那一条就是上次读到的最后一条。
 */
export function unreadCountOf(entries: readonly CursorMark[], cursor: BlackboardCursor): number {
  return entries.filter((entry) => entry.seq > (cursor[entry.topic] ?? 0)).length;
}

/**
 * 把一次读取的结果并进游标。**只前进不后退**。
 *
 * 后退会发生在一次窄读之后（按主题、带 `limit`），那时本次结果里的最大 `seq` 可能
 * 比游标还小；照写的话，已经读过的东西会翻回未读，而用户看到的是"未读数自己涨了"。
 */
export function advancedCursor(
  cursor: BlackboardCursor,
  entries: readonly CursorMark[],
): BlackboardCursor {
  const next: Record<string, number> = { ...cursor };
  for (const entry of entries) {
    next[entry.topic] = Math.max(next[entry.topic] ?? 0, entry.seq);
  }
  return next;
}

/**
 * 一段任意文本 → 一个各平台都合法的路径片段。
 *
 * **不是为了好看，是为了让 `..` 表达不出来**：团队名与成员名都来自用户与模型，
 * 而它们要拼进文档键。`encodeURIComponent` 不转义 `.!~*'()` 六个字符，其中 `.`
 * 会让 `..` 原样穿过去（`DocStore` 会拒，但那时报的是一句与成因无关的键非法），
 * `*` 在 Windows 上根本建不出文件。**六个一并转义**之后，产物只剩
 * `A-Za-z0-9-_%` 与十六进制——`%XX` 里不含点，因此这一步不会再造出新的点。
 */
function segmentOf(value: string): string {
  return encodeURIComponent(value).replace(/[.!~*'()]/g, (ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return `%${code.toString(16).toUpperCase().padStart(2, '0')}`;
  });
}

/**
 * 一份游标文档的正文 → 它说的是什么。
 *
 * **读坏了当作"一条都没读过"，不抛。** 两个方向都想过：抛错会让一次文档损坏把
 * `blackboard_read` 整个打死（而结论本身完好无损）；退化成"全部已读"会让成员的结论
 * 永久地不再冒头，且没有任何一处会报错。退化成"一条都没读过"是唯一**可自愈**的那个
 * ——用户读一次就恢复了，代价只是多看一遍。
 */
function cursorOf(raw: string | null): BlackboardCursor {
  if (raw === null) {
    return {};
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {};
  }
  const topics = (parsed as CursorDoc | null)?.topics;
  if (typeof topics !== 'object' || topics === null) {
    return {};
  }
  const out: Record<string, number> = {};
  for (const [topic, seq] of Object.entries(topics)) {
    // 逐条校验而不是 `as`：一条被别的东西写坏的记录不该被当成一个合法的水位。
    if (typeof seq === 'number' && Number.isInteger(seq) && seq >= 0) {
      out[topic] = seq;
    }
  }
  return out;
}

/** 一块黑板上各读者的已读位置。 */
export interface BlackboardCursors {
  readonly team: TeamName;
  /** 这位读者读到哪儿。**从没读过就是一份空游标**，不是一次报错。 */
  read(reader: string): Promise<BlackboardCursor>;
  /**
   * 把一次读取的结果并进去，返回并进之后的那一份。
   *
   * 收的是**只带主题与序号的最小形状**，不是 `PostedEntry`：游标只认这两样，
   * 收整条记录等于让这一层顺带认识结论的正文与作者——而它一个字都不解释。
   */
  advance(reader: string, entries: readonly CursorMark[]): Promise<BlackboardCursor>;
}

export interface BlackboardCursorOptions {
  readonly docs: DocStore;
  /** 落点根目录。与黑板那条流取同一个（`<ws>/work`），两者一起搬。 */
  readonly root: string;
  readonly team: TeamName;
}

export function openBlackboardCursors(options: BlackboardCursorOptions): BlackboardCursors {
  const { docs, team } = options;
  // 键一律以 `/` 分隔（`DocStore` 的契约），因此这里不借 `node:path` 拼。
  const keyOf = (reader: string): string =>
    `${options.root}/${BLACKBOARD_CURSOR_DIRNAME}/${segmentOf(team)}/${segmentOf(reader)}.json`;

  return {
    team,

    async read(reader: string): Promise<BlackboardCursor> {
      return cursorOf(await docs.read(keyOf(reader)));
    },

    async advance(reader: string, entries: readonly CursorMark[]): Promise<BlackboardCursor> {
      const key = keyOf(reader);
      const next = advancedCursor(cursorOf(await docs.read(key)), entries);
      const doc: CursorDoc = { topics: { ...next } };
      await docs.write(key, `${JSON.stringify(doc, null, 2)}\n`);
      return next;
    },
  };
}
