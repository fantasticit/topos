import { connectPluginSurface, type PluginSurfaceClient } from '@topos/plugin-ui-api';
import { TEAM_SUMMON_PROVIDER } from '../browser.js';
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { antdTheme } from '@topos/ui/shared/theme/antd-theme.js';
import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { useMemo, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { CollaborationPane } from './CollaborationPane.js';
import { createCollaborationService } from './service.js';
import {
  paintSurfaceRoot,
  surfaceAppearanceOf,
  type SurfaceAppearance,
} from '../surface-shared/platform.js';
import {
  descriptionOf,
  loadTeamSurfaceContext,
  type TeamSurfaceContext,
} from './standalone-context.js';
import './standalone.css';

function TeamSurfaceApp(props: {
  readonly client: PluginSurfaceClient;
  readonly context: TeamSurfaceContext;
}) {
  const [workspaceId, setWorkspaceId] = useState(props.context.listing.currentWorkspaceId);
  const service = useMemo(
    () =>
      createCollaborationService({
        call: (method, params) => props.client.callControl(method, params),
      }),
    [props.client],
  );
  const experts = props.context.summons.filter((item) => item.kind === 'expert');
  return (
    <CollaborationPane
      service={service}
      teamEnabled
      externalEnabled={false}
      workspaceId={workspaceId}
      workspaces={props.context.listing.workspaces}
      onWorkspace={(id) => {
        void props.client
          .call('workspace.select', { workspaceId: id })
          .then(() => setWorkspaceId(id));
      }}
      experts={experts.map((item) => ({
        id: item.lead === '' ? item.id : item.lead,
        ...(item.displayName === undefined ? {} : { displayName: item.displayName }),
        ...(descriptionOf(item) === undefined ? {} : { description: descriptionOf(item) }),
      }))}
      agentIdentities={experts.flatMap((item) => [
        ...(item.lead === ''
          ? []
          : [{ id: item.lead, displayName: item.displayName ?? item.lead }]),
        ...item.members.map((member) => ({
          id: item.people?.[member]?.expert ?? member,
          displayName: item.people?.[member]?.displayName ?? member,
        })),
      ])}
      teams={props.context.summons
        .filter((item) => item.kind === 'group')
        .map((item) => ({
          id: item.id,
          members: item.members.map((member) => item.people?.[member]?.expert ?? member),
          source: item.provider === TEAM_SUMMON_PROVIDER ? 'team-md' : 'package',
          ...(item.removable === true ? { removable: true as const } : {}),
          ...(item.displayName === undefined ? {} : { displayName: item.displayName }),
          ...(descriptionOf(item) === undefined ? {} : { description: descriptionOf(item) }),
          ...(item.avatar === undefined ? {} : { avatar: { id: item.id, path: item.avatar } }),
        }))}
    />
  );
}

async function renderTeam(
  root: Root,
  client: PluginSurfaceClient,
  appearance: SurfaceAppearance,
): Promise<void> {
  const context = await loadTeamSurfaceContext(client);
  root.render(
    <ConfigProvider
      locale={zhCN}
      theme={antdTheme(appearance.scheme, appearance.typeSize)}
      button={{ autoInsertSpace: false }}
    >
      <TeamSurfaceApp client={client} context={context} />
    </ConfigProvider>,
  );
}

export async function mountTeamSurface(element: HTMLElement): Promise<() => void> {
  const root = createRoot(element);
  const client = await connectPluginSurface('agent-collaboration');
  const appearance = await surfaceAppearanceOf(client);
  paintSurfaceRoot(document.documentElement, appearance);
  await renderTeam(root, client, appearance);
  return () => {
    root.unmount();
    client.close();
  };
}

const element = document.querySelector<HTMLElement>('#root');
if (element !== null) {
  void mountTeamSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '智能体页面暂时无法打开。请检查插件状态后重试。';
  });
}
