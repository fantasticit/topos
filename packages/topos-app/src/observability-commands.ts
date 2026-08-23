/**
 * 可观测性三件套的**客户端那一侧**（`topos-observability` §8 的消费者）。
 *
 * 与 `host-commands.ts` 同一条形状：拿 `HostBridge` 发一次 RPC，把回来的东西解成
 * 界面认得的形状。**判定与折叠都不在这里**——它们是 `@topos/core/observability` 与
 * `@topos/doctor` 的纯函数，这一层只负责问和解析。
 *
 * ## 日界由这一层给
 *
 * `stats.overview` 的 `timeZoneOffsetMinutes` 是**客户端传的**，宿主不读本机时区：
 * 折叠是纯函数，读一次机器状态就等于同一份日志在两台机器上给出不同的连续天数
 * （core 的 `FoldStatsOptions` 那段注释）。而"用户所在的时区"这件事只有浏览器
 * 答得上来。
 */
import type { DoctorFacts } from '@topos/doctor';
import type { RunDetail, SessionReplay, SessionStats } from '@topos/core/observability';

import type { HostBridge } from './host-bridge.js';

export interface StatsOverview {
  /** 扫过几个工作区。 */
  readonly workspaces: number;
  /**
   * **用户开的对话数**，不含子代理与成员那些派生会话。
   *
   * 与 `stats.sessions` **是两个数字，别合并**：前者答的是"我聊过多少次"，后者是
   * 日志的份数（派出去的一样烧了 token）。合成一个的下场是二选一都错。
   */
  readonly conversations: number;
  /**
   * 这次扫描**有几份日志没读出来**。
   *
   * 读不出来的会话在遍历时被静默跳过，于是「对话次数 16」而「会话总数 9」，token、
   * 热力图、连续天数全部偏小——**而资料页正好有一句"这两个数字本来就该不等"的说明**，
   * 真正的数据缺失被一句合理的解释盖住了。界面据它把那些数字标成下界。
   *
   * **缺席 = 宿主没报**（老宿主），那时说不出"全读到了"；`0` 才是"一份都没漏"。
   * 把前者当成后者，正是 design D8 里"缺失伪装成数值"的那一类。
   */
  readonly unreadable?: number;
  readonly stats: SessionStats;
}

/**
 * 自检的事实，**外加按平台分叉的那段沙箱说明**。
 *
 * `sandboxRemedy` 不在 `DoctorFacts` 里，因为它是**部署知识**：Windows 要一个受限
 * 令牌启动器、macOS 是 seatbelt、Linux 是 bwrap/Landlock。app 跑在 webview 里，
 * **拿不到平台**，所以这句话只能由宿主带过来（`topos-host/src/doctor-check.ts`）。
 * 归因那一侧只立了 `needsPlatformSandboxRemedy` 这个标志，接不上就等于用户读到
 * "沙箱没起来"却不知道这台机器上该装什么。
 */
export interface DoctorReport {
  readonly facts: DoctorFacts;
  /** 宿主没带这段话时是空串——**不在界面里编一句**，那会把另一个平台的话说给这台机器。 */
  readonly sandboxRemedy: string;
}

/** 浏览器当下的时区偏移（分钟，**东为正**）。`getTimezoneOffset` 的符号是反的。 */
export function timeZoneOffsetMinutes(now: Date = new Date()): number {
  return -now.getTimezoneOffset();
}

export async function readStatsOverview(
  bridge: HostBridge,
  offsetMinutes: number = timeZoneOffsetMinutes(),
): Promise<StatsOverview> {
  return asStatsOverview(
    await bridge.call('stats.overview', { timeZoneOffsetMinutes: offsetMinutes }),
  );
}

export async function readDoctorReport(bridge: HostBridge): Promise<DoctorReport> {
  return asDoctorReport(await bridge.call('doctor.check'));
}

export async function readRunDetail(
  bridge: HostBridge,
  query: { readonly sessionId: string; readonly runId: string; readonly workspaceId?: string },
): Promise<RunDetail> {
  return asRunDetail(
    await bridge.call('run.inspect', {
      sessionId: query.sessionId,
      runId: query.runId,
      ...(query.workspaceId === undefined || query.workspaceId === ''
        ? {}
        : { workspaceId: query.workspaceId }),
    }),
  );
}

