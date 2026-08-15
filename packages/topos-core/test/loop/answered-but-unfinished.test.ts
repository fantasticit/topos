/**
 * 同一类缺陷的端到端证据：**模型已经答完了，不该死在收尾判定上**。
 *
 * 每一条的形态都一模一样——一次已经产出答案（或已经发出请求）的调用，因为收尾阶段的
 * 一个判定而让整轮运行以错误告终。严格性本该体现在**如实报告收到了什么**，
 * 而不是**拒绝继续**；区分能力靠**留痕**，不靠**拒绝服务**：
 *
 *  1. 端点回了一个本端不认识的终止原因（真实兼容端点会回 `insufficient_system_resource`）。
 *     此前不发终止分块 → 客户端按「缺失」报错 → 整轮失败。
 *  2. 模型吐出半截 JSON 入参。此前直接抛异常穿透整个循环，而
 *     「把错误当作工具结果回灌给模型让它重发」这条路一直都在，只是没被走到。
 *  3. 端点声称有工具调用（`finish_reason: "tool_calls"`）却一个都没发。
 *     此前按「响应自相矛盾」报错，连已经产出的正文一起丢掉。
 *  4. 工具调用分片始终不带名称。此前这次调用**无声消失**：既不报错也不执行——
 *     模型以为自己调了，用户以为它没调过。静默丢弃比报错危险得多。
 *  5. 缓存命中量大于输入量。此前按「口径矛盾」报错，而长稳定前缀下这是常态。
 *
 * 本文件刻意从**端点线上的字节**起验：假 `fetch` 只负责回一段 SSE，SDK、分块归一、
 * 终止原因判定、入参解析、三类分流、用量记账、终态判定全部由产品代码真的跑一遍。
 * 从一份已经归一好的分块开始的用例证明不了这些缺陷被修好了——它们恰恰藏在归一那一层。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { UNKNOWN_STOP_NOTICE_CODE } from '@/loop/types';
import { runAgentLoop } from '@/loop/run';
import { createOpenAITransport } from '@/model/openai/index';
import { isSuccessfulRun, type RunFinishedEvent } from '@/protocol/events';
import type { ModelTransport } from '@/model/types';
import type { SessionEvent } from '@/session/types';

import { chunkOf, fakeFetch, usageChunkOf, wireUsage } from '../model/openai/support';

import { fakeTool, makeLoopFixture, userInput, type LoopFixture } from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 端点原样回的那个终止原因。真实兼容端点会回它，不是编出来的。 */
const UNKNOWN_FINISH_REASON = 'insufficient_system_resource';

/** 一段有正文、以指定 `finish_reason` 收尾的流。 */
function answerStream(text: string, finishReason: string): readonly unknown[] {
  return [
    chunkOf({ role: 'assistant', content: '' }),
    chunkOf({ content: text }),
    chunkOf({}, { finishReason }),
    usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
  ];
}

/** 一段工具调用流，入参在传输中被截断（`arguments` 是半截 JSON）。 */
function truncatedToolStream(callId: string, partialJson: string): readonly unknown[] {
  return [
    chunkOf({
      role: 'assistant',
      tool_calls: [
        {
          index: 0,
          id: callId,
          type: 'function',
          function: { name: 'Probe', arguments: partialJson },
        },
      ],
    }),
    chunkOf({}, { finishReason: 'tool_calls' }),
    usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
  ];
}

/** 一段「声称有工具调用却一片都没发」的流：正文答完了，收尾却说它要调工具。 */
function claimedToolStream(text: string): readonly unknown[] {
  return [
    chunkOf({ role: 'assistant', content: '' }),
    chunkOf({ content: text }),
    chunkOf({}, { finishReason: 'tool_calls' }),
    usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
  ];
}

/** 一段工具调用流，分片**始终不带名称**（`function.name` 一次都没出现）。 */
function namelessToolStream(callId: string, args: string): readonly unknown[] {
  return [
    chunkOf({
      role: 'assistant',
      tool_calls: [{ index: 0, id: callId, type: 'function', function: { arguments: args } }],
    }),
    chunkOf({}, { finishReason: 'tool_calls' }),
    usageChunkOf(wireUsage({ cached: 0, cacheWrite: 0 })),
  ];
}

