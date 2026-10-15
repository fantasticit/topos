import { afterEach, describe, expect, it } from 'vitest';

import { TOOLS_POST_EXECUTE, TOOLS_PRE_EXECUTE, type ToolPreDecision } from '@/loop/events';
import { dispatchToolCalls } from '@/loop/pipeline';
import { runAgentLoop } from '@/loop/run';
import { DEGRADATION_NOTICE_CODES } from '@/loop/types';
import { createCacheAssembler } from '@/model/cache';
import { createModelClient } from '@/model/client';
import { ModelError } from '@/model/types';
import { createRegistry } from '@/registry/index';
import type { SessionLog } from '@/session/log';

import { createFakeTransport } from '../model/support';
import {
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
  type LoopFixture,
} from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('loop 工具执行前后的拦截点', () => {
  it('执行前拦截器可以拒绝一次调用，工具压根不会被执行', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    registry.events.use(TOOLS_PRE_EXECUTE, async (): Promise<ToolPreDecision> => ({
      kind: 'deny',
      reason: '策略不允许',
    }));
    const tool = fakeTool({ name: 'Probe' });

    const outcomes = await dispatchToolCalls([{ callId: 'a', name: 'Probe' }], {
      runId: 'r',
      tools: [tool],
      context: fixture.toolContext,
      bus: registry.events,
    });

    expect(outcomes[0]?.status).toBe('rejected');
    expect(outcomes[0]?.result.output).toBe('策略不允许');
    expect(tool.inputs).toEqual([]);
  });

  it('执行前拦截器可以直接给出结果（缓存命中、干跑），同样不执行工具', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    registry.events.use(TOOLS_PRE_EXECUTE, async (): Promise<ToolPreDecision> => ({
      kind: 'substitute',
      result: { ok: true, output: '来自缓存' },
    }));
    const tool = fakeTool({ name: 'Probe' });

    const outcomes = await dispatchToolCalls([{ callId: 'a', name: 'Probe' }], {
      runId: 'r',
      tools: [tool],
      context: fixture.toolContext,
      bus: registry.events,
    });

    expect(outcomes[0]?.status).toBe('ok');
    expect(outcomes[0]?.result.output).toBe('来自缓存');
    expect(tool.inputs).toEqual([]);
  });

  it('执行前拦截器拿到的是审批冻结后的参数，不是原始调用对象', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    const seen: unknown[] = [];
    registry.events.use(TOOLS_PRE_EXECUTE, async (payload, next) => {
      seen.push(payload.input);
      return next();
    });

    await dispatchToolCalls([{ callId: 'a', name: 'Probe', input: { n: 1 } }], {
      runId: 'r',
      tools: [fakeTool({ name: 'Probe' })],
      context: fixture.toolContext,
      bus: registry.events,
    });

    expect(seen).toEqual([{ n: 1 }]);
  });

  it('执行后拦截器可以改写结局（脱敏、补充说明）', async () => {
    fixture = await makeLoopFixture([]);
    const registry = createRegistry();
    registry.events.use(TOOLS_POST_EXECUTE, async (_payload, next) => {
      const outcome = await next();
      return { ...outcome, result: { ...outcome.result, output: '已脱敏' } };
    });

    const outcomes = await dispatchToolCalls([{ callId: 'a', name: 'Probe' }], {
      runId: 'r',
      tools: [fakeTool({ name: 'Probe' })],
      context: fixture.toolContext,
      bus: registry.events,
    });

    expect(outcomes[0]?.result.output).toBe('已脱敏');
  });
});

describe('loop 缓存降级留痕', () => {
  it('端点不认缓存字段时剥掉缓存计划，并在会话日志里留下带触发码的痕迹', async () => {
    fixture = await makeLoopFixture([]);
    const transport = createFakeTransport({
      attempts: [
        { throws: new ModelError('MODEL_CACHE_UNSUPPORTED', '本端点不认识缓存字段') },
        textStep('这次过了'),
      ],
    });

    const result = await runAgentLoop({
      runId: 'run-cache',
      log: fixture.log,
      model: createModelClient({
        transport,
        events: fixture.sink,
        cache: createCacheAssembler({ tailSize: 0 }),
      }),
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('你好'),
    });

    expect(result.status).toBe('ok');
    expect(transport.requests.map((request) => request.cache !== undefined)).toEqual([true, false]);
    expect(await fixture.noticeCount(DEGRADATION_NOTICE_CODES.cache)).toBe(1);
  });
});

describe('loop 认不出来的异常也必须有终态', () => {
  it('日志写盘失败不会让运行抛穿，而是以一个结构化错误收尾', async () => {
    fixture = await makeLoopFixture([toolStep([{ callId: 'c1', name: 'Probe' }]), textStep('好')]);
    let appends = 0;
    const source = fixture.log;
    const brittle: SessionLog = {
      sessionId: source.sessionId,
      streamId: source.streamId,
      store: source.store,
      async append(events) {
        appends += 1;
        if (appends > 2) {
          throw new Error('盘满了');
        }
        return source.append(events);
      },
      appendStaged: (...args) => source.appendStaged(...args),
      completeStaged: (...args) => source.completeStaged(...args),
      read: (fromSeq) => source.read(fromSeq),
      records: (options) => source.records(options),
      lastSeq: () => source.lastSeq(),
    };

    const result = await runAgentLoop({
      runId: 'run-brittle',
      log: brittle,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('你好'),
    });

    expect(result.status).toBe('error');
    // 认不出来的异常落到循环自己的兜底码上，消息原样带着，不被吞掉。
    expect(result.error?.code).toBe('MODEL_CALL_FAILED');
    expect(result.error?.message).toBe('盘满了');
    expect(fixture.events.filter((event) => event.type === 'run.finished').length).toBe(1);
  });
});
