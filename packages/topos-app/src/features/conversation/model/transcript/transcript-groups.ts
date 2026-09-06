/**
 * 转录里**先把行归好堆**的那一层：连着的任务并成一份清单、连着的成员并成一次派活、
 * 刷屏的同码提示并成一条、挂得上工具行的请求认出来。
 *
 * 从 `AppTranscript.tsx` 分出来是行数逼出来的（那份文件贴着 500 行的上限），但这条线
 * 本来就该在：这里全是**纯函数**——输入是行、输出还是行，一个 JSX 都不产生。分开之后
 * 它们各自测得动，也不必为了改一条合并规则去翻一整份组件。
 */
import { type GuiRow } from '@/features/conversation/model/transcript/transcript-types.js';

/**
 * 连着的任务行归到**同一张**任务列表卡。
 *
 * 它们本来就是一份清单的若干项，一项一张卡摆在转录里只是把清单拆碎。
 */
export function groupTasks(rows: readonly GuiRow[]): readonly (GuiRow | readonly GuiRow[])[] {
  return groupRuns(rows, 'task');
}

/**
 * 连着的成员行归到**同一张团队黑板卡**。
 *
 * 与任务列表同一条道理：一轮派出去的几个人是**一次派活**，一人一张卡摆在转录里
 * 只是把这队人拆碎——而"这队人现在到哪一步了"恰恰只有摆在一起才看得出来。
 * 黑板的留言接在名册下面，两半都是这一次派活的账。
 */
export function groupMembers(
  rows: readonly (GuiRow | readonly GuiRow[])[],
): readonly (GuiRow | readonly GuiRow[])[] {
  const out: (GuiRow | readonly GuiRow[])[] = [];
  for (const entry of rows) {
    const row = Array.isArray(entry) ? undefined : (entry as GuiRow);
    const last = out[out.length - 1];
    if (row?.kind !== 'member') {
      out.push(entry);
      continue;
    }
    if (Array.isArray(last) && (last as GuiRow[])[0]?.kind === 'member') {
      (last as GuiRow[]).push(row);
    } else {
      out.push([row]);
    }
  }
  return out;
}

/** 连着的同类行并成一段。两处分组（任务、成员）本来就是同一件事，别写两遍。 */
function groupRuns(rows: readonly GuiRow[], kind: string): readonly (GuiRow | readonly GuiRow[])[] {
  const out: (GuiRow | GuiRow[])[] = [];
  for (const row of rows) {
    const last = out[out.length - 1];
    if (row.kind !== kind) {
      out.push(row);
      continue;
    }
    if (Array.isArray(last)) {
      last.push(row);
    } else {
      out.push([row]);
    }
  }
  return out;
}

/**
 * 派出子代理的那个工具。**字面量在本文件只此一处**——它是下面那条折叠规则的全部
 * 前提，混在判断里会让"改的是哪一个工具"读不出来。
 */
const SUBAGENT_DISPATCH_TOOL = 'subagent_start';

