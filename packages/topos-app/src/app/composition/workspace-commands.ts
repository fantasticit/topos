import {
  answerOk,
  offlineMessageOf,
  runModelAction,
  sendLive,
} from '@/app/composition/app-flows.js';
import type { AppState } from '@/app/composition/app-state.js';
import {
  createWorkspace,
  loadWorkspaceScope,
  rememberName,
  removeWorkspace,
  renameWorkspace,
} from '@/app/composition/host-commands.js';
import { type LiveAction, type LiveState } from '@/app/composition/live-state.js';
import { interruptTurn } from '@/features/conversation/data/index.js';
import type { RequestAnswer, UiSession } from '@/features/conversation/model/index.js';
import { answeredPartsOf, headRequest } from '@/features/conversation/model/index.js';
import { type ListedWorkspace } from '@/platform/host/contracts/workspace-listings.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';

import { reportTo } from '@/shared/lib/report-error.js';
import type { buildPayload } from '@/shared/lib/slash.js';
import type { AppAction } from './app-state.js';
import { openNewTask } from './new-task.js';
import { openNewTaskWithModel } from './new-task-with-model.js';
import type { ModelSelection } from '@topos/ui/features/models/model/model-selection.js';
interface WorkspaceCommandInput {
  readonly bridge: HostBridge | undefined;
  readonly state: AppState;
  readonly current: UiSession | undefined;
  readonly transcripts?: LiveState['transcripts'];
  readonly workspaces: readonly ListedWorkspace[];
  readonly dispatch: (action: AppAction) => void;
  readonly dispatchLive: (action: LiveAction) => void;
  readonly onSend: ((payload: ReturnType<typeof buildPayload>) => void) | undefined;
}
export function createWorkspaceCommands(input: WorkspaceCommandInput) {
  const { bridge, state, workspaces, dispatch, dispatchLive, onSend } = input;
  const handleSelectModel: (profileId: string) => void = (profileId) => {
    if (bridge === undefined) {
      dispatchLive({ type: 'hydrate', currentModelId: profileId });
      return;
    }
    /* 宿主是默认值的事实来源；拒绝时保留原选择，不能先画成一个实际未保存的状态。 */
    void bridge
      .call('model.select', { profileId })
      .then(() => {
        dispatchLive({ type: 'hydrate', currentModelId: profileId });
      })
      .catch(reportTo(dispatchLive));
  };
  const handleCreateWorkspace: (workspaceId: string, root?: string) => Promise<void> = async (
    workspaceId,
    root,
  ) => {
    if (bridge === undefined) {
      // 「工作区」是这件东西唯一的名字（`control/rules/user-facing-copy.md` 裁决二）。
      const message = offlineMessageOf('无法新建工作区');
      dispatchLive({ type: 'error', message });
      throw new Error(message);
    }
    await createWorkspace(bridge, workspaceId, dispatchLive, root);
    dispatch({ type: 'workspace', workspaceId });
  };
  const handleSelectWorkspace: (workspaceId: string) => void = (workspaceId) => {
    dispatch({ type: 'workspace', workspaceId });
    if (bridge !== undefined) {
      void loadWorkspaceScope(bridge, workspaceId, dispatchLive).catch(reportTo(dispatchLive));
    }
  };
  const handleNew = () =>
    openNewTask(
      newTaskCandidates(input),
      bridge,
      state.workspaceId,
      workspaces,
      dispatch,
      dispatchLive,
    );
  const handleNewWithModel = (selection: ModelSelection, draft: string) =>
    openNewTaskWithModel(
      selection,
      draft,
      bridge,
      state.workspaceId,
      workspaces,
      dispatch,
      dispatchLive,
    );
  const handleSend: (payload: ReturnType<typeof buildPayload>) => void = async (payload) => {
    onSend?.(payload);
    await sendLive(bridge, state, workspaces, payload, dispatch, dispatchLive);
  };
  const handleStop: () => void = () => {
    if (bridge === undefined || state.currentSessionId === null) {
      return;
    }
    void interruptTurn(bridge, state.currentSessionId);
  };
  const handleAnswer = (payload: RequestAnswer) => submitRequestAnswer(input, payload);
  const handleModelAction = createModelAction(bridge, dispatchLive);
  const handleSaveName = async (displayName: string): Promise<void> => {
    if (bridge === undefined) {
      throw new Error('后台服务尚未连接，请稍后重试。');
    }
    await rememberName(bridge, displayName, dispatchLive);
  };
  const workspaceManagement = createWorkspaceManagement(input);
  return {
    handleSelectModel,
    handleCreateWorkspace,
    handleSelectWorkspace,
    handleNew,
    handleNewWithModel,
    workspaceManagement,
    handleSend,
    handleStop,
    handleAnswer,
    handleModelAction,
    handleSaveName,
  };
}

