import type { McpConnectorProvider } from './types.js';

export function createMcpConnectorRegistry() {
  const entries = new Map<string, { owner: string; provider: McpConnectorProvider }>();
  return {
    register(owner: string, provider: McpConnectorProvider): () => void {
      if (!isMcpConnectorProvider(provider)) {
        throw new Error('连接器声明无效。');
      }
      const { id } = provider.definition;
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
    ownedBy: (id: string, owner: string) => {
      const entry = entries.get(id);
      return entry?.owner === owner ? entry.provider : undefined;
    },
    byCommand: (command: string) =>
      [...entries.values()].find((entry) => entry.provider.commands.includes(command))?.provider,
  };
}

export function isMcpConnectorProvider(value: unknown): value is McpConnectorProvider {
  if (!isRecord(value) || !isRecord(value.definition)) {
    return false;
  }
  const definition = value.definition;
  return (
    typeof definition.id === 'string' &&
    /^[a-z][a-z0-9-]*$/u.test(definition.id) &&
    hasText(definition.name) &&
    hasText(definition.description) &&
    stringArray(definition.serverIds, true) &&
    optionalType(definition.icon, 'string') &&
    optionalType(definition.listed, 'boolean') &&
    stringArray(value.commands, true) &&
    validSetup(definition.setup, value)
  );
}

function validSetup(value: unknown, provider: Record<string, unknown>): boolean {
  if (!isRecord(value) || !hasText(value.introduction)) {
    return false;
  }
  if (value.kind === 'oauth') {
    return typeof provider.createDraft === 'function';
  }
  if (value.kind === 'flow') {
    return (
      typeof provider.createSetup === 'function' &&
      (value.steps === undefined || validItems(value.steps, validStep))
    );
  }
  return (
    value.kind === 'credentials' &&
    typeof provider.createDraft === 'function' &&
    validItems(value.fields, validField, true)
  );
}

function validStep(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasText(value.id) &&
    hasText(value.title) &&
    hasText(value.message) &&
    optionalType(value.actionLabel, 'string') &&
    optionalType(value.qr, 'boolean')
  );
}

function validField(value: unknown): boolean {
  return (
    isRecord(value) &&
    hasText(value.key) &&
    hasText(value.label) &&
    optionalType(value.secret, 'boolean') &&
    optionalType(value.placeholder, 'string') &&
    optionalType(value.description, 'string')
  );
}

function validItems(
  value: unknown,
  validate: (item: unknown) => boolean,
  nonEmpty = false,
): boolean {
  return Array.isArray(value) && (!nonEmpty || value.length > 0) && value.every(validate);
}

function stringArray(value: unknown, nonEmpty = false): value is string[] {
  return validItems(value, (item) => typeof item === 'string' && item.length > 0, nonEmpty);
}

function hasText(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function optionalType(value: unknown, type: 'boolean' | 'string'): boolean {
  return value === undefined || typeof value === type;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
