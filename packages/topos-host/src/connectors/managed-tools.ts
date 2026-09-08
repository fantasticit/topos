import { openMeetingClient } from './tencent-meeting/client.js';
import { openLarkClient } from './lark-cli/client.js';
import { oauthCredentialPath } from './managed-control.js';
import { openManagedSession, assertManagedGeneration } from './managed-session.js';
import { BRAND_NAME } from '../brand.js';
import { verifyFeishuApplication } from './feishu-preflight.js';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { mkdir } from 'node:fs/promises';
import {
  createSdkMcpClient,
  readMcpConfig,
  stableJson,
  type McpClientFactory,
  type McpServerConfig,
  type McpServerDraft,
  type SecretPatch,
} from '@topos/plugin-mcp';

const require = createRequire(import.meta.url);
const PREFIX = 'topos-managed:';
const literal = (value: string): SecretPatch => ({
  operation: 'replace',
  value: { source: 'literal', value },
});

export function managedConnectorDraft(
  provider: string,
  fields: Record<string, unknown>,
): McpServerDraft {
  if (provider !== 'canva' && provider !== 'notion' && provider !== 'feishu') {
    throw new Error('此外部连接器尚不可用。');
  }
  const base = {
    id: `managed-${provider}`,
    name: { feishu: '飞书连接器', notion: 'Notion', canva: 'Canva' }[provider],
    toolApproval: 'ask' as const,
    transport: 'stdio' as const,
    command: `${PREFIX}${provider}`,
    connectTimeoutMs: 180_000,
    callTimeoutMs: 120_000,
  };
  if (provider !== 'feishu') {
    return base;
  }
  const appId = requiredField(fields, 'appId');
  const appSecret = requiredField(fields, 'appSecret');
  return {
    ...base,
    env: {
      APP_ID: literal(appId),
      APP_SECRET: literal(appSecret),
      LARK_TOKEN_MODE: literal('tenant_access_token'),
      LARK_DOMAIN: literal('https://open.feishu.cn'),
    },
  };
}

/** 安装目录在运行时解析；移动免安装包不把旧绝对路径带入配置。 */
export function resolveManagedConnector(
  server: McpServerConfig,
  credentialRoot: string,
): McpServerConfig {
  if (server.transport !== 'stdio' || !server.command.startsWith(PREFIX)) {
    return server;
  }
  if (server.command === `${PREFIX}canva` || server.command === `${PREFIX}notion`) {
    const provider = server.command === `${PREFIX}notion` ? 'notion' : 'canva';
    const root = dirname(require.resolve('mcp-remote/package.json'));
    return {
      ...server,
      command: process.execPath,
      args: [
        join(root, 'dist/proxy.js'),
        provider === 'notion' ? 'https://mcp.notion.com/mcp' : 'https://mcp.canva.com/mcp',
        '--static-oauth-client-metadata',
        JSON.stringify({ client_name: BRAND_NAME }),
      ],
      cwd: credentialRoot,
      env: {
        MCP_REMOTE_CONFIG_DIR: {
          source: 'literal',
          value: oauthCredentialPath(credentialRoot, provider, server.id),
        },
      },
    };
  }
  if (server.command === `${PREFIX}feishu`) {
    const root = dirname(require.resolve('@larksuiteoapi/lark-mcp/package.json'));
    return {
      ...server,
      command: process.execPath,
      args: [join(root, 'dist/cli.js'), 'mcp'],
      cwd: credentialRoot,
      env: {
        ...server.env,
        LARK_TOKEN_MODE: { source: 'literal', value: 'tenant_access_token' },
        LARK_DOMAIN: { source: 'literal', value: 'https://open.feishu.cn' },
      },
    };
  }
  throw new Error('无法识别此受管连接器，请更新应用。');
}

export function managedMcpClientFactory(
  credentialRoot: string,
  docs: Parameters<typeof readMcpConfig>[0],
  allowDisabled = false,
  generation?: number,
): McpClientFactory {
  return async (server, options) => {
    if (server.transport === 'stdio' && server.command.startsWith(PREFIX)) {
      return openManagedSession(credentialRoot, server, options, async (config, current) => {
        if (generation !== undefined) {
          assertManagedGeneration(credentialRoot, config.id, generation);
        }
        const saved = (await readMcpConfig(docs)).servers.find((one) => one.id === config.id);
        if (
          saved === undefined ||
          (!allowDisabled && !saved.enabled) ||
          stableJson({ ...saved, enabled: true }) !== stableJson({ ...config, enabled: true })
        ) {
          throw new Error('连接器配置已变化，请重新连接。');
        }
        current.signal?.throwIfAborted();
        await mkdir(credentialRoot, { recursive: true, mode: 0o700 });
        if (config.transport === 'stdio' && config.command === `${PREFIX}feishu-cli`) {
          return openLarkClient(credentialRoot, config, current);
        }
        if (config.transport === 'stdio' && config.command === `${PREFIX}tencent-meeting`) {
          return openMeetingClient(credentialRoot, config, current);
        }
        await verifyFeishuApplication(config, current);
        return createSdkMcpClient(resolveManagedConnector(config, credentialRoot), current);
      });
    }
    return createSdkMcpClient(server, options);
  };
}

function requiredField(fields: Record<string, unknown>, key: string): string {
  const value = fields[key];
  if (typeof value !== 'string' || !value.trim() || value.length > 8192) {
    throw new Error('请填写有效的飞书应用凭据。');
  }
  return value.trim();
}