/**
 * 一段命中量大于输入量的流：4088 的前缀命中 3968，端点只把新增的 120 记进输入量。
 *
 * 数字取自本仓库的实测记录（见 `src/model/usage.ts` 文件头）：同一家厂商、同一台主机的
 * 两条兼容路径口径相反，所以口径不能靠猜端点是哪家。
 */
function cacheHeavyAnswer(text: string): readonly unknown[] {
  return [
    chunkOf({ content: text }),
    chunkOf({}, { finishReason: 'stop' }),
    usageChunkOf(wireUsage({ prompt: 120, completion: 37, cached: 3968, cacheWrite: 0 })),
  ];
}

/** 同上，但这一轮是去调工具——用来验「同一个端点只提醒一次」。 */
function cacheHeavyToolCall(callId: string): readonly unknown[] {
  return [
    chunkOf({
      role: 'assistant',
      tool_calls: [
        { index: 0, id: callId, type: 'function', function: { name: 'Probe', arguments: '{}' } },
      ],
    }),
    chunkOf({}, { finishReason: 'tool_calls' }),
    usageChunkOf(wireUsage({ prompt: 120, completion: 37, cached: 3968, cacheWrite: 0 })),
  ];
}

function transportOf(scripts: readonly (readonly unknown[])[]): ModelTransport {
  return createOpenAITransport({
    baseUrl: 'http://127.0.0.1:1/v1',
    apiKey: 'sk-topos-test',
    fillUsage: ['cacheReadTokens', 'cacheWriteTokens'],
    fetch: fakeFetch(scripts.map((chunks) => ({ chunks }))) as unknown as typeof fetch,
  });
}

function finishedEventsOf(f: LoopFixture): readonly RunFinishedEvent[] {
  return f.events.filter((event): event is RunFinishedEvent => event.type === 'run.finished');
}

function noticesOf(f: LoopFixture, code: string): readonly string[] {
  return f.events.flatMap((event) =>
    event.type === 'notice' && event.code === code ? [event.message] : [],
  );
}

function logNoticesOf(records: readonly SessionEvent[], code: string): readonly string[] {
  return records.flatMap((event) =>
    event.type === 'session.notice' && event.code === code ? [event.message] : [],
  );
}

describe('证据一 · 端点回了一个认不出的终止原因', () => {
  it('整轮正常收尾，终态是「终止原因未知」，且端点原样回的值如实留痕', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([answerStream('答完了。', UNKNOWN_FINISH_REASON)]),
    });

    const result = await runAgentLoop({
      runId: 'run-unknown-stop',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('问一句'),
    });

    // 不再以错误终止：这正是用户真机上「每一句 topos run 都报错」的那条路。
    expect(result.status).toBe('unknown_stop');
    expect(result.reason).toBe('unknown');
    expect(result.error).toBeUndefined();
    // 也不猜成正常结束——那会把可能被截断的输出伪装成完整答案。
    expect(isSuccessfulRun(result.status)).toBe(false);
    // 原始值如实留痕：状态与原因都只说得出"不认识"，说不出"收到的是什么"。
    expect(result.rawStopReason).toBe(UNKNOWN_FINISH_REASON);
    // 恰好一个终态事件，且它不借 error 字段表达这件事。
    expect(finishedEventsOf(fixture).map((event) => event.status)).toEqual(['unknown_stop']);
    expect(finishedEventsOf(fixture).map((event) => event.error)).toEqual([undefined]);
  });

  it('模型的回答照常交付给宿主，一个字都没因为收尾判定被丢掉', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([answerStream('答完了。', UNKNOWN_FINISH_REASON)]),
    });

    await runAgentLoop({
      runId: 'run-unknown-stop-text',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('问一句'),
    });

    const delivered = fixture.events
      .flatMap((event) =>
        event.type === 'message.delta' && event.channel === 'answer' ? [event.text] : [],
      )
      .join('');

    expect(delivered).toBe('答完了。');
    // 落盘的助手消息同样在——「模型可见即已记录」不因终止原因认不出而破例。
    expect(
      (await fixture.records()).flatMap((event) =>
        event.type === 'assistant.message' ? [event.text] : [],
      ),
    ).toEqual(['答完了。']);
  });

  it('原始值同时进宿主通知与会话日志——事后排查不必重跑一遍才知道收到了什么', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([answerStream('答完了。', UNKNOWN_FINISH_REASON)]),
    });

    await runAgentLoop({
      runId: 'run-unknown-stop-trace',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('问一句'),
    });

    const notices = noticesOf(fixture, 'STOP_REASON_UNKNOWN');
    const logged = logNoticesOf(await fixture.records(), UNKNOWN_STOP_NOTICE_CODE);

    // 断言"原文出现在留痕里"而不是断言整句文案：文案属表现层，原文才是事实。
    expect(notices.length).toBe(1);
    expect(notices[0]).toContain(UNKNOWN_FINISH_REASON);
    expect(logged.length).toBe(1);
    expect(logged[0]).toContain(UNKNOWN_FINISH_REASON);
  });

  it('认得出的终止原因一如既往：这次修复没有把判定整体放松', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([answerStream('答完了。', 'stop')]),
    });

    const result = await runAgentLoop({
      runId: 'run-known-stop',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('问一句'),
    });

    expect(result.status).toBe('ok');
    expect(result.rawStopReason).toBeUndefined();
    expect(noticesOf(fixture, 'STOP_REASON_UNKNOWN')).toEqual([]);
    expect(logNoticesOf(await fixture.records(), UNKNOWN_STOP_NOTICE_CODE)).toEqual([]);
  });
});

