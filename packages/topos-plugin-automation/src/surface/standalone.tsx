import { ConfigProvider, theme } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useLayoutEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { listedSkills } from './model/skill-assets.js';
import { paintSurfaceScheme, surfaceSchemeOf } from './appearance.js';
import { failedAutomation, useAutomation } from './application/use-automation.js';
import { AUTOMATION_CHAT_CREATE_PROMPT } from './chat-create-prompt.js';
import { createAutomationService } from './data/automation-service.js';
import { loadAutomation } from './data/automation-commands.js';
import { type AutomationSnapshot } from './model/automation-view.js';
import {
  loadAutomationSurfaceContext,
  surfaceConnectorPortOf,
  type AutomationSurfaceContext,
} from './standalone-context.js';
import { AutomationPane } from './ui/AutomationPane.js';
import './standalone.css';

function openTarget(
  client: PluginSurfaceClient,
  targets: Readonly<Record<string, string>>,
  name: string,
): void {
  const handle = targets[name];
  if (handle !== undefined) {
    void client.call('navigation.open', { handle });
  }
}

function AutomationSurfaceApp(props: {
  readonly client: PluginSurfaceClient;
  readonly context: AutomationSurfaceContext;
  readonly initialSnapshot: AutomationSnapshot;
}) {
  const [snapshot, setSnapshot] = useState(props.initialSnapshot);
  const [keepAwake, setKeepAwake] = useState(props.context.keepAwake);
  const service = useMemo(
    () =>
      createAutomationService({
        call: (method, params) => props.client.callControl(method, params),
      }),
    [props.client],
  );
  const connectors = useMemo(() => surfaceConnectorPortOf(props.client), [props.client]);
  const port = useAutomation(
    service,
    true,
    snapshot,
    setSnapshot,
    [{ id: 'automation', enabled: true }],
    true,
  );
  return (
    <AutomationPane
      automation={port}
      keepAwake={{
        enabled: keepAwake,
        onChange: async (enabled) => {
          await props.client.call('preference.write', { key: 'keepAwake', value: enabled });
          setKeepAwake(enabled);
        },
      }}
      editor={{
        connectors,
        workspaces: props.context.workspaces,
        models: props.context.models,
        skills: listedSkills(props.context.assets),
        summons: props.context.summons,
        onConfigureModel: () => openTarget(props.client, props.context.targets, 'configureModel'),
        onManageSkills: () => openTarget(props.client, props.context.targets, 'skills'),
        onChatCreate: () => {
          void props.client.call('composer.insertText', { text: AUTOMATION_CHAT_CREATE_PROMPT });
        },
      }}
    />
  );
}

function hostScheme(): 'light' | 'dark' | undefined {
  const value = document.documentElement.dataset['scheme'];
  return value === 'light' || value === 'dark' ? value : undefined;
}

function subscribeHostScheme(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-scheme'],
  });
  return () => observer.disconnect();
}

function AutomationTheme(props: {
  readonly initialScheme: 'light' | 'dark';
  readonly followHost: boolean;
  readonly onReady: () => void;
  readonly children: React.ReactNode;
}) {
  const currentHostScheme = useSyncExternalStore(subscribeHostScheme, hostScheme);
  const scheme = props.followHost
    ? (currentHostScheme ?? props.initialScheme)
    : props.initialScheme;
  return (
    <ConfigProvider
      locale={zhCN}
      theme={{ algorithm: scheme === 'dark' ? theme.darkAlgorithm : theme.defaultAlgorithm }}
    >
      <Mounted onReady={props.onReady}>{props.children}</Mounted>
    </ConfigProvider>
  );
}

async function renderAutomation(
  root: Root,
  client: PluginSurfaceClient,
  ownsClient: boolean,
): Promise<void> {
  const [context, initialSnapshot, scheme] = await Promise.all([
    loadAutomationSurfaceContext(client),
    loadAutomation({ call: (method, params) => client.callControl(method, params) }).catch(
      failedAutomation,
    ),
    ownsClient ? surfaceSchemeOf(client) : (hostScheme() ?? surfaceSchemeOf(client)),
  ]);
  if (ownsClient) {
    paintSurfaceScheme(document.documentElement, scheme);
  }
  await new Promise<void>((resolve) => {
    root.render(
      <AutomationTheme initialScheme={scheme} followHost={!ownsClient} onReady={resolve}>
        <AutomationSurfaceApp client={client} context={context} initialSnapshot={initialSnapshot} />
      </AutomationTheme>,
    );
  });
}

function Mounted(props: { readonly onReady: () => void; readonly children: React.ReactNode }) {
  const { onReady } = props;
  useLayoutEffect(() => onReady(), [onReady]);
  return props.children;
}

export async function mountAutomationSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element);
  let ownedClient: PluginSurfaceClient | undefined;
  try {
    const client = providedClient ?? (ownedClient = await connectPluginSurface('automation'));
    await renderAutomation(root, client, ownedClient !== undefined);
    return () => {
      root.unmount();
      ownedClient?.close();
    };
  } catch (error) {
    root.unmount();
    ownedClient?.close();
    throw error;
  }
}

const element = document.querySelector<HTMLElement>('[data-plugin-standalone="automation"]');
if (element !== null) {
  void mountAutomationSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '定时任务暂时无法打开。请检查插件状态后重试。';
  });
}
