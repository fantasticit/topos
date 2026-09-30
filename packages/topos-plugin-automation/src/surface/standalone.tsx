import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useMemo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { listedSkills } from '@topos/ui/features/skill-catalog/model/launchpad-asset.js';
import { useAutomation } from './application/use-automation.js';
import { AUTOMATION_CHAT_CREATE_PROMPT } from './chat-create-prompt.js';
import { createAutomationService } from './data/automation-service.js';
import { emptyAutomation } from './model/automation-view.js';
import {
  connectorPortOf,
  loadAutomationSurfaceContext,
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
}) {
  const [snapshot, setSnapshot] = useState(emptyAutomation);
  const [keepAwake, setKeepAwake] = useState(props.context.keepAwake);
  const service = useMemo(
    () =>
      createAutomationService({
        call: (method, params) => props.client.callControl(method, params),
      }),
    [props.client],
  );
  const connectors = useMemo(() => connectorPortOf(props.client), [props.client]);
  const port = useAutomation(service, true, snapshot, setSnapshot, [
    { id: 'automation', enabled: true },
  ]);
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
        onManageSkills: () => openTarget(props.client, props.context.targets, 'manageSkills'),
        onChatCreate: () => {
          void props.client.call('composer.insertText', { text: AUTOMATION_CHAT_CREATE_PROMPT });
        },
      }}
    />
  );
}

async function renderAutomation(root: Root, client: PluginSurfaceClient): Promise<void> {
  const context = await loadAutomationSurfaceContext(client);
  root.render(
    <ConfigProvider locale={zhCN}>
      <AutomationSurfaceApp client={client} context={context} />
    </ConfigProvider>,
  );
}

export async function mountAutomationSurface(element: HTMLElement): Promise<() => void> {
  const root = createRoot(element);
  const client = await connectPluginSurface('automation');
  await renderAutomation(root, client);
  return () => {
    root.unmount();
    client.close();
  };
}

const element = document.querySelector<HTMLElement>('#root');
if (element !== null) {
  void mountAutomationSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '定时任务暂时无法打开。请检查插件状态后重试。';
  });
}
