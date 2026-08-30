import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type { UiMount, UiOwnerRegistrar } from '@topos/ui-extension';

import { MemoryCenter } from './MemoryCenter.js';
import { useMemory } from './use-memory.js';
export { MEMORY_PRESENTATION as presentation } from '../presentation.js';

export const owner = '@topos/plugin-memory';

function MemoryPane(props: { services: Parameters<UiMount>[2]['services']; workspaceId: string }) {
  const port = useMemory(props.services.control, props.workspaceId);
  return port === undefined ? null : <MemoryCenter port={port} />;
}

const mount: UiMount = (container, input, context) => {
  const root = createRoot(container, context.services.appearance);
  const update = (input: unknown): void => {
    const workspaceId =
      typeof input === 'object' &&
      input !== null &&
      'workspaceId' in input &&
      typeof input.workspaceId === 'string'
        ? input.workspaceId
        : '';
    root.render(<MemoryPane services={context.services} workspaceId={workspaceId} />);
  };
  update(input);
  return { update, dispose: () => root.unmount() };
};

export function activateUi(registrar: UiOwnerRegistrar): void {
  registrar.register('settings.section', {
    id: `${owner}:settings`,
    label: '记忆',
    description: '长期记忆与工作偏好',
    scope: 'root',
    mount,
  });
}
