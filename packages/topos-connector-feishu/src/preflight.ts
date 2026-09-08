import type { McpClientFactoryOptions, McpServerConfig } from '@topos/plugin-mcp';

/** 官方 MCP 的工具目录是静态的，列出工具不能证明应用凭据有效。 */
export async function verifyFeishuApplication(
  server: McpServerConfig,
  options: McpClientFactoryOptions,
  request: typeof fetch = fetch,
): Promise<void> {
  if (server.transport !== 'stdio' || server.command !== 'topos-managed:feishu') {
    return;
  }
  const credential = (key: string): string => {
    const value = server.env?.[key];
    let resolved: string | undefined;
    if (value?.source === 'literal') {
      resolved = value.value;
    } else if (value !== undefined) {
      resolved = (options.environment ?? process.env)[value.name];
    }
    if (!resolved) {
      throw new Error('飞书应用凭据不完整，请重新配置连接。');
    }
    return resolved;
  };
  const signal = AbortSignal.any([
    AbortSignal.timeout(15_000),
    ...(options.signal === undefined ? [] : [options.signal]),
  ]);
  try {
    const response = await request(
      'https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal,
        body: JSON.stringify({
          app_id: credential('APP_ID'),
          app_secret: credential('APP_SECRET'),
        }),
      },
    );
    const result = (await response.json()) as { code?: unknown; tenant_access_token?: unknown };
    if (
      !response.ok ||
      result.code !== 0 ||
      typeof result.tenant_access_token !== 'string' ||
      !result.tenant_access_token
    ) {
      throw new Error('credentials');
    }
  } catch {
    if (options.signal?.aborted) {
      throw options.signal.reason;
    }
    throw new Error('飞书应用验证未通过，请检查应用凭据、网络和应用发布状态后重试。');
  }
}