describe('证据二 · 模型吐出残缺的工具入参', () => {
  it('该次调用以可读错误回灌给模型，运行继续，且不计入失败预算', async () => {
    // 预算设成 1：只要这类失败被算进去，第一次就会以 TOOL_FAILURE_BUDGET_EXHAUSTED 终止。
    // 脚本里连着两次残缺入参，第三次才正常收尾——运行能走到第三次本身就是证据。
    fixture = await makeLoopFixture([], {
      transport: transportOf([
        truncatedToolStream('c1', '{"path":'),
        truncatedToolStream('c2', '{"path":'),
        answerStream('这次给全了。', 'stop'),
      ]),
    });
    const tool = fakeTool({ name: 'Probe' });

    const result = await runAgentLoop({
      runId: 'run-malformed-input',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 5,
      maxToolFailures: 1,
      input: userInput('查一下'),
    });

    expect(result.status).toBe('ok');
    expect(result.error).toBeUndefined();
    // 三次模型请求：两次残缺入参各被回灌一次，第三次模型改对了。
    expect(result.steps).toBe(3);
    // 半截入参绝不交给工具执行——空数组就是"这个工具压根没被执行"的证据。
    expect(tool.inputs).toEqual([]);
    // 归入「调用本身不合法」（design D3 第三类）：模型是在学用法，不是在原地打转。
    expect(result.toolOutcomes.map((outcome) => outcome.failure)).toEqual([
      'invalid-call',
      'invalid-call',
    ]);
  });

  it('回灌的是一条模型看得懂的工具结果，带上它自己吐的那半截原文', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([
        truncatedToolStream('c1', '{"path":'),
        answerStream('好了。', 'stop'),
      ]),
    });

    await runAgentLoop({
      runId: 'run-malformed-feedback',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [fakeTool({ name: 'Probe' })],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 5,
      input: userInput('查一下'),
    });

    const results = (await fixture.records()).flatMap((event) =>
      event.type === 'tool.result' ? [event] : [],
    );

    expect(results.map((event) => ({ callId: event.callId, isError: event.isError }))).toEqual([
      { callId: 'c1', isError: true },
    ]);
    // 模型只有看见自己被截在哪，才知道该重发什么；空转的"参数错误"帮不了它。
    expect(results[0]?.output).toContain('{"path":');
  });

  it('残缺入参不被伪造成空对象——落盘的调用记录里根本没有 input 这一项', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([
        truncatedToolStream('c1', '{"path":'),
        answerStream('好了。', 'stop'),
      ]),
    });

    await runAgentLoop({
      runId: 'run-malformed-record',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [fakeTool({ name: 'Probe' })],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 5,
      input: userInput('查一下'),
    });

    const calls = (await fixture.records()).flatMap((event) =>
      event.type === 'assistant.message' ? [...(event.toolCalls ?? [])] : [],
    );

    // 补一个 `{}` 会让下游以为模型真的传了空对象，那才是"半截入参交给工具"。
    expect(calls).toEqual([{ callId: 'c1', name: 'Probe', malformedInput: '{"path":' }]);
    expect(calls.some((call) => 'input' in call)).toBe(false);
  });
});

