/**
 * 共享黑板：**只追加的一条流**。
 *
 * 成员之间不直接对话（n 个成员就有 n² 条边，每条边上的信息都要占某个人的上下文），
 * 只把结论写到黑板上，别人按主题去取。这个模块就是那条流的全部实现。
 *
 * 四条形状上的决定：
 *
 * 1. **只追加，没有改写与删除**。接口面上根本不存在"改一条"这个动作——可改写的话，
 *    一个成员就能悄悄推翻另一个的结论，而事后没有任何痕迹。同一主题再写一次只是
 *    **又一条记录**，前一条仍在，谁在什么时候改了口是读得出来的。
 *
 * 2. **黑板上只有显式写入的结论，没有任何人的会话历史**。私有上下文互不可见不是
 *    靠"别写进去"这条纪律兑现的，而是靠这里根本没有承接历史的入口：`write` 只收
 *    `by / topic / content` 三个字段，会话历史压根传不进来。
 *
 * 3. **按主题取**。读的一方不必读全部，否则黑板自己就成了上下文黑洞——n 个成员
 *    各写十条，第 n+1 个人的上下文里就躺着 10n 条与它无关的东西。
 *
 * 4. **落存储，不碰 `node:fs`**（design D4）。团队成员很可能不在同一个进程里，
 *    黑板必须换一个实例重新读盘仍读得到；进程内的一个数组做不到这件事。
 *
 * **不做的事**：这里不认识 `TeamConfig`，因此不校验 `by` 是不是团队成员——那是编排权
 * 一侧（`authority.ts`）的事，两处各判一次等于同一套规则有两份实现。
 */
import type { EventStore, StreamId } from '@topos/core';

import { TeamError, type BlackboardEntry, type MemberName, type TeamName } from './types.js';

/** 流里的判别式。与工作项记录同用 `type` 字段名：「这条记录是什么」永远只看一个位置。 */
export const BLACKBOARD_RECORD_TYPE = 'team.blackboard';

/**
 * 缺省流名。
 *
 * ## 落点：**`<ws>/work/blackboard/`，一个工作区一条流，多个团队共用它**
 *
 * 这里此前写着「与 design §2 的布局对齐：store 根取 `<ws>/teams/<name>`，落盘即
 * `<ws>/teams/<name>/blackboard/…`」。**那句话是假的**，而且三处调用点从来没那么传过：
 * 装配（`runtime.ts` 的 `blackboardFor`）、成员收尾（`member.ts` 的 `postToBoard`）、
 * 本插件的控制面（`node/team-control.ts`）都传 `workRootOf(scope.dir)`。
 * design 里也找不到它引的那条布局。
 *
 * **裁决：不是行为缺陷，是一条过期的注释。** 判据是下面 `readAll` 里那一行——
 * 「别的团队的记录不是事故……但也绝不外泄」是一句**显式写下并有用例守着**的设计，
 * 不是漏判：隔离由记录里的 `team` 字段承担，而不是由目录承担。改落点会让盘上每一块
 * 已有的黑板变成孤儿（那是一次数据迁移，不是一次搬家），因此这次一个字节都不动它。
 *
 * **但代价要如实记下来，共两条**：
 *
 *  1. **每次读都要扫过同一工作区里所有团队的记录**（`readAll` 之后才按 `team` 过滤）。
 *     团队多、结论多的工作区里，`blackboard_read` 的开销随**全部**团队增长，
 *     而不是随本团增长。
 *  2. **删不掉单个团队的黑板**：删掉 `<ws>/teams/<name>/` 只删掉团章，结论还在那条
 *     共用流里。要清理只能重写整条流。
 *
 * 想换成每团一条流的那天，做法是给 `openBlackboard` 传 `streamId: \`blackboard-\${team}\``
 * ——本模块已经支持（`options.streamId`），要改的只有那三个调用点加一次迁移。
 */
export const DEFAULT_BLACKBOARD_STREAM_ID: StreamId = 'blackboard';

/** 落盘形态。`at` 在这里是必填——审计要答得出"什么时候得出的结论"。 */
export interface BlackboardRecord {
  readonly type: typeof BLACKBOARD_RECORD_TYPE;
  readonly team: TeamName;
  readonly by: MemberName;
  readonly topic: string;
  readonly content: string;
  readonly at: number;
}

/**
 * 读出来的一条。比 `BlackboardEntry` 多一个 `seq`：增量读要有个游标，
 * 而序号属于存储（`StoredRecord`），不是黑板自己发的号。
 */
export interface PostedEntry extends BlackboardEntry {
  readonly at: number;
  readonly seq: number;
}

export interface BlackboardPost {
  readonly by: MemberName;
  readonly topic: string;
  readonly content: string;
}

