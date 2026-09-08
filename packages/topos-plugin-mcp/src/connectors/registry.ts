import type { McpConnectorProvider } from './types.js';

export function createMcpConnectorRegistry() {
  const entries = new Map<string, { owner: string; provider: McpConnectorProvider }>();
  return {
    register(owner: string, provider: McpConnectorProvider): () => void {
      const { id } = provider.definition;
      if (!/^[a-z][a-z0-9-]*$/u.test(id) || provider.commands.length === 0) {
        throw new Error('连接器声明无效。');
      }
      if (
        entries.has(id) ||
        [...entries.values()].some((entry) =>
          entry.provider.commands.some((command) => provider.commands.includes(command)),
        )
      ) {
        throw new Error(`连接器标识或命令重复：${id}`);
      }
      const entry = { owner, provider };
      entries.set(id, entry);
      return () => {
        if (entries.get(id) === entry) {
          entries.delete(id);
        }
      };
    },
    list: () => [...entries.values()].map((entry) => entry.provider),
    get: (id: string) => entries.get(id)?.provider,
    byCommand: (command: string) =>
      [...entries.values()].find((entry) => entry.provider.commands.includes(command))?.provider,
  };
}
