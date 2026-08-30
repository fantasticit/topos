import { registerStatistics } from './statistics.js';
import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type { UiMount, UiOwnerRegistrar } from '@topos/ui-extension';
import { ExecutionCard } from './ExecutionCard.js';
import { PluginServicesProvider } from './PluginServices.js';
import { owner, projectSubagent, type ExecutionView } from './projection.js';
import { createSummonUi } from './summon-ui.js';
import { registerExpertUi } from './expert-ui.js';
import { registerCollaborationUi } from './collaboration-ui.js';

const summonUi = createSummonUi(owner, 'expert');
export const configurationNamespaces = ['session.assets'];
export { createSummonUi } from './summon-ui.js';
export { EmptyState } from './EmptyState.js';
export { ExpertGrid } from './ExpertGrid.js';
export { CollaborationPanel, CollaborationLauncher } from './CollaborationPanel.js';
export type { CollaborationPort } from './use-collaboration.js';

export { owner } from './projection.js';
export { presentation } from './presentation.js';
export type { SummonCard } from './summon-catalog.js';
export { ExecutionCard } from './ExecutionCard.js';
export type { ExecutionView } from './projection.js';
export { expertIdentityOf, memberIdentityOf, toneOfName } from './agent-identity.js';
export { Markdown } from './Markdown.js';
export { PluginAvatar, PluginMarkdown, PluginServicesProvider } from './PluginServices.js';
export type { AgentIdentity } from './agent-identity.js';

const mount: UiMount = (container, input, context) => {
  const root = createRoot(container, context.services.appearance);
  const update = (input: unknown) => {
    const row = (input as { row?: { extensionData?: ExecutionView } }).row?.extensionData;
    root.render(
      row === undefined ? null : (
        <PluginServicesProvider services={context.services}>
          <ExecutionCard row={row} services={context.services} />
        </PluginServicesProvider>
      ),
    );
  };
  update(input);
  return { update, dispose: () => root.unmount() };
};

export function activateUi(registrar: UiOwnerRegistrar): () => void {
  registerStatistics(registrar);
  registerCollaborationUi(registrar);
  registerExpertUi(registrar);
  const dispose = summonUi.register(registrar);
  for (const key of ['subagent.started', 'subagent.status', 'subagent.report']) {
    registrar.register('transcript.row', {
      id: `${owner}:${key}`,
      key,
      project: projectSubagent,
      mount,
    });
  }
  return dispose;
}
