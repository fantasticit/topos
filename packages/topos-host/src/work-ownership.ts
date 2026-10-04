/**
 * 组合根 · **写工作项之前的两道闸**：这一项现在还归不归它，以及一条起不来的项怎么收场。
 *
 * ## 为什么在宿主这一侧，而不是在 `plugin-work` 里
 *
 * 两道闸的判据都来自**别的包**：归属那道问的是 `@topos/plugin-team` 的编排权
 * （`authority.ts`），在飞那道问的是同一个包的会话级名册（`MemberRegistry`）。
 * 工作项那一层按设计不认识"团队"这个词（`WorkAssignee` 那一支是开放的信封），
 * 让它去问等于把一条横向依赖倒过来。而组合根本来就是**唯一**同时握着这两样的地方。
 *
 * ## 两道闸各自堵的洞
 *
 *  1. **改派期间旧成员的写回**（`topos-team-activity` 已知口子之一）。编排权那道闸只接在
 *     工具面（`runtime.ts` 的 `WorkOperationGate` → `plugin-work` 的 `tools.ts`），而
 *     旧成员收尾路径直连 `store.apply`，一个字都不过闸。团长把
 *     一条在飞的项改派给别人是一次**合法**的 `work_update`，且没有任何一处会 abort 旧成员
 *     ——它跑完照样把**终态**写在一条已经归别人的项上。这里让那条路过同一道闸。
 *
 *  2. **派发写成功、执行体起不来**（已知口子之二）。`plugin-work` 的 `dispatch.ts` 明写
 *     「不因派活失败而改写落盘结果」，理由是**那一层分不清**"没写进去"和"写进去了但没人
 *     跑"。那条裁决对的，但它把善后整个留给了调用方，而此前没有任何调用方接手：那一项
 *     就停在 `in_progress`，把别的项钉死。**钉死的是谁分两档**（`gates.ts` 的 D4）：
 *     没有实例身份的走 `busySibling`，钉的是**同一层**；成员项带 `ref`，走 `busyPeer`
 *     ——钉的是**那一位**，不看层、扫整份索引，范围是整个工作区。
 *     **孤儿回收兜不住它**——`orphanJobsOf` 判的是 `lifecycleId !== 当前进程`，而这条项
 *     恰恰是当前进程刚写下的，在本进程活着的整段时间里它永远不算孤儿。
 *
 * ## 安全边界**不用代次凭据**，用三样此刻就问得到的事实
 *
 * dsh 用 `attempt` 号定回滚边界（"派发失败要回滚，但期间团长改过派就不许动"）。
 * 本 change 裁决过不引入代次凭据，这里给的是等价的三问：
 *
 *  - **还在飞吗**（`MemberRegistry.inFlight()`）——有人正跑着它，一个字都不许动；
 *  - **还在进行中吗**——已经被收尾 / 重开 / 撤下，那是别人做过的决定，不许覆盖；
 *  - **执行者还是同一个吗**——改派过就不是本次派发的那一项了。
 *
 * 三问一起，覆盖了代次凭据在这条路上的全部用途。**说得出它挡不住什么**：同一条项在
 * 这个窗口里被改回同一个执行者、且新的那次还没登记进名册——而登记（`members.begin`）
 * 排在启动函数返回**之前**，所以这个窗口在本仓的装配下不存在。
 */
import {
  dispatchKeyOf,
  type WorkId,
  type WorkItem,
  type WorkStore,
  type WorkAssignee,
  type StalledWorkDispatch,
} from '@topos/plugin-work';
import { authorize, memberParamsOf, type TeamConfig } from '@topos/plugin-team';

