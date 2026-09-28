/** 桌面宠物能力必须由插件开关真正裁掉，而不只是把设置入口藏起来。 */
import { describe, expect, it, vi } from 'vitest';

import type { ModelStreamChunk, ModelTransport, TransportRequest } from '@topos/core';

import { dispatchControl } from '@/control.js';
import { ToposHost } from '@/host.js';

import { openWorkspace, provisionModel, withHost } from './support.js';

const USAGE = { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 };

function recordingTransport(): ModelTransport & { readonly requests: TransportRequest[] } {
  const requests: TransportRequest[] = [];
  return {
    id: 'recording',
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

async function toolsSeenByModel(disabled: boolean): Promise<readonly string[]> {
  const transport = recordingTransport();
  await withHost(
    async (host: ToposHost) => {
      if (disabled) {
        await host.process.docs.write(
          'capabilities/disabled.json',
          JSON.stringify({ ids: ['desktop-pet'] }),
        );
      }
      await provisionModel(host);
      await openWorkspace(host);
      await host.createSession('s-pet', 'w1');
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
        void host.submit('s-pet', '创建一个桌面宠物', 'workspace-write');
      });
    },
    { transport },
  );
  return transport.requests[0]?.tools?.map((tool) => tool.name) ?? [];
}

describe('桌面宠物插件接线', () => {
  it('启用时向模型提供安装工具', async () => {
    expect(await toolsSeenByModel(false)).toContain('desktop_pet_install');
  });

  it('停用时从模型工具面彻底移除桌面宠物能力', async () => {
    expect(await toolsSeenByModel(true)).not.toContain('desktop_pet_install');
  });

  it('停用时桌面控制面不再暴露已安装宠物', async () => {
    await withHost(async (host) => {
      const list = vi.spyOn(host, 'listDesktopPets').mockReturnValue([]);
      await host.process.docs.write(
        'capabilities/disabled.json',
        JSON.stringify({ ids: ['desktop-pet'] }),
      );

      const reply = await dispatchControl(host, {
        jsonrpc: '2.0',
        id: 3,
        method: 'desktop.pet.list',
      });

      expect(reply).toMatchObject({ result: [] });
      expect(list).not.toHaveBeenCalled();
    });
  });
});
