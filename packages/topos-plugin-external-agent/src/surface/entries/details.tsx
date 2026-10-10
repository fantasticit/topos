/**
 * 一项外部任务的详情面板（conversation-overlay 槽 `launch: 'surface'`，design §23.15 v2 修订·裁决 ⑦）。
 * 由本插件的检视分区或轮次脚注经平台打开；外框、标题栏与关闭由平台画，标题经上报交给平台。
 */
import { useEffect, useMemo, useState } from 'react';
import type { PluginSurfaceClient } from '@topos/plugin-ui-api';

import { createExternalAgentPort } from '../data/port.js';
import { useWorkspaceId } from '../shared/hooks.js';
import { OperationError } from '../ui/OperationError.js';
import { ExternalTaskDetails } from '../ui/ExternalTaskDetails.js';
import type { ExternalTaskView } from '../model/types.js';

const TITLE_LIMIT = 60;
const TABS = new Set(['input', 'usage', 'context']);

interface PanelInput {
  readonly sessionId: string;
  readonly taskId: string;
  readonly instructionId?: string;
  readonly tab?: 'input' | 'usage' | 'context';
}

function panelInputOf(value: unknown): PanelInput | undefined {
  const input = (value as { input?: Record<string, unknown> } | null)?.input;
  if (typeof input?.sessionId !== 'string' || typeof input.taskId !== 'string') {
    return undefined;
  }
  const tab = typeof input.tab === 'string' && TABS.has(input.tab) ? input.tab : undefined;
  return {
    sessionId: input.sessionId,
    taskId: input.taskId,
    ...(typeof input.instructionId === 'string' ? { instructionId: input.instructionId } : {}),
    ...(tab === undefined ? {} : { tab: tab as PanelInput['tab'] }),
  } as PanelInput;
}

export function TaskDetailsPanel(props: { readonly client: PluginSurfaceClient }) {
  const { client } = props;
  const workspaceId = useWorkspaceId(client);
  const port = useMemo(
    () => (workspaceId === undefined ? undefined : createExternalAgentPort(client, workspaceId)),
    [client, workspaceId],
  );
  const [input, setInput] = useState<PanelInput | null>();
  const [task, setTask] = useState<ExternalTaskView>();
  const [error, setError] = useState('');
  useEffect(() => {
    void client
      .call('surface.panel')
      .then((value) => setInput(panelInputOf(value) ?? null))
      .catch(() => setInput(null));
  }, [client]);
  useEffect(() => {
    if (port?.inspect === undefined || input === undefined || input === null) {
      return;
    }
    let live = true;
    void port
      .inspect(input.sessionId, input.taskId)
      .then((value) => live && setTask(value))
      .catch((failure: unknown) => live && setError(String(failure)));
    return () => {
      live = false;
    };
  }, [port, input]);
  if (error !== '' || input === null) {
    return (
      <OperationError
        title="无法读取运行详情"
        error={error || '面板没有收到要查看的任务。'}
        guidance="详情未能加载，请关闭后重新打开该任务的详情。"
      />
    );
  }
  if (port === undefined || input === undefined || task === undefined) {
    return null;
  }
  return (
    <ExternalTaskDetails
      frame="panel"
      port={port}
      task={task}
      sessionId={input.sessionId}
      instructionId={input.instructionId}
      initialTab={input.tab ?? 'input'}
      onClose={() => void client.call('surface.dismiss').catch(() => undefined)}
      onTitle={(title) =>
        void client.report({ label: title.slice(0, TITLE_LIMIT) }).catch(() => undefined)
      }
    />
  );
}

document.documentElement.dataset['surfacePage'] = 'true';
