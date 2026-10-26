import type { PluginPeerAccess } from '@topos/plugin-node-api';

const OWNER = '@topos/plugin-assistant-channels';
const slots: Readonly<Record<string, string>> = {
  'calendar-outlook': 'outlook',
  'calendar-qq': 'qq',
};
type Credential = Record<string, string>;

function slotOf(id: string): string {
  const slot = Object.hasOwn(slots, id) ? slots[id] : undefined;
  if (slot === undefined) {
    throw new Error('未找到该日历凭据槽。');
  }
  return slot;
}

export function calendarCredentials(peers: PluginPeerAccess | undefined, signal: AbortSignal) {
  if (peers === undefined) {
    throw new Error('当前后台未提供插件间调用能力，请更新应用并重启。');
  }
  return {
    async readSecret(id: string): Promise<Credential | undefined> {
      const result = await peers.call<{ credential: Credential | null }>(
        OWNER,
        'connector.credentials.read',
        { slot: slotOf(id) },
        { signal },
      );
      return result.credential ?? undefined;
    },
    async writeSecret(id: string, credential: Credential | undefined): Promise<void> {
      await peers.call(
        OWNER,
        'connector.credentials.write',
        { slot: slotOf(id), credential: credential ?? null },
        { signal },
      );
    },
  };
}
