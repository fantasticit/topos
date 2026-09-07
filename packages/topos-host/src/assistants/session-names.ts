import { createConnectorStore } from '@topos/plugin-connectors';
import type { ToposHost } from '../host.js';
import { assistantStore, legacyAssistantId } from './store.js';

/** 名称来自当前通道配置；普通历史任务继续使用日志标题。 */
export async function assistantSessionNames(host: ToposHost): Promise<Map<string, string>> {
  const state = await createConnectorStore(host.process.docs, host.userId).read();
  const profiles = await assistantStore(host.process.docs, host.userId).migrate(state.connections);
  const names = new Map<string, string>();
  for (const connection of state.connections) {
    const own = legacyAssistantId(connection.id);
    const id = profiles.some((one) => one.id === own) ? own : (connection.assistantId ?? own);
    const profile = profiles.find((one) => one.id === id);
    if (profile) {
      names.set(profile.sessionId, connection.name);
    }
  }
  return names;
}
