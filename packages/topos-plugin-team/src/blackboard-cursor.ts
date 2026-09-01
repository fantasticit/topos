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
 *
 * ## 主题之内也要贯彻同一条，不然那句「不越权划已读」只对了一半
 *
 * `blackboard.read` 是**先过滤、后 `slice(-limit)`**。因此一次带 `by` 或 `limit` 的读
 * 交出去的可能只是那个主题上未读的**一个子集**，而按主题取 `Math.max` 会把没交付的
 * 那几条一并划成已读——它们从此再也不冒头，零报错。判据因此不只看"动了哪些主题"，
 * 还要看**这次交付说不说得出「这些主题上的未读到此为止」**（见 `coversUnread`）。
 *
 * ## 主题是模型自由填的字符串，不是标识符
 *
 * 于是这张以主题为键的表**不能带原型**：`toString` / `constructor` / `__proto__` 都是
 * 合法主题，而带原型的表会让它们从写下那一刻起永远算「已读」，两个方向刚好抵消成
 * 一次静默的永久不可见。造表走 {@link emptyCursor}，查表走 {@link cursorSeqOf}，
 * 两道各自独立成立（完整论证在那两处）。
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

/**
 * 一份**没有原型**的空游标。造游标只许走这里。
 *
 * ## 为什么不能是 `{}`
 *
 * `topic` 是**模型自由填的字符串**（`blackboard_write` 只拒空串），而 `{}` 带着
 * `Object.prototype`。于是一条主题叫 `toString` 或 `constructor` 的结论会走成这样：
 *
 *  - 查表拿到的是一个**函数**而不是 `undefined`，`?? 0` 因此不触发；
 *  - `seq > Function` 经 `NaN` 恒为 `false`——那条结论从写下那一刻起永远算「已读」；
 *  - 写回那侧刚好把痕迹抹平：`Math.max(fn, seq)` 得 `NaN` → 序列化成 `null` →
 *    下一次 {@link cursorOf} 校验时又被丢掉。**盘上看不出任何异常。**
 *
 * `__proto__` 更隐蔽：往带原型的对象上写这个键走的是原型的 setter，**赋值本身是空操作**，
 * 连一个坏水位都留不下。
 *
 * 这正是本文件反复点名的那一类失败——「那几条结论从此再也不冒头，且没有任何一处会报错」
 * ——只是从另一条路进来的。因此**每一处造游标的地方都必须走这里，包括那几个「读坏了
 * 退化成空」的早返回**：一份带原型的空游标与一份带原型的满游标一样中招。
 *
 * **只靠这一处还不够**，查表那一侧另有一道 {@link cursorSeqOf}：构造点是可以再长出来的
 * （今天就有四处，其中一处在 `@topos/app`），而查表只有一条路。两道各自独立成立。
 */
export function emptyCursor(): Record<string, number> {
  return Object.create(null) as Record<string, number>;
}

/**
 * 这位读者在这个主题上读到哪儿。**只认自有属性**，缺席即 0（一条都没读过）。
 *
 * 与 {@link emptyCursor} 是两道独立的防线：游标可能来自别处（`@topos/app` 的
 * `host-parse.ts` 把宿主回的 JSON 认成形状），而那些构造点不归本模块管。
 * `typeof` 那一层是给 `noUncheckedIndexedAccess` 的，同时也兜住"自有属性但不是数字"。
 */
export function cursorSeqOf(cursor: BlackboardCursor, topic: string): number {
  const seq = Object.hasOwn(cursor, topic) ? cursor[topic] : undefined;
  return typeof seq === 'number' ? seq : 0;
}

/** 推进游标只需要这两样：哪个主题、读到第几条。 */
export interface CursorMark {
  readonly topic: string;
  readonly seq: number;
}

/**
 * 这一次读取的**查询形状**。游标只关心一件事：交出去的那一批，**漏没漏掉**它准备
 * 划过去的那几个主题上的东西。
 *
 * 三栏各对应一种漏法（`blackboard.ts` 的 `read` 先按三栏过滤、再 `slice(-limit)`）：
 *
 *  - `by`：同一主题里**别人写的**那些根本没进结果；
 *  - `sinceSeq`：游标与它之间的那一截没进结果；
 *  - `limit`：过滤完之后从**前面**被截掉的那些没进结果。
 *
 * **没有 `topic` 这一栏**，因为按主题过滤不会漏：它只决定动哪几个主题，
 * 而"只动本次结果里出现过的主题"这条本来就成立。
 */