/**
 * 派出成功之后**让位**的那些工具行。
 *
 * 一次派出此前在转录里占两块：一张「派出专家 · 调研员 · 调研竞品定价」的工具卡，
 * 紧跟一张子代理卡——专家名与任务正文逐字重复，而子代理卡收起来只剩两个字，夹在
 * 助手正文之间读起来像模型突然蹦出一个词。用户报的「子代理的内容串到主 agent
 * 对话里」说的就是这一幕（帧流那一侧没有串，`subagent-frame-firewall` 钉着）。
 *
 * ## 判据是时序，不是配对
 *
 * 工具调用**并发执行**（core 的 `loop/pipeline.ts` 按泳道并行），同一批派出的
 * `tool.started` 与 `subagent.started` 在帧流上会交错，"工具行的下一行就是它的
 * 子代理行"当场不成立；而协议里两者没有共同键（`subagent.started` 不带 `callId`，
 * 那是刻意的——子代理标识不透明）。
 *
 * 于是判据落在一条时序事实上：**`subagent.started` 由工具执行体在内部发出，必然
 * 早于这次调用的 `tool.finished`**。三种情形因此各有各的答案：
 *
 *  1. 收场且没失败 → 子代理行必然已经在了，工具行让位；
 *  2. 还在跑 → 子代理行可能还没到，留着它，屏幕上不许空窗；
 *  3. 失败 → 从来没有过子代理行（专家名拼错在工具那一步就返回错误），
 *     留着它，否则一次没派成的派出在屏幕上一点痕迹都没有。
 *
 * **挂过审批的那一行也留着**：那张卡是这份审批的落点（`nestedRequestIds`），
 * 让位之后审批要么无处可挂、要么从工具行下面跳出来独立成块——两种都比重复一块糟。
 *
 * ## 接手的那张卡必须说得比工具卡多，否则不让位
 *
 * 让位的全部理由是"同一件事画了两遍，而子代理卡说得更全"。历史会话里这句话**反过来
 * 成立**：`core/session/replay.ts` 现在把日志里那条 `subagent.report` 投影成子代理行，
 * 但那一行只带得出终态、专家名与报告正文——**任务说明与开始时刻只活在跑完就散的
 * `subagent.started` 上**，而它们恰恰还在工具卡上（`assistant.message` 的
 * `toolCalls[].input` 是落盘的）。让位的结果不是少画一遍，是把"派去干什么"整个抹掉。
 *
 * **协议次版本 24 只补上了"派的是谁"这一半，这道闸因此一个字不动。** 那次增补让
 * `subagent.report` 带上了 `expert`，历史那张卡从此说得出名字——但任务说明补不上：
 * 日志里根本没有第二处记着它（会话事件上没有这个字段），要拿就只能去解析工具入参，
 * 而那是让子代理行去替工具卡说话，等于把两块合并这件事换个方向做一遍。
 *
 * 于是判据仍是"有没有一行接得住工具卡的**全部**内容"：`workTitle` 只由
 * `subagent.started` 写下（`transcript-subagent.ts`），它在，就说明那一行是实时那条链
 * 上来的、专家名与任务都在它身上；它不在，工具卡就是屏幕上唯一说得出这次派去干什么的
 * 地方。
 *
 * **判据不是"这一帧是不是回放"**：转录行上没有这个标记，而真要加一个，它会立刻被
 * 用来做别的分支——而这里要问的从来不是帧的来路，是**这一行说不说得出那两样**。
 *
 * ## 这道闸按助手块算，不按整屏算
 *
 * `rows` 是**一个助手块的行**：`AppTranscript.tsx` 的 `assistantSurface` 拿到的是
 * `groupTurns` 按用户行切出来的那一块。这条前提是上面那句判断成立的全部依据——
 * "重开昨天那条会话、再发一条新消息、新一轮又派了个专家"这种混合场景里，历史块与
 * 实时块各算各的，历史那张工具卡因此不会被新块里那一行的 `workTitle` 带下水。
 *
 * **这条前提哪天没了（比如有人把它提到整屏去算），这道闸当场失效，且不会有任何用例
 * 报警**：那时历史块里恰好有一行带 `workTitle`，历史那张工具卡就跟着让位，而"派的是
 * 谁、派去干什么"随之从屏幕上消失——现有用例每一份都只造单块。
 */
export function dispatchToolIds(rows: readonly GuiRow[]): ReadonlySet<string> {
  if (!rows.some((row) => row.kind === 'subagent' && row.workTitle !== undefined)) {
    return new Set();
  }
  const claimed = new Set(rows.filter((row) => row.kind === 'request').map((row) => row.callId));
  return new Set(
    rows
      .filter((row) => row.kind === 'tool' && row.name === SUBAGENT_DISPATCH_TOOL)
      .filter((row) => row.frozen && row.status !== 'failed' && !claimed.has(row.callId))
      .map((row) => row.id),
  );
}

/** 一条提示给人看的正文。 */
function bodyOf(row: GuiRow): string {
  return row.text ?? row.preview ?? '';
}

