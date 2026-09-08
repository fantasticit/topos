import { weixinProvider } from '@topos/assistant-channel-weixin';
import { wecomProvider } from '@topos/assistant-channel-wecom';
import { FEISHU_ICON } from '../connectors/feishu-icon.js';
import { createConnectorStore } from '@topos/plugin-assistant-channels';
import type { ToposHost } from '../host.js';
import { assistantStore, legacyAssistantId } from './store.js';

/** 名称来自当前通道配置；普通历史任务继续使用日志标题。 */
export async function assistantSessionNames(
  host: ToposHost,
): Promise<Map<string, { assistantName: string; assistantIcon?: string }>> {
  const state = await createConnectorStore(host.process.docs, host.userId).read();
  const profiles = await assistantStore(host.process.docs, host.userId).migrate(state.connections);
  const names = new Map<string, { assistantName: string; assistantIcon?: string }>();
  const icons: Record<string, string | undefined> = {
    weixin: weixinProvider.definition.icon,
    wecom: wecomProvider.definition.icon,
    feishu: FEISHU_ICON,
  };
  for (const connection of state.connections) {
    const own = legacyAssistantId(connection.id);
    const id = profiles.some((one) => one.id === own) ? own : (connection.assistantId ?? own);
    const profile = profiles.find((one) => one.id === id);
    if (profile) {
      const icon = icons[connection.provider];
      names.set(profile.sessionId, {
        assistantName: connection.name,
        ...(icon ? { assistantIcon: icon } : {}),
      });
    }
  }
  return names;
}
