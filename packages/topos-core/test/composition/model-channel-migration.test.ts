import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  SYSTEM_CONFIG_KEY,
  SYSTEM_CONFIG_VERSION,
  createProcessContext,
  currentModelProfile,
  readSystemConfig,
} from '@/composition';
import { imageGeneratorFor } from '@/composition/image-gen-port';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});

async function readLegacy(models: Record<string, unknown>) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-model-migration-'));
  homes.push(home);
  const runtime = createProcessContext({ home });
  await runtime.docs.write(
    SYSTEM_CONFIG_KEY,
    JSON.stringify({ version: 1, models, workspaces: [] }),
  );
  try {
    return await readSystemConfig(runtime.docs);
  } finally {
    runtime.dispose();
  }
}

function legacyProfile(id: string, baseUrl: string, model = id) {
  return { id, displayName: id, baseUrl, model, fillUsage: [], contextWindow: 8192 };
}

describe('模型配置 v1 → v2', () => {
  it.each([
    ['公网端点', 'https://api.openai.com/v1'],
    ['环回地址', 'http://127.0.0.1:11434/v1'],
    ['私有网段', `http://${['192', '168', '20', '8'].join('.')}:11434/v1`],
    ['IPv6 环回地址', 'http://[::1]:11434/v1'],
    ['容器宿主地址', 'http://host.docker.internal:11434/v1'],
    ['容器服务名', 'http://ollama:11434/v1'],
  ])('旧配置指向%s且没有密钥时迁移为无需认证', async (_kind, baseUrl) => {
    const config = await readLegacy({
      currentId: 'local',
      profiles: [legacyProfile('local', baseUrl)],
      secrets: {},
    });

    expect(config.models.channels[0]?.auth).toBe('none');
    expect(currentModelProfile(config.models)?.profile.auth).toBe('none');
    expect(currentModelProfile(config.models)?.apiKey).toBe('');
  });

  it('旧配置保存了密钥时迁移为 Bearer 认证', async () => {
    const config = await readLegacy({
      currentId: 'cloud',
      profiles: [legacyProfile('cloud', 'https://api.openai.com/v1')],
      secrets: { cloud: 'saved-key' },
    });

    expect(config.models.channels[0]?.auth).toBe('bearer');
    expect(currentModelProfile(config.models)?.apiKey).toBe('saved-key');
  });

  it('旧配置只有空白密钥时仍按原语义迁移为无需认证', async () => {
    const config = await readLegacy({
      currentId: 'local',
      profiles: [legacyProfile('local', 'http://ollama:11434/v1')],
      secrets: { local: '   ' },
    });

    expect(config.models.channels[0]?.auth).toBe('none');
    expect(currentModelProfile(config.models)?.profile.auth).toBe('none');
  });

  it('按规范化端点和完全相同的密钥合并渠道，并保持模型 id 与引用不变', async () => {
    const config = await readLegacy({
      currentId: 'p1',
      bindings: {
        'topos.memory:organizer': 'p2',
        'topos.memory:embedding': 'p3',
      },
      profiles: [
        legacyProfile('p1', 'HTTPS://LOCALHOST:9443/v1/'),
        legacyProfile('p2', 'https://localhost:9443/v1'),
        legacyProfile('p3', 'https://localhost:9443/v1'),
      ],
      secrets: { p1: 'same', p2: 'same', p3: 'different' },
    });

    expect(config.version).toBe(SYSTEM_CONFIG_VERSION);
    expect(config.models.channels.map(({ id, displayName }) => [id, displayName])).toEqual([
      ['channel-p1', 'localhost'],
      ['channel-p3', 'localhost (2)'],
    ]);
    expect(config.models.channelSecrets).toEqual({
      'channel-p1': 'same',
      'channel-p3': 'different',
    });
    expect(
      config.models.profiles.map(({ id, channelId, purpose }) => [id, channelId, purpose]),
    ).toEqual([
      ['p1', 'channel-p1', 'chat'],
      ['p2', 'channel-p1', 'chat'],
      ['p3', 'channel-p3', 'embedding'],
    ]);
    expect(config.models.currentId).toBe('p1');
    expect(config.models.bindings['topos.memory:embedding']).toBe('p3');
  });

  it('无引用或同时承担冲突用途的旧档案迁移为未分类，但保留已有引用', async () => {
    const config = await readLegacy({
      currentId: 'conflict',
      bindings: { 'topos.memory:embedding': 'conflict' },
      profiles: [
        legacyProfile('conflict', 'http://127.0.0.1:9001/v1'),
        legacyProfile('unused', 'http://127.0.0.1:9001/v1'),
      ],
      secrets: { conflict: 'key', unused: 'key' },
    });

    expect(config.models.profiles.map(({ id, purpose }) => [id, purpose])).toEqual([
      ['conflict', 'unclassified'],
      ['unused', 'unclassified'],
    ]);
    expect(config.models.currentId).toBe('conflict');
    expect(config.models.bindings['topos.memory:embedding']).toBe('conflict');
  });

  it('冲突用途的旧 Gemini 生图绑定仍沿用 chat 端点', async () => {
    const config = await readLegacy({
      currentId: 'gemini',
      bindings: {
        'topos.image-generation': 'gemini',
        'topos.memory:embedding': 'gemini',
      },
      profiles: [legacyProfile('gemini', 'http://127.0.0.1:9002/v1', 'gemini-2.5-flash-image')],
      secrets: { gemini: 'key' },
    });
    const urls: string[] = [];
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const generate = imageGeneratorFor(config.models, 'topos.image-generation', {
      fetchImpl: (async (url: string | URL | Request) => {
        urls.push(String(url));
        return new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  images: [
                    { image_url: { url: `data:image/png;base64,${png.toString('base64')}` } },
                  ],
                },
              },
            ],
          }),
        );
      }) as typeof fetch,
    });

    await generate?.({ prompt: '迁移后的请求' });

    expect(config.models.profiles[0]).toMatchObject({
      purpose: 'unclassified',
      legacyImageGenerationRoute: 'chat',
    });
    expect(urls).toEqual(['http://127.0.0.1:9002/v1/chat/completions']);
  });
});
