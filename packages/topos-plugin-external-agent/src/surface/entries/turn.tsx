/**
 * 外部轮次的脚注卡（transcript-card 槽实时卡实例，design §23.15 v2 修订·偏差 1）：只画这一轮的用量
 * 读数与「查看详情」入口；正文与段头由平台的通用轮次组件按 `speech` 帧画。点开即经平台打开本插件
 * 自己的详情面板，落在用量那一页。
 */
import { useEffect, useMemo, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { createExternalAgentPort } from '../data/port.js';
import { SURFACE_IDS } from '../ids.js';
import type { ExternalTaskView } from '../model/types.js';
import { openTaskDetails, useWorkspaceId } from '../shared/hooks.js';
import { reportHeight } from '../shared/platform.js';
import { ExternalTurnActions } from '../ui/ExternalTurnActions.js';

/** 实时卡实例的载荷：这一轮属于哪条会话的哪个任务、哪一轮指令。 */
export interface TurnFooterPayload {
  readonly sessionId: string;
  readonly taskId: string;
  readonly instructionId: string;
}

export function turnFooterPayloadOf(value: unknown): TurnFooterPayload | undefined {
  const row = value as Record<string, unknown> | null;
  return typeof row?.sessionId === 'string' &&
    typeof row.taskId === 'string' &&
    typeof row.instructionId === 'string'
    ? { sessionId: row.sessionId, taskId: row.taskId, instructionId: row.instructionId }
    : undefined;
}

export function TurnFooters(props: {
  readonly client: PluginSurfaceClient;
  readonly root: HTMLElement;
}) {
  const { client } = props;
  const workspaceId = useWorkspaceId(client);
  const port = useMemo(
    () => (workspaceId === undefined ? undefined : createExternalAgentPort(client, workspaceId)),
    [client, workspaceId],
  );
  const [turns, setTurns] = useState<readonly TurnFooterPayload[]>([]);
  const [tasks, setTasks] = useState<ReadonlyMap<string, ExternalTaskView>>(new Map());
  const [pulse, setPulse] = useState(0);
  useEffect(
    () =>
      client.onInstances((instances) =>
        setTurns(instances.flatMap((one) => turnFooterPayloadOf(one.payload) ?? [])),
      ),
    [client],
  );
  useEffect(() => port?.watch?.('', () => setPulse((value) => value + 1)), [port]);
  useEffect(() => {
    if (port?.inspect === undefined) {
      return;
    }
    let live = true;
    const wanted = new Map(turns.map((turn) => [turn.taskId, turn.sessionId]));
    void Promise.all(
      [...wanted].map(async ([taskId, sessionId]) => {
        try {
          return [taskId, await port.inspect!(sessionId, taskId)] as const;
        } catch {
          return undefined;
        }
      }),
    ).then((rows) => {
      if (live) {
        setTasks(new Map(rows.flatMap((row) => (row === undefined ? [] : [row]))));
      }
    });
    return () => {
      live = false;
    };
  }, [port, turns, pulse]);
  useEffect(() => reportHeight(client, props.root), [client, props.root]);
  return (
    <div data-external-turn-footers="true">
      {turns.map((turn) => {
        const task = tasks.get(turn.taskId);
        return task === undefined ? null : (
          <div key={turn.instructionId} data-turn-footer={turn.instructionId}>
            <ExternalTurnActions
              task={task}
              instructionId={turn.instructionId}
              onOpenDetails={() =>
                openTaskDetails(client, SURFACE_IDS.taskDetails, {
                  sessionId: turn.sessionId,
                  taskId: turn.taskId,
                  instructionId: turn.instructionId,
                  tab: 'usage',
                })
              }
            />
          </div>
        );
      })}
    </div>
  );
}
