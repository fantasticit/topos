import { AutomationLocalConfiguration } from './ui/AutomationLocalConfiguration.js';
import { useBindingSessions } from './application/use-binding-sessions.js';
import zhCN from 'antd/locale/zh_CN';
import { useLayoutEffect, useMemo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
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
  readonly view?: 'tasks' | 'settings' | undefined;
  readonly client: PluginSurfaceClient;
  readonly context: AutomationSurfaceContext;
  readonly initialSnapshot: AutomationSnapshot;
}) {
  const sessions = useBindingSessions(props.client);
  const localBridge = useMemo(
    () => ({
      call: (method: string, params?: Readonly<Record<string, unknown>>) =>
        props.client.callControl(method, params),
    }),
    [props.client],
  );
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
      location={props.client}
      view={props.view}
      automation={port}
      executionBridge={localBridge}
      configuration={
        <AutomationLocalConfiguration
          bridge={localBridge}
          workspaces={props.context.workspaces}
          tasks={port.tasks}
          onRefresh={() => port.onRefresh?.()}
        />
      }
      onOpenRun={(target) => props.client.call('conversation.open', target)}
      keepAwake={{
        enabled: keepAwake,
        onChange: async (enabled) => {
          await props.client.call('preference.write', { key: 'keepAwake', value: enabled });
          setKeepAwake(enabled);
        },
      }}
      editor={{
        connectors,
        sessions,
        workspaces: props.context.workspaces,
        models: props.context.models,
        skills: listedSkills(props.context.assets),
        summons: props.context.summons,
        onConfigureModel: () => openTarget(props.client, props.context.targets, 'configureModel'),
        onManageExtensions:
          props.context.targets['resources'] === undefined
            ? undefined
            : () => openTarget(props.client, props.context.targets, 'resources'),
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

function AutomationTheme(props: {
  readonly initialScheme: 'light' | 'dark';
  readonly onReady: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <SurfaceConfigProvider locale={zhCN} scheme={props.initialScheme}>
      <Mounted onReady={props.onReady}>{props.children}</Mounted>
    </SurfaceConfigProvider>
  );
}

async function renderAutomation(
  root: Root,
  client: PluginSurfaceClient,
  ownsClient: boolean,
  view?: 'tasks' | 'settings',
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
      <AutomationTheme initialScheme={scheme} onReady={resolve}>
        <AutomationSurfaceApp
          view={view}
          client={client}
          context={context}
          initialSnapshot={initialSnapshot}
        />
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
  view?: 'tasks' | 'settings',
): Promise<() => void> {
  element.classList.add('automation-surface-root');
  const root = createRoot(element, surfaceRootOptions());
  let ownedClient: PluginSurfaceClient | undefined;
  try {
    const client =
      providedClient ??
      (ownedClient = await connectPluginSurface(
        view === 'settings' ? 'automation-settings' : 'automation',
        { waitForThemeCommit: true },
      ));
    await renderAutomation(root, client, ownedClient !== undefined, view);
    return () => {
      root.unmount();
      element.classList.remove('automation-surface-root');
      ownedClient?.close();
    };
  } catch (error) {
    root.unmount();
    element.classList.remove('automation-surface-root');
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
