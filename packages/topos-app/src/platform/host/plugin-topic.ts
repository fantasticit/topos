import type { HostBridge, OpenPluginTopicRequest, PluginTopicSubscription } from './host-bridge.js';

export type PluginTopicRequest = Omit<OpenPluginTopicRequest, 'pluginId'>;

function recordOf(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function ownersOf(value: unknown, topic: string): string[] {
  const owners: string[] = [];
  for (const candidate of Array.isArray(value) ? value : []) {
    const row = recordOf(candidate);
    const topics = Array.isArray(row?.topics) ? row.topics : [];
    const callable = row?.state === 'active' || row?.state === 'degraded';
    if (callable && typeof row?.id === 'string' && topics.includes(topic)) {
      owners.push(row.id);
    }
  }
  return owners;
}

/** 按最新插件目录发现 topic 所有者；调用方不保存任何插件 id。 */
export async function subscribePluginTopic(
  bridge: Pick<HostBridge, 'call' | 'openPluginTopic'>,
  request: PluginTopicRequest,
): Promise<PluginTopicSubscription> {
  if (bridge.openPluginTopic === undefined) {
    throw new Error('当前后台服务不支持插件更新订阅。请更新应用后重试。');
  }
  const owners = ownersOf(await bridge.call('plugin.list'), request.topic);
  if (owners.length !== 1) {
    throw new Error(
      owners.length === 0
        ? '提供该更新订阅的插件当前不可用。请在插件页检查安装与启用状态。'
        : '有多个插件声明了同一更新订阅，无法确定目标。请检查插件安装。',
    );
  }
  const pluginId = owners[0];
  if (pluginId === undefined) {
    throw new Error('提供该更新订阅的插件当前不可用。请在插件页检查安装与启用状态。');
  }
  return bridge.openPluginTopic({ ...request, pluginId });
}
