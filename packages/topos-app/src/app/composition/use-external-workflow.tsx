import { useMemo, useRef, useState } from 'react';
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
    onConfigure: () => input.dispatch({ type: 'route', route: 'external-agents' }),
  });
  return {
    port: available ? port : undefined,
    recipients,
    ...details,
    binding:
      details.binding ??
      (input.current?.engine
        ? { ...input.current.engine, sessionId: input.current.sessionId }
        : null),
    /*
     * **这一轮是谁、在哪儿干的。** 键与 `turnActions` 是同一个（本轮指令的标识），
     * 因此两处查的必然是同一个任务——各写一份查法的下场是其中一处认错任务，而屏幕上
     * 会显示成"这一段是另一位干的"。
     *
     * 查不到就交 `undefined`：历史回放、宿主还没答上来都会走到这一档，界面据此少摆
     * 一格而不是编一个目录。
     */
    execution: (instructionId: string) => {
      const task = details.tasks.find((item) =>
        item.turns?.some((turn) => turn.id === instructionId),
      );
      /*
       * **成员名只在成员派出来的那条任务上有。** 缺席即「这是用户亲手 @ 出来的那一次」，
       * 转录据此把这一段判成 `external` 而不是 `member`——不编一个名字。
       */
      return task === undefined
        ? undefined
        : {
            provider: task.profile.provider,
            project: task.directory.project,
            ...(task.member === undefined ? {} : { member: task.member }),
          };
    },
    turnActions: (instructionId: string) => {
      const task = details.tasks.find((item) =>
        item.turns?.some((turn) => turn.id === instructionId),
      );
      return task && port && input.state.currentSessionId ? (
        <ExternalTurnActions
          port={port}
          task={task}
          sessionId={input.state.currentSessionId}
          instructionId={instructionId}
        />
      ) : null;
    },
    taskCards:
      port && input.state.workspaceId ? (
        <ExternalTasks
          port={port}
          tasks={details.tasks}
          sessionId={input.state.currentSessionId ?? ''}
          onOpen={(sessionId) => input.dispatch({ type: 'select-session', sessionId })}
          onConfigure={() => input.dispatch({ type: 'route', route: 'external-agents' })}
        />
      ) : null,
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
            await prepareExternalTask(input.onNativeNew, input.dispatch);
          }
        : undefined,
    dialog: null,
  };
}
