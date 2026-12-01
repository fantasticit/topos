/**
 * 外部轮次的脚注卡（transcript-card 槽实时卡实例，design §23.15 v2 修订·偏差 1）：只画这一轮的用量
 * 读数与「查看详情」入口；正文与段头由平台的通用轮次组件按 `speech` 帧画。点开即经平台打开本插件
 * 自己的详情面板，落在用量那一页。
 */
import { Button } from '@topos/ui/controls.js';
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
  readonly workspaceId?: string | undefined;
  readonly taskId: string;
  readonly instructionId: string;
}

export function turnFooterPayloadOf(value: unknown): TurnFooterPayload | undefined {
  const row = value as Record<string, unknown> | null;
  return typeof row?.sessionId === 'string' &&
    typeof row.taskId === 'string' &&
    typeof row.instructionId === 'string'
    ? {
        sessionId: row.sessionId,
        taskId: row.taskId,
        instructionId: row.instructionId,
        ...(typeof row.workspaceId === 'string' ? { workspaceId: row.workspaceId } : {}),
      }
    : undefined;
}

export function TurnFooters(props: {
  readonly client: PluginSurfaceClient;
  readonly root: HTMLElement;
}) {
  const { client } = props;
  const [pulse, setPulse] = useState(0);
  const workspaceId = useWorkspaceId(client, pulse);
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const [turns, setTurns] = useState<readonly TurnFooterPayload[]>([]);
  const scopeId = turns[0]?.workspaceId ?? workspaceId;
  const port = useMemo(
    () => (scopeId === undefined ? undefined : createExternalAgentPort(client, scopeId)),
    [client, scopeId],
  );
  const [tasks, setTasks] = useState<ReadonlyMap<string, ExternalTaskView>>(new Map());
  useEffect(
    () =>
      client.onInstances((instances) =>
        setTurns(instances.flatMap((one) => turnFooterPayloadOf(one.payload) ?? [])),
      ),
    [client],
  );
  useEffect(() => port?.watch?.('', () => setPulse((value) => value + 1)), [port]);
  useEffect(() => {
    let live = true;
    const wanted = new Map(turns.map((turn) => [turn.taskId, turn]));
    void Promise.all(
      [...wanted].map(async ([taskId, turn]) => {
        try {
          const targetWorkspaceId = turn.workspaceId ?? workspaceId;
          if (targetWorkspaceId === undefined) {
            return { taskId, task: undefined };
          }
          const scoped = createExternalAgentPort(client, targetWorkspaceId);
          return { taskId, task: await scoped.inspect!(turn.sessionId, taskId) };
        } catch {
          return { taskId, task: undefined };
        }
      }),
    ).then((rows) => {
      if (live) {
        setTasks(
          new Map(
            rows.flatMap((row) =>
              row.task === undefined ? [] : [[row.taskId, row.task] as const],
            ),
          ),
        );
        setFailed(new Set(rows.filter((row) => row.task === undefined).map((row) => row.taskId)));
      }
    });
    return () => {
      live = false;
    };
  }, [client, workspaceId, turns, pulse]);
  useEffect(() => reportHeight(client, props.root), [client, props.root]);
  return (
    <div data-external-turn-footers="true">
      {turns.map((turn) => {
        const task = tasks.get(turn.taskId);
        return task === undefined ? (
          <div
            key={turn.instructionId}
            data-turn-footer-state={
              failed.has(turn.taskId) || port === undefined ? 'unavailable' : 'loading'
            }
          >
            {failed.has(turn.taskId) || port === undefined ? (
              <>
                <span>执行信息暂不可用，请重新读取。</span>
                <Button
                  type="text"
                  size="small"
                  data-turn-footer-retry
                  onClick={() => setPulse((value) => value + 1)}
                >
                  重新读取
                </Button>
              </>
            ) : (
              <span>正在读取执行信息…</span>
            )}
          </div>
        ) : (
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
