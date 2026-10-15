/**
 * 「任务监控」页签里的「Agent 运行」分区（conversation-inspector 槽，design §23.15 S-APP-11b）。本会话有
 * 外部任务时自报 `active`，计数 = 未完成项；一项的详情经平台打开本插件自己的面板。
 */
import { useEffect, useMemo, useRef } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { useExternalTasks } from '../application/use-external-tasks.js';
import { createExternalAgentPort } from '../data/port.js';
import { SURFACE_IDS } from '../ids.js';
import { openTaskDetails, useConversation, useWorkspaceId } from '../shared/hooks.js';
import { reportHeight } from '../shared/platform.js';
import { ExternalTasks } from '../ui/ExternalTasks.js';

const UNFINISHED = new Set(['running', 'queued', 'awaiting-authorization']);

export function RunsSection(props: {
  readonly client: PluginSurfaceClient;
  readonly root: HTMLElement;
}) {
  const { client } = props;
  const conversation = useConversation(client);
  const workspaceId = useWorkspaceId(client);
  const port = useMemo(
    () => (workspaceId === undefined ? undefined : createExternalAgentPort(client, workspaceId)),
    [client, workspaceId],
  );
  const sessionId = conversation?.sessionId ?? null;
  const { tasks, loaded } = useExternalTasks(port, sessionId);
  const own = tasks.filter((task) => task.ownerSessionId === sessionId);
  const summary = useRef({ active: false, count: 0 });
  summary.current = {
    active: own.length > 0,
    count: own.filter((task) => UNFINISHED.has(task.status)).length,
  };
  useEffect(() => {
    // 第一份答复到达之前不上报：平台照「载入中」画三条占位条（§23.7），不说「没有记录」。
    if (!loaded) {
      return;
    }
    return reportHeight(client, props.root, () => ({ ...summary.current }));
  }, [client, props.root, loaded]);
  useEffect(() => {
    if (loaded) {
      void client.report({ ...summary.current }).catch(() => undefined);
    }
  }, [client, loaded, own.length, summary.current.count]);
  if (port === undefined || sessionId === null) {
    return null;
  }
  return (
    <ExternalTasks
      port={port}
      tasks={tasks}
      sessionId={sessionId}
      onOpen={(next) => {
        if (workspaceId !== undefined) {
          void client
            .call('conversation.open', { workspaceId, sessionId: next })
            .catch(() => undefined);
        }
      }}
      onInspect={(owner, taskId) =>
        openTaskDetails(client, SURFACE_IDS.taskDetails, {
          sessionId: owner,
          taskId,
          tab: 'context',
        })
      }
    />
  );
}
