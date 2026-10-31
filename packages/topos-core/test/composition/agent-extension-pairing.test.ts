/**
 * 派生运行扩展的 **`prepare` 与 `settle` 成对**：起跑失败也要收场。
 *
 *  - 凡 `prepare` 已成功的扩展（没有 `prepare` 的视为轮到它时即完成），起跑后续步骤失败时也调它的 `settle`；
 *    `prepare` 自己抛错的那一条与它后面没轮到的不调；
 *  - 各扩展的 `settle` 彼此隔离：一个抛错不跳过其余；错误汇总上抛，不吞。
 *
 * 判据落在「哪几条的 `settle` 被调过」与「起跑以哪个错误拒绝」上。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentExtension } from '@/composition/agent-extensions';
import { registerRunInterceptor } from '@/composition/interceptors';
import { createDisposer } from '@/registry/disposer';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';
import { textStep } from '../loop/support';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const INPUT = { input: [{ type: 'user.message' as const, text: '开工' }] };

interface Probe {
  readonly prepare?: Error | 'none';
  readonly settle?: Error;
  readonly claim?: Error;
  readonly interceptorId?: string;
}

/** 一条把 prepare / settle 记下来的扩展；按需在某一步抛错。 */
function probe(name: string, log: string[], spec: Probe = {}): AgentExtension {
  return () => ({
    ...(spec.prepare === 'none'
      ? {}
      : {
          prepare: async (): Promise<void> => {
            log.push(`prepare:${name}`);
            if (spec.prepare instanceof Error) {
              throw spec.prepare;
            }
          },
        }),
    ...(spec.claim === undefined
      ? {}
      : {
          claim: () => {
            throw spec.claim;
          },
        }),
    ...(spec.interceptorId === undefined
      ? {}
      : {
          interceptors: [
            { id: spec.interceptorId, order: 2, attach: () => createDisposer(() => undefined) },
          ],
        }),
    settle: async (): Promise<void> => {
      log.push(`settle:${name}`);
      if (spec.settle !== undefined) {
        throw spec.settle;
      }
    },
  });
}

const settled = (log: readonly string[]): readonly string[] =>
  log.filter((one) => one.startsWith('settle:'));

describe('起跑失败也收场：与 prepare 成对', () => {
  it('后一条扩展的 prepare 抛错：前面已 prepare 的收场，抛错者与没轮到的不收场，原错误上抛', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];
    const boom = new Error('起跑失败');

    await expect(
      fixture
        .agent({
          agentExtensions: [
            probe('a', log),
            probe('b', log, { prepare: 'none' }),
            probe('c', log, { prepare: boom }),
            probe('d', log),
          ],
        })
        .start(INPUT),
    ).rejects.toBe(boom);

    expect(settled(log)).toEqual(['settle:a', 'settle:b']);
    expect(fixture.transport.requests).toHaveLength(0);
  });

  it('prepare 全部成功之后挂拦截器失败（重名）：每一条都收场', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];
    const id = 'topos-test.pairing-dup';
    const off = registerRunInterceptor({
      id,
      order: 1,
      attach: () => createDisposer(() => undefined),
    });

    try {
      await expect(
        fixture
          .agent({ agentExtensions: [probe('a', log), probe('b', log, { interceptorId: id })] })
          .start(INPUT),
      ).rejects.toThrow(new RegExp(id));
    } finally {
      off();
    }

    expect(settled(log)).toEqual(['settle:a', 'settle:b']);
  });

  it('合成认领源失败：已 prepare 的收场', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];
    const boom = new Error('认领源合成失败');

    await expect(
      fixture.agent({ agentExtensions: [probe('a', log, { claim: boom })] }).start(INPUT),
    ).rejects.toBe(boom);

    expect(settled(log)).toEqual(['settle:a']);
  });

  it('回滚收场也抛错：起跑错误与收场错误一起上抛，不吞', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];
    const boom = new Error('起跑失败');
    const settleBoom = new Error('收场失败');

    const rejected = await fixture
      .agent({
        agentExtensions: [
          probe('a', log, { settle: settleBoom }),
          probe('b', log, { prepare: boom }),
        ],
      })
      .start(INPUT)
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(rejected).toBeInstanceOf(AggregateError);
    expect((rejected as AggregateError).errors).toEqual([boom, settleBoom]);
  });
});

describe('settle 彼此隔离', () => {
  it('前一条 settle 抛错：后面的照调，运行照样有终态，错误上抛', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];
    const boom = new Error('收场失败');

    await expect(
      fixture
        .agent({ agentExtensions: [probe('a', log, { settle: boom }), probe('b', log)] })
        .start(INPUT),
    ).rejects.toBe(boom);

    expect(settled(log)).toEqual(['settle:a', 'settle:b']);
  });

  it('两条 settle 都抛错：汇总成一个错误，每一个都在', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];
    const first = new Error('第一条收场失败');
    const second = new Error('第二条收场失败');

    const rejected = await fixture
      .agent({
        agentExtensions: [probe('a', log, { settle: first }), probe('b', log, { settle: second })],
      })
      .start(INPUT)
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(rejected).toBeInstanceOf(AggregateError);
    expect((rejected as AggregateError).errors).toEqual([first, second]);
    expect(settled(log)).toEqual(['settle:a', 'settle:b']);
  });

  it('主循环里收场抛错：起跑那一层不再收场第二遍', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];

    await expect(
      fixture
        .agent({ agentExtensions: [probe('a', log, { settle: new Error('收场失败') })] })
        .start(INPUT),
    ).rejects.toThrow('收场失败');

    expect(settled(log)).toEqual(['settle:a']);
  });
});

/**
 * 汇总错误的 `message` 会被宿主原样送到界面（错误帧与失败原因），读者是用户：
 * 不许出现这层机制的内部标识。判据只看「不含哪些内部词」，不断言整段文案；
 * 逐条原因留在 `errors` 里给日志与诊断。
 */
const INTERNAL_MECHANISM_TERMS = /扩展|extension|prepare|settle|收场|起跑/i;

describe('汇总错误给用户读', () => {
  it('多条收场同时出错：消息不含内部机制词，逐条原因仍在 errors 里', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];
    const first = new Error('第一条收场失败');
    const second = new Error('第二条收场失败');

    const rejected = await fixture
      .agent({
        agentExtensions: [probe('a', log, { settle: first }), probe('b', log, { settle: second })],
      })
      .start(INPUT)
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(rejected).toBeInstanceOf(AggregateError);
    expect((rejected as AggregateError).message).not.toMatch(INTERNAL_MECHANISM_TERMS);
    expect((rejected as AggregateError).errors).toEqual([first, second]);
  });

  it('起跑失败且回滚也出错：消息不含内部机制词，起跑错误作为 cause', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const log: string[] = [];
    const boom = new Error('起跑失败');

    const rejected = await fixture
      .agent({
        agentExtensions: [
          probe('a', log, { settle: new Error('收场失败') }),
          probe('b', log, { prepare: boom }),
        ],
      })
      .start(INPUT)
      .then(
        () => undefined,
        (error: unknown) => error,
      );

    expect(rejected).toBeInstanceOf(AggregateError);
    expect((rejected as AggregateError).message).not.toMatch(INTERNAL_MECHANISM_TERMS);
    expect((rejected as AggregateError).cause).toBe(boom);
  });
});
