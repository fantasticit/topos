import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import zhCN from 'antd/locale/zh_CN';
import { createRoot, type Root } from 'react-dom/client';
import type { InputRequest } from '@topos/core/protocol';
import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';

import { paintSurfaceRoot, surfaceAppearanceOf, type McpSurfaceAppearance } from './appearance.js';
import { createMcpPort } from './data/mcp-port.js';
import type { McpServiceRequirement } from './model/mcp-types.js';
import { McpSetupAnswer } from './ui/McpSetupAnswer.js';
import './standalone.css';

interface SetupContext {
  readonly pendingId: string;
  readonly request: InputRequest;
  readonly service: McpServiceRequirement;
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

export function setupContextOf(value: unknown): SetupContext | null {
  const current = recordOf(value);
  const request = recordOf(current?.request);
  const configuration = recordOf(request?.configuration);
  const payload = recordOf(configuration?.payload);
  const service = recordOf(payload?.service);
  const toolPatterns = service?.toolPatterns;
  if (
    typeof current?.pendingId !== 'string' ||
    request?.type !== 'input' ||
    typeof request.prompt !== 'string' ||
    configuration?.pluginId !== '@topos/plugin-mcp' ||
    configuration.surfaceId !== 'setup-request' ||
    typeof service?.serverId !== 'string' ||
    typeof service.name !== 'string' ||
    !Array.isArray(toolPatterns) ||
    !toolPatterns.every((pattern) => typeof pattern === 'string')
  ) {
    return null;
  }
  return {
    pendingId: current.pendingId,
    request: request as unknown as InputRequest,
    service: { serverId: service.serverId, name: service.name, toolPatterns },
  };
}

async function renderSetup(
  root: Root,
  client: PluginSurfaceClient,
  appearance: McpSurfaceAppearance,
): Promise<void> {
  const context = setupContextOf(await client.call('input-request.current'));
  if (context === null) {
    throw new Error('配置请求无法识别。');
  }
  root.render(
    <SurfaceConfigProvider
      locale={zhCN}
      scheme={appearance.scheme}
      typeSize={appearance.typeSize}
      button={{ autoInsertSpace: false }}
    >
      <main className="mcp-setup-page">
        <McpSetupAnswer
          request={context.request}
          service={context.service}
          port={createMcpPort(client)}
          onChoice={(choiceId) => {
            const value =
              context.request.choices?.find((choice) => choice.id === choiceId)?.label ?? '';
            void client.call('input-request.answer', {
              action: { kind: 'choice', choiceId, value },
            });
          }}
        />
      </main>
    </SurfaceConfigProvider>,
  );
}

export async function mountMcpSetupSurface(element: HTMLElement): Promise<() => void> {
  const root = createRoot(element, surfaceRootOptions());
  const client = await connectPluginSurface('setup-request', { waitForThemeCommit: true });
  const appearance = await surfaceAppearanceOf(client);
  paintSurfaceRoot(document.documentElement, appearance);
  await renderSetup(root, client, appearance);
  return () => {
    root.unmount();
    client.close();
  };
}

const element =
  typeof document === 'undefined' ? null : document.querySelector<HTMLElement>('#root');
if (element !== null) {
  document.documentElement.dataset.surfaceInline = 'true';
  void mountMcpSetupSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '服务配置暂时无法打开。请检查插件状态后重试。';
  });
}
