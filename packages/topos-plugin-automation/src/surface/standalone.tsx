import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useLayoutEffect, useMemo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { listedSkills } from './model/skill-assets.js';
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

async function renderAutomation(root: Root, client: PluginSurfaceClient): Promise<void> {
  const [context, initialSnapshot] = await Promise.all([
    loadAutomationSurfaceContext(client),
    loadAutomation({ call: (method, params) => client.callControl(method, params) }).catch(
      failedAutomation,
    ),
  ]);
  await new Promise<void>((resolve) => {
    root.render(
      <ConfigProvider locale={zhCN}>
        <Mounted onReady={resolve}>
          <AutomationSurfaceApp
            client={client}
            context={context}
            initialSnapshot={initialSnapshot}
          />
        </Mounted>
      </ConfigProvider>,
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
    await renderAutomation(root, client);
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
