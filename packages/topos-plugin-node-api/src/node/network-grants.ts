import { userDataDocKey, type DocStore } from '@topos/core';
import { PluginPortError } from '../network.js';
import { networkHost } from './network.js';

/** 由组合根管理的逐用户、逐插件授权记录；插件无法通过请求参数改变归属。 */
export function networkGrantKey(userId: string, owner: string): string {
  return userDataDocKey(
    userId,
    'plugin-network',
    `${Buffer.from(owner).toString('base64url')}.json`,
  );
}
export async function readNetworkGrants(
  docs: DocStore,
  userId: string,
  owner: string,
): Promise<readonly string[]> {
  const text = await docs.read(networkGrantKey(userId, owner));
  if (text === null) {
    return [];
  }
  const value: unknown = JSON.parse(text);
  if (!Array.isArray(value) || !value.every((one) => typeof one === 'string')) {
    throw new PluginPortError(
      'NETWORK_GRANTS_INVALID',
      '网络授权记录无法读取。请恢复有效备份后重试。',
    );
  }
  return value.map(networkHost);
}
