import type { McpServiceRequirement } from '../protocol/requests.js';
import { ExpertError } from './types.js';

/** 声明仅描述所需能力，不携带安装命令、地址或凭据。 */
export function mcpServicesOf(value: unknown, source: string): readonly McpServiceRequirement[] {
  if (value === undefined) {
    return Object.freeze([]);
  }
  if (!Array.isArray(value)) {
    throw invalid(source);
  }
  const services = value.map((entry: unknown) => serviceOf(entry, source));
  if (new Set(services.map((entry) => entry.serverId)).size !== services.length) {
    throw invalid(source);
  }
  return Object.freeze(services);
}

function invalid(source: string): ExpertError {
  return new ExpertError(
    'expert-invalid',
    `专家包 ${source} 的 mcpServices 声明无效；请提供唯一的服务标识、名称及同命名空间的工具模式。`,
  );
}

function serviceOf(value: unknown, source: string): McpServiceRequirement {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid(source);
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
    throw invalid(source);
  }
  const prefix = `mcp__${serverId}__`;
  const validPattern = (pattern: unknown) =>
    typeof pattern === 'string' &&
    pattern.startsWith(prefix) &&
    /^(?:[a-zA-Z0-9_-]+\*?|\*)$/.test(pattern.slice(prefix.length));
  if (!toolPatterns.every(validPattern)) {
    throw invalid(source);
  }
  return Object.freeze({
    serverId,
    name: name.trim(),
    toolPatterns: Object.freeze([...toolPatterns] as string[]),
  });
}
