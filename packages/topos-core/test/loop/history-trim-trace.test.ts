/**
 * 「砍掉一半历史重发」这次降级**必须在会话日志里留得下痕迹**。
 *
 * ## 它顶在哪条铁律上
 *
 * 「模型可见即已记录」说的是：凡是进入模型请求的东西都必须能从会话日志重建。
 * `trim-history` 走的是反方向——被砍掉的那一半**曾经在请求里、现在不在了**，
 * 日志却一个字都没记。于是重放出来的历史比模型真正看到的**多**，而两者的差
 * 没有任何一处说得出来。
 *
 * 用户侧的现象是「模型怎么突然忘了前面说的话」：端点拒了一次，客户端砍掉一半
 * 历史重发，成功了就不抛错，转录里零痕迹。
 *
 * ## 判据是**结构化的码 + 那段日志序号**，不是文案
 *
 * 砍掉的那部分**找得回来**：它仍然躺在会话日志里（日志只追加，什么都没删），
 * 每条模型消息都带着自己的出身序号（`ModelMessage.origin.seq`）。所以痕迹不能
 * 只说"砍过"，还要说得出**砍的是哪一段**——否则事后仍然拼不回"模型那一步到底
 * 看到了什么"。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { runAgentLoop } from '@/loop/run';
import { DEGRADATION_NOTICE_CODES } from '@/loop/types';
import type { SessionEvent } from '@/session/types';

import {
  fakeTool,
  makeLoopFixture,
  textStep,
  toolStep,
  userInput,
  type LoopFixture,
} from './support';

/** 端点实测的那句超限原文（`model/overflow.ts` 的措辞表第一条）。 */
const OVERFLOW_MESSAGE =
  "This model's maximum context length is 1048576 tokens. However, you requested " +
  '1500116 tokens (1500084 in the messages, 32 in the completion).';

function overflowError(): unknown {
  return Object.assign(new Error(OVERFLOW_MESSAGE), { status: 400 });
}

/** 一段够长的历史：`trimHistory` 只在正文多于两条时才下得了刀。 */
function seedHistory(): readonly SessionEvent[] {
  const events: SessionEvent[] = [{ type: 'system.prompt', text: '你是一个助手。' }];
  for (let index = 1; index <= 6; index += 1) {
    events.push({ type: 'user.message', text: `第 ${index} 个问题` });
    events.push({ type: 'assistant.message', text: `第 ${index} 个回答` });
  }
  return events;
}

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

