/**
 * 控制面的可观测性方法：`stats.overview` 与 `run.inspect`
 * （`topos-observability` tasks §8.1 / §8.3）。
 *
 * **判定与折叠都不在这里**——它们是 core 的纯函数。这一层只做 core 刻意不做的那件事：
 * 读日志、遍历工作区，然后把结果按控制面的形状交出去。
 */
import { listSessionIds } from '@topos/core';
import { extensionReplayPayloadOf } from '@topos/core/extension';
import {
  emptyStats,
  foldSessionReplay,
  foldStats,
  inspectRun,
  mergeStats,
} from '@topos/core/observability';
import { capturePluginEventReplayEntrySnapshot } from '@topos/plugin-runtime';
import type {
  FoldStatsOptions,
  RunDetail,
  SessionReplay,
  SessionStats,
} from '@topos/core/observability';

import { assertDerivedSessionClaim, type DerivedSessionClaim } from './derived-sessions.js';
import { metricPanelsOf, type MetricPanel } from './stats-metrics.js';
import { failWorkspace, HostError } from './errors.js';
import type { ToposHost } from './host.js';
import {
  childLogsOf,
  isDerivedSessionId,
  listAllSessions,
  readSessionLog,
  readSessionRecords,
} from './session-logs.js';

/**
 * 一处没读出来的东西。**只有标识，没有文案**（`RUN_INSPECT_ISSUES` 立的规矩：
 * 报码不报文案，措辞留给消费者）。
 *
 * `sessionId` **缺席即整个工作区都打不开**——它底下有几个会话根本无从知道，
 * 因此它在清单里只占一条，而不是被摊成一个凭空猜出来的数目。
 */
export interface UnreadableLog {
  readonly workspaceId: string;
  readonly sessionId?: string;
}

export interface StatsOverview {
  /** 扫过几个工作区。 */
  readonly workspaces: number;
  /**
   * **用户开的对话数**，不含派生运行与成员那些派生会话。
   *
   * 与 `stats.sessions` 分开给，因为两个数字回答的是不同的问题：这一个是「我聊过
   * 多少次」，而 `stats` 折的是**全部**日志（派生的也折进去）——派出去的那些一样
   * 烧了 token、一样调了工具，漏掉它们的话个人资料页上的用量就是半份数据。
   *
   * 合成一个数字的下场是二选一都错：只折用户会话则 token 少一大截，只报总数则
   * 「对话次数」凭空多出一堆用户从来没开过的裸标识（`listSessions` 踩过同一个坑）。
   */
  readonly conversations: number;
  readonly stats: SessionStats;
  /** 插件登记的排行卡（G5），按目录顺序；次数从 `stats.metrics` 配上。 */
  readonly metrics: readonly MetricPanel[];
  /**
   * 这一趟没读出来的东西。**空数组才等于"这份统计是完整的"**；非空时上面那几个
   * 数字一律是**下界**，消费者必须说得出这件事。
   *
   * 「一个坏掉的会话不该让整份统计消失」这条政策是对的，但它必须配一条让用户知道
   * 少了什么的出路，否则缺失就是静默的：`conversations` 先按 `sessionId` 数、
   * **再**去读日志，读失败时那一份的 token / 轮次 / 日历一个都不进来。用户看见
   * 「对话次数 16 / 会话总数 9」，而资料页的说明文字正好会告诉他这两个数字本来
   * 就该不等（一个含派生一个不含）——真正的数据缺失被一句合理的解释盖住。
   *
   * **形状是数组而不是分组的对象**：消费者第一眼要的是"几份"（`length` 直接就是），
   * 而"是哪几份"跟在每一条里。分成 `{ workspaces, sessions }` 两组的话，
   * 光数一个总数就得让每个消费者自己把两截加起来。
   */
  readonly unreadable: readonly UnreadableLog[];
}

/**
 * 跨全部工作区的使用统计。
 *
 * **逐个会话折、再 `mergeStats` 合起来**，绝不把几个会话的事件拼成一个数组喂
 * `foldStats`：后者折的是**一个**会话（`sessions` 因此是 0 或 1），拼起来喂进去会让
 * 「最长单次时长」把好几次连成一段——而那个数字看着完全正常。
 *
 * 遍历沿用跨工作区资料检索的先例，不另建索引。归档过的会话**照折**：
 * 它一样发生过、一样烧了 token，从统计里抹掉等于让账目对不上。
 */
export async function statsOverview(
  host: ToposHost,
  options: FoldStatsOptions = {},
): Promise<StatsOverview> {
  const groups = await listAllSessions(host);
  let stats = emptyStats();
  let conversations = 0;
  const unreadable: UnreadableLog[] = [];
  for (const group of groups) {
    if (group.unreadable) {
      unreadable.push({ workspaceId: group.workspaceId });
    }
    for (const sessionId of group.sessionIds) {
      if (!isDerivedSessionId(sessionId)) {
        conversations += 1;
      }
      const records = await readSessionRecords(host, group.workspaceId, sessionId);
      if (records === undefined) {
        // **仍然算一次对话**：日志在盘上就说明它发生过。少的只是这一份的数字，
        // 而少了什么由 `unreadable` 如实说出去。
        unreadable.push({ workspaceId: group.workspaceId, sessionId });
        continue;
      }
      stats = mergeStats(stats, foldStats(records, options));
    }
  }
  return {
    workspaces: groups.length,
    conversations,
    stats,
    metrics: metricPanelsOf(host, stats),
    unreadable,
  };
}

