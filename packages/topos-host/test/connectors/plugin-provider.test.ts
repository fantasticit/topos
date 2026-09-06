import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { connectorManagerFor, startConnectorServices } from '@/connectors/wiring.js';
import { handleConnector } from '@/connectors/rpc.js';
import { revokeKernelPluginContributions } from '@/kernel-plugins.js';

import { withHost } from '../support.js';

function plantConnectorPlugin(home: string): {
  readonly closed: string;
  readonly received: string;
} {
  const root = path.join(home, 'plugins', 'acme-chat');
  const closed = path.join(home, 'acme-chat-closed.txt');
  const received = path.join(home, 'acme-chat-credential.json');
  mkdirSync(root, { recursive: true });
  writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'acme-chat',
      version: '1.0.0',
      toposKernel: {
        entry: 'index.mjs',
        registers: { connectors: ['acme-chat'] },
      },
    }),
  );
  writeFileSync(
    path.join(root, 'index.mjs'),
    "import { writeFileSync } from 'node:fs';\n" +
      'export function activate(registry) {\n' +
      '  registry.addConnectorProvider({\n' +
      "    version: '1.0.0',\n" +
      '    definition: {\n' +
      "      id: 'acme-chat', name: 'Acme Chat', description: '测试渠道', auth: 'credentials',\n" +
      '      setup: {\n' +
      "        title: '接入 Acme Chat', instructions: '填写工作区凭据。', senderMode: 'allowlist',\n" +
      '        credentialFields: [\n' +
      "          { key: 'tenant', label: '租户', secret: false, required: true },\n" +
      "          { key: 'accessToken', label: '访问密钥', secret: true, required: true },\n" +
      '        ],\n' +
      '      },\n' +
      "      capabilities: { receiveTasks: true, reply: true, sendProactive: 'supported', groups: false },\n" +
      '    },\n' +
      '    createAdapter() {\n' +
      '      return {\n' +
      '        definition: this.definition, textLimit: 2000,\n' +
      `        authorize: async (id, credential) => { writeFileSync(${JSON.stringify(received)}, JSON.stringify(credential)); return { state: { id, provider: 'acme-chat', status: 'waiting', expiresAt: Date.now() + 60000 }, poll: async () => ({ status: 'waiting' }), close: () => undefined }; },\n` +
      '        receive: async (_credential, cursor) => ({ messages: [], cursor }),\n' +
      '        send: async () => undefined,\n' +
      `        close: () => writeFileSync(${JSON.stringify(closed)}, 'closed'),\n` +
      '      };\n' +
      '    },\n' +
      '  });\n' +
      '}\n',
  );
  return { closed, received };
}

describe('内核插件贡献连接器提供方', () => {
  it('批准后进入连接器目录，撤销后立即停止并保留配置等待恢复', async () => {
    let paths = { closed: '', received: '' };
    await withHost(
      async (host) => {
        const stop = await startConnectorServices(host);
        const manager = connectorManagerFor(host);
        try {
          expect((await manager.list()).catalog.map((one) => one.id)).toContain('acme-chat');
          const auth = (await handleConnector(host, 'connector.auth.begin', {
            provider: 'acme-chat',
            credential: { tenant: 'north', accessToken: 'secret', ignored: 'drop-me' },
          })) as { id: string };
          expect(JSON.parse(readFileSync(paths.received, 'utf8'))).toEqual({
            tenant: 'north',
            accessToken: 'secret',
          });
          await handleConnector(host, 'connector.auth.cancel', { id: auth.id });
          await manager.engine.store.update((state) => {
            state.connections.push({
              id: 'acme-1',
              provider: 'acme-chat',
              name: 'Acme',
              revision: 1,
              workspaceId: 'w1',
              receive: true,
              send: true,
              allowedSenders: ['u1'],
              allowedGroups: [],
              sandboxMode: 'read-only',
              health: 'ready',
            });
          });
          await manager.engine.store.writeSecret('acme-1', { token: 'secret' });

          await revokeKernelPluginContributions(host, 'acme-chat', async () => undefined);

          const listing = await manager.list();
          expect(listing.catalog.map((one) => one.id)).not.toContain('acme-chat');
          expect(listing.connections[0]?.health).toBe('configuration-required');
          expect(existsSync(paths.closed)).toBe(true);
        } finally {
          await stop();
        }
      },
      {
        seed: (home) => {
          paths = plantConnectorPlugin(home);
        },
        pluginTrust: async () => true,
        onPluginNotice: () => undefined,
      },
    );
  });
});
