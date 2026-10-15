import { describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { createPluginContributionRegistry } from '@topos/plugin-runtime';

import { runCli } from '@cli/cli.js';
import { createInProcessConnector } from '@cli/commands/connect.js';
import {
  openProcess as openCliProcess,
  openWorkspace as openCliWorkspace,
} from '@cli/commands/runtime.js';
import { scaffoldWorkspace } from '@cli/commands/scaffold.js';
import { fakeModel, makeHome, saysTurn } from '@cli-test/fixtures/agent-home.js';
import { ToposHost } from '@/host.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import { workspacePluginManifests } from './fixtures/workspace-plugin-manifests.js';

/**
 * 全部官方插件 manifest 声明的工具名——从 `declares.tools` 动态生成，不手写名单：
 * 手写名单会在插件新增工具时静默漏检，而空目录要守的正是「任何一个插件工具都不许出现」。
 */
const STATIC_PLUGIN_TOOLS = workspacePluginManifests().flatMap(({ manifest }) =>
  manifest.declares.tools.map((tool) => tool.id),
);

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function expectNoStaticPluginTools(names: readonly string[]): void {
  expect(STATIC_PLUGIN_TOOLS.length).toBeGreaterThan(0);
  for (const name of STATIC_PLUGIN_TOOLS) {
    expect(names).not.toContain(name);
  }
}

/** 投影进模型的消息里也不许出现任何插件工具名（例如插件提示词节里的工具指引）。 */
function expectNoStaticPluginToolMentions(messages: unknown): void {
  const text = JSON.stringify(messages ?? []);
  for (const name of STATIC_PLUGIN_TOOLS) {
    expect(text).not.toContain(name);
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
  it('CLI 缺席 registry 时同样是零插件贡献，不静态复活 Memory', async () => {
    const temp = makeHome();
    try {
      const model = fakeModel([saysTurn('好')]);
      const code = await runCli(
        ['run', '验证缺席插件目录'],
        { out: () => {}, err: () => {} },
        {
          env: temp.env(),
          homedir: temp.home,
          connect: createInProcessConnector({ modelTransport: model }),
        },
      );

      expect(code).toBe(0);
      expectNoStaticPluginTools(model.requests[0]?.tools?.map((tool) => tool.name) ?? []);
    } finally {
      await temp.cleanup();
    }
  });

  it('CLI 把空目录视为权威输入，不回退安装任何官方插件', async () => {
    const temp = makeHome();
    try {
      const env = temp.env();
      const runtime = openCliProcess({ home: temp.home, env });
      try {
        const workspace = await openCliWorkspace(runtime, {
          userId: 'local',
          workspaceId: 'default',
          createIfMissing: true,
        });
        try {
          await scaffoldWorkspace(workspace);
        } finally {
          workspace.dispose();
        }
      } finally {
        runtime.dispose();
      }
      const model = fakeModel([saysTurn('好')]);
      const code = await runCli(
        ['run', '验证空插件目录'],
        { out: () => {}, err: () => {} },
        {
          env,
          homedir: temp.home,
          connect: createInProcessConnector({
            modelTransport: model,
            pluginContributions: createPluginContributionRegistry(),
          }),
        },
      );

      expect(code).toBe(0);
      expectNoStaticPluginTools(model.requests[0]?.tools?.map((tool) => tool.name) ?? []);
      expectNoStaticPluginToolMentions(model.requests[0]?.messages);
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
    expectNoStaticPluginToolMentions(transport.requests[0]?.messages);
  });

  it('Host 缺席 registry 时同样是零插件贡献，不静态复活 Memory', async () => {
    const transport = recordingTransport();
    await withHost(
      async (host: ToposHost) => {
        await provisionModel(host);
        await openWorkspace(host);
        await host.createSession('s-no-catalog', 'w1');
        await new Promise<void>((resolve, reject) => {
          let running = false;
          const stop = host.onEnvelope((envelope) => {
            if (envelope.type !== 'status') {
              return;
            }
            if (envelope.phase === 'running') {
              running = true;
            } else if (running && envelope.phase === 'error') {
              stop();
              reject(new Error('Host 缺席 registry 的运行失败。'));
            } else if (running && envelope.phase === 'idle') {
              stop();
              resolve();
            }
          });
          void host.submit('s-no-catalog', '验证缺席插件目录', 'workspace-write');
        });
      },
      { transport, pluginCatalog: [] },
    );

    expectNoStaticPluginTools(transport.requests[0]?.tools?.map((tool) => tool.name) ?? []);
  });
});
