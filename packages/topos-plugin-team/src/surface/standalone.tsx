import {
  surfaceRootOptions,
  connectPluginSurface,
  type PluginSurfaceClient,
} from '@topos/plugin-ui-api';
import { TEAM_SUMMON_PROVIDER } from '../browser.js';
import type { AgentProfile } from '../agent-profile.js';
import 'antd/dist/reset.css';
import '@topos/ui/shared/theme/tokens.css';
import { SurfaceConfigProvider } from '@topos/ui/shared/theme/SurfaceConfigProvider.js';
import zhCN from 'antd/locale/zh_CN';
import { useLayoutEffect, useMemo, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { AgentAvatarProvider } from '@topos/ui/agent.js';
import { summonBlurbOf } from '@topos/ui/agent.js';

import { CollaborationPane } from './CollaborationPane.js';
import { OwnerSummonCatalog } from './OwnerSummonCatalog.js';
import { createCollaborationService } from './service.js';
import {
  paintSurfaceRoot,
  surfaceAvatarSource,
  surfaceAppearanceOf,
  type SurfaceAppearance,
} from '../surface-shared/platform.js';
import { loadTeamSurfaceContext, type TeamSurfaceContext } from './standalone-context.js';
import './standalone.css';

function TeamSurfaceApp(props: {
  readonly client: PluginSurfaceClient;
  readonly context: TeamSurfaceContext;
  readonly initial: { readonly profiles: readonly AgentProfile[]; readonly error: string };
}) {
  const [workspaceId, setWorkspaceId] = useState(props.context.listing.currentWorkspaceId);
  const service = useMemo(
    () =>
      createCollaborationService({
        call: (method, params) => props.client.callControl(method, params),
      }),
    [props.client],
  );
  const experts = props.context.summons.experts;
  const groups = props.context.summons.groups;
  return (
    <AgentAvatarProvider source={surfaceAvatarSource(props.client)}>
      <CollaborationPane
        service={service}
        initial={props.initial}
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
          ...(summonBlurbOf(item) === '' ? {} : { description: summonBlurbOf(item) }),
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
        teams={groups.map((item) => ({
          id: item.id,
          members: item.members.map((member) => item.people?.[member]?.expert ?? member),
          source: item.provider === TEAM_SUMMON_PROVIDER ? 'team-md' : 'package',
          ...(item.removable === true ? { removable: true as const } : {}),
          ...(item.displayName === undefined ? {} : { displayName: item.displayName }),
          ...(summonBlurbOf(item) === '' ? {} : { description: summonBlurbOf(item) }),
          ...(item.avatar === undefined ? {} : { avatar: { id: item.id, path: item.avatar } }),
        }))}
        agentCatalog={(slot) => (
          <OwnerSummonCatalog
            cards={experts}
            omits={(card) => slot.omits?.({ id: card.id }) === true}
            actionsOf={(card) => ({
              ...(slot.editActionOf?.({ id: card.id }) === undefined
                ? {}
                : { onEdit: slot.editActionOf({ id: card.id }) }),
              ...(slot.removeActionOf?.({ id: card.id }) === undefined
                ? {}
                : { onRemove: slot.removeActionOf({ id: card.id }) }),
            })}
            onSummon={(ref, prompt) => {
              void props.client.call('conversation.create', { summon: ref, prompt });
            }}
          />
        )}
        teamCatalog={(slot) => (
          <OwnerSummonCatalog
            cards={groups}
            actionsOf={(card) => ({
              ...(slot.editActionOf?.(card) === undefined
                ? {}
                : { onEdit: slot.editActionOf(card) }),
              ...(slot.removeActionOf?.(card) === undefined
                ? {}
                : { onRemove: slot.removeActionOf(card) }),
            })}
            onSummon={(ref, prompt) => {
              void props.client.call('conversation.create', { summon: ref, prompt });
            }}
          />
        )}
        onSummonTask={(ref, prompt) => {
          void props.client.call('conversation.create', { summon: ref, prompt });
        }}
      />
    </AgentAvatarProvider>
  );
}

async function renderTeam(
  root: Root,
  client: PluginSurfaceClient,
  appearance: SurfaceAppearance,
): Promise<void> {
  const context = await loadTeamSurfaceContext(client);
  const initial = await createCollaborationService({
    call: (method, params) => client.callControl(method, params),
  })
    .listAgents(context.listing.currentWorkspaceId)
    .then((profiles) => ({ profiles, error: '' }))
    .catch((reason: unknown) => ({
      profiles: [],
      error: reason instanceof Error ? reason.message : String(reason),
    }));
  await new Promise<void>((resolve) => {
    root.render(
      <SurfaceConfigProvider
        locale={zhCN}
        scheme={appearance.scheme}
        typeSize={appearance.typeSize}
        button={{ autoInsertSpace: false }}
      >
        <Mounted onReady={resolve}>
          <TeamSurfaceApp client={client} context={context} initial={initial} />
        </Mounted>
      </SurfaceConfigProvider>,
    );
  });
}

function Mounted(props: { readonly onReady: () => void; readonly children: ReactNode }) {
  const { onReady } = props;
  useLayoutEffect(() => onReady(), [onReady]);
  return props.children;
}

export async function mountTeamSurface(
  element: HTMLElement,
  providedClient?: PluginSurfaceClient,
): Promise<() => void> {
  const root = createRoot(element, surfaceRootOptions());
  let ownedClient: PluginSurfaceClient | undefined;
  try {
    const client =
      providedClient ??
      (ownedClient = await connectPluginSurface('agent-collaboration', {
        waitForThemeCommit: true,
      }));
    const appearance = await surfaceAppearanceOf(client);
    if (ownedClient !== undefined) {
      paintSurfaceRoot(document.documentElement, appearance);
    }
    await renderTeam(root, client, appearance);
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

const element = document.querySelector<HTMLElement>(
  '[data-plugin-standalone="agent-collaboration"]',
);
if (element !== null) {
  void mountTeamSurface(element).catch(() => {
    element.dataset.surfaceState = 'failed';
    element.textContent = '智能体页面暂时无法打开。请检查插件状态后重试。';
  });
}
