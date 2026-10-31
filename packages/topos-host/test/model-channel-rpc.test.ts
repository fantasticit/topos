import { describe, expect, it } from 'vitest';

import { SYSTEM_CONFIG_KEY } from '@topos/core';

import { dispatchControl } from '@/control.js';
import { readModelDoc } from '@/model-doc.js';

import { parseToposPluginManifest } from '@topos/plugin-contract';

import { TEST_PLUGIN_CATALOG } from './capability-fixture.js';
import { withHost as platformWithHost } from './support.js';

/**
 * 声明一格对话模型槽的合成插件。模型绑定的级联清理是平台语义，样本不借任何真实插件的槽键。
 */
const SAMPLE_MANIFEST = parseToposPluginManifest(
  JSON.stringify({
    name: '@fixture/model-slot-sample',
    version: '0.0.1',
    toposPlugin: {
      protocol: '1.0',
      runtime: { entry: 'dist/plugin.js' },
      capability: {
        key: 'sample',
        title: '模型槽样本',
        description: '声明一格对话模型槽的合成插件。',
        defaultEnabled: true,
        dependencies: [],
        requires: [],
        modelSlots: [
          {
            key: 'acme.sample:organizer',
            title: '样本整理模型',
            optional: true,
            requirements: { anyOf: [{ purpose: 'chat', outputModalities: ['text'] }] },
          },
        ],
      },
      declares: {
        tools: [],
        prompts: [],
        controls: [],
        surfaces: [],
        appActions: [],
        events: [],
        interceptors: [],
        backgroundServices: [],
        providedSlots: [],
        consumedSlots: [],
      },
    },
  }),
);

const CATALOG = [
  ...TEST_PLUGIN_CATALOG,
  {
    manifest: SAMPLE_MANIFEST,
    source: 'bundled' as const,
    nativeCapabilities: [],
    packageRoot: '/fixture/model-slot-sample',
    digest: 'fixture:model-slot-sample',
    state: 'active' as const,
  },
];

const withHost: typeof platformWithHost = (run, options = {}) =>
  platformWithHost(run, { pluginCatalog: CATALOG, ...options });

async function rpc(
  host: Parameters<typeof dispatchControl>[0],
  method: string,
  params: Record<string, unknown> = {},
) {
  return dispatchControl(host, { jsonrpc: '2.0', id: 1, method, params });
}

const channel = {
  displayName: '本地推理',
  providerId: 'ollama',
  baseUrl: 'http://127.0.0.1:11434/v1',
  auth: 'none',
};

const chat = (channelId: string, displayName: string) => ({
  channelId,
  displayName,
  remoteModelId: 'llama3.2',
  purpose: 'chat',
  inputModalities: ['text'],
  outputModalities: ['text'],
  defaults: { temperature: 0.2, topP: 0.8, maxOutputTokens: 2048 },
  fillUsage: [],
});

const embedding = (channelId: string, displayName: string) => ({
  ...chat(channelId, displayName),
  remoteModelId: 'embedding-model',
  purpose: 'embedding',
  outputModalities: ['text'],
  defaults: { dimensions: 768 },
});

