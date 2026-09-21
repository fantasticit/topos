import { describe, expect, it } from 'vitest';
import type { ProviderEvent, ProviderTurn } from '@/ports.js';
import { EventDelivery } from '@/providers/shared.js';
import { CodexEvents } from '@/providers/codex-events.js';

function eventsFixture() {
  const emitted: ProviderEvent[] = [];
  const delivery = new EventDelivery({
    async emit(event: ProviderEvent) {
      emitted.push(event);
    },
  } as unknown as ProviderTurn);
  const events = new CodexEvents(delivery);
  return {
    events,
    emitted,
    async drain() {
      await delivery.flush();
      return emitted;
    },
  };
}

const usageOf = (input: number, output: number, cached = 0, write = 0) => ({
  inputTokens: input,
  outputTokens: output,
  cachedInputTokens: cached,
  cacheWriteInputTokens: write,
});

/**
 * Codex 这一路是**一条长连接上跑很多轮**：线程复用、轮次接续。这个类唯一的职责就是
 * 判「这条报文属不属于我这一轮」。判松了，上一轮的尾巴会算进这一轮的正文与用量；
 * 判紧了，本轮的结论直接丢掉。
 */
describe('Codex 事件归属', () => {
  it('恢复握手期间的旧用量不投递为本轮观测', async () => {
    const fixture = eventsFixture();
    fixture.events.receive('thread/tokenUsage/updated', {
      tokenUsage: { total: usageOf(5000, 100), last: usageOf(5000, 100) },
    });
    expect(await fixture.drain()).toEqual([]);
    expect(fixture.events.usage).toBeUndefined();
  });
  it('轮次还没开始时，轮次与条目报文一律不收', async () => {
    const fixture = eventsFixture();

    fixture.events.receive('item/agentMessage/delta', { itemId: 'i-1', delta: '上一轮的尾巴' });
    fixture.events.receive('turn/completed', { turn: { id: 't-0', status: 'completed' } });

    expect(await fixture.drain()).toEqual([]);
    expect(fixture.events.finished).toBe(false);
  });

  it('线程标识对不上的报文不收，同一条连接上的别的会话进不来', async () => {
    const fixture = eventsFixture();
    fixture.events.start();
    fixture.events.threadId = 'thread-1';

    fixture.events.receive('item/agentMessage/delta', {
      threadId: 'thread-2',
      itemId: 'i-1',
      delta: '别人的正文',
    });

    expect(await fixture.drain()).toEqual([]);
  });

  it('轮次标识由 turn/started 认领，随后对不上的报文一概不收', async () => {
    const fixture = eventsFixture();
    fixture.events.start();

    fixture.events.receive('turn/started', { turnId: 'turn-1' });
    fixture.events.receive('item/agentMessage/delta', {
      turnId: 'turn-2',
      itemId: 'i-1',
      delta: '另一轮的正文',
    });
    fixture.events.receive('item/agentMessage/delta', {
      turnId: 'turn-1',
      itemId: 'i-1',
      delta: '本轮的正文',
    });

    expect(fixture.events.turnId).toBe('turn-1');
    expect(await fixture.drain()).toEqual([
      // turn/started 本身作为一次观察透出，随后只剩本轮那一段正文。
      { kind: 'observation', data: { method: 'turn/started', params: { turnId: 'turn-1' } } },
      { kind: 'text', text: '本轮的正文', messageId: 'i-1' },
    ]);
  });

  it('结算之后不再收任何报文，迟到的正文不会接到已完成的这一轮上', async () => {
    const fixture = eventsFixture();
    fixture.events.start();
    fixture.events.receive('turn/completed', { turn: { id: 'turn-1', status: 'completed' } });

    fixture.events.receive('item/agentMessage/delta', {
      turnId: 'turn-1',
      itemId: 'i-1',
      delta: '迟到的正文',
    });

    expect(await fixture.events.completed).toBe('completed');
    expect(await fixture.drain()).toEqual([]);
  });
});

