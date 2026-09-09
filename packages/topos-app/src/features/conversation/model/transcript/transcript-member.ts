/**
 * 团队成员三类事件 → 转录里的成员行。**从 `transcript-model.ts` 分出来**：
 * 那份文件到了有效行上限，而成员自成一块（起、状态、报告三种帧）。
 *
 * ## 为什么不复用 `applySubagent`
 *
 * 两者的帧形状确实像（起 / 状态 / 报告各一），但它们**不是同一种东西**：子代理是
 * 一次性的上下文防火墙，成员是团里的长期身份、受编排权约束、结论走黑板。合成一种行
 * 之后，看板与转录就再也分不出"这是子代理还是成员"——而分不出正是这次要修的毛病。
 *
 * ## 归一键是「成员 + 工作项」，不是某个执行体标识
 *
 * 协议刻意不发第三个标识（见 `@topos/core/protocol` 的 `member.ts`）：成员是配置里
 * 一个具名条目，它跑起来的唯一理由是某一项工作被指派给了它，于是这两个字段本身就是
 * 这次执行的键。同一个成员在两项工作上各跑一次是**两行**，不是互相覆盖。
 *
 * ## 工作项标识只进行标识，不进任何给人看的字段
 *
 * 它是写给模型看的不透明串。此前同款毛病实测过两次（「任务列表 cmsk-research →
 * in_progress」「等待专家 1391874d-6d2c-…」）：一行里没有一个字是给用户的。
 */
import { upsertNamed } from '@/features/conversation/model/transcript/transcript-rows.js';
import {
  type GuiRow,
  type TranscriptState,
} from '@/features/conversation/model/transcript/transcript-types.js';
import type { MemberExecutionRuntime } from '@topos/core/protocol';

const ROW_PREFIX = 'member::';

/** 行标识。**不上屏**——它带着不透明的工作项标识。 */
function rowIdOf(member: string, workItemId: string): string {
  return `${ROW_PREFIX}${member}::${workItemId}`;
}

/**
 * 从行标识里取回工作项标识。**格式住在这一个文件里**：黑板上那条结论的主题就是
 * 工作项标识（`composition/member.ts` 的 `postToBoard`），界面要把留言归到写它的
 * 那位成员名下，就得认得出这个键。在别处再拆一次字符串，两处迟早对不上。
 *
 * 认不出的形状回 `undefined`，**不回半截**：拿一个拆错的键去匹配，屏幕上会把
 * 一位成员的结论挂到另一位名下，而两边都不报错。
 */
export function workItemIdOfRow(rowId: string): string | undefined {
  if (!rowId.startsWith(ROW_PREFIX)) {
    return undefined;
  }
  const parts = rowId.slice(ROW_PREFIX.length).split('::');
  return parts.length === 2 ? parts[1] : undefined;
}