describe('模型渠道 RPC', () => {
  it('开放用途与插件默认参数原样保存，宿主不维护插件用途白名单', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', channel);
      const channelId = (saved as { result: { id: string } }).result.id;
      const created = await rpc(host, 'model.profile.create-many', {
        profiles: [
          chat(channelId, '默认对话'),
          {
            ...chat(channelId, '语音模型'),
            purpose: 'acme.speech',
            outputModalities: ['audio'],
            defaults: { voice: 'calm' },
          },
        ],
        defaultProfileIndex: 0,
      });
      const listed = await rpc(host, 'model.list');

      expect(created).toHaveProperty('result');
      expect(listed).toMatchObject({
        result: {
          profiles: [
            { purpose: 'chat' },
            {
              purpose: 'acme.speech',
              defaults: { purpose: 'acme.speech', voice: 'calm' },
            },
          ],
        },
      });
    });
  });

  it('渠道密钥只在宿主保存，列表只返回密钥状态', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', {
        ...channel,
        auth: 'bearer',
        apiKey: 'sk-secret',
      });
      const channelId = 'result' in saved ? (saved.result as { id: string }).id : '';
      const listed = await rpc(host, 'model.list');

      expect(JSON.stringify(listed)).not.toContain('sk-secret');
      expect(listed).toMatchObject({
        result: { channels: [{ id: channelId, apiKeySet: true }], profiles: [] },
      });
    });
  });

  it('修改渠道的凭据边界时，禁止隐式沿用旧密钥', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', {
        ...channel,
        auth: 'bearer',
        apiKey: 'old-secret',
      });
      const channelId = (saved as { result: { id: string } }).result.id;

      const refused = await rpc(host, 'model.channel.upsert', {
        ...channel,
        id: channelId,
        providerId: 'custom',
        baseUrl: 'https://127.0.0.1:9443/v1',
        auth: 'bearer',
      });
      const unchanged = await readModelDoc(host.process.docs);
      const accepted = await rpc(host, 'model.channel.upsert', {
        ...channel,
        id: channelId,
        providerId: 'custom',
        baseUrl: 'https://127.0.0.1:9443/v1',
        auth: 'bearer',
        apiKey: 'new-secret',
      });
      const changed = await readModelDoc(host.process.docs);

      expect(refused).toMatchObject({
        error: { data: { code: 'MODEL_CHANNEL_SECRET_CONFIRMATION_REQUIRED' } },
      });
      expect(unchanged.channels[0]).toMatchObject({
        providerId: 'ollama',
        baseUrl: 'http://127.0.0.1:11434/v1',
      });
      expect(unchanged.channelSecrets[channelId]).toBe('old-secret');
      expect(accepted).toHaveProperty('result');
      expect(changed.channels[0]).toMatchObject({
        providerId: 'custom',
        baseUrl: 'https://127.0.0.1:9443/v1',
      });
      expect(changed.channelSecrets[channelId]).toBe('new-secret');
    });
  });

  it('迁移渠道只改显示名称时，缺省提供商与 custom 视为同一凭据边界', async () => {
    await withHost(async (host) => {
      await host.process.docs.write(
        SYSTEM_CONFIG_KEY,
        JSON.stringify({
          version: 1,
          models: {
            currentId: 'legacy-profile',
            profiles: [
              {
                id: 'legacy-profile',
                displayName: '旧模型',
                baseUrl: 'http://127.0.0.1:9443/v1',
                model: 'legacy-chat',
                fillUsage: [],
              },
            ],
            secrets: { 'legacy-profile': 'legacy-secret' },
          },
          workspaces: [],
        }),
      );

      const changed = await rpc(host, 'model.channel.upsert', {
        id: 'channel-legacy-profile',
        displayName: '迁移渠道新名称',
        providerId: 'custom',
        protocol: 'openai-compatible',
        baseUrl: 'http://127.0.0.1:9443/v1',
        auth: 'bearer',
      });
      const stored = await readModelDoc(host.process.docs);

      expect(changed).toHaveProperty('result');
      expect(stored.channels[0]).toMatchObject({
        id: 'channel-legacy-profile',
        displayName: '迁移渠道新名称',
        providerId: 'custom',
      });
      expect(stored.channelSecrets['channel-legacy-profile']).toBe('legacy-secret');
    });
  });

  it('批量创建先完整校验，任一项非法时一条都不写', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', channel);
      const channelId = (saved as { result: { id: string } }).result.id;
      const failed = await rpc(host, 'model.profile.create-many', {
        profiles: [chat(channelId, '重复别名'), chat(channelId, '重复别名')],
        defaultProfileIndex: 0,
      });
      const listed = await rpc(host, 'model.list');

      expect(failed).toHaveProperty('error');
      expect(listed).toMatchObject({ result: { profiles: [] } });
    });
  });

  it('新建拒绝未分类用途和未支持的渠道协议', async () => {
    await withHost(async (host) => {
      const invalidChannel = await rpc(host, 'model.channel.upsert', {
        ...channel,
        protocol: 'unknown',
      });
      const saved = await rpc(host, 'model.channel.upsert', channel);
      const channelId = (saved as { result: { id: string } }).result.id;
      const invalidProfile = await rpc(host, 'model.profile.create-many', {
        profiles: [
          {
            ...chat(channelId, '待分类'),
            purpose: 'unclassified',
            defaults: {},
          },
        ],
      });
      const invalidUrls = await Promise.all(
        ['not-a-url', 'file:///tmp/models'].map((baseUrl) =>
          rpc(host, 'model.channel.upsert', {
            ...channel,
            displayName: `非法端点 ${baseUrl}`,
            baseUrl,
          }),
        ),
      );
      const listed = await rpc(host, 'model.list');

      expect(invalidChannel).toHaveProperty('error');
      expect(invalidUrls.every((reply) => 'error' in reply)).toBe(true);
      expect(invalidProfile).toHaveProperty('error');
      expect(listed).toMatchObject({ result: { profiles: [] } });
    });
  });

  it('同远端模型可批量保存多个变体，并显式指定默认对话模型', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', channel);
      const channelId = (saved as { result: { id: string } }).result.id;
      const created = await rpc(host, 'model.profile.create-many', {
        profiles: [chat(channelId, '严谨'), chat(channelId, '创意')],
        defaultProfileIndex: 0,
      });
      const result = (created as { result: { ids: string[]; currentId: string } }).result;
      const listed = await rpc(host, 'model.list');

      expect(new Set(result.ids).size).toBe(2);
      expect(result.currentId).toBe(result.ids[0]);
      expect(listed).toMatchObject({
        result: {
          currentId: result.ids[0],
          profiles: [
            { remoteModelId: 'llama3.2', displayName: '严谨' },
            { remoteModelId: 'llama3.2', displayName: '创意' },
          ],
        },
      });
    });
  });

  it('Bearer 渠道缺少密钥时不能创建默认模型，且整批不写入', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', { ...channel, auth: 'bearer' });
      const channelId = (saved as { result: { id: string } }).result.id;

      const created = await rpc(host, 'model.profile.create-many', {
        profiles: [chat(channelId, '不可用模型')],
        defaultProfileIndex: 0,
      });
      const listed = await rpc(host, 'model.list');

      expect(created).toHaveProperty('error');
      expect(listed).toMatchObject({ result: { currentId: null, profiles: [] } });
    });
  });

  it('清除 Bearer 密钥后不再把原选择显示为可用默认模型', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', {
        ...channel,
        auth: 'bearer',
        apiKey: 'temporary-key',
      });
      const channelId = (saved as { result: { id: string } }).result.id;
      const created = await rpc(host, 'model.profile.create-many', {
        profiles: [chat(channelId, '原默认模型')],
        defaultProfileIndex: 0,
      });
      const profileId = (created as { result: { ids: string[] } }).result.ids[0]!;

      await rpc(host, 'model.channel.upsert', {
        ...channel,
        id: channelId,
        auth: 'bearer',
        clearApiKey: true,
      });
      const listed = await rpc(host, 'model.list');
      const selected = await rpc(host, 'model.select', { profileId });

      expect(listed).toMatchObject({
        result: { currentId: null, profiles: [{ id: profileId, available: false }] },
      });
      expect(selected).toHaveProperty('error');
      expect((await readModelDoc(host.process.docs)).currentId).toBe(profileId);
    });
  });

  it('失效的落盘默认引用不满足批量创建对有效默认模型的要求', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', {
        ...channel,
        auth: 'bearer',
        apiKey: 'temporary-key',
      });
      const channelId = (saved as { result: { id: string } }).result.id;
      await rpc(host, 'model.profile.create-many', {
        profiles: [chat(channelId, '原默认模型')],
        defaultProfileIndex: 0,
      });
      await rpc(host, 'model.channel.upsert', {
        ...channel,
        id: channelId,
        auth: 'bearer',
        clearApiKey: true,
      });

      const created = await rpc(host, 'model.profile.create-many', {
        profiles: [embedding(channelId, '新增向量模型')],
      });
      const listed = await rpc(host, 'model.list');

      expect(created).toHaveProperty('error');
      expect(listed).toMatchObject({
        result: { currentId: null, profiles: [{ purpose: 'chat' }] },
      });
    });
  });

  it('删除模型返回并清理真实引用，旧单层写入方法不再存在', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', channel);
      const channelId = (saved as { result: { id: string } }).result.id;
      const created = await rpc(host, 'model.profile.create-many', {
        profiles: [chat(channelId, '默认模型')],
        defaultProfileIndex: 0,
      });
      const profileId = (created as { result: { ids: string[] } }).result.ids[0]!;
      await rpc(host, 'plugin.set-model', {
        pluginId: '@fixture/model-slot-sample',
        key: 'acme.sample:organizer',
        profileId,
      });

      const removed = await rpc(host, 'model.profile.remove', { profileId });
      const listed = await rpc(host, 'model.list');
      const legacy = await rpc(host, 'model.upsert', {});

      expect(removed).toMatchObject({
        result: {
          profileIds: [profileId],
          clearedCurrent: true,
          clearedBindings: ['acme.sample:organizer'],
        },
      });
      expect(listed).toMatchObject({ result: { currentId: null, profiles: [] } });
      expect(legacy).toMatchObject({ error: { code: -32601 } });
    });
  });

  it('删除渠道级联删除多个模型、默认选择、能力绑定与渠道密钥', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', {
        ...channel,
        auth: 'bearer',
        apiKey: 'channel-secret',
      });
      const channelId = (saved as { result: { id: string } }).result.id;
      const created = await rpc(host, 'model.profile.create-many', {
        profiles: [chat(channelId, '默认'), chat(channelId, '整理')],
        defaultProfileIndex: 0,
      });
      const ids = (created as { result: { ids: string[] } }).result.ids;
      await rpc(host, 'plugin.set-model', {
        pluginId: '@fixture/model-slot-sample',
        key: 'acme.sample:organizer',
        profileId: ids[1],
      });

      const removed = await rpc(host, 'model.channel.remove', { channelId });
      const listed = await rpc(host, 'model.list');

      expect(removed).toMatchObject({
        result: {
          channelId,
          profileIds: ids,
          clearedCurrent: true,
          clearedBindings: ['acme.sample:organizer'],
        },
      });
      expect(listed).toMatchObject({
        result: { currentId: null, channels: [], profiles: [] },
      });
      expect((await readModelDoc(host.process.docs)).bindings).toEqual({});
      expect(JSON.stringify(listed)).not.toContain('channel-secret');
    });
  });

  it('拒绝把 Embedding 配置选为默认对话模型', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', channel);
      const channelId = (saved as { result: { id: string } }).result.id;
      const created = await rpc(host, 'model.profile.create-many', {
        profiles: [chat(channelId, '对话'), embedding(channelId, '向量')],
        defaultProfileIndex: 0,
      });
      const ids = (created as { result: { ids: string[] } }).result.ids;

      const selected = await rpc(host, 'model.select', { profileId: ids[1] });
      const listed = await rpc(host, 'model.list');

      expect(selected).toHaveProperty('error');
      expect(listed).toMatchObject({ result: { currentId: ids[0] } });
    });
  });

  it('修改分类只清理用户确认过的最新引用，并拒绝并发新增的未确认引用', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', channel);
      const channelId = (saved as { result: { id: string } }).result.id;
      const created = await rpc(host, 'model.profile.create-many', {
        profiles: [chat(channelId, '将改分类')],
        defaultProfileIndex: 0,
      });
      const id = (created as { result: { ids: string[] } }).result.ids[0]!;
      const draft = { id, ...embedding(channelId, '将改分类') };

      const refused = await rpc(host, 'model.profile.update', draft);
      const unchanged = await rpc(host, 'model.list');
      await rpc(host, 'plugin.set-model', {
        pluginId: '@fixture/model-slot-sample',
        key: 'acme.sample:organizer',
        profileId: id,
      });
      const staleConfirmation = await rpc(host, 'model.profile.update', {
        ...draft,
        confirmedIncompatibleReferences: ['默认对话模型'],
      });
      const afterStaleConfirmation = await readModelDoc(host.process.docs);
      const accepted = await rpc(host, 'model.profile.update', {
        ...draft,
        confirmedIncompatibleReferences: ['默认对话模型', '样本整理模型'],
      });
      const changed = await rpc(host, 'model.list');

      expect(refused).toMatchObject({
        error: {
          data: {
            code: 'MODEL_REFERENCES_INCOMPATIBLE',
            references: ['默认对话模型'],
          },
        },
      });
      expect(unchanged).toMatchObject({ result: { currentId: id } });
      expect(staleConfirmation).toMatchObject({
        error: {
          data: {
            code: 'MODEL_REFERENCES_INCOMPATIBLE',
            references: ['默认对话模型', '样本整理模型'],
          },
        },
      });
      expect(afterStaleConfirmation).toMatchObject({
        currentId: id,
        bindings: { 'acme.sample:organizer': id },
      });
      expect(accepted).toMatchObject({
        result: { id, clearedReferences: ['默认对话模型', '样本整理模型'] },
      });
      expect(changed).toMatchObject({
        result: { currentId: null, profiles: [{ id, purpose: 'embedding' }] },
      });
    });
  });

  it('Bearer 渠道没有密钥时目录同步当场拒绝', async () => {
    await withHost(async (host) => {
      const saved = await rpc(host, 'model.channel.upsert', { ...channel, auth: 'bearer' });
      const channelId = (saved as { result: { id: string } }).result.id;

      const catalog = await rpc(host, 'model.catalog.list', { channelId });

      expect(catalog).toHaveProperty('error');
    });
  });

  it('标准模型目录去重排序，并标出同一远端模型已有多少配置', async () => {
    const server = createServer((request, response) => {
      if (request.url === '/v1/models' && request.headers.authorization === 'Bearer catalog-key') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(
          JSON.stringify({
            object: 'list',
            data: [
              { id: 'z-model', object: 'model', created: 1, owned_by: 'local' },
              { id: 'a-model', object: 'model', created: 1, owned_by: 'local' },
              { id: 'a-model', object: 'model', created: 1, owned_by: 'local' },
            ],
          }),
        );
        return;
      }
      response.writeHead(401, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'unauthorized', type: 'auth' } }));
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (address === null || typeof address === 'string') {
      throw new Error('测试服务没有端口');
    }

    try {
      await withHost(async (host) => {
        const saved = await rpc(host, 'model.channel.upsert', {
          ...channel,
          auth: 'bearer',
          apiKey: 'catalog-key',
          baseUrl: `http://127.0.0.1:${String(address.port)}/v1`,
        });
        const channelId = (saved as { result: { id: string } }).result.id;
        await rpc(host, 'model.profile.create-many', {
          profiles: [
            { ...chat(channelId, '目录变体一'), remoteModelId: 'a-model' },
            { ...chat(channelId, '目录变体二'), remoteModelId: 'a-model' },
          ],
          defaultProfileIndex: 0,
        });

        const catalog = await rpc(host, 'model.catalog.list', { channelId });

        const deniedChannel = await rpc(host, 'model.channel.upsert', {
          ...channel,
          displayName: '错误凭证渠道',
          auth: 'bearer',
          apiKey: 'wrong-key',
          baseUrl: `http://127.0.0.1:${String(address.port)}/v1`,
        });
        const denied = await rpc(host, 'model.catalog.list', {
          channelId: (deniedChannel as { result: { id: string } }).result.id,
        });

        expect(catalog).toMatchObject({
          result: {
            entries: [
              { id: 'a-model', ownedBy: 'local', configuredCount: 2 },
              { id: 'z-model', ownedBy: 'local', configuredCount: 0 },
            ],
          },
        });
        expect(denied).toHaveProperty('error');
      });
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error === undefined ? resolve() : reject(error))),
      );
    }
  });
});
import { createServer } from 'node:http';