/**
 * 一条会话摊成它的每一次运行。
 *
 * 与 `readRunDetail` 同一条形状与同一条理由：**带上工作区**——宿主那边确实记着一个
 * "当前工作区"，但靠它推断等于把顺序当成状态，用户快速切两下，这一问可能落在另一个
 * 空间上，而回来的是一句"没有这条会话"。
 */
export async function readSessionReplay(
  bridge: HostBridge,
  query: { readonly sessionId: string; readonly workspaceId?: string },
): Promise<SessionReplay> {
  return asSessionReplay(
    await bridge.call('session.replay', {
      sessionId: query.sessionId,
      ...(query.workspaceId === undefined || query.workspaceId === ''
        ? {}
        : { workspaceId: query.workspaceId }),
    }),
  );
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/**
 * 解析统计总览。
 *
 * **形状不对就抛**，不给一份看着正常的空壳：一个全零的个人资料页与"这台机器上
 * 真的什么都没发生过"在屏幕上一模一样，而两者的下一步完全不同。
 */
/**
 * **形状不认得**时那一句，四个解析点共用一份。
 *
 * 三段齐（`rules/user-facing-copy.md`）：这一页呈现不出来、多半是版本不一致、
 * 下一步是重启或更新。写四遍必然漂移，而漂移的现象只是"同一类失败有四种说法"。
 */
function malformedReply(what: string): Error {
  return new Error(
    `后台服务返回的${what}格式无法识别，本页无法呈现。` +
      '这通常是应用与后台服务版本不一致所致：请重启应用；若仍未恢复，请更新到最新版本。',
  );
}

export function asStatsOverview(value: unknown): StatsOverview {
  const body = recordOf(value);
  const stats = body.stats;
  if (typeof body.conversations !== 'number' || typeof stats !== 'object' || stats === null) {
    throw malformedReply('统计总览');
  }
  const unreadable = unreadableCountOf(body.unreadable);
  return {
    workspaces: typeof body.workspaces === 'number' ? body.workspaces : 0,
    conversations: body.conversations,
    ...(unreadable === undefined ? {} : { unreadable }),
    stats: stats as SessionStats,
  };
}

/**
 * 「有几份读不出来」。**计数与标识列表两种形状都收**——界面要的是"几份"，而宿主
 * 报哪一种是它那一侧的事（列表还能答"是哪几份"，那是后话）。
 *
 * **认不出的形状按"没报"处理，不折成 0**：0 是在断言"全读到了"，而这一层此时
 * 什么都不知道（design D8）。
 */
function unreadableCountOf(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  return Array.isArray(value) ? value.length : undefined;
}

export function asDoctorReport(value: unknown): DoctorReport {
  const body = recordOf(value);
  if (
    typeof body.endpoint !== 'object' ||
    typeof body.sandbox !== 'object' ||
    typeof body.skills !== 'object'
  ) {
    throw malformedReply('环境自检结果');
  }
  const remedy = body.sandboxRemedy;
  return {
    facts: body as unknown as DoctorFacts,
    // 老宿主不带这段话。**空串而不是编一句**——见 `DoctorReport` 的注释。
    sandboxRemedy: typeof remedy === 'string' ? remedy : '',
  };
}

/**
 * 解析一份回放。
 *
 * **`replay` 那一层要剥掉**：宿主回的是 `{ sessionId, workspaceId, replay }`，
 * 而界面要的是里面那份折叠结果。**形状不对就抛**，不给一份 `runs: []` 的空壳——
 * 「这条会话一次运行都没有」与「宿主回了个认不出的东西」在屏幕上一模一样，
 * 而两者的下一步完全不同。
 */
export function asSessionReplay(value: unknown): SessionReplay {
  const body = recordOf(value);
  const replay = recordOf('replay' in body ? body.replay : body);
  if (typeof replay.events !== 'number' || !Array.isArray(replay.runs)) {
    throw malformedReply('会话回放');
  }
  return replay as unknown as SessionReplay;
}

export function asRunDetail(value: unknown): RunDetail {
  const body = recordOf(value);
  if (typeof body.runId !== 'string' || !Array.isArray(body.toolCalls)) {
    throw malformedReply('运行明细');
  }
  return body as unknown as RunDetail;
}
