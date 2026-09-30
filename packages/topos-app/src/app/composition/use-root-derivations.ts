import { useCallback, useMemo, useRef } from 'react';

import { retrieveArtifact, retrieveThumbnail } from '@/app/composition/app-flows.js';
import { composeSkillTask, composeTask } from '@/app/composition/compose-task.js';
import type { HistoricalRun } from '@/app/composition/use-history-durations.js';
import { localPagePreviewOf, type LiveAction } from '@/app/composition/live-state.js';
import { subagentLogPortOf } from '@/app/composition/subagent-log.js';
import { diagnosticsWithRuns } from '@/features/diagnostics/application/index.js';
import { createDiagnosticsPort } from '@/features/diagnostics/data/index.js';
import type { DiagnosticsPort, RunLedger } from '@/features/diagnostics/model/index.js';
import { assetsOf } from '@/features/skill-catalog/data/index.js';
import { inputHistoryOf, type TranscriptState } from '@/features/conversation/model/index.js';
import { useStableArray } from '@/shared/lib/use-stable-array.js';
import type { ListedAsset } from '@/platform/host/contracts/asset-listings.js';
import type { ArtifactThumbnail } from '@/platform/host/contracts/artifact-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import { usePluginNav } from '@/app/bootstrap/use-plugin-nav.js';
import { useAppearanceReady, useWorkspaceAppearance } from './use-workspace-appearance.js';
import { titledSessions } from '@/features/conversation/model/index.js';
import { createConversationService } from '@/features/conversation/data/index.js';
import { createPreferenceService } from '@/features/preferences/data/index.js';
import { createSkillCatalogService } from '@/features/skill-catalog/data/index.js';
import { createWorkspaceService } from '@/features/workspaces/data/index.js';

