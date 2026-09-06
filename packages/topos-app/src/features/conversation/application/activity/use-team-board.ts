import type { ConversationService } from '@/features/conversation/model/conversation-service.js';
import { useEffect, useRef, type MutableRefObject } from 'react';

import {
  emptyBoard,
  mergeBoard,
  type TeamBoardData,
} from '@/features/conversation/model/activity/team-board-data.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import { isDoneStatus } from '@/shared/lib/process-names.js';
import { reportTo } from '@/shared/lib/report-error.js';
type BoardAction =
  | { readonly type: 'hydrate'; readonly board: TeamBoardData }
  | { readonly type: 'error'; readonly message: string };

/**
 * 拉这条会话所属团队的黑板。**两条节奏，一份状态。**
 *
 * ## 读的是会话选的那个团队，不是工作区登记的第一个
 *
 * 此前取的是 `teams[0]`——工作区目录里排在最前面的那个。用户在输入框页脚选了乙队，
 * 屏幕上读的却是甲队那块板：两块板都真实存在、都不报错，界面上没有任何东西说得出
 * 自己读错了人。团队是**会话级**的（`topos-host` 的 `session-team.ts`），因此这里
 * 收的也必须是会话级的那个名字。
 *
 * ## 什么时候再读
 *
 * 三个触发点，缺一不可（逐条的理由见 {@link triggersOf}）：
 *
 *  1. `blackboard_write` 工具行定稿——模型自己往板上写了一条（多半是共同前提）。
 *  2. **成员落到终态**——成员的结论是**运行时**追加上去的
 *     （`composition/member.ts` 的 `postToBoard`，主题就是那条工作项的标识），
 *     那条路径上根本没有工具调用。只认第一个触发点的后果是：成员干完了，
 *     而板上一直是空的，且没有任何一处报错。
 *  3. `blackboard_read` 工具行定稿——**未读游标只在那一下推进**。前两个说的是
 *     "板上多了东西"，这一个说的是"没看的少了"，是另一种变化。
 *
 * 拉数是副作用，不能进 `reduceLive`。
 *
 * `seen` 按 `sessionId:row.id` 记：core 在缺 callId 时会落到 `topos-tool-${index}`，
 * 换会话后同一 id 仍是一次新的定稿，必须再读。
 *
 * 在途请求用**世代**作废：空间 / 会话 / 团队任一变过之后，旧读回来的都是别人的板。
 */