describe('砍掉一半历史重发之后，会话日志里重建得出「这里砍过」', () => {
  it('小窗口仍保留最新一批并行工具调用的全部结果', async () => {
    const calls = Array.from({ length: 6 }, (_, index) => ({
      callId: `batch-${index}`,
      name: 'Read',
    }));
    fixture = await makeLoopFixture([toolStep(calls), textStep('完成')]);
    const tool = fakeTool({ name: 'Read', reply: { ok: true, output: '结果'.repeat(3000) } });
    const result = await runAgentLoop({
      runId: 'run-large-batch',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      contextWindowTokens: 8192,
      input: userInput('使用本轮工具结果'),
      tools: [tool],
      toolContext: fixture.toolContext,
    });
    const blocks = fixture.transport.requests[1]?.messages.flatMap((message) => message.content);
    expect(
      blocks?.filter((block) => block.kind === 'tool_result').map(({ callId }) => callId),
    ).toEqual(calls.map(({ callId }) => callId));
    expect(
      blocks?.every((block) => block.kind !== 'tool_result' || block.output.length < 700),
    ).toBe(true);
    expect(result.status).toBe('ok');
  });

  it('保留超大工具结果的短预览与可校验的完整输出引用', async () => {
    const output = `结果起点${'长'.repeat(2000)}`;
    fixture = await makeLoopFixture([
      toolStep([{ callId: 'big', name: 'Read' }]),
      textStep('完成'),
    ]);
    const tool = fakeTool({ name: 'Read', reply: { ok: true, output } });
    const result = await runAgentLoop({
      runId: 'run-large-tool',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      contextWindowTokens: 2048,
      input: userInput('需要相关结果'),
      tools: [tool],
      toolContext: fixture.toolContext,
    });
    expect(result.status).toBe('ok');
    const event = (await fixture.records()).find((record) => record.type === 'tool.result');
    expect(event?.locator).toBeDefined();
    expect(event?.bytes).toBe(Buffer.byteLength(output));
    const stored = await fixture.toolContext.blobs.get(event!.locator!);
    expect(new TextDecoder().decode(stored)).toBe(output);
    expect(event?.output).toContain('结果起点');
    expect(event?.output.length).toBeLessThan(output.length);
    const second = JSON.stringify(fixture.transport.requests[1]?.messages);
    expect(second).toContain(event?.locator);
  });

  it('有模型窗口时发送前移除大段旧工具事务，保留当前用户需求和最新工具调用', async () => {
    fixture = await makeLoopFixture([textStep('完成')]);
    await fixture.log.append([
      { type: 'system.prompt', text: '系统要求' },
      { type: 'user.message', text: '当前需求' },
      { type: 'assistant.message', toolCalls: [{ callId: 'old', name: 'Read' }] },
      { type: 'tool.result', callId: 'old', name: 'Read', output: '多'.repeat(1500) },
      { type: 'assistant.message', toolCalls: [{ callId: 'new', name: 'Read' }] },
      { type: 'tool.result', callId: 'new', name: 'Read', output: '最近结果' },
    ]);
    const result = await runAgentLoop({
      runId: 'run-window',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      contextWindowTokens: 2048,
      claim: () => Promise.resolve([{ type: 'user.message', text: '确认执行' }]),
      maxTurns: 1,
    });
    expect(result.status).toBe('ok');
    const messages = JSON.stringify(fixture.transport.requests[0]?.messages);
    expect(messages).toContain('当前需求');
    expect(messages).toContain('确认执行');
    expect(messages).toContain('最近结果');
    expect(messages).not.toContain('"callId":"old"');
    expect(await fixture.noticeCount('topos.model.window-trimmed')).toBe(1);
  });

  it('一次真的触发 trim-history 的运行，在日志里留下带序号的降级留痕', async () => {
    fixture = await makeLoopFixture([{ throws: overflowError() }, textStep('好的')]);
    await fixture.log.append(seedHistory());

    const result = await runAgentLoop({
      runId: 'run-trim-1',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('再问一句'),
    });

    // 前提：这一次裁剪真的发生了——第二次请求发出去的历史比第一次短。
    const [first, second] = fixture.transport.requests;
    expect(second?.messages.length).toBeLessThan(first?.messages.length ?? 0);
    expect(result.status).toBe('ok');

    const trimmed = (await fixture.records()).filter(
      (event) => event.type === 'session.notice' && event.code === DEGRADATION_NOTICE_CODES.history,
    );
    expect(trimmed).toHaveLength(1);

    /*
     * **痕迹要指得回去**：第一次请求里被砍掉的那几条，各自的出身序号都在日志里。
     * 留痕必须报得出这一段，否则事后只知道"砍过"，仍然拼不回模型看到的是什么。
     */
    const kept = new Set((second?.messages ?? []).map((message) => message.origin.seq));
    const dropped = (first?.messages ?? [])
      .map((message) => message.origin.seq)
      .filter((seq) => !kept.has(seq));
    expect(dropped.length).toBeGreaterThan(0);

    const message = (trimmed[0] as { message: string }).message;
    expect(message).toContain(String(dropped.length));
    expect(message).toContain(String(Math.min(...dropped)));
    expect(message).toContain(String(Math.max(...dropped)));
  });

  it('没触发裁剪的运行不留这条痕迹——它说的是一次真实降级，不是每步都念的免责声明', async () => {
    fixture = await makeLoopFixture([textStep('好的')]);
    await fixture.log.append(seedHistory());

    await runAgentLoop({
      runId: 'run-trim-2',
      log: fixture.log,
      model: fixture.model,
      modelName: 'test-model',
      events: fixture.sink,
      input: userInput('再问一句'),
    });

    expect(await fixture.noticeCount(DEGRADATION_NOTICE_CODES.history)).toBe(0);
  });
});
