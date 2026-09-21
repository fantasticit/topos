/**
 * **上一次检查的结论要留下来，连同它是什么时候得出的。**
 *
 * 「这个命令行程序在本机装没装、登没登录」是一件**会过期**的事实：用户可能卸载了、
 * 换了路径、退了登录。所以正确的记法不是一个孤零零的状态词，而是**状态 + 观测时刻**——
 * 少了后者，界面要么谎称"从来没查过"（现状），要么谎称"现在就是这样"。
 *
 * 存的是**观测**不是配置，因此有两条与配置相反的规矩：
 *
 *  - **坏了就丢，不抛异常**。配置读不动该拦住用户，观测读不动只该当作"没查过"——
 *    一条写坏的缓存不该让整页打不开。
 *  - **程序路径一改，旧结论立即作废**。那条记录说的是**那个**程序，不是这个。
 */
import { describe, expect, it } from 'vitest';
import type { DocStore } from '@topos/core';
import {
  externalConfigOf,
  readExternalConfig,
  recordExternalCheck,
  removeExternalProfile,
  upsertExternalProfile,
} from '@/config.js';
import type { AgentAvailability } from '@/check.js';

function memoryDocs(): DocStore {
  const documents = new Map<string, string>();
  return {
    async read(key: string) {
      return documents.get(key) ?? null;
    },
    async write(key: string, value: string) {
      documents.set(key, value);
    },
    async exists(key: string) {
      return documents.has(key);
    },
    async delete(key: string) {
      return documents.delete(key);
    },
    async list(prefix = '') {
      return [...documents.keys()].filter((key) => key.startsWith(prefix));
    },
    async runExclusive<T>(_key: string, action: () => Promise<T>) {
      return action();
    },
  };
}

async function recordCheck(docs: DocStore, check: AgentAvailability) {
  const profile = (await readExternalConfig(docs)).profiles.find(
    (item) => item.id === check.profileId,
  )!;
  return recordExternalCheck(docs, check, profile);
}

it('检查期间只改名称与启停，受检配置仍匹配并保留新配置', async () => {
  const docs = memoryDocs();
  const snapshot = (await readExternalConfig(docs)).profiles.find((item) => item.id === 'claude')!;
  await upsertExternalProfile(docs, { ...snapshot, name: '本机执行', enabled: false });
  const saved = await recordExternalCheck(docs, availability(), snapshot);
  expect(saved.checks).toEqual([availability()]);
  expect(saved.profiles.find((item) => item.id === snapshot.id)).toMatchObject({
    name: '本机执行',
    enabled: false,
  });
});

it.each(['command', 'model', 'effort', 'provider', 'removed'] as const)(
  '检查后修改 %s，过期结果不能写回',
  async (key) => {
    const docs = memoryDocs();
    const snapshot = (await readExternalConfig(docs)).profiles.find(
      (item) => item.id === 'claude',
    )!;
    if (key === 'removed') {
      await removeExternalProfile(docs, snapshot.id);
    } else {
      await upsertExternalProfile(docs, {
        ...snapshot,
        [key]: key === 'provider' ? 'codex' : 'changed',
      });
    }
    await expect(
      recordExternalCheck(docs, availability({ state: 'incompatible' }), snapshot),
    ).rejects.toThrow();
    expect((await readExternalConfig(docs)).checks).toEqual([]);
  },
);

const CHECKED_AT = 1_760_000_000_000;
it.each(['provider', 'model', 'effort'] as const)('修改 %s 后旧兼容结论失效', async (key) => {
  const docs = memoryDocs();
  const profile = {
    id: 'claude',
    name: 'Claude Code',
    provider: 'claude',
    command: 'claude',
    enabled: true,
  };
  await upsertExternalProfile(docs, profile);
  await recordCheck(docs, availability());
  await upsertExternalProfile(docs, { ...profile, [key]: key === 'provider' ? 'codex' : 'high' });
  expect((await readExternalConfig(docs)).checks).toEqual([]);
});
function availability(overrides: Partial<AgentAvailability> = {}): AgentAvailability {
  return {
    profileId: 'claude',
    state: 'ready',
    version: '2.0.14',
    checkedAt: CHECKED_AT,
    guideUrl: 'https://code.claude.com/docs/en/setup',
    ...overrides,
  };
}

describe('外部 Agent 的检查记录', () => {
  it('没查过的时候是一张空表，不是缺一格', () => {
    expect(externalConfigOf({}).checks).toEqual([]);
  });

  it('记下来的结论带着它的观测时刻', async () => {
    const docs = memoryDocs();

    await recordCheck(docs, availability());

    const stored = (await readExternalConfig(docs)).checks;
    expect(stored).toEqual([availability()]);
  });

  it('同一个档案再查一次是替换，不是又添一条', async () => {
    const docs = memoryDocs();

    await recordCheck(docs, availability());
    await recordCheck(
      docs,
      availability({ state: 'not-authenticated', checkedAt: CHECKED_AT + 60_000 }),
    );

    const stored = (await readExternalConfig(docs)).checks;
    expect(stored).toHaveLength(1);
    expect(stored[0]?.state).toBe('not-authenticated');
    expect(stored[0]?.checkedAt).toBe(CHECKED_AT + 60_000);
  });

  it('改了程序路径就丢掉旧结论：那条记录说的是另一个程序', async () => {
    const docs = memoryDocs();
    await recordCheck(docs, availability());

    await upsertExternalProfile(docs, {
      id: 'claude',
      provider: 'claude',
      name: 'Claude Code',
      command: '/opt/homebrew/bin/claude',
      enabled: true,
    });

    expect((await readExternalConfig(docs)).checks).toEqual([]);
  });

  it('只改启停不动路径时，旧结论仍然作数', async () => {
    const docs = memoryDocs();
    await recordCheck(docs, availability());

    await upsertExternalProfile(docs, {
      id: 'claude',
      provider: 'claude',
      name: 'Claude Code',
      command: 'claude',
      enabled: false,
    });

    expect((await readExternalConfig(docs)).checks).toEqual([availability()]);
  });

  it('删掉档案就不留它的结论', async () => {
    const docs = memoryDocs();
    await recordCheck(docs, availability());

    await removeExternalProfile(docs, 'claude');

    expect((await readExternalConfig(docs)).checks).toEqual([]);
  });

  it('结论指向一个已经不存在的档案时不予保留', () => {
    const config = externalConfigOf({
      'topos.external-agent': {
        version: 1,
        profiles: [
          { id: 'claude', provider: 'claude', name: 'C', command: 'claude', enabled: true },
        ],
        checks: [availability(), availability({ profileId: 'ghost' })],
      },
    });

    expect(config.checks.map((one) => one.profileId)).toEqual(['claude']);
  });

  it('写坏的结论被丢掉，档案照常读得出来', () => {
    const config = externalConfigOf({
      'topos.external-agent': {
        version: 1,
        profiles: [
          { id: 'claude', provider: 'claude', name: 'C', command: 'claude', enabled: true },
        ],
        checks: [{ profileId: 'claude', state: '飞了', checkedAt: 'yesterday' }, 7, null],
      },
    });

    expect(config.checks).toEqual([]);
    expect(config.profiles).toHaveLength(1);
  });
});