export interface BlackboardQuery {
  /** 精确匹配（不是前缀、不是模糊）：主题是键，不是搜索词。 */
  readonly topic?: string | undefined;
  readonly by?: MemberName | undefined;
  /** 只要序号大于它的（与 `EventStore.read(fromSeq)` 同义）。增量读用它。 */
  readonly sinceSeq?: number | undefined;
  /** 只要**最后** N 条。过滤之后才截断——先截断会让按主题取变成看运气。 */
  readonly limit?: number | undefined;
}

export interface Blackboard {
  readonly team: TeamName;
  /** 写一条结论。返回落盘后的形态（带 `seq`，可直接当下次增量读的游标）。 */
  write(post: BlackboardPost): Promise<PostedEntry>;
  read(query?: BlackboardQuery): Promise<readonly PostedEntry[]>;
  /** 有哪些主题（首次出现的顺序）。不先知道这个，"不读全部"就无从谈起。 */
  topics(): Promise<readonly string[]>;
}

export interface BlackboardOptions {
  readonly store: EventStore<unknown>;
  readonly team: TeamName;
  readonly streamId?: StreamId | undefined;
  readonly now?: (() => number) | undefined;
}

function requireText(value: string, label: string): string {
  if (typeof value !== 'string' || value.trim() === '') {
    // 空主题的一条结论等于写进了黑洞：谁都取不到它，而写的人以为交付了。
    throw new TeamError('team-invalid', `黑板记录的${label}不能为空。`);
  }
  return value;
}

/** 落盘形态 → 交出去的形态。判别式 `type` 不外泄：它是存储的事，不是结论的一部分。 */
function toEntry(record: BlackboardRecord, seq: number): PostedEntry {
  return {
    team: record.team,
    by: record.by,
    topic: record.topic,
    content: record.content,
    at: record.at,
    seq,
  };
}

function isBlackboardRecord(value: unknown): value is BlackboardRecord {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { readonly type?: unknown }).type === BLACKBOARD_RECORD_TYPE
  );
}

function assertShape(record: BlackboardRecord, seq: number): void {
  if (
    typeof record.team !== 'string' ||
    typeof record.by !== 'string' ||
    typeof record.topic !== 'string' ||
    typeof record.content !== 'string'
  ) {
    throw new TeamError('team-invalid', `黑板流第 ${seq} 条记录结构不完整。`);
  }
}

export function openBlackboard(options: BlackboardOptions): Blackboard {
  const { store, team } = options;
  const streamId = options.streamId ?? DEFAULT_BLACKBOARD_STREAM_ID;
  const now = options.now ?? (() => Date.now());

  const readAll = async (): Promise<PostedEntry[]> => {
    const out: PostedEntry[] = [];
    for await (const stored of store.read(streamId)) {
      if (!isBlackboardRecord(stored.value)) {
        // **报错而不是跳过**：这条流是黑板独占的，出现别的东西就是事故。静默跳过会让
        // 一次串流表现为"结论莫名其妙少了几条"，而那是没人能靠读日志发现的。
        throw new TeamError(
          'team-invalid',
          `黑板流 ${streamId} 第 ${stored.seq} 条不是黑板记录——两条流串了。`,
        );
      }
      assertShape(stored.value, stored.seq);
      // 别的团队的记录不是事故（一个 store 根下可以并存多个团队的流），但也绝不外泄：
      // 黑板是团内的，不是全局广播。
      if (stored.value.team !== team) {
        continue;
      }
      // 每次读都新造对象：交出去的不是内部状态，读的一方改它改不动黑板。
      out.push(toEntry(stored.value, stored.seq));
    }
    return out;
  };

  return {
    team,

    async write(post: BlackboardPost): Promise<PostedEntry> {
      const record: BlackboardRecord = {
        type: BLACKBOARD_RECORD_TYPE,
        team,
        by: requireText(post.by, '作者'),
        topic: requireText(post.topic, '主题'),
        content: requireText(post.content, '内容'),
        at: now(),
      };
      const { to } = await store.append(streamId, [record]);
      return toEntry(record, to);
    },

    async read(query: BlackboardQuery = {}): Promise<readonly PostedEntry[]> {
      const filtered = (await readAll()).filter(
        (entry) =>
          (query.topic === undefined || entry.topic === query.topic) &&
          (query.by === undefined || entry.by === query.by) &&
          (query.sinceSeq === undefined || entry.seq > query.sinceSeq),
      );
      return query.limit === undefined ? filtered : filtered.slice(-Math.max(0, query.limit));
    },

    async topics(): Promise<readonly string[]> {
      return [...new Set((await readAll()).map((entry) => entry.topic))];
    },
  };
}