export interface CursorReadShape {
  readonly by?: string | undefined;
  readonly sinceSeq?: number | undefined;
  readonly limit?: number | undefined;
}

/** 游标文档的落盘形态。包一层是为了将来加字段时不必改文档的顶层形状。 */
interface CursorDoc {
  readonly topics: Record<string, number>;
}

/**
 * 游标目录名。与黑板同在 `<ws>/work/` 之下，两者一起删、一起搬。
 *
 * **不转出包外**：它是这一层的落盘细节，转出去只会多一个没有消费者的常量，
 * 而下一个人会以为"有人靠它拼路径"，从此不敢动。
 */
const BLACKBOARD_CURSOR_DIRNAME = 'blackboard-cursors';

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
  return entries.filter((entry) => entry.seq > cursorSeqOf(cursor, entry.topic)).length;
}

/**
 * 这次交付**说不说得出「这几个主题上的未读到此为止」**。说不出就一条都不推。
 *
 * ## 为什么宁可不推
 *
 * 两个方向的代价差着量级。不推的症状是**未读不回落**——多看一遍，用户自己看得见、
 * 也改得动。推过头的症状是那几条结论**从此再也不冒头**：团长在 `t1` 上有 seq 1/2/3
 * 三条未读，`blackboard_read({limit:1})` 只把 seq 3 交到他手上，而游标写成 `{t1:3}`
 * 之后未读变 0，前两条一辈子不再出现，且没有任何一处会报错。**它是一句假话，
 * 而假话正是这个游标存在的理由**（文件头「一份共用的游标会让团长的未读被成员清掉」
 * 同一条）。
 *
 * ## `limit` 那一档为什么取 `>=` 而不是 `>`
 *
 * `slice(-limit)` 之后手里只剩截断**后**的长度：「正好 N 条、一条没截」与
 * 「截掉了几条、剩 N 条」在这一层长得一模一样。分不出来就按坏的算。
 */
function coversUnread(query: CursorReadShape, delivered: number): boolean {
  if (query.by !== undefined || query.sinceSeq !== undefined) {
    return false;
  }
  return query.limit === undefined || delivered < query.limit;
}

/**
 * 把一次读取的结果并进游标。**只前进不后退**。
 *
 * 后退会发生在一次窄读之后（按主题、带 `limit`），那时本次结果里的最大 `seq` 可能
 * 比游标还小；照写的话，已经读过的东西会翻回未读，而用户看到的是"未读数自己涨了"。
 *
 * **它的前提是 `entries` 已经是这几个主题上的全部未读**——判这件事的是
 * {@link coversUnread}，调用点在 `openBlackboardCursors` 里。这一层不自己判，
 * 是因为它手里没有查询形状；把两件事揉进一个函数只会让"前提"变成一句注释。
 *
 * **底座取 {@link emptyCursor} 而不是 `{...cursor}`**：后者会把 `Object.prototype`
 * 接回来，于是一份干净的入参在这里重新长出原型，`__proto__` 那个主题的推进当场变成
 * 空操作。三个构造点少改一个，等于一个都没改。
 */
function advancedCursor(
  cursor: BlackboardCursor,
  entries: readonly CursorMark[],
): BlackboardCursor {
  const next: Record<string, number> = Object.assign(emptyCursor(), cursor);
  for (const entry of entries) {
    next[entry.topic] = Math.max(cursorSeqOf(next, entry.topic), entry.seq);
  }
  return next;
}

