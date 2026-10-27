import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { createConnectorStore } from './store.js';
import type { Credential } from './types.js';

export const CREDENTIAL_CONTROL_METHODS = [
  'connector.credentials.read',
  'connector.credentials.write',
] as const;

function credentialId(context: PluginControlContext, slot: unknown): string {
  const caller = context.peerCaller;
  if (caller === undefined || typeof slot !== 'string' || !/^[a-z][a-z0-9_]{0,63}$/.test(slot)) {
    throw new Error('凭据操作缺少有效的插件来源或命名槽。');
  }
  // 官方插件沿用既有前缀；槽名不含连字符，前缀与槽位不会产生歧义。
  const official = /^@topos\/plugin-([a-z0-9-]+)$/.exec(caller.id)?.[1];
  return official === undefined
    ? `peer:${encodeURIComponent(caller.id)}:${slot}`
    : `${official}-${slot}`;
}

function credentialOf(value: unknown): Credential | undefined {
  if (value === null) {
    return undefined;
  }
  if (
    typeof value !== 'object' ||
    value === null ||
    Array.isArray(value) ||
    Object.values(value).some((one) => typeof one !== 'string')
  ) {
    throw new Error('凭据内容格式无效，请重新授权。');
  }
  return { ...value } as Credential;
}

export const credentialControl = controlContribution(
  CREDENTIAL_CONTROL_METHODS,
  async (context, method, params) => {
    if (context.runtime === undefined || context.userId === undefined) {
      throw new Error('凭据服务缺少当前用户的存储上下文。');
    }
    const id = credentialId(context, params.slot);
    const store = createConnectorStore(context.runtime.docs, context.userId);
    context.signal?.throwIfAborted();
    if (method === 'connector.credentials.read') {
      const credential = await store.readSecret(id);
      context.signal?.throwIfAborted();
      return { credential: credential ?? null };
    }
    if (method !== 'connector.credentials.write') {
      throw new Error('无法识别凭据操作。');
    }
    await store.writeSecret(id, credentialOf(params.credential), context.signal);
    return { saved: true };
  },
  { dataScope: 'user' },
);
