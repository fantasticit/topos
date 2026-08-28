export const MCP_SERVER_ID_PATTERN = /^[a-z0-9](?:[a-z0-9_-]{0,30}[a-z0-9])?$/;

export function isMcpServerId(value: string): boolean {
  return MCP_SERVER_ID_PATTERN.test(value);
}

export function mcpServerIdOfName(name: string): string {
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32)
    .replace(/[-_]+$/g, '');
  if (!isMcpServerId(id)) {
    throw new Error('服务器名称无法生成稳定 id。');
  }
  return id;
}