/**
 * 一段任意文本 → 一个各平台都合法的路径片段。
 *
 * **不是为了好看，是为了让 `..` 表达不出来**：团队名与成员名都来自用户与模型，
 * 而它们要拼进文档键。`encodeURIComponent` 不转义 `.!~*'()` 六个字符，其中 `.`
 * 会让 `..` 原样穿过去，`*` 在 Windows 上根本建不出文件。**六个一并转义**之后，
 * 产物只剩 `A-Za-z0-9-_%` 与十六进制——`%XX` 里不含点，因此这一步不会再造出新的点。
 *
 * **别指望 `DocStore` 兜底。** 这里拼出来的键是绝对路径（`root` 是绝对路径），而
 * `LocalDocStore` 对绝对键先做一次 `path.relative`——那一步**把 `..` 归一掉了**，
 * 段校验之后再也看不见它。因此没有这一层转义时，一个叫 `..` 的团队不会收到"键非法"，
 * 它的游标会**安静地落到上一级目录**，读回来还一切正常。守护它的用例因此钉的是落点，
 * 不是"存得住读得回"。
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
    return emptyCursor();
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return emptyCursor();
  }
  const topics = (parsed as CursorDoc | null)?.topics;
  if (typeof topics !== 'object' || topics === null) {
    return emptyCursor();
  }
  const out: Record<string, number> = emptyCursor();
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
   *
   * `query` **是必填的，不给缺省**：缺省值只有一个可能的取值（"这次读的是全部"），
   * 而那正是最危险的那句话——一个忘了传的调用点会安静地把没交付的东西划成已读。
   * 让每一个调用点都必须回答"这次读窄了没有"（判据见 {@link coversUnread}）。
   * 真的读了全部就传 `{}`。
   */
  advance(
    reader: string,
    entries: readonly CursorMark[],
    query: CursorReadShape,
  ): Promise<BlackboardCursor>;
}

export interface BlackboardCursorOptions {
  readonly docs: DocStore;
  /** 落点根目录。与黑板那条流取同一个（`<ws>/work`），两者一起搬。 */
  readonly root: string;
  readonly team: TeamName;
}

/**
 * 按**游标文档**串行的一把进程内锁。
 *
 * ## 为什么需要它
 *
 * 推进是一次读-改-写，而 `DocStore` 只保证**单次写**原子，没有比较并交换。同一轮里
 * 模型发两个 `blackboard_read`（比如 `{topic:'t1'}` 与 `{topic:'t2'}`）是**真的并行**
 * ——core 的 `planLanes` 对非 write 工具一律「一次调用一条车道」（`loop/pipeline.ts`
 * 的 `laneKeyOf` 返回 `solo:${index}`）。两次推进各读到同一份旧游标、各写各的，
 * 后写的整份盖掉前一份：一个主题的推进凭空消失，零报错。
 *
 * ## 键取文档键，不取 `BlackboardCursors` 实例
 *
 * 同一份游标可能由两个实例打开（工具面一个、宿主控制面一个），按实例上锁挡不住
 * 那一对。`auto-dispatch.ts` 的 `withStoreLock` 按实例是对的——它守的是那个存储对象
 * 自己的读改写；这里守的是**盘上那份文档**。
 *
 * ## 它挡不住的：跨进程
 *
 * 成员很可能不在团长那个进程里（`blackboard.ts` 文件头第 4 条），而两个进程各有各的
 * 这张表。今天没有暴露面——成员与团长的游标键本来就不同（`blackboardReaderOf`），
 * 同一把键上的并发只发生在同一进程内。真要跨进程安全得等 `DocStore` 有比较并交换，
 * 这条记在 design 的「已知口子」里。
 */
const chains = new Map<string, Promise<unknown>>();

function withCursorLock<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = chains.get(key) ?? Promise.resolve();
  // 失败也接着排下一个：一次写失败不该把这把键上后面所有次锁死。
  const next = previous.then(task, task);
  const settled = next.then(
    () => undefined,
    () => undefined,
  );
  chains.set(key, settled);
  void settled.then(() => {
    // 轮到队尾自己了就把这一格拿掉：键里含团队名与读者名，长跑进程里不清会只增不减。
    if (chains.get(key) === settled) {
      chains.delete(key);
    }
  });
  return next;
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

    async advance(
      reader: string,
      entries: readonly CursorMark[],
      query: CursorReadShape,
    ): Promise<BlackboardCursor> {
      const key = keyOf(reader);
      return withCursorLock(key, async () => {
        const current = cursorOf(await docs.read(key));
        if (!coversUnread(query, entries.length)) {
          // 窄读一个字都不推进，**也不落盘**：一次没有内容的写只是多一次事故面。
          return current;
        }
        const next = advancedCursor(current, entries);
        // 展开是**定义**属性不是赋值，因此一个叫 `__proto__` 的主题在这里仍是自有属性，
        // 序列化得出去、`JSON.parse` 也照样把它认成自有属性（`cursorOf` 收得回来）。
        const doc: CursorDoc = { topics: { ...next } };
        await docs.write(key, `${JSON.stringify(doc, null, 2)}\n`);
        return next;
      });
    },
  };
}
