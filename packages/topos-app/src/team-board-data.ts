/**
 * 黑板的**数据形状**，与画它的组件分开。
 *
 * 分开不是为了整齐，是为了砍断一条真实的依赖边：`host-parse.ts` 只是把宿主回来的
 * JSON 认成界面的形状，它需要的只有 `emptyBoard` 与一个类型；而从 `TeamBoard.tsx`
 * 取它们，等于让「连宿主」这条路径顺带把整条组件链拖进来——
 * `TeamBoard → ProcessCard → MarkdownBody → Shiki + Mermaid`。
 *
 * 代价是实测的：`import('@/use-host.js')` 因此要花约 1.4 秒，而那正是客户端起来之后
 * 第一件要做的事。用例里它表现为偶发超时，产品里它表现为**开机先把 Mermaid 拉起来**
 * ——只为了把一个空对象造出来。
 */
import { emptyCursor, unreadCountOf } from '@topos/plugin-team/cursor';

export interface BoardEntry {
  readonly seq: number;
  readonly by: string;
  readonly topic: string;
  readonly content: string;
  readonly at: number;
}

export interface TeamBoardData {
  readonly topics: readonly string[];
  readonly entries: readonly BoardEntry[];
  /**
   * 团长在各主题上**读到哪儿**（`topos-team-orchestration` D3）。
   * 主题缺席 = 这个主题一条都没读过。
   *
   * 送上来的是游标而不是一个算好的未读数：界面手里已经有全部记录（含 `seq`），
   * 未读只是两者之间的一个减法。送算好的数会让同一件事有两处算法，而两处迟早不一致。
   *
   * **必填而不是可选**：缺席会被读成"一条都没读过"，也就是未读数取最大值——一句
   * 看不出是漏了字段还是真没读过的假话。让每一处构造点都必须回答它。
   */
  readonly cursor: Readonly<Record<string, number>>;
}

/**
 * **游标那一格走 `emptyCursor()`，不是 `{}`。**
 *
 * 主题是模型自由填的字符串，而 `{}` 带着 `Object.prototype`（完整论证在
 * `@topos/plugin-team/cursor` 的 `emptyCursor` 上）。
 *
 * **如实说：这一处今天变异杀不死。** 空板那份游标只被读、不被写，而查表那一层
 * （`cursorSeqOf` 的 `Object.hasOwn`）已经把带原型的空对象兜住了，把这里改回 `{}`
 * 没有一条用例会红。留着是因为「游标一律无原型」比「这处可以那处不可以」便宜——
 * 哪天有人拿它当底座往里写（`asCursor` 就是那个形态），差别立刻是真的。
 */
export function emptyBoard(): TeamBoardData {
  return { topics: [], entries: [], cursor: emptyCursor() };
}

/**
 * 还有几条没看。**判据是严格大于**：等于游标的那一条就是上次读到的最后一条。
 *
 * ## 这里转出的就是运行时那一份，不是"逐字同义的另一份"
 *
 * 从前这里另写了一份实现，注释写着「两份的一致性由宿主那条端到端用例守着」——
 * **那是假话**：`topos-host/test/team-board.test.ts` 那条拿的是 `@topos/plugin-team`
 * 的 `unreadCountOf` 去数控制面回的帧，与这里毫无关系；把这里的判据从 `>` 改成 `>=`，
 * 宿主用例照样全绿。
 *
 * 引得动的前提是那个包切出了一个窄入口：`@topos/plugin-team/cursor` 只含游标那一个
 * 模块，全部 import 都是纯类型，模块图闭包只有它自己。**裸包名引不得**——它连着
 * `runtime.ts` 的 `node:path` / `node:url`，webview 里的失败形态是白屏
 * （`test/package/dependency-audit.test.ts` 的说明符表里只有子路径）。
 *
 * 形状对得上：`BoardEntry` 有 `topic` 与 `seq`，正是那一份要的 `CursorMark`。
 *
 * `emptyCursor` 同理转出：造一份空游标是**有判据的**（不许带 `Object.prototype`），
 * 而判据的主人是那个模块。
 */
export { emptyCursor, unreadCountOf };

/**
 * 把新拉回来的一块板并进手里那一块。
 *
 * **记录合并、游标整份换新**，两者刻意不同：黑板只追加，记录因此按 `seq` 去重后合起来；
 * 而游标是**当前状态**——它可以退（换一个人接手、显式重置），逐主题取大的写法会把
 * 一次后退悄悄吞掉，屏幕上那一格从此再也涨不回来。新拉回来的那一份就是当前值，
 * 它已经是答案。
 *
 * 住在这里而不是取数那一侧（`host-commands.ts`）：这是一次**纯粹的形状合并**，
 * 不碰桥、不碰宿主，与 {@link unreadCountOf} 同一层。
 */
export function mergeBoard(current: TeamBoardData, incoming: TeamBoardData): TeamBoardData {
  const bySeq = new Map(current.entries.map((entry) => [entry.seq, entry]));
  for (const entry of incoming.entries) {
    bySeq.set(entry.seq, entry);
  }
  return {
    topics: [...new Set([...current.topics, ...incoming.topics])],
    entries: [...bySeq.values()].sort((left, right) => left.seq - right.seq),
    cursor: incoming.cursor,
  };
}
