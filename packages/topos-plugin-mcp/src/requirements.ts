export const MCP_EXPERT_EXTENSION_KEY = '@topos/plugin-mcp';

/** 用户可配置的外部服务需求；不含连接地址、命令或凭据。 */
export interface McpServiceRequirement {
  readonly serverId: string;
  readonly name: string;
  readonly toolPatterns: readonly string[];
}

/** 只解释 MCP 插件自己的专家包命名空间；平台与 core 不认识内部字段。 */
export function mcpServiceRequirementsOf(
  extensions: Readonly<Record<string, unknown>>,
): readonly McpServiceRequirement[] {
  const raw = extensions[MCP_EXPERT_EXTENSION_KEY];
  if (raw === undefined) {
    return Object.freeze([]);
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw invalid();
  }
  const record = raw as Record<string, unknown>;
  if (Object.keys(record).some((key) => key !== 'services') || !Array.isArray(record.services)) {
    throw invalid();
  }
  const services = record.services.map(serviceOf);
  if (new Set(services.map((entry) => entry.serverId)).size !== services.length) {
    throw invalid();
  }
  return Object.freeze(services);
}

function serviceOf(value: unknown): McpServiceRequirement {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid();
  }
  const raw = value as Record<string, unknown>;
  const { serverId, name, toolPatterns } = raw;
  if (
    Object.keys(raw).some((key) => !['serverId', 'name', 'toolPatterns'].includes(key)) ||
    typeof serverId !== 'string' ||
    !/^[a-z0-9][a-z0-9_-]{0,47}$/.test(serverId) ||
    typeof name !== 'string' ||
    name.trim() === '' ||
    !Array.isArray(toolPatterns) ||
    toolPatterns.length === 0
  ) {
    throw invalid();
  }
  const prefix = `mcp__${serverId}__`;
  const validPattern = (pattern: unknown) =>
    typeof pattern === 'string' &&
    pattern.startsWith(prefix) &&
    /^(?:[a-zA-Z0-9_-]+\*?|\*)$/.test(pattern.slice(prefix.length));
  if (!toolPatterns.every(validPattern)) {
    throw invalid();
  }
  return Object.freeze({
    serverId,
    name: name.trim(),
    toolPatterns: Object.freeze([...toolPatterns] as string[]),
  });
}

function invalid(): Error {
  return new Error('MCP 专家扩展声明无效；请提供唯一的服务标识、名称及同命名空间的工具模式。');
}
