import { describe, expect, it } from 'vitest';

import { CACHE_TELEMETRY_KEYS, cacheTelemetryFields, createCacheAssembler } from '@/model/cache';
import { ModelError, isModelError } from '@/model/types';
import type { SessionEvent } from '@/session/types';

import { messagesOf, usage } from './support';

const SYSTEM: SessionEvent = { type: 'system.prompt', text: '你是 Topos。', promptHash: 'h1' };
const ASK: SessionEvent = { type: 'user.message', text: '把超时改成 30s' };
const ANSWER: SessionEvent = { type: 'assistant.message', text: '好的' };
const FOLLOW_UP: SessionEvent = { type: 'user.message', text: '再跑一遍测试' };

const METADATA = ['技能：write-tests, run-build', '工作项：3 项未完成'];

describe('model/cache 前缀的三类段与稳定前缀', () => {
  it('前缀由系统提示词+工具模式、元数据、滚动历史三类段依序构成', () => {
    const assembler = createCacheAssembler({ tailSize: 2 });

    const assembled = assembler.assemble({
      messages: messagesOf([SYSTEM, ASK, ANSWER, FOLLOW_UP]),
      metadata: METADATA,
      tools: [{ name: 'read_file', description: '读文件', schema: { type: 'object' } }],
    });

    expect(assembled.segments.map((segment) => segment.kind)).toEqual([
      'system',
      'metadata',
      'metadata',
      'history',
      'history',
      'history',
    ]);
    // 尾部两条每轮都在变，不算作「我们以为稳定的那一段」。
    expect(assembled.stablePrefix).toBe(4);
  });

  it('工具模式变了，系统段的摘要就变——它与系统提示词同属一个断点', () => {
    const base = { messages: messagesOf([SYSTEM, ASK]) };
    const withoutTools = createCacheAssembler().assemble(base);
    const withTools = createCacheAssembler().assemble({
      ...base,
      tools: [{ name: 'read_file', description: '读文件', schema: { type: 'object' } }],
    });

    expect(withTools.segments[0]?.digest).not.toBe(withoutTools.segments[0]?.digest);
  });

  it('历史短于尾部长度时稳定前缀只剩系统段——一条历史都算不上稳定', () => {
    const assembler = createCacheAssembler({ tailSize: 4 });

    const assembled = assembler.assemble({ messages: messagesOf([SYSTEM, ASK]) });

    expect(assembled.stablePrefix).toBe(1);
  });

  it('没有元数据时稳定前缀里就没有元数据段', () => {
    const assembled = createCacheAssembler({ tailSize: 1 }).assemble({
      messages: messagesOf([SYSTEM, ASK, ANSWER]),
    });

    expect(assembled.segments.map((segment) => segment.kind)).toEqual([
      'system',
      'history',
      'history',
    ]);
    expect(assembled.stablePrefix).toBe(2);
  });

  it('稳定前缀不会超过段数本身——它是个下标口径的数，越界了就没法与命中量对照', () => {
    const assembled = createCacheAssembler({ tailSize: 0 }).assemble({
      messages: messagesOf([SYSTEM, ASK]),
      metadata: METADATA,
    });

    expect(assembled.stablePrefix).toBe(assembled.segments.length);
  });
});

