/**
 * **升级上来的机器不许静默失效。**
 *
 * `config.json` 里从前有两格具名指针（`visionId` / `imageGenId`）。它们换成了一张通用
 * 绑定表，而**已经配过的机器一次重配都不该做**——那正是本仓最忌讳的形态：功能看着还在，
 * 一用才发现没了，而中间没有任何一处说过话。
 *
 * 归一的落点是 `modelsOf`（`readSystemConfig` 内部），**全仓唯一一处把 JSON 变成
 * `ModelProfileDoc` 的地方**。这个用例守着落点选对了：判据是「从盘上读出来的那份里
 * 已经是新形态」，而不是某个消费者自己会读两处——后者是"第二个真相"的标准形态。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  LEGACY_MODEL_BINDINGS,
  SYSTEM_CONFIG_KEY,
  createProcessContext,
  readSystemConfig,
} from '@/composition';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

const PROFILES = [
  {
    id: 'seeing',
    displayName: '甲',
    baseUrl: 'http://127.0.0.1:9',
    model: 'qwen-vl',
    fillUsage: [],
  },
  {
    id: 'drawing',
    displayName: '乙',
    baseUrl: 'http://127.0.0.1:9',
    model: 'gpt-image-1',
    fillUsage: [],
  },
];

async function readRaw(raw: Record<string, unknown>) {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-legacy-'));
  homes.push(home);
  const runtime = createProcessContext({ home });
  try {
    await runtime.docs.write(SYSTEM_CONFIG_KEY, JSON.stringify(raw));
    return (await readSystemConfig(runtime.docs)).models;
  } finally {
    runtime.dispose();
  }
}

function legacyConfig(models: Record<string, unknown>) {
  return { version: 1, models: { currentId: null, profiles: PROFILES, secrets: {}, ...models } };
}

describe('旧的两格指针', () => {
  it('读盘时折进绑定表——升级上来的机器不必重配', async () => {
    const doc = await readRaw(legacyConfig({ visionId: 'seeing', imageGenId: 'drawing' }));

    expect(doc.bindings).toEqual({
      [LEGACY_MODEL_BINDINGS.visionId]: 'seeing',
      [LEGACY_MODEL_BINDINGS.imageGenId]: 'drawing',
    });
  });

  it('只配过其中一格的机器，另一格照旧是没指派', async () => {
    const doc = await readRaw(legacyConfig({ visionId: 'seeing' }));

    expect(doc.bindings).toEqual({ [LEGACY_MODEL_BINDINGS.visionId]: 'seeing' });
  });

  it('取消过指派的旧机器（两格是 null）读出来就是没指派，不是一个空字符串', async () => {
    const doc = await readRaw(legacyConfig({ visionId: null, imageGenId: null }));

    expect(doc.bindings).toEqual({});
  });

  /**
   * **新表优先。** 用户在新界面上改过一次之后，旧字段仍然躺在 `config.json` 里
   * （它要等下一次写入才被抹掉）。旧的覆盖新的话，现象是用户每改一次、重启一次就被
   * 改回去一次——比静默失效更难查，因为它看起来像"没保存成功"。
   */
  it('绑定表里已经有的那一格不许被旧字段改回去', async () => {
    const doc = await readRaw(
      legacyConfig({
        visionId: 'seeing',
        bindings: { [LEGACY_MODEL_BINDINGS.visionId]: 'drawing' },
      }),
    );

    expect(doc.bindings[LEGACY_MODEL_BINDINGS.visionId]).toBe('drawing');
  });

  it('归一是幂等的：读出来的那份再存回去、再读一遍，结果一样', async () => {
    const once = await readRaw(legacyConfig({ visionId: 'seeing' }));
    const twice = await readRaw({ version: 1, models: once });

    expect(twice.bindings).toEqual(once.bindings);
  });
});
