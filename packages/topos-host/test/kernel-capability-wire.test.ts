import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import {
  pluginPromptFlag,
  type ModelTransport,
  type ModelStreamChunk,
  type TransportRequest,
} from '@topos/core';
import { writeDisabledCapabilities } from '@/capability-state.js';
import { kernelPluginPromptFlagsOf, kernelPluginRuntimeRegistrarOf } from '@/kernel-plugins.js';
import { openWorkspace, provisionModel, withHost } from '@/../test/support.js';

it('真实动态插件直接工具同样遵守能力开关，重新启用后下一轮恢复', async () => {
  const requests: TransportRequest[] = [];
  const transport: ModelTransport = {
    id: 'fixture',
    async *stream(request): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm' };
      yield { type: 'text_delta', text: 'ok' };
      yield { type: 'stop', reason: 'end_turn' };
    },
  };
  await withHost(
    async (host) => {
      await provisionModel(host);
      await openWorkspace(host);
      await kernelPluginRuntimeRegistrarOf(host);
      for (const disabled of [true, false]) {
        await writeDisabledCapabilities(host.process.docs, new Set(disabled ? ['fixture-b'] : []));
        const id = disabled ? 'off' : 'on';
        await host.createSession(id, 'w1');
        const idle = new Promise<void>((resolve) => {
          const stop = host.onEnvelope((event) => {
            if (event.type === 'status' && event.sessionId === id && event.phase === 'idle') {
              stop();
              resolve();
            }
          });
        });
        await host.submit(id, 'test', 'workspace-write');
        await idle;
        expect(requests.at(-1)?.tools?.some((tool) => tool.name === 'fixture_read')).toBe(
          !disabled,
        );
        expect((await kernelPluginPromptFlagsOf(host))[pluginPromptFlag('fixture')]).toBe(
          !disabled,
        );
      }
    },
    {
      transport,
      pluginTrust: async () => true,
      seed: async (home) => {
        const root = path.join(home, 'plugins', 'fixture');
        await mkdir(root, { recursive: true });
        await writeFile(
          path.join(root, 'package.json'),
          JSON.stringify({
            name: 'fixture',
            version: '1.0.0',
            toposKernel: {
              entry: 'index.mjs',
              registers: { capabilities: ['fixture-a', 'fixture-b'], tools: ['fixture_read'] },
            },
          }),
        );
        await writeFile(
          path.join(root, 'index.mjs'),
          `export function activate(registry) {
      registry.addCapability({id:'fixture-a',requires:[]});registry.addCapability({id:'fixture-b',requires:[]});
      registry.addToolExtension(()=>[{name:'fixture_read',description:'读取夹具',inputSchema:{type:'object',properties:{}},execute:async()=>({ok:true,output:'ok'})}]);
    }`,
        );
      },
    },
  );
});
