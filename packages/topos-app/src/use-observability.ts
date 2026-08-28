import { useMemo } from 'react';

import type { RunDetail, SessionReplay } from '@topos/core/observability';

import {
  exportDiagnostics,
  loadDiagnosticsTargets,
  revealDiagnostics,
} from './diagnostics-commands.js';
import type {
  DiagnosticsExportView,
  DiagnosticsSelectionView,
  DiagnosticsTargetsView,
} from './diagnostics-view.js';
import type { HostBridge } from './host-bridge.js';
import {
  readDoctorReport,
  readRunDetail,
  readSessionReplay,
  readStatsOverview,
  type DoctorReport,
  type StatsOverview,
} from './observability-commands.js';
import { failedRunsOf, type RunLedger, type RunRecord } from './run-ledger.js';

/**
 * 设置里那两页要的全部东西：三个问宿主的口子，加一份失败清单。
 *
 * 与 `useHostActions` 同一条形状与同一条理由：组件收到的是普通回调，不认识 bridge，
 * 也不认识"当前工作区"。**没连上宿主时整个给 `undefined`**，于是那两格根本不出现
 * ——摆一个永远转圈的页面，比没有那一格糟得多。
 *
 * 与 `HostActions` **分开**是因为工作区绑定不同：那一份要求已经打开了一个工作区
 * （`openedWorkspaceId !== null`），而统计与自检**跨全部工作区**，一个都没打开时
 * 它们照样答得出话。合进去的话，一台还没建过工作区的机器就连自检都点不开——
 * 而那正是最需要自检的时候。
 */
export interface DiagnosticsPort {
  readonly loadStats: () => Promise<StatsOverview>;
  readonly checkDoctor: () => Promise<DoctorReport>;
  readonly inspectRun: (query: {
    readonly sessionId: string;
    readonly runId: string;
  }) => Promise<RunDetail>;
  /**
   * 把一条会话摊成它的每一次运行。
   *
   * 与 `inspectRun` 分开是因为**主分组不同**：那一个按 `runId` 取一次运行，这一个
   * 把整条对话铺开。用户挑得出来的是"哪次对话"，而运行标识他从来没见过。
   */
  readonly replaySession: (query: { readonly sessionId: string }) => Promise<SessionReplay>;
  /** 这个客户端见过的、没能好好收场的运行，最近的在前。 */
  readonly failedRuns: readonly RunRecord[];
  /**
   * 列出可以导出的定时任务与对话。
   *
   * **不带工作区**，与上面几条不同：定时任务是**用户级**的（`users/<uid>/automation/`），
   * 而对话散在各个工作区里。按当前打开的那个去筛，用户就挑不到别处那些——
   * 而"到点没跑"的那条恰恰可能就在别处。
   */
  readonly loadDiagnosticsTargets: () => Promise<DiagnosticsTargetsView>;
  /** 把挑中的那些此刻在盘上的样子导成一份文件。 */
  readonly exportDiagnostics: (
    selection: DiagnosticsSelectionView,
  ) => Promise<DiagnosticsExportView>;
  /** 打开那份文件所在的位置。落点由宿主说，界面一个路径都不传。 */
  readonly revealDiagnosticsExport: () => Promise<void>;
}

export function useDiagnostics(
  bridge: HostBridge | undefined,
  workspaceId: string,
  runs: RunLedger,
): DiagnosticsPort | undefined {
  /*
   * **三个回调只认 bridge 与工作区**，不认台账。
   *
   * 把 `runs` 也放进依赖的话，每来一帧这三个函数的引用就变一次——而资料页的拉取
   * 效应正是以 `onLoad` 为依赖的，于是模型每说一个字，统计就被重新拉一遍。
   */
  const calls = useMemo(() => {
    if (bridge === undefined) {
      return undefined;
    }
    return {
      loadStats: () => readStatsOverview(bridge),
      checkDoctor: () => readDoctorReport(bridge),
      /*
       * **带上工作区**：`run.inspect` 得知道去哪个工作区找那条会话。宿主那边确实
       * 记着一个"当前工作区"，但靠它推断等于把顺序当成状态——用户快速切两下，
       * 这一问可能落在另一个空间上，而回来的是一句"没有这次运行"。
       */
      inspectRun: (query: { readonly sessionId: string; readonly runId: string }) =>
        readRunDetail(bridge, { ...query, workspaceId }),
      // 同一条理由：`session.replay` 也得知道去哪个工作区找那条会话。
      replaySession: (query: { readonly sessionId: string }) =>
        readSessionReplay(bridge, { ...query, workspaceId }),
      loadDiagnosticsTargets: () => loadDiagnosticsTargets(bridge),
      exportDiagnostics: (selection: DiagnosticsSelectionView) =>
        exportDiagnostics(bridge, selection),
      revealDiagnosticsExport: () => revealDiagnostics(bridge),
    };
  }, [bridge, workspaceId]);
  return calls === undefined ? undefined : { ...calls, failedRuns: failedRunsOf(runs) };
}
