import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import { fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import { ToposHost } from '@/host.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

const STATIC_PLUGIN_TOOLS = [
  'work_create',
  'subagent_spawn',
  'team_create',
  'workflow_create',
  'memory_write',
  'artifact_publish',
  'skill_install',
  'theme_apply',
  'wiki_init',
] as const;

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function expectNoStaticPluginTools(names: readonly string[]): void {
  for (const name of STATIC_PLUGIN_TOOLS) {
    expect(names).not.toContain(name);
  }
}

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'empty-catalog-recording',
    requests,
    async *stream(request: TransportRequest): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'm1' };
      yield { type: 'text_delta', text: '好' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

describe('空插件目录', () => {
  it('CLI 把空目录视为权威输入，不回退安装任何官方插件', async () => {
    const temp = makeHome();
    try {
      const model = fakeModel([saysTurn('好')]);
      const code = await runCli(
        ['run', '验证空插件目录'],
        { out: () => {}, err: () => {} },
        {
          env: temp.env(),
          homedir: temp.home,
          connect: createInProcessConnector({
            modelTransport: model,
            pluginContributions: createPluginContributionRegistry(),
          }),
        },
      );

      expect(code).toBe(0);
      expectNoStaticPluginTools(model.requests[0]?.tools?.map((tool) => tool.name) ?? []);
    } finally {
      await temp.cleanup();
    }
  });

  it('Host 把空目录视为权威输入，不回退安装任何官方插件', async () => {
    const transport = recordingTransport();
    await withHost(
      async (host: ToposHost) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-empty-catalog', 'w1');
        await new Promise<void>((resolve) => {
          let running = false;
          const stop = host.onEnvelope((envelope) => {
            if (envelope.type === 'status' && envelope.phase === 'running') {
              running = true;
            }
            if (running && envelope.type === 'status' && envelope.phase === 'idle') {
              stop();
              resolve();
            }
          });
          void host.submit('s-empty-catalog', '验证空插件目录', 'workspace-write');
        });
      },
      {
        transport,
        pluginCatalog: [],
        pluginContributions: createPluginContributionRegistry(),
      },
    );

    expectNoStaticPluginTools(transport.requests[0]?.tools?.map((tool) => tool.name) ?? []);
  });
});
