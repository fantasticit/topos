import { createServer, type Server } from 'node:http';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { readModelDoc } from '@/model-doc.js';
import { dispatchControl } from '@/control.js';
import { enableModelKnowledgeUpdates, modelKnowledgeOf } from '@/model-knowledge.js';

import { withHost } from './support.js';

type Host = Parameters<typeof dispatchControl>[0];

const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map((server) => new Promise((resolve) => server.close(resolve))),
  );
});

async function endpoint(listing: unknown, status = 200): Promise<string> {
  const server = createServer((_request, response) => {
    response.writeHead(status, { 'content-type': 'application/json' });
    response.end(JSON.stringify(listing));
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('测试服务没有端口');
  }
  return `http://127.0.0.1:${String(address.port)}/v1`;
}

const FIXTURE = JSON.stringify({
  openai: {
    models: {
      'acme-chat': {
        name: 'Acme Chat',
        reasoning: true,
        reasoning_options: [{ type: 'effort', values: ['low', 'high'] }],
        tool_call: true,
        modalities: { input: ['text', 'image'], output: ['text'] },
        limit: { context: 500000, output: 64000 },
      },
      'acme-tts': { type: 'speech', modalities: { input: ['text'], output: ['audio'] } },
    },
  },
  relay: {
    models: {
      'relay-only': {
        reasoning: true,
        reasoning_options: [{ type: 'effort', values: ['high'] }],
        modalities: { input: ['text'], output: ['text'] },
        limit: { context: 2048, output: 512 },
      },
    },
  },
});

/** 用假下载把资料库换成固定数据，用例不随内置快照变化。 */
async function useFixture(host: Host) {
  enableModelKnowledgeUpdates(host, async () => new Response(FIXTURE, { status: 200 }));
  await modelKnowledgeOf(host).refresh();
  /* 刚更新过，读取时不会再触发后台请求。 */
}

async function call<Result>(host: Host, method: string, params: Record<string, unknown> = {}) {
  const reply = (await dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params })) as {
    result?: Result;
    error?: { message: string; data?: unknown };
  };
  if (reply.error !== undefined) {
    throw Object.assign(new Error(reply.error.message), { data: reply.error.data });
  }
  return reply.result as Result;
}

interface Listing {
  readonly entries: readonly Record<string, unknown>[];
  readonly degraded?: string;
  readonly catalogVersion: string;
}

const chatProfile = (channelId: string, remoteModelId: string) => ({
  channelId,
  displayName: remoteModelId,
  remoteModelId,
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: {},
  fillUsage: [],
});

async function addChannel(host: Host, baseUrl: string, providerId = 'openai') {
  const { id } = await call<{ id: string }>(host, 'model.channel.upsert', {
    displayName: providerId,
    providerId,
    baseUrl,
    auth: 'none',
  });
  return id;
}

describe('model.catalog.probe', () => {
  it('用表单里的连接读取候选，且不写配置', async () => {
    await withHost(async (host) => {
      await useFixture(host);
      const before = await readModelDoc(host.process.docs);
      const baseUrl = await endpoint({ data: [{ id: 'acme-chat', context_length: 900000 }] });
      const listing = await call<Listing>(host, 'model.catalog.probe', {
        baseUrl,
        auth: 'none',
        providerId: 'openai',
      });
      expect(listing.entries).toEqual([
        expect.objectContaining({
          id: 'acme-chat',
          displayName: 'Acme Chat',
          kind: 'chat',
          purpose: 'chat',
          hasConsumer: true,
          contextWindow: 900000,
          maxOutputTokens: 64000,
          configuredCount: 0,
          sources: expect.objectContaining({ contextWindow: 'endpoint', kind: 'catalog' }),
          suggestedThinking: expect.objectContaining({ mapping: 'reasoning_effort' }),
        }),
      ]);
      expect(await readModelDoc(host.process.docs)).toEqual(before);
    });
  });

  it('缺密钥时拒绝，且不发请求', async () => {
    await withHost(async (host) => {
      await expect(
        call(host, 'model.catalog.probe', { baseUrl: 'http://127.0.0.1:1/v1', auth: 'bearer' }),
      ).rejects.toThrow();
    });
  });

  it('地址不合法时拒绝', async () => {
    await withHost(async (host) => {
      await expect(
        call(host, 'model.catalog.probe', { baseUrl: 'not-a-url', auth: 'none' }),
      ).rejects.toThrow();
    });
  });
});