/** 一次「去哪个工作区找哪条会话」。`workspaceId` 缺省即当前选中的那个。 */
export interface SessionScopeInput {
  readonly sessionId: string;
  readonly workspaceId?: string | undefined;
}

export interface RunInspectInput extends SessionScopeInput {
  readonly runId: string;
}

function workspaceIdOf(host: ToposHost, given: string | undefined): string {
  const workspaceId = given ?? host.selectedWorkspaceId;
  if (workspaceId === null || workspaceId === undefined) {
    failWorkspace();
  }
  return workspaceId;
}

/** 回放一条会话；读派生会话的执行记录时须声明它从哪来（见 `assertDerivedSessionClaim`）。 */
export interface SessionReplayInput extends SessionScopeInput, DerivedSessionClaim {}

export interface SessionReplayResult {
  readonly sessionId: string;
  readonly workspaceId: string;
  readonly replay: SessionReplay;
}

/**
 * 把一条会话摊成它的每一次运行（回放）。
 *
 * **读日志走会抛的那条路**（`readSessionLog`），理由与 `runInspect` 一字不差：
 * 用户点的就是这一条会话，吞掉错误只会把「日志坏了」说成「这个会话什么都没有」，
 * 而那两句话指向的下一步完全相反——前者该去看那份 JSONL，后者会让人以为自己记错了。
 * 「一个坏会话不该让整份统计消失」这条政策属于 `stats.overview`，这里没有别的会话
 * 会被连坐。
 *
 * **不读子会话**：回放给的是这次运行**自己烧的** token。「含派出去的」要先把子日志
 * 找出来读上来（`run.inspect` 做的正是这件事，design D4），而一份会话可能有几十次
 * 运行——为了一个汇总数字把整棵子会话树都读一遍，代价与这个页面不成比例。
 * 需要那个数字时从某一次运行点进 `run.inspect`。
 *
 * **回包带上 `sessionId` 与 `workspaceId`**：折叠只吃事件数组，答不出自己折的是谁；
 * 而客户端手里可能同时开着好几个回放，靠请求顺序去认是把顺序当成了状态。
 */
export async function sessionReplay(
  host: ToposHost,
  input: SessionReplayInput,
): Promise<SessionReplayResult> {
  assertDerivedSessionClaim(host, input);
  const workspaceId = workspaceIdOf(host, input.workspaceId);
  const records = await readSessionLog(host, workspaceId, input.sessionId);
  const eventReplayEntries = capturePluginEventReplayEntrySnapshot(host.pluginContributions);
  return {
    sessionId: input.sessionId,
    workspaceId,
    replay: foldSessionReplay(records, extensionReplayPayloadOf, eventReplayEntries),
  };
}

/**
 * 按 `runId` 回一次运行的明细。
 *
 * 子会话的日志**由这一层读好了传进去**（design D4）：`inspectRun` 不碰 IO，而不读
 * 子会话的话「含派出去的」那个数字是假的。归属过滤仍在 core——声明了 `localId`
 * 的必须在这一段里被报告过，否则同一个会话两次运行各派的派生运行会互相串。
 *
 * 日志里根本没有这个 `runId` 时报错而不是回一份全零：「没有这次运行」与「有但没
 * 记账」是两回事，抹平它们等于让界面把前者显示成一次零消耗的运行。
 *
 * **还有第三件事：日志读不出来**（有一行解析不了、权限不够、文件没了）。它走
 * `readSessionLog` 原样抛，绝不落进上面那句话里——那会把用户指向"台账记错了 /
 * 客户端有 bug"，而真正该看的是那份 JSONL。「一个坏会话不该让整份统计消失」这条
 * 理由在这条路上不适用：用户点的就是这一条会话，没有别的会话会被连坐。
 */
export async function runInspect(host: ToposHost, input: RunInspectInput): Promise<RunDetail> {
  const workspaceId = workspaceIdOf(host, input.workspaceId);
  const workspace = await host.workspaceOf(workspaceId);
  const records = await readSessionLog(host, workspaceId, input.sessionId);
  const candidates = await listSessionIds(workspace);
  const children = await childLogsOf(host, workspaceId, input.sessionId, candidates);
  const detail = inspectRun({ records, children }, input.runId);
  if (detail === undefined) {
    throw new HostError(
      'RUN_NOT_FOUND',
      `在会话 ${input.sessionId} 的日志中找不到标识为 ${input.runId} 的那次运行，因此无法展开它的明细。` +
        '该会话的日志可能已被清理，或这次运行的记录未能写入。' +
        '请在「设置 → 诊断」中改选另一次运行；同一条会话的其余运行不受影响。',
    );
  }
  return detail;
}

/**
 * 日界的时区偏移。**由客户端给，不在这一层读机器状态**——折叠是纯函数，
 * 宿主读一次本机时区就等于同一份日志在两台机器上给出不同的连续天数。
 */
export function foldOptionsOf(params: Record<string, unknown>): { timeZoneOffsetMinutes?: number } {
  const offset = params.timeZoneOffsetMinutes;
  return typeof offset === 'number' ? { timeZoneOffsetMinutes: offset } : {};
}
