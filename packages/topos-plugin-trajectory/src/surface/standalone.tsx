import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { SessionReplay } from '@topos/core/observability';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useCallback, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { TrajectoryPane } from './ui/TrajectoryPane.js';
import { CodePreview } from './ui/code-preview.js';
import './standalone.css';

interface ConversationContext {
  readonly sessionId: string;
  readonly title: string;
  readonly pulse: number;
}

function applyAppearance(value: unknown): void {
  if (typeof value !== 'object' || value === null) {
    return;
  }
  const appearance = (value as Record<string, unknown>).appearance;
  if (typeof appearance !== 'object' || appearance === null) {
    return;
  }
  const row = appearance as Record<string, unknown>;
  if (row.scheme === 'light' || row.scheme === 'dark') {
    document.documentElement.dataset.scheme = row.scheme;
    document.documentElement.style.colorScheme = row.scheme;
  }
  if (typeof row.font === 'string') {
    document.documentElement.style.setProperty('--font-sans', row.font);
  }
  if (typeof row.monoFont === 'string') {
    document.documentElement.style.setProperty('--font-mono', row.monoFont);
  }
}

function conversationOf(value: unknown): ConversationContext | null {
  if (typeof value !== 'object' || value === null) {
    return null;
  }
  const row = value as Record<string, unknown>;
  return typeof row.sessionId === 'string' &&
    typeof row.title === 'string' &&
    typeof row.pulse === 'number'
    ? { sessionId: row.sessionId, title: row.title, pulse: row.pulse }
    : null;
}

function replayOf(value: unknown): SessionReplay {
  if (typeof value !== 'object' || value === null) {
    throw new Error('轨迹回放数据不可用。');
  }
  const row = value as Record<string, unknown>;
  return (row.replay ?? value) as SessionReplay;
}

function TrajectorySurfaceApp(props: {
  readonly client: PluginSurfaceClient;
  readonly initial: ConversationContext;
}) {
  const [conversation, setConversation] = useState(props.initial);
  useEffect(() => {
    const refresh = () => {
      void props.client.call('conversation.current').then((value) => {
        const next = conversationOf(value);
        if (next !== null) {
          setConversation(next);
        }
      });
    };
    const timer = window.setInterval(refresh, 750);
    return () => window.clearInterval(timer);
  }, [props.client]);
  const load = useCallback(
    async (_sessionId: string) => replayOf(await props.client.call('conversation.replay')),
    [props.client],
  );
  return (
    <TrajectoryPane
      active
      codePreview={CodePreview}
      load={load}
      pulse={conversation.pulse}
      sessionId={conversation.sessionId}
    />
  );
}

async function renderTrajectory(root: Root, client: PluginSurfaceClient): Promise<void> {
  const [conversationValue, appearance] = await Promise.all([
    client.call('conversation.current'),
    client.call('appearance.tokens').catch(() => undefined),
  ]);
  const conversation = conversationOf(conversationValue);
  if (conversation === null) {
    throw new Error('当前会话不可用。');
  }
  applyAppearance(appearance);
  root.render(
    <ConfigProvider locale={zhCN}>
      <TrajectorySurfaceApp client={client} initial={conversation} />
    </ConfigProvider>,
  );
}

export async function mountTrajectorySurface(element: HTMLElement): Promise<() => void> {
  const root = createRoot(element);
  const client = await connectPluginSurface('trajectory');
  await renderTrajectory(root, client);
  return () => {
    root.unmount();
    client.close();
  };
}

const element = document.querySelector<HTMLElement>('#root');
if (element !== null) {
  void mountTrajectorySurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '轨迹暂时无法打开。请检查插件状态后重试。';
  });
}
