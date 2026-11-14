import type { ResolvedModelProfile } from '@topos/core';

import { HostError } from './errors.js';
import type { ToposHost } from './host.js';
import { runLocalClient, type LocalClient } from './local-model-process.js';
import { createLocalModelTransport } from './local-model-transport.js';

export function localClientOf(providerId: string | undefined): LocalClient {
  if (providerId === 'codex' || providerId === 'claude-code') {
    return providerId;
  }
  throw new HostError('INVALID_PARAMS', '请选择受支持的本机客户端。', { rpcCode: -32602 });
}

export function localTransportOf(host: ToposHost, client: LocalClient) {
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
