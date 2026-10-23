import {
  type DoctorReport,
  type MetricPanel,
  type StatsOverview,
} from '@/features/diagnostics/model/observability-types.js';
import { timeZoneOffsetMinutes } from '@/shared/lib/time-zone-offset.js';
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
import type { RunDetail, SessionReplay, SessionStats } from '@topos/core/observability';
import type { DoctorFacts } from '@topos/doctor';

import type { HostBridge } from '../../../platform/host/host-bridge.js';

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
  query: {
    readonly sessionId: string;
    readonly workspaceId?: string;
    /**
     * 读派生会话的执行记录时**声明它从哪来**：父会话与发起它的插件。宿主逐项核对，
     * 对不上即拒绝（design §23.10）；读普通会话时不给。
     */
    readonly derivedFrom?: { readonly parentSessionId: string; readonly ownerPluginId: string };
  },
): Promise<SessionReplay> {
  return asSessionReplay(
    await bridge.call('session.replay', {
      sessionId: query.sessionId,
      ...(query.workspaceId === undefined || query.workspaceId === ''
        ? {}
        : { workspaceId: query.workspaceId }),
      ...(query.derivedFrom === undefined
        ? {}
        : {
            parentSessionId: query.derivedFrom.parentSessionId,
            ownerPluginId: query.derivedFrom.ownerPluginId,
          }),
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
 * 三段齐（`control/rules/user-facing-copy.md`）：这一页呈现不出来、多半是版本不一致、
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
  const metrics = metricPanelsOf(body.metrics);
  return {
    workspaces: typeof body.workspaces === 'number' ? body.workspaces : 0,
    conversations: body.conversations,
    ...(unreadable === undefined ? {} : { unreadable }),
    stats: stats as SessionStats,
    ...(metrics === undefined ? {} : { metrics }),
  };
}

/**
 * 插件登记的计量卡（G5）。**缺席即老宿主没报**，那时一张都不画；单张形状不对的丢掉那一张，
 * 不让整页统计因为一张卡读不出而失败。
 */
function metricPanelsOf(value: unknown): readonly MetricPanel[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  return value.flatMap((raw): readonly MetricPanel[] => {
    const panel = recordOf(raw);
    const labels = recordOf(panel.labels);
    if (
      typeof panel.pluginId !== 'string' ||
      typeof panel.key !== 'string' ||
      typeof panel.title !== 'string' ||
      typeof panel.count !== 'number'
    ) {
      return [];
    }
    const counts = Object.fromEntries(
      Object.entries(labels).filter(
        (entry): entry is [string, number] => typeof entry[1] === 'number',
      ),
    );
    return [
      {
        pluginId: panel.pluginId,
        key: panel.key,
        title: panel.title,
        count: panel.count,
        labels: counts,
      },
    ];
  });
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
    !Array.isArray(body.diagnostics)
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