/**
 * 这一项此刻**还归不归**这位成员。
 *
 * **判定不在本文件**——一律问 `authorize`（`authority.ts` 形态第 1 条：纯判定、唯一判定）。
 * 在这里手写一份「assignee 是不是我」的话，同一条规则就有了两份实现，而漂移的那一刻，
 * 一次越权在工具面被拒、在收尾面放行，没有任何东西会变红。顺带白拿一条：作业项的归属
 * 由父项推导，手写那份必漏。
 *
 * **「树上没有这一项」当作"还是它的"，不当作"被改派了"**：这两件事在 `authorize` 那里
 * 是同一个答案（工具面上"判不出归属就不放行"是对的——那条路可以让模型改道重试），
 * 但在收尾这条路上后果相反。一条根本不在这棵树上的项，该报的是"这份结局没有地方可写"
 * （`createWorkSettler` 自己有那条出口，带诊断码），而不是一句"它已经改派给别人了"
 * ——后者会把一次装配事故说成一次正常的改派，用户据它去找一个不存在的新负责人。
 */
export function stillOwnedByMember(
  team: TeamConfig,
  member: string,
  workId: WorkId,
  items: readonly WorkItem[],
): boolean {
  if (!items.some((item) => item.id === workId)) {
    return true;
  }
  return authorize(
    { team: team.name, role: 'member', member },
    { kind: 'update', id: workId },
    { team, items },
  ).ok;
}

/** 一次收尾写回**该不该发出去**。 */
export type SettleGuardVerdict =
  /** 归属对得上，或压根判不出（没团队 / 不是成员项）——照旧写。 */
  | { readonly kind: 'allow' }
  /** 这一项已经不归它了。**不写**，并把这件事说出口。 */
  | { readonly kind: 'reassigned'; readonly member: string };

export interface SettleGuardInput {
  readonly store: WorkStore;
  /** 这一轮的团队配置。**没有就判不出归属**，那时一律放行（单人会话的形态）。 */
  readonly team: TeamConfig | undefined;
  /** 派出去那一刻的那一份工作项。成员名从它的执行者信封上取。 */
  readonly dispatched: WorkItem;
}

/**
 * 收尾写回之前问一次。
 *
 * **读盘炸了按放行处理**：`createWorkSettler` 自己会再读一次，读不到时它已经有一条
 * 明确的拒绝出口（`onRejected`）。在这里把一次读盘失败翻成"不写"，会让同一种故障
 * 走两条出口，其中一条还没有诊断信息。
 */
export async function settleGuard(input: SettleGuardInput): Promise<SettleGuardVerdict> {
  const member = memberParamsOf(input.dispatched.assignee);
  if (input.team === undefined || member === undefined) {
    return { kind: 'allow' };
  }
  let items: readonly WorkItem[];
  try {
    items = await input.store.load();
  } catch {
    return { kind: 'allow' };
  }
  return stillOwnedByMember(input.team, member, input.dispatched.id, items)
    ? { kind: 'allow' }
    : { kind: 'reassigned', member };
}

/** 一条起不来的项，这次善后的结局。三支对应三种真实处境，**不合并**。 */
export type StalledRollback =
  /** 已经记成失败并让开了同层名额。 */
  | { readonly kind: 'rolled-back' }
  /** 这一项在这期间被动过，或此刻真有人在跑它——一个字都没改。 */
  | { readonly kind: 'kept'; readonly why: 'changed' | 'running' }
  /** 想改，但没改成。那一项仍然停在进行中。 */
  | { readonly kind: 'failed'; readonly message: string };

const ASSIGNEE_LABELS: Readonly<Record<string, string>> = {
  job: '后台作业',
  'topos.subagent': '子代理',
  'topos.team.member': '团队成员',
  subagent: '子代理',
  member: '团队成员',
  user: '待处理',
};

export function rollbackNote(rollback: StalledRollback): string {
  if (rollback.kind === 'rolled-back') {
    return '该项已记为失败并让出「进行中」的名额，请在「任务列表」中确认后重新指派或重试。';
  }
  if (rollback.kind === 'failed') {
    return `该项仍停留在「进行中」（${rollback.message}），请在「任务列表」中手动关闭该项。`;
  }
  return rollback.why === 'running'
    ? '该项此刻另有正在执行的负责人，状态保持不变；请在「任务列表」中确认它的进度。'
    : '该项在此期间已被改动，状态保持不变；请在「任务列表」中确认它的当前状态。';
}