export function useLatestRef<T>(value: T) {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

export function useAppServices(bridge: HostBridge | undefined) {
  const workspaceService = useMemo(() => createWorkspaceService(bridge), [bridge]);
  const preferenceService = useMemo(() => createPreferenceService(bridge), [bridge]);
  const catalogService = useMemo(() => createSkillCatalogService(bridge), [bridge]);
  const conversationService = useMemo(() => createConversationService(bridge), [bridge]);
  return { workspaceService, preferenceService, catalogService, conversationService };
}

export function useAppearanceFailure(dispatch: (action: LiveAction) => void) {
  return useCallback(
    (error: unknown) => {
      dispatch({
        type: 'error',
        message: `外观同步失败：${error instanceof Error ? error.message : String(error)}`,
      });
    },
    [dispatch],
  );
}

export function useRootVisuals(
  preferenceService: Parameters<typeof useAppearanceReady>[0],
  state: Parameters<typeof useAppearanceReady>[1],
  dispatch: Parameters<typeof useAppearanceReady>[2],
  live: Parameters<typeof usePluginNav>[0] & {
    readonly connected: boolean;
    readonly sessions: Parameters<typeof titledSessions>[0];
    readonly transcripts: Parameters<typeof titledSessions>[1];
  },
  onError: Parameters<typeof useAppearanceReady>[3],
) {
  const ready = useAppearanceReady(preferenceService, state, dispatch, onError);
  const { wallpaper, surface } = useWorkspaceAppearance(state);
  const pluginNav = usePluginNav(live, state, ready);
  const pluginRoute = useMemo(
    () => ({
      title: pluginNav.find((item) => item.id === state.route)?.title,
      layout: live.pluginCatalog
        .flatMap((plugin) => plugin.surfaces)
        .find((surface) => surface.id === state.route)?.layout,
    }),
    [live.pluginCatalog, pluginNav, state.route],
  );
  const sessions = titledSessions(
    live.connected ? live.sessions : state.sessions,
    live.transcripts,
  );
  return { wallpaper, surface, pluginNav, pluginRoute, sessions };
}

/**
 * 根组件往下交的那几样派生值，**身份只随它们真正依赖的输入变**。
 *
 * 界面状态挂在根组件一个 reducer 上，模型流式输出时每秒几十帧，每一帧根组件都整个
 * 重渲。这里的每一样从前都是在根组件的函数体里现造的：没有一样是贵的，但它们一路
 * 往下传，每一次换身份都会打穿下游的 `memo`、让依赖它们的效应重跑。最重的一次是
 * 缩略图：取件口每帧换身份，每一格图片就每帧退回骨架、重取一遍
 * （`test/integration/thumbnail-refetch.test.tsx`）。
 *
 * 集中在一个文件里，是因为根组件已经贴着 500 行上限；也让「哪些东西必须身份稳定」
 * 这件事只有一处可查。
 */

/** 取原件与取缩略图两个口子。依赖只有 bridge（与注入的取件口）。 */
export function useRetrievalPorts(
  bridge: HostBridge | undefined,
  onRetrieve: Parameters<typeof retrieveArtifact>[2],
) {
  const handleThumbnail = useCallback(
    (id: string): Promise<ArtifactThumbnail> => retrieveThumbnail(bridge, id),
    [bridge],
  );
  const handleRetrieve = useCallback(
    (id: string, workspaceId?: string) => retrieveArtifact(bridge, id, onRetrieve, workspaceId),
    [bridge, onRetrieve],
  );
  return { handleThumbnail, handleRetrieve };
}

/** 历史运行按列拆开的三份数组（耗时、收场时刻、运行标识）。 */
export function useHistoricalColumns(runs: readonly HistoricalRun[]) {
  return useMemo(
    () => ({
      historicalDurations: runs.map((run) => run.durationMs),
      historicalFinishedAts: runs.map((run) => run.finishedAt),
      historicalRunIds: runs.map((run) => run.runId),
    }),
    [runs],
  );
}

export function useSubagentLogPort(
  bridge: HostBridge | undefined,
  workspaceId: string,
  sessionId: string | null,
) {
  return useMemo(
    () => subagentLogPortOf(bridge, workspaceId, sessionId),
    [bridge, workspaceId, sessionId],
  );
}

export function useLocalPagePreview(
  sessionId: string | null,
  dispatch: (action: LiveAction) => void,
) {
  return useMemo(() => localPagePreviewOf(sessionId, dispatch), [sessionId, dispatch]);
}

/**
 * 诊断端口连同失败运行清单。清单是整份台账上的一遍扫描，而台账在运行中途的帧上
 * 不换身份（`appendRun`），按它记忆就只在真有运行收场时重算。
 */
export function useDiagnosticsWithRuns(
  port: Omit<DiagnosticsPort, 'failedRuns'> | undefined,
  runs: RunLedger,
): DiagnosticsPort | undefined {
  return useMemo(() => diagnosticsWithRuns(port, runs), [port, runs]);
}

export function useWorkspaceDiagnostics(
  bridge: HostBridge | undefined,
  workspaceId: string,
  state: {
    readonly runs: RunLedger;
    readonly capabilities: readonly { readonly id: string; readonly enabled: boolean }[];
  },
) {
  const diagnostics = useDiagnosticsWithRuns(
    useMemo(() => createDiagnosticsPort(bridge, workspaceId), [bridge, workspaceId]),
    state.runs,
  );
  return useMemo(() => {
    if (diagnostics === undefined) {
      return undefined;
    }
    return { ...diagnostics, trajectory: trajectoryPropsOf(diagnostics, state.capabilities) };
  }, [diagnostics, state.capabilities]);
}

/** 轨迹工作面只在能力开启、且既有会话回放口可用时出现。 */
export function trajectoryPropsOf(
  diagnostics: DiagnosticsPort | undefined,
  capabilities: readonly { readonly id: string; readonly enabled: boolean }[],
) {
  if (diagnostics === undefined) {
    return undefined;
  }
  return {
    enabled: capabilities.some((item) => item.id === 'trajectory' && item.enabled),
    load: (sessionId: string) => diagnostics.replaySession({ sessionId }),
  };
}

export function useLaunchpadAssets(
  skills: readonly ListedAsset[],
  experts: readonly ListedAsset[],
  workspaceId: string,
) {
  return useMemo(() => assetsOf(skills, experts, workspaceId), [skills, experts, workspaceId]);
}

/** 「用这句话开一个任务」与「带这个技能开一个任务」，交给插件页与目录页。 */
export function useComposeHandlers(
  ...args: Parameters<typeof composeTask> extends [string, ...infer Rest] ? Rest : never
) {
  const [bridge, workspaceId, workspaces, dispatch, liveDispatch] = args;
  return useMemo(
    () => ({
      onCompose: (text: string) => {
        void composeTask(text, bridge, workspaceId, workspaces, dispatch, liveDispatch);
      },
      onUseSkill: (skill: string) => {
        void composeSkillTask(skill, bridge, workspaceId, workspaces, dispatch, liveDispatch);
      },
    }),
    [bridge, workspaceId, workspaces, dispatch, liveDispatch],
  );
}

/**
 * 输入框上下键翻的那份历史：当前会话里用户说过的话（`inputHistoryOf`）。
 *
 * **内容没变就交回同一份数组。** 转录的行在流式输出时每个 delta 都换，而编辑器在历史
 * 换身份时会把「浏览到第几条」清零——不稳住的话，模型一边输出，用户就一边翻不上去。
 */
export function useInputHistory(rows: TranscriptState['rows']): readonly string[] {
  return useStableArray(useMemo(() => inputHistoryOf(rows), [rows]));
}