describe('model.catalog.list', () => {
  it('语音模型归入无消费者，用途不是对话', async () => {
    await withHost(async (host) => {
      await useFixture(host);
      const channelId = await addChannel(host, await endpoint({ data: [{ id: 'acme-tts' }] }));
      const listing = await call<Listing>(host, 'model.catalog.list', { channelId });
      expect(listing.entries[0]).toMatchObject({
        kind: 'speech',
        purpose: 'speech',
        hasConsumer: false,
      });
    });
  });

  it('未识别的模型没有用途', async () => {
    await withHost(async (host) => {
      await useFixture(host);
      const channelId = await addChannel(host, await endpoint({ data: [{ id: 'mystery-1' }] }));
      const listing = await call<Listing>(host, 'model.catalog.list', { channelId });
      expect(listing.entries[0]).toMatchObject({ kind: 'unknown', hasConsumer: true });
      expect(listing.entries[0]).not.toHaveProperty('purpose');
    });
  });

  it('端点失败但资料库收录时降级列出候选', async () => {
    await withHost(async (host) => {
      await useFixture(host);
      const channelId = await addChannel(host, await endpoint({ error: 'boom' }, 400));
      const listing = await call<Listing>(host, 'model.catalog.list', { channelId });
      expect(listing.entries.map((entry) => entry.id)).toEqual(['acme-chat', 'acme-tts']);
      expect(listing.degraded).toEqual(expect.any(String));
    });
  });

  it('失败原因是用户读得懂的一句话，不带服务端原文', async () => {
    await withHost(async (host) => {
      await useFixture(host);
      const denied = { error: { message: 'Authentication Fails request_id: abc' } };
      const channelId = await addChannel(host, await endpoint(denied, 401));
      const listing = await call<Listing>(host, 'model.catalog.list', { channelId });
      expect(listing.degraded).toBe('服务拒绝了 API 密钥');
    });
  });

  it('资料库未收录时同样只抛这句话', async () => {
    await withHost(async (host) => {
      await useFixture(host);
      const channelId = await addChannel(host, await endpoint({ error: 'x' }, 404), 'custom');
      await expect(call(host, 'model.catalog.list', { channelId })).rejects.toThrow(
        /^服务未提供模型目录接口$/u,
      );
    });
  });

  it('端点失败且资料库未收录时如实报错', async () => {
    await withHost(async (host) => {
      await useFixture(host);
      const channelId = await addChannel(host, await endpoint({ error: 'boom' }, 400), 'custom');
      await expect(call(host, 'model.catalog.list', { channelId })).rejects.toThrow();
    });
  });
});

describe('model.catalog.resolve', () => {
  it('手动输入的 ID 查资料库，不访问端点', async () => {
    await withHost(async (host) => {
      await useFixture(host);
      const fetchSpy = vi.spyOn(globalThis, 'fetch');
      const resolved = await call<{ entries: readonly Record<string, unknown>[] }>(
        host,
        'model.catalog.resolve',
        { ids: ['acme-chat', 'never-seen'], providerId: 'openai' },
      );
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
      expect(resolved.entries[0]).toMatchObject({
        id: 'acme-chat',
        purpose: 'chat',
        contextWindow: 500000,
        configuredCount: 0,
      });
      expect(resolved.entries[1]).toMatchObject({ id: 'never-seen', kind: 'unknown' });
      expect(resolved.entries[1]?.purpose).toBeUndefined();
    });
  });

  it('ids 不是字符串数组时拒绝', async () => {
    await withHost(async (host) => {
      await expect(call(host, 'model.catalog.resolve', { ids: 'acme-chat' })).rejects.toThrow();
    });
  });
});

