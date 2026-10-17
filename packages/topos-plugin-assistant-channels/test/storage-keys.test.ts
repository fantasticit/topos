/**
 * 落点基线：改走平台的用户层键原语之后，已经写在盘上的数据必须逐字节同址。
 * 下面的字面量就是改动之前插件自己拼出来的键；任何一条漂了，用户的助理档案与连接记录会"消失"。
 */
import { describe, expect, it } from 'vitest';
import { assistantStore } from '@/assistant-store.js';
import { pendingDeliveryKey } from '@/channel-runtime.js';
import { createConnectorStore } from '@/store.js';

function recordingDocs() {
  const memory = new Map<string, string>();
  return {
    memory,
    docs: {
      read: async (key: string) => memory.get(key) ?? null,
      write: async (key: string, value: string) => {
        memory.set(key, value);
      },
    },
  };
}

describe('消息通道的用户层文档落点', () => {
  it('连接记录写在 users/<uid>/connectors/state.json', async () => {
    const { docs, memory } = recordingDocs();
    await createConnectorStore(docs, 'u1').update(() => undefined);
    expect([...memory.keys()]).toEqual(['users/u1/connectors/state.json']);
  });

  it('助理档案写在 users/<uid>/assistants/state.json', async () => {
    const { docs, memory } = recordingDocs();
    await assistantStore(docs, 'u1').select('a');
    expect([...memory.keys()]).toEqual(['users/u1/assistants/state.json']);
  });

  it('投递请求键是 users/<uid>/connectors/results/<sha256>.json', () => {
    expect(pendingDeliveryKey('u1', 'i1')).toMatch(
      /^users\/u1\/connectors\/results\/[0-9a-f]{64}\.json$/u,
    );
  });
});