function createWorkspaceManagement(input: WorkspaceCommandInput) {
  const { bridge, state, workspaces, dispatch, dispatchLive } = input;
  if (bridge === undefined) {
    return {};
  }
  return {
    onNewInWorkspace: (workspaceId: string) => {
      dispatch({ type: 'workspace', workspaceId });
      return openNewTask(
        newTaskCandidates(input),
        bridge,
        workspaceId,
        workspaces,
        dispatch,
        dispatchLive,
      );
    },
    onRenameWorkspace: async (workspaceId: string, name: string) => {
      const workspace = workspaces.find(({ id }) => id === workspaceId);
      if (workspace === undefined) {
        throw new Error('工作区已不在列表中，请刷新后重试。');
      }
      await renameWorkspace(bridge, workspace, name, dispatchLive);
    },
    onRemoveWorkspace: async (workspaceId: string) => {
      try {
        const remaining = await removeWorkspace(bridge, workspaceId, dispatchLive);
        if (workspaceId !== state.workspaceId) {
          return;
        }
        const next = remaining[0];
        dispatch({ type: 'workspace', workspaceId: next?.id ?? '' });
        if (next !== undefined) {
          await loadWorkspaceScope(bridge, next.id, dispatchLive);
        }
      } catch (error) {
        reportTo(dispatchLive)(error);
        throw error;
      }
    },
  };
}

function newTaskCandidates(input: WorkspaceCommandInput): readonly UiSession[] {
  return input.state.sessions.filter(
    (session) => !input.transcripts?.[session.sessionId]?.rows.some((row) => row.role === 'user'),
  );
}

async function submitRequestAnswer(
  input: WorkspaceCommandInput,
  payload: RequestAnswer,
): Promise<boolean> {
  const { state, current, bridge, dispatch, dispatchLive } = input;
  const sessionId = state.currentSessionId;
  const requestId = headRequest(current?.pendingRequests ?? [])?.id;
  if (bridge === undefined || sessionId === null || requestId === undefined) {
    return false;
  }
  return bridge
    .call('session.answer', { sessionId, requestId, ...payload })
    .then((result) => {
      if (!answerOk(result)) {
        return false;
      }
      dispatch({ type: 'answer', requestId });
      dispatchLive({
        type: 'answered',
        sessionId,
        requestId,
        ...answeredPartsOf(payload),
      });
      return true;
    })
    .catch((error: unknown) => {
      reportTo(dispatchLive)(error);
      return false;
    });
}

/** 模型设置端口只依赖连接与状态接收者，供工作台保持稳定读取生命周期。 */
export function createModelAction(
  bridge: HostBridge | undefined,
  dispatchLive: (action: LiveAction) => void,
) {
  return (method: string, params: Record<string, unknown>): Promise<unknown> => {
    if (bridge === undefined) {
      return Promise.reject(new Error('后台服务未连接，无法修改模型配置。'));
    }
    return runModelAction(bridge, method, params, dispatchLive);
  };
}