function stringOf(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

export function applyMember(
  state: TranscriptState,
  seq: number,
  seen: ReadonlySet<string>,
  event: Record<string, unknown>,
  runId?: string,
): TranscriptState {
  const member = stringOf(event.member) ?? '';
  const workItemId = stringOf(event.workItemId) ?? '';
  const id = rowIdOf(member, workItemId);
  const existing = state.rows.find((row) => row.id === id);
  const next = mergedFields(existing, event);
  return {
    rows: upsertNamed(
      state.rows,
      {
        id,
        kind: 'member',
        seq,
        // 收尾之后才定稿：还在跑的那张卡得继续转着。
        frozen: next.status !== undefined && next.status !== 'running',
        preview: next.preview,
        ...(next.workTitle === undefined ? {} : { workTitle: next.workTitle }),
        // 成员名与专家**两个都留**：成员名说的是"团里的哪个位置"，专家说的是
        // "这个位置上用的是谁的本事"。只留专家，两个同专家的成员会画成同一行。
        name: member,
        ...(next.expert === undefined ? {} : { expert: next.expert }),
        ...(next.execution === undefined ? {} : { execution: next.execution }),
        ...(next.status === undefined ? {} : { status: next.status }),
        // 没有原因就**不写这个键**：写一个 `undefined` 与写一个空串在下游是同一种形态。
        ...(next.reason === undefined ? {} : { reason: next.reason }),
        ...(next.locator === undefined ? {} : { locator: next.locator }),
      },
      runId,
    ),
    lastSeq: seq,
    seen,
  };
}

interface MemberFields {
  readonly preview: string;
  /** 领的是什么活。**起手那一帧记下，后续任何一帧都不覆盖**（见 `GuiRow.workTitle`）。 */
  readonly workTitle?: string | undefined;
  readonly expert?: string | undefined;
  readonly execution?: MemberExecutionRuntime | undefined;
  readonly status?: string | undefined;
  readonly locator?: string | undefined;
  readonly reason?: string | undefined;
}

/**
 * 三种帧各自只覆盖它说得出的字段，其余留住旧值。
 *
 * **续传的消费者可能先看到状态、后看到开始**（协议里三帧都带定位信息正是为了这件事），
 * 因此这里一律"新的有就用新的，没有就留旧的"——反过来写会让一帧状态把专家名抹掉。
 */
function mergedFields(existing: GuiRow | undefined, event: Record<string, unknown>): MemberFields {
  const base: MemberFields = {
    preview: existing?.preview ?? '',
    workTitle: existing?.workTitle,
    expert: existing?.expert,
    execution: existing?.execution,
    status: existing?.status,
    locator: existing?.locator,
    reason: existing?.reason,
  };
  if (event.type === 'member.started') {
    /*
     * **开始帧描述的是更早的那一刻，不许把已经收场的那位打回运行中。**
     *
     * 这一支此前无条件写 `'running'`、无条件用任务盖掉 `preview`——与上面那条规矩
     * 正好相反。续传时消费者真的会先看到报告、后看到开始（协议让三帧都带定位信息
     * 就是为了这件事），那时它把终态抹成运行中：卡片永远转圈、`frozen` 变回 `false`，
     * 而黑板的触发器判的正是终态（`use-team-board.ts` 的 `isDoneStatus`），于是那位
     * 成员的结论一辈子不上屏，全链路零报错。
     *
     * 所以状态**只在还没有状态时**才补 `'running'`（正常帧序下就是这一档：协议里
     * 状态是必填的，起手那一帧本来就不带状态）；任务同理，收场之后 `preview` 已经是
     * 结论，那才是用户此刻要看的东西。
     */
    const settled = base.status !== undefined && base.status !== 'running';
    return {
      ...base,
      preview: settled ? base.preview : (stringOf(event.task) ?? base.preview),
      /*
       * **标题另存一份，且不受 `settled` 那道闸管**（见 `GuiRow.workTitle`）。
       * 上一行的 `preview` 收场之后要让位给结论，而回查标题的人此刻仍然需要
       * "它领的是什么活"。续传先报告后起手那个次序里，这一帧是标题唯一的来源，
       * 跟着 `settled` 一起跳过就等于永远拿不到它。
       */
      workTitle: stringOf(event.task) ?? base.workTitle,
      expert: stringOf(event.expert) ?? base.expert,
      execution: executionOf(event.execution) ?? base.execution,
      status: base.status ?? 'running',
    };
  }
  if (event.type === 'member.progress') {
    return withProgress(base, stringOf(event.note));
  }
  if (event.type === 'member.status') {
    /*
     * **收场原因只在这一帧上**（报告帧按协议根本没有这个字段），而它是一张写着「失败」
     * 的名册卡上唯一说得出"为什么"的东西。此前这里一个字都没读——原因就在事件里躺着，
     * 屏幕上却一片空白，且没有任何一处会报错（子代理那一路是同一个洞，同一次修）。
     *
     * 取值用 `stringOf` 而不是判真值：**空串与缺席是两件事**（见 `GuiRow.reason`）。
     * 落回旧值也不能少——续传会重发状态帧，而 `reason` 是可选的：这一帧没写不等于
     * 原因没了，抹掉的话那句话会在一次重连之后凭空消失。
     */
    return {
      ...base,
      status: stringOf(event.status) ?? base.status,
      reason: stringOf(event.reason) ?? base.reason,
    };
  }
  /*
   * 报告把任务换成结论：那一刻用户要看的是"它得出了什么"，不是"它领了什么活"。
   *
   * **但空结论不是结论，不许拿它盖掉任务正文。** `summary` 在协议里是必填的，跑砸与
   * 被叫停时它就是空串（插件那一侧跑一次真的失败录下来的三帧：
   * `{ status: 'failed', summary: '' }`）。原来这里只判"是不是字符串"，于是 `started`
   * 帧带来的任务当场被抹平——那张卡就此整个空掉，而任务正文是那一刻唯一还说得出
   * "它在干什么"的东西。
   */
  const summary = stringOf(event.summary);
  return {
    ...base,
    preview: summary === undefined || summary === '' ? base.preview : summary,
    status: stringOf(event.status) ?? base.status,
    locator: stringOf(event.locator) ?? base.locator,
  };
}

/**
 * 一句进度落到行上。**只在还没收场时写，且只写正文。**
 *
 * 落在 `preview` 上而不是新开一栏：那一栏的契约本来就是"交给它的任务；收尾之后是它的
 * 结论摘要"（`TeamMemberRow.task`），而卡片正文早已按 `live={status === 'running'}`
 * 渲染——那个元素就是为"它正一个字一个字往外吐"造的。任务正文另有一份在 `workTitle`
 * 上，不会丢。
 *
 * **收场之后一个字都不许写**：协议让每一帧都带定位信息，正是因为断线续传时消费者真的
 * 会乱序收到（同一条注释在 `member.started` 那一支上）。一句迟到的进度盖掉结论，
 * 那张卡上唯一有信息量的东西就没了，而全链路零报错。
 *
 * **也不碰 `status`**：它答的是"此刻在做什么"，不是"收没收场"。顺手写成 `running`
 * 的话，一条迟到的进度会把一位已经失败的成员打回运行中——而黑板那一侧的触发器
 * 判的正是终态。
 */
function withProgress(base: MemberFields, note: string | undefined): MemberFields {
  const settled = base.status !== undefined && base.status !== 'running';
  return settled || note === undefined || note === '' ? base : { ...base, preview: note };
}

function executionOf(value: unknown): MemberExecutionRuntime | undefined {
  if (typeof value !== 'object' || value === null) {
    return undefined;
  }
  const raw = value as Record<string, unknown>;
  if (raw.kind === 'topos' || raw.kind === 'a2a') {
    return { kind: raw.kind };
  }
  return raw.kind === 'local-cli' && typeof raw.provider === 'string'
    ? { kind: 'local-cli', provider: raw.provider }
    : undefined;
}
