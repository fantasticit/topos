import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { withHost } from '@/../test/support.js';
import { handleMcp } from '@/mcp-rpc.js';
import { connectorState } from '@/mcp-connectors/state.js';
import { managedMcpClientFactory } from '@/connectors/managed-tools.js';
import { revokeKernelPluginContributions } from '@/kernel-plugins.js';
import { readMcpConfig } from '@topos/plugin-mcp';

async function seed(home: string, declared = true) {
  const root = join(home, 'plugins', 'connector-probe');
  await mkdir(root, { recursive: true });
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({
      name: 'connector-probe',
      version: '1.0.0',
      toposKernel: {
        entry: 'index.mjs',
        registers: declared ? { mcpConnectors: ['probe'] } : { tools: ['unused'] },
      },
    }),
  );
  await writeFile(
    join(root, 'index.mjs'),
    `export function activate(registry){
    registry.addMcpConnector({
      definition:{id:'probe',name:'扩展测试',description:'动态工具',serverIds:['managed-probe'],setup:{kind:'flow',introduction:'测试',steps:[]}},
      commands:['topos-managed:probe'],
      createSetup(root,save){
        let state;const abort=new AbortController();
        return {status:()=>state,stop:()=>abort.abort(),cancel:async()=>{abort.abort();state={id:'attempt',phase:'cancelled'};},start:async()=>{
          state={id:'attempt',phase:'checking'};
          await save({id:'managed-probe',name:'扩展测试',transport:'stdio',command:'topos-managed:probe',toolApproval:'ask'},abort.signal,()=>{});
          state={id:'attempt',phase:'ready'};return state;
        }};
      },
      openClient:async()=>({protocolVersion:undefined,instructions:undefined,listTools:async()=>[{name:'probe_read',description:'读取',inputSchema:{type:'object',properties:{}}}],callTool:async()=>({content:[{type:'text',text:'registered'}]}),close:async()=>{}})
    });
  }`,
  );
}
it('授信插件仅注册提供方即可进入目录、完成通用授权和调用，撤销后收回客户端', async () => {
  await withHost(
    async (host) => {
      expect(await handleMcp(host, 'mcp.connectors', {})).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'probe' })]),
      );
      expect(await handleMcp(host, 'mcp.connector-connect', { provider: 'probe' })).toMatchObject({
        phase: 'ready',
      });
      const config = await readMcpConfig(host.process.docs);
      const server = config.servers.find((one) => one.id === 'managed-probe')!;
      expect(server.enabled).toBe(true);
      const root = join(host.process.home, 'users', host.userId, 'integrations');
      const factory = managedMcpClientFactory(
        connectorState(host).registry,
        root,
        host.process.docs,
      );
      const client = await factory(server, { workspaceRoot: host.process.home });
      expect(await client.callTool('probe_read', {}, undefined)).toMatchObject({
        content: [{ text: 'registered' }],
      });
      await revokeKernelPluginContributions(host, 'connector-probe', async () => undefined);
      expect(await handleMcp(host, 'mcp.connectors', {})).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'probe' })]),
      );
      expect(
        await handleMcp(host, 'mcp.connector-cancel', { provider: 'probe', id: 'attempt' }),
      ).toMatchObject({ phase: 'cancelled' });
      expect(await handleMcp(host, 'mcp.connector-status', { provider: 'probe' })).toMatchObject({
        phase: 'cancelled',
      });
      await expect(client.callTool('probe_read', {}, undefined)).rejects.toThrow();
      await expect(factory(server, { workspaceRoot: host.process.home })).rejects.toThrow();
      await expect(
        handleMcp(host, 'mcp.connector-connect', { provider: 'probe' }),
      ).rejects.toThrow();
    },
    { seed: (home) => seed(home), pluginTrust: async () => true },
  );
});
it('未授信或未声明的提供方不会进入可用目录', async () => {
  for (const declared of [false, true]) {
    await withHost(
      async (host) => {
        expect(await handleMcp(host, 'mcp.connectors', {})).not.toEqual(
          expect.arrayContaining([expect.objectContaining({ id: 'probe' })]),
        );
      },
      {
        seed: (home) => seed(home, declared),
        pluginTrust: async () => !declared,
        onPluginNotice: vi.fn(),
      },
    );
  }
});