describe('Codex 正文拼装', () => {
  it('完成事件只补增量没送过的那一段，不把整段再发一遍', async () => {
    const fixture = eventsFixture();
    fixture.events.start();

    fixture.events.receive('item/agentMessage/delta', { itemId: 'i-1', delta: '已修改' });
    fixture.events.receive('item/completed', {
      item: { id: 'i-1', type: 'agentMessage', text: '已修改三个文件' },
    });

    expect(await fixture.drain()).toEqual([
      { kind: 'text', text: '已修改', messageId: 'i-1' },
      { kind: 'text', text: '三个文件', messageId: 'i-1', done: true },
    ]);
  });

  it('完成事件的正文与增量对不上时整段重发，宁可重复也不缺字', async () => {
    const fixture = eventsFixture();
    fixture.events.start();

    fixture.events.receive('item/agentMessage/delta', { itemId: 'i-1', delta: '草稿' });
    fixture.events.receive('item/completed', {
      item: { id: 'i-1', type: 'agentMessage', text: '重写过的结论' },
    });

    expect((await fixture.drain()).at(-1)).toEqual({
      kind: 'text',
      text: '重写过的结论',
      messageId: 'i-1',
      done: true,
    });
  });

  it('不是回复正文的条目按观察原样透出，不当成正文拼进去', async () => {
    const fixture = eventsFixture();
    fixture.events.start();
    const item = { id: 'c-1', type: 'commandExecution', command: 'ls' };

    fixture.events.receive('item/completed', { item });
    fixture.events.receive('thread/somethingElse', { detail: 1 });

    expect(await fixture.drain()).toEqual([
      { kind: 'observation', data: item },
      { kind: 'observation', data: { method: 'thread/somethingElse', params: { detail: 1 } } },
    ]);
  });
});

describe('Codex 终态与用量', () => {
  it.each([
    ['completed', undefined, 'completed'],
    ['interrupted', undefined, 'cancelled'],
    ['failed', undefined, 'failed'],
  ] as const)('轮次状态 %s 结算为 %s', async (status, _error, expected) => {
    const fixture = eventsFixture();
    fixture.events.start();

    fixture.events.receive('turn/completed', { turn: { id: 'turn-1', status } });

    expect(await fixture.events.completed).toBe(expected);
  });

  it('轮次自称完成却带着错误时按失败结算，并留下原因', async () => {
    const fixture = eventsFixture();
    fixture.events.start();

    fixture.events.receive('turn/completed', {
      turn: { id: 'turn-1', status: 'completed', error: { message: '模型额度不足' } },
    });

    expect(await fixture.events.completed).toBe('failed');
    expect(fixture.events.error).toContain('模型额度不足');
  });

  it('会重试的错误不结算这一轮，只当作一次观察记下来', async () => {
    const fixture = eventsFixture();
    fixture.events.start();

    fixture.events.receive('error', { willRetry: true, error: { message: '连接被重置' } });

    expect(fixture.events.finished).toBe(false);
    expect(fixture.events.error).toBe(undefined);
    expect(await fixture.drain()).toHaveLength(1);
  });

  it('不会重试的错误当场判失败', async () => {
    const fixture = eventsFixture();
    fixture.events.start();

    fixture.events.receive('error', { error: { message: '本机凭证已失效' } });

    expect(await fixture.events.completed).toBe('failed');
    expect(fixture.events.error).toContain('本机凭证已失效');
  });

  it('用量以本轮开始时的存量为基线扣减，不把上一轮的累计算进来', async () => {
    const fixture = eventsFixture();
    fixture.events.start();

    // 连接上已经累计了 100/10，其中属于本轮的只有第一条 last 报的那 4/1。
    fixture.events.receive('thread/tokenUsage/updated', {
      tokenUsage: { total: usageOf(100, 10), last: usageOf(4, 1) },
    });
    const first = fixture.events.usage;
    fixture.events.receive('thread/tokenUsage/updated', {
      tokenUsage: { total: usageOf(130, 22), last: usageOf(30, 12) },
    });

    expect(first).toMatchObject({ inputTokens: 4, outputTokens: 1 });
    expect(fixture.events.usage).toMatchObject({ inputTokens: 34, outputTokens: 13 });
  });

  it('用量报文缺字段时不写坏已有的读数', async () => {
    const fixture = eventsFixture();
    fixture.events.start();
    fixture.events.receive('thread/tokenUsage/updated', {
      tokenUsage: { total: usageOf(100, 10), last: usageOf(4, 1) },
    });

    fixture.events.receive('thread/tokenUsage/updated', {
      tokenUsage: { total: usageOf(200, 20) },
    });

    expect(fixture.events.usage).toMatchObject({ inputTokens: 4, outputTokens: 1 });
  });
});
