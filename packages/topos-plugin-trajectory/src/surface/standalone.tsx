import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import type { SessionReplay } from '@topos/core/observability';
import zhCN from 'antd/locale/zh_CN';
import { useCallback, useEffect, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import { useColorScheme } from '@topos/ui/shared/theme/use-scheme.js';

import { TrajectoryPane } from './ui/TrajectoryPane.js';
import { CodePreview } from './ui/code-preview.js';
import './standalone.css';

interface ConversationContext {
  readonly sessionId: string;
  readonly title: string;
  readonly pulse: number;
}

interface SurfaceAppearance {
  readonly scheme: 'light' | 'dark';
  readonly typeSize?: number | undefined;
  readonly codeSize?: number | undefined;
  readonly font?: string | undefined;
  readonly monoFont?: string | undefined;
}

function appearanceOf(value: unknown): SurfaceAppearance {
  if (typeof value !== 'object' || value === null) {
    return { scheme: 'light' };
  }
  const appearance = (value as Record<string, unknown>).appearance;
  if (typeof appearance !== 'object' || appearance === null) {
    return { scheme: 'light' };
  }
  const row = appearance as Record<string, unknown>;
  return {
    scheme: row.scheme === 'dark' ? 'dark' : 'light',
    ...(typeof row.typeSize === 'number' ? { typeSize: row.typeSize } : {}),
    ...(typeof row.codeSize === 'number' ? { codeSize: row.codeSize } : {}),
    ...(typeof row.font === 'string' ? { font: row.font } : {}),
    ...(typeof row.monoFont === 'string' ? { monoFont: row.monoFont } : {}),
  };
}

function paintAppearance(value: SurfaceAppearance): void {
  document.documentElement.dataset.scheme = value.scheme;
  document.documentElement.style.colorScheme = value.scheme;
  if (value.typeSize !== undefined) {
    document.documentElement.style.setProperty('--type-size', `${String(value.typeSize)}px`);
  }
  if (value.codeSize !== undefined) {
    document.documentElement.style.setProperty('--code-size', `${String(value.codeSize)}px`);
  }
  if (value.font !== undefined) {
    document.documentElement.style.setProperty('--font-sans', value.font);
  }
  if (value.monoFont !== undefined) {
    document.documentElement.style.setProperty('--font-mono', value.monoFont);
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
  const reportHeight = useCallback(
    (height: number) => {
      void props.client.report({ height });
    },
    [props.client],
  );
  return (
    <TrajectoryPane
      active
      codePreview={CodePreview}
      load={load}
      onHeightChange={reportHeight}
      pulse={conversation.pulse}
      sessionId={conversation.sessionId}
    />
  );
}

/** 配色跟随应用当前明暗（订阅 `data-scheme`），页面打开期间切换主题也会即时跟上。 */
function ThemedTrajectory(props: {
  readonly client: PluginSurfaceClient;
  readonly initial: ConversationContext;
  readonly typeSize: number | undefined;
}) {
  const scheme = useColorScheme();
  return (
    <SurfaceConfigProvider locale={zhCN} scheme={scheme} typeSize={props.typeSize}>
      <TrajectorySurfaceApp client={props.client} initial={props.initial} />
    </SurfaceConfigProvider>
  );
}

async function renderTrajectory(
  root: Root,
  client: PluginSurfaceClient,
  paintDocument: boolean,
): Promise<void> {
  const [conversationValue, appearance] = await Promise.all([
    client.call('conversation.current'),
    client.call('appearance.tokens').catch(() => undefined),
  ]);
  const conversation = conversationOf(conversationValue);
  if (conversation === null) {
    throw new Error('当前会话不可用。');
  }
  const resolvedAppearance = appearanceOf(appearance);
  if (paintDocument) {
    paintAppearance(resolvedAppearance);
  }
  root.render(
    <ThemedTrajectory
      client={client}
      initial={conversation}
      typeSize={resolvedAppearance.typeSize}
    />,
  );
}

export async function mountTrajectorySurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element, surfaceRootOptions());
  const ownsClient = providedClient === undefined;
  const client =
    providedClient ?? (await connectPluginSurface('trajectory', { waitForThemeCommit: true }));
  await renderTrajectory(root, client, ownsClient);
  return () => {
    root.unmount();
    if (ownsClient) {
      client.close();
    }
  };
}

const element = document.querySelector<HTMLElement>('[data-plugin-standalone="trajectory"]');
if (element !== null) {
  void mountTrajectorySurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '轨迹暂时无法打开。请检查插件状态后重试。';
  });
}
