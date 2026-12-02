/**
 * **P2-2：命令输出的累加、节流与完成去重。**
 *
 * 去重要回答的是「完成时拿到整段输出，还该追加哪一截」；节流要回答的是「高频增量落几条
 * 会话事件」。两者都只看字节，不看文案。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentEvent } from '@topos/core/protocol';
import type { ProviderEvent, ProviderTurn } from '@/ports.js';
import { createProviderPresentation } from '@/presentation.js';
import { CodexEvents } from '@/providers/codex-events.js';
import { completionRest } from '@/providers/output-stream.js';
import { EventDelivery } from '@/providers/shared.js';

function progressText(frames: readonly AgentEvent[]): string {
  return frames.flatMap((frame) => (frame.type === 'tool.progress' ? [frame.text] : [])).join('');
}

describe('完成去重：已显示 S、完成整段 F，只追加还没出现过的那一截', () => {
  it('F 以 S 开头：只取余下', () => {
    expect(completionRest('ab', 'abcd')).toBe('cd');
  });
  it('F 头部被截断：从 S 末尾锚点之后接上', () => {
    const streamed = `${'0'.repeat(400)}tail-anchor`;
    expect(completionRest(streamed, `${'0'.repeat(300)}tail-anchor+new`)).toBe('+new');
  });
  it('S 已包含 F：什么都不追加', () => {
    expect(completionRest('prefix-body-suffix', 'body')).toBe('');
  });
  it('两者不相交：整段追加一次', () => {
    expect(completionRest('abc', 'xyz')).toBe('xyz');
  });
  it('还没显示过任何输出：整段就是余下', () => {
    expect(completionRest('', 'xyz')).toBe('xyz');
  });
});

describe('呈现层：流式输出之后的完成不再整段重复追加', () => {
  it('Codex 旧日志：增量之后的完成输出头部被截断，也只补新出现的一截', () => {
    const presentation = createProviderPresentation('codex', 'turn');
    const item = { id: 'c1', type: 'commandExecution', command: 'build' };
    const frames: AgentEvent[] = [];
    const streamed = `${'x'.repeat(300)}line-2\n`;
    for (const data of [
      { method: 'item/started', params: { item } },
      { method: 'item/commandExecution/outputDelta', params: { itemId: 'c1', delta: streamed } },
      { ...item, status: 'completed', aggregatedOutput: `${'x'.repeat(260)}line-2\nline-3\n` },
    ]) {
      frames.push(...presentation.observe(data).events);
    }
    expect(progressText(frames)).toBe(`${streamed}line-3\n`);
  });

  it('Claude：已经显示过的输出，工具结果到达时只补余下', () => {
    const presentation = createProviderPresentation('claude', 'turn');
    const frames: AgentEvent[] = [];
    const events: ProviderEvent[] = [
      {
        kind: 'tool',
        phase: 'start',
        callId: 'u1',
        name: 'Bash',
        toolKind: 'exec',
        input: { command: 'run' },
        files: [],
      },
      { kind: 'tool', phase: 'progress', callId: 'u1', text: 'first\n' },
      { kind: 'tool', phase: 'end', callId: 'u1', status: 'ok', output: 'first\nsecond\n' },
    ];
    for (const event of events) {
      frames.push(...presentation.project(event).events);
    }
    expect(progressText(frames)).toBe('first\nsecond\n');
    expect(frames.at(-1)).toMatchObject({ type: 'tool.finished', status: 'ok' });
  });

  it('Claude 旧日志：工具结果与已显示输出重叠时不重复', () => {
    const presentation = createProviderPresentation('claude', 'turn');
    const frames: AgentEvent[] = [
      ...presentation.project({
        kind: 'tool',
        phase: 'start',
        callId: 'u1',
        name: 'Bash',
        toolKind: 'exec',
        input: {},
        files: [],
      }).events,
      ...presentation.project({ kind: 'tool', phase: 'progress', callId: 'u1', text: 'one\n' })
        .events,
      ...presentation.observe({
        type: 'user',
        message: {
          content: [{ type: 'tool_result', tool_use_id: 'u1', content: 'one\ntwo\n' }],
        },
      }).events,
    ];
    expect(progressText(frames)).toBe('one\ntwo\n');
  });
});

function sinkTurn(sink: ProviderEvent[]): ProviderTurn {
  return {
    profile: { id: 'p', name: 'P', provider: 'codex', command: 'x', enabled: true },
    cwd: '/',
    prompt: '',
    signal: new AbortController().signal,
    emit: async (event) => {
      sink.push(event);
    },
  };
}

function progressEvents(sink: readonly ProviderEvent[]) {
  return sink.filter((event) => event.kind === 'tool' && event.phase === 'progress');
}

describe('节流：同一调用的输出增量按窗口合并，只合并不丢字节', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('一个窗口内的五十片增量落成一条进度事件', async () => {
    const sink: ProviderEvent[] = [];
    const delivery = new EventDelivery(sinkTurn(sink));
    const parts = Array.from({ length: 50 }, (_, index) => `part-${index};`);
    for (const text of parts) {
      delivery.emit({ kind: 'tool', phase: 'progress', callId: 'c', text });
      await vi.advanceTimersByTimeAsync(1);
    }
    expect(progressEvents(sink)).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(progressEvents(sink)).toHaveLength(1);
    expect(progressEvents(sink)[0]).toMatchObject({ text: parts.join('') });
    await delivery.flush();
  });

  it('跨窗口的增量各自成帧，命令退出前就能看到第一段', async () => {
    const sink: ProviderEvent[] = [];
    const delivery = new EventDelivery(sinkTurn(sink));
    delivery.emit({ kind: 'tool', phase: 'progress', callId: 'c', text: 'first' });
    await vi.advanceTimersByTimeAsync(200);
    expect(
      progressEvents(sink).map(
        (event) => event.kind === 'tool' && event.phase === 'progress' && event.text,
      ),
    ).toEqual(['first']);
    delivery.emit({ kind: 'tool', phase: 'progress', callId: 'c', text: 'second' });
    await vi.advanceTimersByTimeAsync(200);
    expect(progressEvents(sink)).toHaveLength(2);
    await delivery.flush();
  });

  it('缓冲到 4 KiB 不等窗口，立即成帧', async () => {
    const sink: ProviderEvent[] = [];
    const delivery = new EventDelivery(sinkTurn(sink));
    delivery.emit({ kind: 'tool', phase: 'progress', callId: 'c', text: 'y'.repeat(5000) });
    await vi.advanceTimersByTimeAsync(30);
    expect(progressEvents(sink)).toHaveLength(1);
    await delivery.flush();
  });

  it('同一调用的结束先带出缓冲中的输出，顺序不乱', async () => {
    const sink: ProviderEvent[] = [];
    const delivery = new EventDelivery(sinkTurn(sink));
    delivery.emit({ kind: 'tool', phase: 'progress', callId: 'c', text: 'tail' });
    delivery.emit({ kind: 'tool', phase: 'end', callId: 'c', status: 'ok', output: 'tail' });
    await vi.advanceTimersByTimeAsync(30);
    expect(sink.map((event) => event.kind === 'tool' && event.phase)).toEqual(['progress', 'end']);
    await delivery.flush();
  });

  it('收尾时缓冲中的输出全部交出，不丢字节', async () => {
    const sink: ProviderEvent[] = [];
    const delivery = new EventDelivery(sinkTurn(sink));
    delivery.emit({ kind: 'tool', phase: 'progress', callId: 'a', text: 'A' });
    delivery.emit({ kind: 'tool', phase: 'progress', callId: 'b', text: 'B' });
    await delivery.flush();
    expect(progressEvents(sink)).toHaveLength(2);
  });

  it('Codex 适配器：高频 outputDelta 经节流收敛，内容与顺序不变', async () => {
    const sink: ProviderEvent[] = [];
    const delivery = new EventDelivery(sinkTurn(sink));
    const events = new CodexEvents(delivery);
    events.start();
    events.receive('item/started', {
      item: { id: 'c1', type: 'commandExecution', command: 'build', status: 'inProgress' },
    });
    const deltas = Array.from({ length: 30 }, (_, index) => `${index}\n`);
    for (const delta of deltas) {
      events.receive('item/commandExecution/outputDelta', { itemId: 'c1', delta });
    }
    await vi.advanceTimersByTimeAsync(200);
    const progress = progressEvents(sink);
    expect(progress).toHaveLength(1);
    expect(progress[0]).toMatchObject({ callId: 'c1', text: deltas.join('') });
    await delivery.flush();
  });
});
