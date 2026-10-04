import type { PluginSurfaceClient } from '@topos/plugin-ui-api';
import type { HostBridge } from '@topos/ui/rpc.js';
import type { LaunchpadAsset } from '@topos/ui/features/launchpad/model/launchpad-asset.js';
import type { SummonCard } from '@topos/ui/features/launchpad/model/summon-catalog.js';
import type {
  ListedModel,
  ModelModality,
} from '@topos/ui/platform/host/contracts/model-listings.js';
import type { ListedWorkspace } from '@topos/ui/platform/host/contracts/workspace-listings.js';
import type { ConnectorPort } from './model/connector-port.js';

export interface AutomationSurfaceContext {
  readonly assets: readonly LaunchpadAsset[];
  readonly keepAwake: boolean;
  readonly models: readonly ListedModel[];
  readonly summons: readonly SummonCard[];
  readonly targets: Readonly<Record<string, string>>;
  readonly workspaces: readonly ListedWorkspace[];
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function strings(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((one) => typeof one === 'string');
}

function workspaceOf(value: unknown): value is ListedWorkspace {
  const row = recordOf(value);
  return row !== null && typeof row.id === 'string' && typeof row.name === 'string';
}

function assetOf(value: unknown): value is LaunchpadAsset {
  const row = recordOf(value);
  return (
    row !== null &&
    (row.kind === 'expert' || row.kind === 'skill') &&
    typeof row.id === 'string' &&
    typeof row.workspaceId === 'string'
  );
}

const MODEL_MODALITIES: readonly ModelModality[] = ['text', 'image', 'audio', 'video'];

function modalities(value: unknown): value is readonly ModelModality[] {
  return Array.isArray(value) && value.every((one) => MODEL_MODALITIES.includes(one));
}

function modelOf(value: unknown): value is ListedModel {
  const row = recordOf(value);
  return (
    row !== null &&
    typeof row.id === 'string' &&
    typeof row.channelId === 'string' &&
    typeof row.displayName === 'string' &&
    typeof row.channelDisplayName === 'string' &&
    typeof row.remoteModelId === 'string' &&
    typeof row.purpose === 'string' &&
    row.purpose.trim() !== '' &&
    modalities(row.inputModalities) &&
    modalities(row.outputModalities) &&
    recordOf(row.defaults) !== null &&
    strings(row.references)
  );
}

function summonOf(value: unknown): value is SummonCard {
  const row = recordOf(value);
  return (
    row !== null &&
    (row.kind === 'expert' || row.kind === 'team') &&
    typeof row.id === 'string' &&
    typeof row.lead === 'string' &&
    strings(row.members) &&
    strings(row.skills) &&
    (row.source === 'package' || row.source === 'team-md')
  );
}

function itemsOf<T>(value: unknown, guard: (item: unknown) => item is T): readonly T[] | null {
  const row = recordOf(value);
  return row !== null && Array.isArray(row.items) && row.items.every(guard) ? row.items : null;
}

function workspacesOf(value: unknown): readonly ListedWorkspace[] | null {
  const row = recordOf(value);
  return row !== null && Array.isArray(row.workspaces) && row.workspaces.every(workspaceOf)
    ? row.workspaces
    : null;
}

function keepAwakeOf(value: unknown): boolean | null {
  const row = recordOf(value);
  return row !== null && row.key === 'keepAwake' && typeof row.value === 'boolean'
    ? row.value
    : null;
}

function targetsOf(value: unknown): Readonly<Record<string, string>> | null {
  const row = recordOf(recordOf(value)?.targets);
  return row !== null && Object.values(row).every((handle) => typeof handle === 'string')
    ? (row as Readonly<Record<string, string>>)
    : null;
}

export async function loadAutomationSurfaceContext(
  client: PluginSurfaceClient,
): Promise<AutomationSurfaceContext> {
  const [workspaceResult, modelResult, assetResult, summonResult, preferenceResult, targetResult] =
    await Promise.all([
      client.call('workspace.list'),
      client.call('catalog.read', { kind: 'models' }),
      client.call('catalog.read', { kind: 'assets' }),
      client.call('catalog.read', { kind: 'summons' }),
      client.call('preference.read', { key: 'keepAwake' }),
      client.call('navigation.targets'),
    ]);
  const context: AutomationSurfaceContext = {
    workspaces: workspacesOf(workspaceResult) ?? [],
    models: itemsOf(modelResult, modelOf) ?? [],
    assets: itemsOf(assetResult, assetOf) ?? [],
    summons: itemsOf(summonResult, summonOf) ?? [],
    keepAwake: keepAwakeOf(preferenceResult) ?? false,
    targets: targetsOf(targetResult) ?? {},
  };
  return context;
}

function connectorListingOf(value: unknown): Awaited<ReturnType<ConnectorPort['load']>> {
  const row = recordOf(value);
  const bindings = Array.isArray(row?.bindings)
    ? row.bindings.filter(
        (item): item is Awaited<ReturnType<ConnectorPort['load']>>['bindings'][number] => {
          const binding = recordOf(item);
          return (
            binding !== null &&
            typeof binding.id === 'string' &&
            typeof binding.workspaceId === 'string' &&
            typeof binding.connectionId === 'string' &&
            typeof binding.conversation === 'string'
          );
        },
      )
    : [];
  const connections = Array.isArray(row?.connections)
    ? row.connections.filter(
        (item): item is Awaited<ReturnType<ConnectorPort['load']>>['connections'][number] => {
          const connection = recordOf(item);
          return (
            connection !== null &&
            typeof connection.id === 'string' &&
            typeof connection.name === 'string' &&
            typeof connection.send === 'boolean'
          );
        },
      )
    : [];
  return { bindings, connections };
}

export function surfaceConnectorPortOf(client: Pick<PluginSurfaceClient, 'call'>): ConnectorPort {
  return {
    load: async () =>
      connectorListingOf(await client.call('catalog.read', { kind: 'plugin', id: 'connectors' })),
  };
}

export function hostConnectorPortOf(bridge: HostBridge): ConnectorPort {
  return {
    load: async () =>
      connectorListingOf(await bridge.call('plugin.catalog.read', { id: 'connectors' })),
  };
}