describe('自动更新开关', () => {
  it('缺省开启；读取模型时触发，读取列表不触发', async () => {
    await withHost(async (host) => {
      const fetcher = vi.fn(async () => new Response(FIXTURE, { status: 200 }));
      enableModelKnowledgeUpdates(host, fetcher);
      await call(host, 'model.list');
      expect(fetcher).not.toHaveBeenCalled();
      const baseUrl = await endpoint({ data: [] });
      await call(host, 'model.catalog.probe', { baseUrl, auth: 'none' });
      await modelKnowledgeOf(host).idle();
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
  });

  it('关闭后读取模型不出网，立即更新仍可用', async () => {
    await withHost(async (host) => {
      const fetcher = vi.fn(async () => new Response(FIXTURE, { status: 200 }));
      enableModelKnowledgeUpdates(host, fetcher);
      const status = await call<{ autoUpdate: boolean }>(host, 'model.knowledge.set-auto-update', {
        enabled: false,
      });
      expect(status.autoUpdate).toBe(false);
      const baseUrl = await endpoint({ data: [] });
      await call(host, 'model.catalog.probe', { baseUrl, auth: 'none' });
      await modelKnowledgeOf(host).idle();
      expect(fetcher).not.toHaveBeenCalled();
      await call(host, 'model.knowledge.refresh');
      expect(fetcher).toHaveBeenCalledTimes(1);
    });
  });

  it('关闭状态写进配置，重启后仍然关闭', async () => {
    await withHost(async (host) => {
      await call(host, 'model.knowledge.set-auto-update', { enabled: false });
      expect((await readModelDoc(host.process.docs)).catalogAutoUpdate).toBe(false);
      expect(await call(host, 'model.knowledge.status')).toMatchObject({ autoUpdate: false });
    });
  });
});

interface ListedProfile {
  readonly id: string;
  readonly contextWindow?: number;
  readonly purpose: string;
  readonly suggestion?: Record<string, unknown>;
  readonly knowledge?: {
    readonly sources: Record<string, string>;
    readonly dismissed?: readonly string[];
  };
}

describe('存量补全', () => {
  async function seeded(host: Host, ids: readonly string[]) {
    await useFixture(host);
    const channelId = await addChannel(host, await endpoint({ data: [] }));
    const created = await call<{ ids: readonly string[] }>(host, 'model.profile.create-many', {
      profiles: ids.map((id) => chatProfile(channelId, id)),
      defaultProfileIndex: 0,
    });
    return { channelId, ids: created.ids };
  }

  const profilesOf = async (host: Host) =>
    (await call<{ profiles: readonly ListedProfile[] }>(host, 'model.list')).profiles;

  it('升级后配置不变，model.list 只给建议', async () => {
    await withHost(async (host) => {
      await seeded(host, ['acme-chat']);
      const before = await readModelDoc(host.process.docs);
      const [profile] = await profilesOf(host);
      expect(profile?.contextWindow).toBeUndefined();
      expect(profile?.suggestion).toMatchObject({
        contextWindow: 500000,
        sources: { contextWindow: 'catalog' },
      });
      expect(await readModelDoc(host.process.docs)).toEqual(before);
    });
  });

  it('model.list 带资料库状态', async () => {
    await withHost(async (host) => {
      await useFixture(host);
      const listed = await call<{ knowledge: Record<string, unknown> }>(host, 'model.list');
      expect(listed.knowledge).toMatchObject({
        version: expect.any(String),
        updatedAt: expect.any(String),
        autoUpdate: true,
      });
    });
  });

  it('确认后写入选中字段，一次写盘，未选字段不动', async () => {
    await withHost(async (host) => {
      const { ids } = await seeded(host, ['acme-chat', 'relay-only']);
      const result = await call<{ applied: number }>(host, 'model.profile.apply-knowledge', {
        items: [
          { profileId: ids[0], fields: ['contextWindow', 'knowledge'] },
          { profileId: ids[1], fields: ['contextWindow'] },
        ],
      });
      expect(result.applied).toBe(2);
      const doc = await readModelDoc(host.process.docs);
      const first = doc.profiles.find((one) => one.id === ids[0]);
      expect(first).toMatchObject({
        contextWindow: 500000,
        inputModalities: ['text'],
        knowledge: {
          maxOutputTokens: 64000,
          sources: { contextWindow: 'catalog', maxOutputTokens: 'catalog' },
        },
      });
      expect(first?.thinking).toBeUndefined();
      expect(doc.profiles.find((one) => one.id === ids[1])?.knowledge?.sources).toEqual({
        contextWindow: 'canonical',
      });
    });
  });

  it('未勾选的字段记为已忽略，保留建议但不再提醒，之后仍可写入', async () => {
    await withHost(async (host) => {
      const { ids } = await seeded(host, ['relay-only']);
      await call(host, 'model.profile.apply-knowledge', {
        items: [{ profileId: ids[0], fields: ['knowledge'], dismissed: ['contextWindow'] }],
      });
      const [dismissed] = await profilesOf(host);
      expect(dismissed?.contextWindow).toBeUndefined();
      expect(dismissed?.knowledge?.dismissed).toEqual(['contextWindow']);
      expect(dismissed?.suggestion?.contextWindow).toBe(2048);

      await call(host, 'model.profile.apply-knowledge', {
        items: [{ profileId: ids[0], fields: ['knowledge', 'contextWindow'] }],
      });
      const [applied] = await profilesOf(host);
      expect(applied?.contextWindow).toBe(2048);
      expect(applied?.knowledge?.dismissed ?? []).toEqual([]);
    });
  });

  it('用户手动改过的字段不被补全覆盖', async () => {
    await withHost(async (host) => {
      const { ids, channelId } = await seeded(host, ['acme-chat']);
      await call(host, 'model.profile.update', {
        ...chatProfile(channelId, 'acme-chat'),
        id: ids[0],
        inputModalities: ['text', 'audio'],
      });
      const [listed] = await profilesOf(host);
      expect(listed?.knowledge?.sources.inputModalities).toBe('manual');
      expect(listed?.suggestion).not.toHaveProperty('inputModalities');
      await call(host, 'model.profile.apply-knowledge', {
        items: [{ profileId: ids[0], fields: ['inputModalities'] }],
      });
      const doc = await readModelDoc(host.process.docs);
      expect(doc.profiles[0]?.inputModalities).toEqual(['text', 'audio']);
    });
  });

  it('补全让默认模型不兼容时先要确认，确认后解除引用', async () => {
    await withHost(async (host) => {
      const { ids } = await seeded(host, ['acme-tts']);
      const items = [{ profileId: ids[0], fields: ['purpose'] }];
      await expect(call(host, 'model.profile.apply-knowledge', { items })).rejects.toThrow();
      expect((await readModelDoc(host.process.docs)).profiles[0]?.purpose).toBe('chat');
      const result = await call<{ clearedReferences: readonly string[] }>(
        host,
        'model.profile.apply-knowledge',
        { items, confirmedIncompatibleReferences: ['默认对话模型'] },
      );
      expect(result.clearedReferences).toEqual(['默认对话模型']);
      const doc = await readModelDoc(host.process.docs);
      expect(doc.profiles[0]?.purpose).toBe('speech');
      expect(doc.currentId).toBeNull();
    });
  });

  it('资料随批量创建保存，改名后仍在', async () => {
    await withHost(async (host) => {
      await useFixture(host);
      const channelId = await addChannel(host, await endpoint({ data: [] }));
      const knowledge = { toolCalls: true, sources: { toolCalls: 'catalog' } };
      const { ids } = await call<{ ids: readonly string[] }>(host, 'model.profile.create-many', {
        profiles: [{ ...chatProfile(channelId, 'acme-chat'), knowledge }],
        defaultProfileIndex: 0,
      });
      await call(host, 'model.profile.update', {
        ...chatProfile(channelId, 'acme-chat'),
        id: ids[0],
        displayName: '新名字',
        knowledge,
      });
      const doc = await readModelDoc(host.process.docs);
      expect(doc.profiles[0]?.knowledge).toEqual(knowledge);
    });
  });
});