export function stalledMessage(stalled: StalledWorkDispatch, rollback: StalledRollback): string {
  const who = ASSIGNEE_LABELS[stalled.assignee] ?? stalled.assignee;
  const said =
    stalled.kind === 'unregistered'
      ? `工作项 ${stalled.workId} 需要由${who}执行，但当前版本未提供这种执行方式。`
      : `工作项 ${stalled.workId} 的${who}未能启动：${stalled.message}。`;
  return `${said}${rollbackNote(rollback)}`;
}

export interface StalledRollbackInput {
  readonly store: WorkStore;
  /** 派出去那一刻的那一份。安全边界比对的就是它，不是一个代次号（见文件头）。 */
  readonly dispatched: WorkItem;
  /** 此刻还在飞的那些工作项标识。 */
  readonly inFlight: () => readonly WorkId[];
  /** 写进 `terminalReason` 的那句话。**给的是成因**，不是一句"失败了"。 */
  readonly reason: string;
}

/** 两支执行者是不是同一个：派发键 + 成员名。改派过就不是本次派发的那一项了。 */
function sameAssignee(left: WorkAssignee, right: WorkAssignee): boolean {
  return (
    dispatchKeyOf(left) === dispatchKeyOf(right) && memberParamsOf(left) === memberParamsOf(right)
  );
}

/**
 * 一条**进了进行中却没人跑**的项，把它记成失败。
 *
 * ## 为什么是 `failed`，不是退回 `pending`
 *
 * 两条理由，第二条更硬：
 *
 *  1. **`reclaim.ts` 的先例逐字适用**——「持有它的进程没了，这条半截记录算什么」那一问
 *     的答案是 `failed` 而不是 `cancelled`，理由是"没有人做过停掉它这个选择"。这里同形：
 *     没人决定放弃它，它只是从来没跑起来过。
 *  2. **退回 `pending` 会变成一个转不停的圈**。自动派发（`auto-dispatch.ts`）每次有成员
 *     收场就重挑一遍就绪项，而起不来的成因（专家名对不上、装配没就绪、名单外的人）
 *     基本都是稳定的——退回去就是"再挑中、再起不来、再退回去"，用户收到的是同一句话
 *     刷屏。记成失败则是终态：同层名额当场让开，团长看得见、`work_reopen` 改得动。
 *
 * **不许在这里 `await` 进外层那次 `apply`**：本函数由 `onStalled` 触发，而那一下发生在
 * `dispatchingWorkStore.apply` **内部**；存储的写入是排队串行的（`store.ts` 的 `queue`），
 * 在外层还没交差时同步等一次嵌套写入就是自己等自己。调用方按 `void` 起它，让这次写入
 * 排到外层那次后面。
 */
export async function rollbackStalled(input: StalledRollbackInput): Promise<StalledRollback> {
  const workId = input.dispatched.id;
  if (input.inFlight().includes(workId)) {
    return { kind: 'kept', why: 'running' };
  }
  try {
    const current = (await input.store.load()).find((item) => item.id === workId);
    if (
      current === undefined ||
      current.status !== 'in_progress' ||
      !sameAssignee(current.assignee, input.dispatched.assignee)
    ) {
      return { kind: 'kept', why: 'changed' };
    }
    const result = await input.store.apply([
      { kind: 'update', id: workId, status: 'failed', terminalReason: input.reason },
    ]);
    return result.ok ? { kind: 'rolled-back' } : { kind: 'failed', message: result.message };
  } catch (error) {
    return { kind: 'failed', message: error instanceof Error ? error.message : String(error) };
  }
}
