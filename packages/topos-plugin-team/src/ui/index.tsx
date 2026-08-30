import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createUiAntdRoot as createRoot } from '@topos/ui-extension/antd';
import type { UiMount, UiOwnerRegistrar, UiServices } from '@topos/ui-extension';
import { PluginServicesProvider, createSummonUi } from '@topos/plugin-subagent/ui';
import { TeamBoard } from './TeamBoard.js';
import { mountTeamCatalog } from './team-catalog-mount.js';
import { createBoardController } from './board-controller.js';
import { createBoardEventListener } from './board-events.js';
import { owner, projectMember, type MemberView } from './projection.js';

export { owner } from './projection.js';
export { TeamBoard, emptyBoard } from './TeamBoard.js';
export { membersOf, signerIdentityOf } from './team-experts.js';
export type { MemberView } from './projection.js';
export type { TeamBoardData } from './team-board-data.js';
export { presentation } from './presentation.js';
const summonUi = createSummonUi(owner, 'team');
export const configurationNamespaces = ['session.assets'];

interface BoardInput {
  readonly workspaceId?: string;
  readonly sessionId?: string;
  readonly rows?: readonly { extensionData?: MemberView }[];
  readonly row?: { extensionData?: MemberView };
}

function Board(props: { input: BoardInput; services: UiServices }) {
  const { workspaceId = '', sessionId = '' } = props.input;
  const controller = useMemo(
    () => createBoardController(props.services.control),
    [props.services.control],
  );
  const snapshot = useSyncExternalStore(controller.subscribe, controller.snapshot);
  const report = props.services.feedback;
  useEffect(() => {
    void controller
      .setScope(workspaceId, sessionId)
      .catch((error: unknown) => report?.error(String(error)));
  }, [controller, workspaceId, sessionId, report]);
  useEffect(() => () => controller.dispose(), [controller]);
  useEffect(
    () =>
      props.services.configuration?.subscribe('session.assets', () => {
        void controller.refresh().catch((error: unknown) => report?.error(String(error)));
      }),
    [controller, props.services.configuration, workspaceId, sessionId, report],
  );
  useEffect(() => {
    const listener = createBoardEventListener(controller.refresh, (error) =>
      report?.error(String(error)),
    );
    return props.services.events?.subscribe(sessionId, ({ event, runId }) =>
      listener(event, runId),
    );
  }, [controller, props.services.events, sessionId, report]);
  const rows = (
    props.input.rows ?? (props.input.row === undefined ? [] : [props.input.row])
  ).flatMap((row) => (row.extensionData === undefined ? [] : [row.extensionData]));
  return (
    <PluginServicesProvider services={props.services}>
      <TeamBoard rows={rows} board={snapshot} />
    </PluginServicesProvider>
  );
}

const mount: UiMount = (container, input, context) => {
  const root = createRoot(container, context.services.appearance);
  const update = (value: unknown) =>
    root.render(<Board input={value as BoardInput} services={context.services} />);
  update(input);
  return { update, dispose: () => root.unmount() };
};

export function activateUi(registrar: UiOwnerRegistrar): () => void {
  const dispose = summonUi.register(registrar);
  registrar.register('panes.tab', {
    id: `${owner}:workspace-teams`,
    label: '团队',
    scope: 'root',
    mount: mountTeamCatalog,
  });
  for (const key of ['member.started', 'member.status', 'member.report']) {
    registrar.register('transcript.row', {
      id: `${owner}:${key}`,
      key,
      project: projectMember,
      mount,
    });
  }
  return dispose;
}
