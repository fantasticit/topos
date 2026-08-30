import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import { ServerCog } from 'lucide-react';
import type { UiMount, UiOwnerRegistrar } from '@topos/ui-extension';

import { McpCenter } from './McpCenter.js';
import { useMcp } from './use-mcp.js';

export const owner = '@topos/plugin-mcp';
export { presentation } from './presentation.js';

function McpPane(props: { services: Parameters<UiMount>[2]['services'] }) {
  const port = useMcp(props.services.control, [{ id: 'mcp', enabled: true }]);
  return port === undefined ? null : <McpCenter port={port} />;
}

const mount: UiMount = (container, _input, context) => {
  const root = createRoot(container, context.services.appearance);
  root.render(<McpPane services={context.services} />);
  return { update: () => undefined, dispose: () => root.unmount() };
};

export function activateUi(registrar: UiOwnerRegistrar): void {
  registrar.register('panes.tab', {
    id: `${owner}:servers`,
    label: 'MCP 服务',
    scope: 'root',
    mount,
    mountIcon(container, _input, context) {
      const root = createRoot(container, context.services.appearance);
      root.render(<ServerCog size={14} />);
      return { update: () => undefined, dispose: () => root.unmount() };
    },
  });
}