describe('证据三 · 端点声称有工具调用，却一个都没给', () => {
  it('整轮正常收尾，已产出的正文保留，端点原样说的那个词留痕', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([claimedToolStream('我答完了。')]),
    });

    const result = await runAgentLoop({
      runId: 'run-claimed-tools',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('问一句'),
    });

    // 此前这里是 MODEL_MALFORMED_STREAM：一次**已经答完**的调用整轮失败。
    // 也不许判成 unfinished_tools——那是"循环提前收摊"，而这次循环没有任何工具可等。
    expect(result.status).toBe('unknown_stop');
    expect(result.reason).toBe('unknown');
    expect(result.error).toBeUndefined();
    // 但同样不许判成功：模型很可能本想调工具，那半截意图确实丢了。
    expect(isSuccessfulRun(result.status)).toBe(false);
    // 留痕留的是端点亲口说的线上词 `tool_calls`，而不是本端翻译过的 `tool_use`。
    expect(result.rawStopReason).toBe('tool_calls');
    expect(finishedEventsOf(fixture).map((event) => event.status)).toEqual(['unknown_stop']);
  });

  it('正文一个字都没因为这次收尾判定被丢掉，宿主与日志两处都在', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([claimedToolStream('我答完了。')]),
    });

    await runAgentLoop({
      runId: 'run-claimed-tools-text',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('问一句'),
    });

    const delivered = fixture.events
      .flatMap((event) =>
        event.type === 'message.delta' && event.channel === 'answer' ? [event.text] : [],
      )
      .join('');

    expect(delivered).toBe('我答完了。');
    expect(
      (await fixture.records()).flatMap((event) =>
        event.type === 'assistant.message' ? [event.text] : [],
      ),
    ).toEqual(['我答完了。']);
    // 原文进宿主通知与会话日志，事后不必重跑一遍才知道收到了什么。
    expect(noticesOf(fixture, 'STOP_REASON_UNKNOWN')[0]).toContain('tool_calls');
    expect(logNoticesOf(await fixture.records(), UNKNOWN_STOP_NOTICE_CODE)[0]).toContain(
      'tool_calls',
    );
  });

  it('真发了工具调用时照旧走工具那条路——这次修复没有把判定整体放松', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([
        truncatedToolStream('c1', '{"path":"a.ts"}'),
        answerStream('查完了。', 'stop'),
      ]),
    });
    const tool = fakeTool({ name: 'Probe' });

    const result = await runAgentLoop({
      runId: 'run-real-tools',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 5,
      input: userInput('查一下'),
    });

    expect(result.status).toBe('ok');
    expect(result.rawStopReason).toBeUndefined();
    expect(tool.inputs).toEqual([{ path: 'a.ts' }]);
  });
});