export function useTeamBoardRefresh(
  service: ConversationService | undefined,
  sessionId: string | null,
  transcript: TranscriptState,
  team: string | null,
  board: TeamBoardData,
  workspaceId: string,
  dispatch: (action: BoardAction) => void,
): void {
  const seen = useRef(new Set<string>());
  /** 已经发出去、还没回话的那些触发器。与 `seen` 分开：见增量那一支的注释。 */
  const inflight = useRef(new Set<string>());
  const boardRef = useRef(board);
  boardRef.current = board;
  const scopeRef = useRef('');
  const epochRef = useRef(0);
  /*
   * 作用域指纹。分隔符要求只有一条：**不可能出现在三个标识里**，否则
   * `a\u001Fb` 与 `ab` 会撞成同一条指纹，换了工作区却不作废世代。
   *
   * 从前这里是两个**字面 NUL**。语义上没错，代价却是整个文件被 **git 当成二进制**
   * （NUL 出现在前 8000 字节里就算）：`git diff` 只吐一句
   * `Binary files differ`，**本文件的任何改动在 PR 上都是不可评审的**。实测过一次：
   * 一轮 1276 字节的修改没有任何人读得到，评审只能把整份文件 `cat` 出来看。
   *
   * 换成单元分隔符 U+001F，上面那条语义要求原样满足。**写成转义而不是
   * 字面控制符**：两者运行时值一模一样，而字面的那个在编辑器与 diff 里一样是隐形的
   * ——那正是上一任写法栽进去的坑。
   */
  const scope = `${workspaceId}\u001F${sessionId ?? ''}\u001F${team ?? ''}`;
  if (scopeRef.current !== scope) {
    scopeRef.current = scope;
    epochRef.current += 1;
    /*
     * 换了作用域，上一块板上的东西一条都不算数了。**同一下把当下的定稿全记进
     * `seen`**：紧接着的整块重读已经覆盖了它们，不清这一笔的话增量那条效应会在
     * 同一次提交里再问一遍同样的东西。
     */
    seen.current = new Set(triggersOf(transcript.rows).map((row) => keyOf(sessionId, row)));
  }
  useEffect(() => {
    if (service === undefined || workspaceId === '') {
      return;
    }
    const epoch = epochRef.current;
    if (team === null) {
      /*
       * 不带团队就不该留着上一个团队那块板——留着它，屏幕上摆的是别人团里的结论。
       * 本来就空的时候不发这一下：那只是一次没人要求的重渲染。
       */
      if (boardRef.current.entries.length > 0 || boardRef.current.topics.length > 0) {
        dispatch({ type: 'hydrate', board: emptyBoard() });
      }
      return;
    }
    void service
      .readTeamBoard({ team, workspaceId })
      .then((incoming) => {
        if (epoch !== epochRef.current) {
          return;
        }
        // **替换而不是合并**：这是换了团队之后的第一手，合上去等于把两块板并成一块。
        dispatch({ type: 'hydrate', board: incoming });
      })
      .catch((error: unknown) => {
        if (epoch !== epochRef.current) {
          return;
        }
        /*
         * 读不到新团队那块板时**照样把旧的换掉**：留着它，屏幕上摆的是别人团里的
         * 结论。但这一次必须说出口——空板与"读失败了"在屏幕上同形，而这条路上
         * 用户下一步该干的事完全不同。
         */
        dispatch({ type: 'hydrate', board: emptyBoard() });
        reportTo(dispatch)(error);
      });
  }, [service, sessionId, team, workspaceId, dispatch]);
  useEffect(() => {
    if (service === undefined || workspaceId === '' || team === null) {
      return;
    }
    const keys = triggersOf(transcript.rows).map((row) => keyOf(sessionId, row));
    const fresh = keys.filter((key) => !seen.current.has(key) && !inflight.current.has(key));
    if (fresh.length === 0) {
      return;
    }
    /*
     * **在途的先记在另一本账上，读成功了才算消费掉。**
     *
     * 此前是"先记进 `seen`、再发请求"，而那次读失败时板一个字都不会变——那条触发器
     * 却已经消费掉了，此后除非作用域整个换过再也不会重拉。成员收场那一刻 sidecar
     * 抖一下，这位成员的结论在这条会话里就永远不出现：屏幕上是一张「已完成」但没有
     * 留言的卡，零报错。
     *
     * 在途这本账是另一件事：转录每来一条 delta 就换一个对象，这条效应因此每秒重跑
     * 几十次。只看 `seen` 的话，同一次读会在回话之前被连着发出去几十遍。
     */
    for (const key of fresh) {
      inflight.current.add(key);
    }
    const sinceSeq = boardRef.current.entries.reduce((max, entry) => Math.max(max, entry.seq), 0);
    const epoch = epochRef.current;
    void service
      .readTeamBoard({ team, workspaceId, sinceSeq })
      .then((incoming) => {
        release(inflight, fresh);
        if (epoch !== epochRef.current) {
          return;
        }
        for (const key of fresh) {
          seen.current.add(key);
        }
        dispatch({ type: 'hydrate', board: mergeBoard(boardRef.current, incoming) });
      })
      .catch((error: unknown) => {
        // 不记进 `seen`：下一次触发器（或下一帧转录）会把这一截重新拉一遍。
        release(inflight, fresh);
        if (epoch === epochRef.current) {
          reportTo(dispatch)(error);
        }
      });
  }, [service, sessionId, transcript, team, workspaceId, dispatch]);
}

/** 把这一批触发器从在途账上划掉。成功与失败都要划——不划就再也发不出下一次。 */
function release(inflight: MutableRefObject<Set<string>>, keys: readonly string[]): void {
  for (const key of keys) {
    inflight.current.delete(key);
  }
}

function keyOf(sessionId: string | null, row: GuiRow): string {
  return `${sessionId ?? ''}:${row.id}`;
}

/**
 * 板上那份账**可能变了**的那些行。共三类。
 *
 * 前两类是「板上可能**多了**东西」：
 *
 *  1. `blackboard_write` 工具行定稿——模型自己往板上写了一条；
 *  2. 成员落到终态——结论是运行时替他追加上去的，那条路径上没有工具调用。
 *     判的是终态而不是 `frozen`：投影把"收尾了没有"写在状态上，而 `frozen`
 *     还兼着别的用途（续传时只收到状态帧的那种行也会被冻上）。
 *
 * 第三类是 **`blackboard_read` 定稿**，它变的是另一件事：**板上少了多少没看的**。
 *
 * 未读游标只在 `blackboard_read` 那一下推进（`plugin-team` 的 `tools.ts`：推进的时机
 * 只能是真的把内容交到读者手上的那一刻）。只认前两类的后果是，团长读完黑板之后
 * `data-board-unread` 停在旧值，直到下一次有人写板或某个成员收场才跟上——
 * 而 D3 的整条论证是「只增不减的计数器答不了『现在该做什么』，换成游标它会**回落**」，
 * 少了这一类，那句话恰好在该回落的那一刻不成立。**多了 / 少了是两种变化，
 * 按前者选出来的触发点接不住后者。**
 */
function triggersOf(rows: readonly GuiRow[]): readonly GuiRow[] {
  return rows.filter(
    (row) =>
      (row.kind === 'tool' &&
        (row.name === 'blackboard_write' || row.name === 'blackboard_read') &&
        row.frozen === true) ||
      (row.kind === 'member' && isDoneStatus(row.status)),
  );
}
