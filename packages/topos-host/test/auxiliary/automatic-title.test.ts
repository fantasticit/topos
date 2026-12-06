import { describe, expect, it } from 'vitest';
import type { ModelTransport } from '@topos/core';
import { q1Fixture } from '@test/q1-fixture.js';
import { listAuxiliaryCalls } from '@/auxiliary/calls.js';
import { automaticTitlePlan } from '@/auxiliary/service.js';

/**
 * 首轮完成后的自动标题：**用户没有单独配置标题来源时跟随主模型**，配置过就照配置走；
 * 用户改过名、显式停用、没有可用模型、生成失败，一律保留现有标题（第一句用户消息）。
 *
 * 正向判据落在 `listSessions` 给出的标题上——侧栏与命令面板读的就是这一格，经真实的
 * 「宿主广播回到空闲 → 服务生成」这条路。不生成的几种情形直接问决策那一步，
 * 不靠"等一会儿没变化"来证明没发生。
 */
const FIRST_SENTENCE = '先设计功能';
type Fixture = Awaited<ReturnType<typeof q1Fixture>>;

function settledOk() {
  return {
    type: 'run.settled' as const,
    status: 'ok' as const,
    runId: 'run-1',
    usage: {
      inputTokens: 0,
      outputTokens: 0,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      turns: 0,
      wallMs: 0,
    },
    steps: 0,
  };
}

function recordingTransport(answer: () => string) {
  const models: string[] = [];
  const transport: ModelTransport = {
    id: 'fixture',
    complete: async (request) => {
      models.push(request.model);
      return {
        text: answer(),
        usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 },
        stopReason: 'end_turn',
      };
    },
  };
  return { models, transport };
}

async function addModel(f: Fixture, id: string) {
  await f.host.upsertModel(
    {
      id,
      displayName: `模型 ${id}`,
      baseUrl: 'http://127.0.0.1:8080',
      model: `${id}-remote`,
      fillUsage: [],
    },
    'private-key',
  );
}

async function withMainModel(f: Fixture) {
  await addModel(f, 'main');
  await f.host.selectModel('main');
}

async function titleOf(f: Fixture) {
  return (await f.host.listSessions('one')).find((one) => one.sessionId === f.ref.sessionId)?.title;
}

/** 轮询到条件成立；判据是截止时间，tick 只是让出事件循环。 */
async function until(label: string, ready: () => Promise<boolean>) {
  const deadline = Date.now() + 5_000;
  while (!(await ready())) {
    if (Date.now() > deadline) {
      throw new Error(`等待超时：${label}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe('首轮完成后自动生成任务标题', () => {
  it('没有单独配置标题来源时用主模型生成，并替换首句标题', async () => {
    const fake = recordingTransport(() => '功能设计与实现');
    const f = await q1Fixture({ transport: fake.transport });
    try {
      await withMainModel(f);
      expect(await titleOf(f)).toBe(FIRST_SENTENCE);
      await f.log.append([settledOk()]);
      f.host.emitStatus(f.ref.sessionId, 'idle');
      await until('标题更新', async () => (await titleOf(f)) === '功能设计与实现');
      expect(fake.models).toEqual(['main-remote']);
    } finally {
      await f.dispose();
    }
  });

  it('配置了标题来源时用配置的模型，而不是主模型', async () => {
    const f = await q1Fixture();
    try {
      await withMainModel(f);
      await addModel(f, 'helper');
      await f.host.selectModel('main');
      await f.rpc('auxiliary.route.set', {
        purpose: 'title-generation',
        expectedRevision: 0,
        value: { profileIds: ['helper'], enabled: true },
      });
      await f.log.append([settledOk()]);
      expect((await automaticTitlePlan(f.host, f.ref))?.profileId).toBe('helper');
    } finally {
      await f.dispose();
    }
  });

  it('不该生成的情形：显式停用、手动改名、未成功收尾、没有可用模型', async () => {
    const f = await q1Fixture();
    try {
      await f.log.append([settledOk()]);
      expect(await automaticTitlePlan(f.host, f.ref)).toBeUndefined();
      await withMainModel(f);
      expect((await automaticTitlePlan(f.host, f.ref))?.profileId).toBe('main');
      await f.rpc('auxiliary.route.set', {
        purpose: 'title-generation',
        expectedRevision: 0,
        value: { profileIds: [], enabled: false },
      });
      expect(await automaticTitlePlan(f.host, f.ref)).toBeUndefined();
    } finally {
      await f.dispose();
    }
    const renamed = await q1Fixture();
    try {
      await withMainModel(renamed);
      expect(await automaticTitlePlan(renamed.host, renamed.ref)).toBeUndefined();
      await renamed.log.append([settledOk()]);
      await renamed.rpc('session.rename', {
        ...renamed.ref,
        title: '用户起的名字',
        expectedRevision: 0,
      });
      expect(await automaticTitlePlan(renamed.host, renamed.ref)).toBeUndefined();
    } finally {
      await renamed.dispose();
    }
  });

  it('生成失败时保留首句标题', async () => {
    const failing: ModelTransport = {
      id: 'fixture',
      complete: async () => {
        throw new Error('上游不可用');
      },
    };
    const f = await q1Fixture({ transport: failing });
    try {
      await withMainModel(f);
      await f.log.append([settledOk()]);
      f.host.emitStatus(f.ref.sessionId, 'idle');
      await until('生成结束', async () =>
        (await listAuxiliaryCalls(f.host)).items.some((one) => one.status === 'unknown'),
      );
      expect(await titleOf(f)).toBe(FIRST_SENTENCE);
    } finally {
      await f.dispose();
    }
  });
});