describe('证据四 · 工具调用分片始终不带名称', () => {
  it('这次调用不静默消失：以「调用不合法」回灌给模型，运行继续', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([
        namelessToolStream('c1', '{"q":1}'),
        answerStream('这次带上名字了。', 'stop'),
      ]),
    });
    const tool = fakeTool({ name: 'Probe' });

    const result = await runAgentLoop({
      runId: 'run-nameless-tool',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [tool],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 5,
      input: userInput('查一下'),
    });

    expect(result.status).toBe('ok');
    expect(result.error).toBeUndefined();
    // 两次模型请求：第一次的无名调用被回灌，第二次模型改对了。
    expect(result.steps).toBe(2);
    // 没有名字就无从判断该执行哪个工具，因此绝不执行——空数组就是那个证据。
    expect(tool.inputs).toEqual([]);
    // 归入「调用本身不合法」：模型是在学用法，不计失败预算。
    expect(result.toolOutcomes.map((outcome) => outcome.failure)).toEqual(['invalid-call']);
  });

  it('这次调用在事件与日志里都看得见，且名字如实留空——不替端点编一个', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([namelessToolStream('c1', '{"q":1}'), answerStream('好了。', 'stop')]),
    });

    await runAgentLoop({
      runId: 'run-nameless-visible',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [fakeTool({ name: 'Probe' })],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 5,
      input: userInput('查一下'),
    });

    const records = await fixture.records();
    const calls = records.flatMap((event) =>
      event.type === 'assistant.message' ? [...(event.toolCalls ?? [])] : [],
    );
    const results = records.flatMap((event) => (event.type === 'tool.result' ? [event] : []));

    // 名字留空是**如实的**：端点从未说过它叫什么。编一个名字的后果是执行一次
    // 模型没请求过的操作；而丢掉它的后果是模型以为自己调了、用户以为它没调过。
    // 入参照样在：名字未到之前先到的那几片入参不许被丢掉。
    expect(calls).toEqual([{ callId: 'c1', name: '', input: { q: 1 } }]);
    expect(results.map((event) => ({ callId: event.callId, isError: event.isError }))).toEqual([
      { callId: 'c1', isError: true },
    ]);
    // 宿主侧同样看得见这次调用的开始与结束，而不是什么都没发生。
    expect(
      fixture.events.flatMap((event) =>
        event.type === 'tool.started' || event.type === 'tool.finished' ? [event.type] : [],
      ),
    ).toEqual(['tool.started', 'tool.finished']);
  });
});

describe('证据五 · 缓存命中量大于输入量', () => {
  it('运行继续，用量按唯一不产生负数的口径记账，并对宿主标明这是推断的', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([cacheHeavyAnswer('答完了。')]),
    });

    const result = await runAgentLoop({
      runId: 'run-cache-scope',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('问一句'),
    });

    // 此前这里是 MODEL_USAGE_INCONSISTENT：一次已经答完的运行死在记账上，
    // 而只要缓存命中超过新增部分就必然触发——长稳定前缀下这是常态。
    expect(result.status).toBe('ok');
    expect(result.error).toBeUndefined();
    // 做减法会得到 -3848。命中量记在输入量之外是唯一不产生负数的解释。
    expect(result.usage.inputTokens).toBe(120);
    expect(result.usage.cacheReadTokens).toBe(3968);
    // 「推断的」必须自己说出来，且带上判断口径的那两个数。
    const notices = noticesOf(fixture, 'MODEL_USAGE_CACHE_SCOPE_INFERRED');
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain('3968');
    expect(notices[0]).toContain('120');
  });

  it('同一个端点只说一次——每轮都刷的提醒等于没有提醒', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([cacheHeavyToolCall('c1'), cacheHeavyAnswer('答完了。')]),
    });

    const result = await runAgentLoop({
      runId: 'run-cache-scope-once',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      tools: [fakeTool({ name: 'Probe' })],
      toolContext: fixture.toolContext,
      events: fixture.sink,
      maxTurns: 5,
      input: userInput('问一句'),
    });

    // 两次模型请求都撞上同一个口径，但提醒只发一次；记账两次都照做。
    expect(result.steps).toBe(2);
    expect(result.usage.inputTokens).toBe(240);
    expect(result.usage.cacheReadTokens).toBe(7936);
    expect(noticesOf(fixture, 'MODEL_USAGE_CACHE_SCOPE_INFERRED')).toHaveLength(1);
  });

  it('数据不矛盾时不标推断，且减法照做——推断的标记不许随手挂上', async () => {
    fixture = await makeLoopFixture([], {
      transport: transportOf([answerStream('答完了。', 'stop')]),
    });

    const result = await runAgentLoop({
      runId: 'run-cache-scope-plain',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('问一句'),
    });

    // `wireUsage` 的缺省是 prompt 100 / cached 0：不矛盾，输入量原样 100。
    expect(result.usage.inputTokens).toBe(100);
    expect(noticesOf(fixture, 'MODEL_USAGE_CACHE_SCOPE_INFERRED')).toEqual([]);
  });
});
