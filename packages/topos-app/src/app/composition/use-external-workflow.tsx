import { useCallback, useMemo, useRef, useState } from 'react';
import { AGENT_COLLABORATION_SURFACE } from '@topos/plugin-team/browser';
import {
  createExternalAgentPort,
  useExternalTasks,
  ExternalTasks,
  ExternalTurnActions,
  useExternalRecipients,
} from '@/features/external-agent/index.js';
import type { HostBridge } from '@/platform/host/host-bridge.js';
import type { AppAction, AppState } from './app-state.js';
import type { UiSession } from '@/features/conversation/model/index.js';
import type { LiveAction } from './live-state.js';
import { createLiveSession } from './app-flows.js';

/** 新会话落位之后才预填 @；否则草稿会先被仍挂着的旧会话输入框消费。 */
export async function prepareExternalTask(
  onNativeNew: () => Promise<string | null>,
  dispatch: (action: AppAction) => void,
): Promise<boolean> {
  const sessionId = await onNativeNew();
  if (sessionId === null) {
    return false;
  }
  dispatch({ type: 'compose-prompt', text: '@', keepRoute: true });
  return true;
}

export function lastExternalInputOf(live: {
  lastUserSessionId?: string | undefined;
  lastUserText: string;
  lastUserExternalProject?: string | undefined;
}) {
  return {
    sessionId: live.lastUserSessionId,
    text: live.lastUserText,
    project: live.lastUserExternalProject,
  };
}

export function useExternalWorkflow(input: {
  bridge: HostBridge | undefined;
  capabilities: readonly { id: string; enabled: boolean }[];
  current: UiSession | undefined;
  sessions: readonly UiSession[];
  onNativeNew: () => Promise<string | null>;
  lastInput: { sessionId?: string | undefined; text: string; project?: string | undefined };
  state: AppState;
  workspaces: readonly { id: string; name: string }[];
  dispatch: (action: AppAction) => void;
  dispatchLive: (action: LiveAction) => void;
}) {
  const enabled = input.capabilities.some((item) => item.id === 'external-agent' && item.enabled);
  const available = input.capabilities.some((item) => item.id === 'external-agent');
  const onlinePort = useMemo(
    () => createExternalAgentPort(input.bridge, input.state.workspaceId),
    [input.bridge, input.state.workspaceId],
  );
  const retained = useRef(onlinePort);
  if (onlinePort || retained.current?.scopeId !== input.state.workspaceId) {
    retained.current = onlinePort;
  }
  const port = onlinePort ?? retained.current;
  const [externalEntry, setExternalEntry] = useState(false);
  const details = useExternalTasks(enabled ? port : undefined, input.state.currentSessionId);
  const recipients = useExternalRecipients({
    port: enabled ? port : undefined,
    workspaceId: input.state.workspaceId,
    sessionId: input.state.currentSessionId,
    tasks: details.tasks,
    lastInput: input.lastInput,
    onConfigure: () => input.dispatch({ type: 'route', route: AGENT_COLLABORATION_SURFACE.id }),
  });
  /*
   * **下面三样是渲染期要调的，身份只随任务表变。** 它们一路交给转录（`TranscriptPane`
   * 是 `memo` 过的）：每次渲染现造的话，任何一条会话的任何一帧都会让当前那份转录整个
   * 重算重画。不能像事件回调那样套一层"取最新"的 ref——任务表变了，界面得跟着变。
   */
  const sessionId = input.state.currentSessionId;
  const workspaceId = input.state.workspaceId;
  const connected = input.bridge !== undefined;
  const dispatch = input.dispatch;
  const tasks = details.tasks;
  /*
   * **这一轮是谁、在哪儿干的。** 键与 `turnActions` 是同一个（本轮指令的标识），
   * 因此两处查的必然是同一个任务——各写一份查法的下场是其中一处认错任务，而屏幕上
   * 会显示成"这一段是另一位干的"。
   *
   * 查不到就交 `undefined`：历史回放、宿主还没答上来都会走到这一档，界面据此少摆
   * 一格而不是编一个目录。
   */
  const execution = useCallback(
    (instructionId: string) => {
      const task = tasks.find((item) => item.turns?.some((turn) => turn.id === instructionId));
      /*
       * **成员名只在成员派出来的那条任务上有。** 缺席即「这是用户亲手 @ 出来的那一次」，
       * 转录据此把这一段判成 `external` 而不是 `member`——不编一个名字。
       */
      return task === undefined
        ? undefined
        : {
            provider: task.profile.provider,
            project: (
              task.turns?.find((turn) => turn.id === instructionId)?.directory ??
              task.previousDirectory ??
              task.directory
            ).cwd,
            ...(task.member === undefined ? {} : { member: task.member }),
          };
    },
    [tasks],
  );
  const turnActions = useCallback(
    (instructionId: string) => {
      const task = tasks.find((item) => item.turns?.some((turn) => turn.id === instructionId));
      return task && port && sessionId ? (
        <ExternalTurnActions
          port={port}
          task={task}
          sessionId={sessionId}
          instructionId={instructionId}
        />
      ) : null;
    },
    [tasks, port, sessionId],
  );
  const taskCards = useMemo(
    () =>
      port && workspaceId ? (
        <ExternalTasks
          key={`${workspaceId}:${sessionId ?? ''}`}
          port={port}
          tasks={tasks}
          connected={connected}
          sessionId={sessionId ?? ''}
          onOpen={(next) => dispatch({ type: 'select-session', sessionId: next })}
        />
      ) : null,
    [port, sessionId, workspaceId, connected, tasks, dispatch],
  );
  const agentActivity = useMemo(
    () =>
      port &&
      workspaceId &&
      sessionId &&
      tasks.some((task) => task.ownerSessionId === sessionId) ? (
        <ExternalTasks
          key={`inspector:${workspaceId}:${sessionId}`}
          embedded
          port={port}
          tasks={tasks}
          connected={connected}
          sessionId={sessionId}
          onOpen={(next) => dispatch({ type: 'select-session', sessionId: next })}
        />
      ) : undefined,
    [port, sessionId, workspaceId, connected, tasks, dispatch],
  );
  return {
    port: available ? port : undefined,
    recipients,
    ...details,
    binding:
      details.binding ??
      (input.current?.engine
        ? { ...input.current.engine, sessionId: input.current.sessionId }
        : null),
    execution,
    turnActions,
    taskCards,
    agentActivity,
    externalEntry:
      externalEntry ||
      input.sessions.some(
        (session) => session.engine !== undefined || session.hasExternalTasks === true,
      ),
    start: input.onNativeNew,
    chooseExternal:
      port && enabled
        ? async () => {
            setExternalEntry(true);
            await prepareExternalTask(
              () =>
                createLiveSession(
                  input.bridge,
                  input.state.workspaceId,
                  input.workspaces,
                  input.dispatch,
                  input.dispatchLive,
                ),
              input.dispatch,
            );
          }
        : undefined,
    dialog: null,
  };
}