/**
 * 这两条能不能并成一条。
 *
 * 同码是必要条件，但**不充分**：`error` 级的两条同码提示往往是两件不同的事
 * （同一个 code 配不同的正文），并掉之后只留最后一条，第一条的正文彻底消失，
 * 屏幕上没有任何痕迹说它发生过。
 *
 * 重试那种刷屏正相反：正文只差一个次数（第 1 次 / 第 2 次），逐条画出来两条就
 * 占满整屏。所以按级别分：`error` 要一字不差才合并，其余同码即合并。
 */
function mergeable(head: GuiRow, row: GuiRow): boolean {
  if (head.name !== row.name) {
    return false;
  }
  const grave = head.status === 'error' || row.status === 'error';
  return !grave || bodyOf(head) === bodyOf(row);
}

/**
 * 连着的**同码同正文**提示合并成一条，只留最后那一条 + 一个次数。
 *
 * 一次网络抖动会连发好几条 `MODEL_RETRY`（第 1 次、第 2 次、第 3 次……）。逐条画出来
 * 的话，两条就占满整屏，正文被挤没了——实测截图就是这个样子。重试的信息量是
 * "它在重试、试了几次"，不是"这里有三段几乎一样的话"。
 *
 * **只合并连着的**：中间隔了正文的两段属于两段对话，合起来会把时序抹平。
 * **留最后一条**：用户要知道它现在到哪一步了，不是它从哪一步开始的。
 */
export function mergeNotices(
  rows: readonly (GuiRow | readonly GuiRow[])[],
): readonly (GuiRow | readonly GuiRow[])[] {
  const out: (GuiRow | readonly GuiRow[])[] = [];
  let run: GuiRow[] = [];
  const flush = (): void => {
    if (run.length === 0) {
      return;
    }
    const last = run[run.length - 1] as GuiRow;
    out.push(run.length === 1 ? last : { ...last, repeats: run.length });
    run = [];
  };
  for (const entry of rows) {
    const row = Array.isArray(entry) ? undefined : (entry as GuiRow);
    if (row?.kind === 'notice' && row.name !== undefined) {
      const head = run[0] as GuiRow | undefined;
      if (head !== undefined && !mergeable(head, row)) {
        flush();
      }
      run.push(row);
      continue;
    }
    flush();
    out.push(entry);
  }
  flush();
  return out;
}

/**
 * 挂得上工具行的那些请求。
 *
 * **只有审批挂得上**：协议里 `InputRequest` 根本没有 `callId`（`protocol/requests.ts`），
 * 一次 `ask_user` 的提问按设计就是转录里独立的一行。
 *
 * 还要求那一行**真的在屏幕上**——`tool.started` 之后尚无输出的工具行会被
 * `surfaceRows` 滤掉，往一个不存在的宿主上挂，请求就整个消失了。
 */
export function nestedRequestIds(rows: readonly GuiRow[]): ReadonlySet<string> {
  const visibleCalls = new Set(
    rows
      .filter(
        (row): row is GuiRow & { callId: string } =>
          row.kind === 'tool' && row.callId !== undefined,
      )
      .map((row) => row.callId),
  );
  return new Set(
    rows
      .filter((row) => row.kind === 'request' && row.callId !== undefined)
      .filter((row) => visibleCalls.has(row.callId as string))
      .map((row) => row.id),
  );
}

/**
 * 这一行**只是来带耗时的**，本身没有话说。
 *
 * 顺利收场的 `run.finished` 就长这样：它被 `rowHasSurface` 留了下来（整段的墙钟只有
 * 它说得出），但正文是空的。放它进正文区会画出一条只有图标、没有字的提示行——那正是
 * 从前把它整个滤掉的原因。耗时由块尾那一格统一摆，这一行到此为止。
 */
export function isDurationOnly(row: GuiRow): boolean {
  return row.durationMs !== undefined && row.kind === 'notice' && bodyOf(row) === '';
}