describe('model/cache 追加式装配', () => {
  it('新内容追加在尾部时通过，且既有前缀逐段不变', () => {
    const assembler = createCacheAssembler({ tailSize: 1 });
    const first = assembler.assemble({ messages: messagesOf([SYSTEM, ASK]), metadata: METADATA });

    const second = assembler.assemble({
      messages: messagesOf([SYSTEM, ASK, ANSWER, FOLLOW_UP]),
      metadata: METADATA,
    });

    expect(second.segments.slice(0, first.segments.length)).toEqual(first.segments);
  });

  it('在既有历史之前插入内容被拒绝，并指明是"插入"以及位置', () => {
    const assembler = createCacheAssembler();
    assembler.assemble({ messages: messagesOf([SYSTEM, ASK, ANSWER]) });

    const thrown = (() => {
      try {
        /*
         * 插进去的那一条**必须是 core 自己仍然注册着投影器的模型可见事件**。
         * 这里原来用的是 `memory.injected`，而它的投影器随记忆整块搬去了
         * `@topos/plugin-memory`——core 单独跑时它投影不出任何消息，历史里
         * 一条都没多，"插入"根本没发生，这条用例于是变成在断言一次不存在的违规。
         * 一条 user 角色的消息是最贴近的替身：注入类事件（`work.injected` 一类）
         * 投影出来的就是这个形态，而它们的投影规则如今住在各自的插件包里——
         * 投影器就在 `session/model-visible.ts` 里。
         */
        assembler.assemble({
          messages: messagesOf([
            SYSTEM,
            { type: 'user.message', text: '超时单位是毫秒' },
            ASK,
            ANSWER,
          ]),
        });
        return undefined;
      } catch (error: unknown) {
        return error;
      }
    })();

    expect(isModelError(thrown, 'MODEL_CACHE_PREFIX_MUTATED')).toBe(true);
    expect((thrown as ModelError).violation).toEqual({
      kind: 'inserted',
      index: 1,
      segmentKind: 'history',
    });
  });

  it('重排历史被拒绝', () => {
    const assembler = createCacheAssembler();
    assembler.assemble({ messages: messagesOf([SYSTEM, ASK, ANSWER]) });

    let violation: unknown;
    try {
      assembler.assemble({ messages: messagesOf([SYSTEM, ANSWER, ASK]) });
    } catch (error: unknown) {
      violation = (error as ModelError).violation;
    }

    expect(violation).toEqual({ kind: 'reordered', index: 1, segmentKind: 'history' });
  });

  it('改写既有内容被拒绝——改写与插入同样让该位置之后的缓存全部失效', () => {
    const assembler = createCacheAssembler();
    assembler.assemble({ messages: messagesOf([SYSTEM, ASK]), metadata: METADATA });

    let violation: unknown;
    try {
      assembler.assemble({
        messages: messagesOf([SYSTEM, ASK]),
        metadata: ['技能：write-tests', '工作项：3 项未完成'],
      });
    } catch (error: unknown) {
      violation = (error as ModelError).violation;
    }

    expect(violation).toEqual({ kind: 'rewritten', index: 1, segmentKind: 'metadata' });
  });

  it('系统提示词热重载同样是前部改写，必须显式重设基线才能继续', () => {
    const assembler = createCacheAssembler();
    assembler.assemble({ messages: messagesOf([SYSTEM, ASK]) });
    const reloaded = messagesOf([{ type: 'system.prompt', text: '你是 Topos v2。' }, ASK]);

    expect(() => assembler.assemble({ messages: reloaded })).toThrow(ModelError);

    assembler.rebase();
    const after = assembler.assemble({ messages: reloaded });

    expect(after.segments[0]?.kind).toBe('system');
    expect(assembler.rebases).toBe(1);
  });

  it('删除历史前部（未经压缩事件）被拒绝', () => {
    const assembler = createCacheAssembler();
    assembler.assemble({ messages: messagesOf([SYSTEM, ASK, ANSWER]) });

    let violation: unknown;
    try {
      assembler.assemble({ messages: messagesOf([SYSTEM, ANSWER]) });
    } catch (error: unknown) {
      violation = (error as ModelError).violation;
    }

    expect(violation).toEqual({ kind: 'removed', index: 1, segmentKind: 'history' });
  });

  it('整段历史被清空同样被拒绝', () => {
    const assembler = createCacheAssembler();
    assembler.assemble({ messages: messagesOf([SYSTEM, ASK, ANSWER]) });

    let violation: unknown;
    try {
      assembler.assemble({ messages: messagesOf([SYSTEM]) });
    } catch (error: unknown) {
      violation = (error as ModelError).violation;
    }

    expect(violation).toEqual({ kind: 'removed', index: 1, segmentKind: 'history' });
  });

  it('没有系统提示词的历史照样能装配：断点①仍然存在，只是内容不同', () => {
    const withoutSystem = createCacheAssembler({ tailSize: 1 }).assemble({
      messages: messagesOf([ASK, ANSWER]),
    });
    const withSystem = createCacheAssembler({ tailSize: 1 }).assemble({
      messages: messagesOf([SYSTEM, ASK, ANSWER]),
    });

    expect(withoutSystem.segments.map((segment) => segment.kind)).toEqual([
      'system',
      'history',
      'history',
    ]);
    expect(withoutSystem.segments[0]?.digest).not.toBe(withSystem.segments[0]?.digest);
  });
});

describe('model/cache 降级与遥测', () => {
  it('降级后稳定前缀归零，但装配本身照常完成', () => {
    const assembler = createCacheAssembler();

    expect(assembler.disable()).toBe(true);
    expect(assembler.disable()).toBe(false);
    expect(assembler.enabled).toBe(false);
    expect(assembler.assemble({ messages: messagesOf([SYSTEM, ASK]) }).stablePrefix).toBe(0);
  });

  it('降级后不再校验追加式——已经不指望缓存了，谈不上让谁失效', () => {
    const assembler = createCacheAssembler();
    assembler.assemble({ messages: messagesOf([SYSTEM, ASK, ANSWER]) });
    assembler.disable();

    expect(
      assembler.assemble({ messages: messagesOf([SYSTEM, ANSWER, ASK]) }).segments.length,
    ).toBe(3);
  });

  it('遥测记录缓存读写量与我们以为稳定的段数', () => {
    const assembled = createCacheAssembler({ tailSize: 1 }).assemble({
      messages: messagesOf([SYSTEM, ASK, ANSWER]),
    });

    const fields = cacheTelemetryFields({
      enabled: true,
      cache: assembled,
      usage: usage({ cacheReadTokens: 1_800, cacheWriteTokens: 640 }),
    });

    expect(fields).toEqual({
      'topos.cache.enabled': 1,
      'topos.cache.stable_segments': 2,
      'topos.cache.read_tokens': 1_800,
      'topos.cache.write_tokens': 640,
    });
    expect(Object.keys(fields).sort()).toEqual([...CACHE_TELEMETRY_KEYS].sort());
  });

  it('读取量恒为 0 是唯一能看见的信号——缓存位置指定不了，只有这一列数字会说话', () => {
    const fields = cacheTelemetryFields({
      enabled: false,
      usage: usage({ cacheReadTokens: 0, cacheWriteTokens: 0 }),
    });

    expect(fields['topos.cache.enabled']).toBe(0);
    expect(fields['topos.cache.read_tokens']).toBe(0);
    expect(fields['topos.cache.stable_segments']).toBe(0);
  });
});
