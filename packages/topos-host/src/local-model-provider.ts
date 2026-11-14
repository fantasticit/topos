import type {
  ModelCatalogEntry,
  ModelTransport,
  ResolvedModelProfile,
  TransportContext,
} from '@topos/core';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import {
  LOCAL_CLIENTS,
  createLocalModelTransport,
  runLocalClient,
  type LocalClient,
} from '@topos/model-catalog';

export function localClientOf(providerId: string | undefined): LocalClient {
  const match = LOCAL_CLIENTS.find(({ id }) => id === providerId);
  if (match !== undefined) {
    return match.id;
  }
  throw new HostError('INVALID_PARAMS', '请选择受支持的本机客户端。', { rpcCode: -32602 });
}

export function localTransportOf(
  host: ToposHost,
  client: LocalClient,
): ModelTransport & {
  listModels: (context: TransportContext) => Promise<readonly ModelCatalogEntry[]>;
} {
  return createLocalModelTransport(client, runLocalClient(client, host.env));
}

export function requireBackgroundModel(profile: ResolvedModelProfile): void {
  if (profile.protocol === 'local-client') {
    throw new HostError(
      'MODEL_INCOMPATIBLE',
      '本机客户端模型仅供桌面对话使用。请选择支持该任务的 API 模型。',
    );
  }
}

export function localModelProviders() {
  return LOCAL_CLIENTS;
}
