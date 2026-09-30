import { createConnectorStore } from '@topos/plugin-assistant-channels';
import type { ToposHost } from '../host.js';
import { installedConnectorProviders } from '../connectors/catalog-providers.js';
import { assistantStore, legacyAssistantId } from './store.js';

/** 名称来自当前通道配置；普通历史任务继续使用日志标题。 */
export async function assistantSessionNames(
  host: ToposHost,
): Promise<Map<string, { assistantName: string; assistantIcon?: string }>> {
  const state = await createConnectorStore(host.process.docs, host.userId).read();
  const profiles = await assistantStore(host.process.docs, host.userId).migrate(state.connections);
  const names = new Map<string, { assistantName: string; assistantIcon?: string }>();
  const icons = new Map(
    installedConnectorProviders(host).map(({ provider }) => [
      provider.definition.id,
      provider.definition.icon,
    ]),
  );
  for (const connection of state.connections) {
    const own = legacyAssistantId(connection.id);
    const id = profiles.some((one) => one.id === own) ? own : (connection.assistantId ?? own);
    const profile = profiles.find((one) => one.id === id);
    if (profile) {
      const icon = icons.get(connection.provider);
      names.set(profile.sessionId, {
        assistantName: connection.name,
        ...(icon ? { assistantIcon: icon } : {}),
      });
    }
  }
  return names;
}
