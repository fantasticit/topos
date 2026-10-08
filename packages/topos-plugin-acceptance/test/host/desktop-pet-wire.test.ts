import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';
import { DESKTOP_PET_INSTALL_TOOL_NAME, DESKTOP_PET_PLUGIN_ID } from '@topos/plugin-desktop-pet';

import { writeDisabledCapabilities } from '@/capability-state.js';
import { dispatchControl } from '@/control.js';
import type { ToposHost } from '@/host.js';
import { openWorkspace, provisionModel, withHost } from '@host-test/support.js';

import {
  startOfficialPluginRuntimeFixture,
  type OfficialPluginRuntimeFixture,
} from '../fixtures/official-plugin-runtime.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };
let plugins: OfficialPluginRuntimeFixture;

beforeAll(async () => {
  plugins = await startOfficialPluginRuntimeFixture(new Set(['@topos/plugin-desktop-pet']));
});

afterAll(async () => {
  await plugins?.dispose();
});

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'desktop-pet-recording',
    requests,
    async *stream(request): AsyncIterable<ModelStreamChunk> {
      requests.push(request);
      yield { type: 'message_start', messageId: 'desktop-pet-message' };
      yield { type: 'text_delta', text: '已处理。' };
      yield { type: 'stop', reason: 'end_turn' };
      yield { type: 'usage', usage: USAGE };
    },
  };
}

async function toolNames(disabled: boolean): Promise<readonly string[]> {
  const transport = recordingTransport();
  await withHost(
    async (host) => {
      await provisionModel(host);
      if (disabled) {
        await writeDisabledCapabilities(host.process.docs, new Set(['desktop-pet']));
      }
      await openWorkspace(host);
      await host.createSession('desktop-pet-wire', 'w1');
      const idle = new Promise<void>((resolve) => {
        const stop = host.onEnvelope((envelope) => {
          if (envelope.type === 'status' && envelope.phase === 'idle') {
            stop();
            resolve();
          }
        });
      });
      await host.submit('desktop-pet-wire', '创建一个角色资源包', 'workspace-write');
      await idle;
    },
    {
      transport,
      pluginCatalog: plugins.host.catalog,
      pluginContributions: plugins.host.registry,
    },
  );
  return (transport.requests[0]?.tools ?? []).map((tool) => tool.name);
}

function preferencesCall(
  host: ToposHost,
  method: 'desktop-pet.preferences.read' | 'desktop-pet.preferences.write',
  params: Record<string, unknown> = {},
) {
  return dispatchControl(host, {
    jsonrpc: '2.0',
    id: method,
    method: 'plugin.call',
    params: { pluginId: DESKTOP_PET_PLUGIN_ID, method, params },
  });
}

describe('桌面宠物插件经通用宿主边界接线', () => {
  it('偏好控制面只随真实目录 owner 存在，并在 owner 撤销后立即退出', async () => {
    const lifecycle = await startOfficialPluginRuntimeFixture(
      new Set(['@topos/plugin-desktop-pet']),
    );
    try {
      await withHost(
        async (host) => {
          expect(await preferencesCall(host, 'desktop-pet.preferences.read')).toMatchObject({
            error: { data: { code: 'PLUGIN_NOT_FOUND' } },
          });
        },
        { pluginCatalog: [], pluginContributions: lifecycle.host.registry },
      );

      await withHost(
        async (host) => {
          expect(
            await preferencesCall(host, 'desktop-pet.preferences.write', {
              visible: true,
              independent: false,
              selectedPetId: 'mai-senpai',
              scale: 4.01,
            }),
          ).toMatchObject({ error: { code: -32000 } });
          expect(
            await preferencesCall(host, 'desktop-pet.preferences.write', {
              visible: true,
              independent: false,
              selectedPetId: 'mai-senpai',
              scale: 4,
            }),
          ).toMatchObject({ result: { scale: 4 } });
          expect(await preferencesCall(host, 'desktop-pet.preferences.read')).toMatchObject({
            result: { scale: 4 },
          });

          await lifecycle.host.revoke();
          expect(await preferencesCall(host, 'desktop-pet.preferences.read')).toMatchObject({
            error: { data: { code: 'PLUGIN_CONTROL_UNAVAILABLE' } },
          });
        },
        {
          pluginCatalog: lifecycle.host.catalog,
          pluginContributions: lifecycle.host.registry,
        },
      );
    } finally {
      await lifecycle.dispose();
    }
  });

  it('目录只经真实 plugin.call 提供且 Host 不再暴露旧路由', async () => {
    const owner = plugins.host.catalog.find((entry) =>
      entry.manifest.declares.controls.includes('desktop-pet.pets.list'),
    );
    if (owner === undefined) {
      throw new Error('桌面宠物目录 control 未进入真实插件目录。');
    }
    await withHost(
      async (host) => {
        const current = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'plugin-control',
          method: 'plugin.call',
          params: {
            pluginId: owner.manifest.id,
            method: 'desktop-pet.pets.list',
          },
        });
        const legacy = await dispatchControl(host, {
          jsonrpc: '2.0',
          id: 'legacy-control',
          method: 'desktop.pet.list',
        });

        expect(current).toMatchObject({ result: [] });
        expect(legacy).toMatchObject({ error: { data: { code: 'UNKNOWN_METHOD' } } });
      },
      {
        pluginCatalog: plugins.host.catalog,
        pluginContributions: plugins.host.registry,
      },
    );
  });

  it('安装工具只由插件目录贡献，并随能力停用撤销', async () => {
    await expect(toolNames(false)).resolves.toContain(DESKTOP_PET_INSTALL_TOOL_NAME);
    await expect(toolNames(true)).resolves.not.toContain(DESKTOP_PET_INSTALL_TOOL_NAME);
  });
});
