import { describe, expect, it } from 'vitest';

import type { AgentEvent } from '@/protocol/events';
import type { ServerFrame } from '@/protocol/frames';
import { createClientFrames, createSeqCounter, createServerJournal } from '@/protocol/seq';
import { PROTOCOL_MAJOR_VERSION, PROTOCOL_MINOR_VERSION, versionFields } from '@/protocol/version';

const delta = (text: string): AgentEvent => ({ type: 'message.delta', channel: 'answer', text });

const collectText = (frames: readonly ServerFrame[]): string =>
  frames
    .map((frame) =>
      frame.kind === 'event' && frame.event.type === 'message.delta' ? frame.event.text : '',
    )
    .join('');

describe('protocol/seq 序号分配', () => {
  it('计数器从 1 开始严格递增', () => {
    const counter = createSeqCounter();

    expect([counter.next(), counter.next(), counter.next()]).toEqual([1, 2, 3]);
    expect(counter.last).toBe(3);
  });

  it('一次运行内所有帧的 seq 严格递增且不重复', () => {
    const journal = createServerJournal({ runId: 'run-1', now: () => 1 });

    journal.event({ type: 'run.started', runId: 'run-1' });
    journal.event(delta('a'));
    journal.request('req-1', { type: 'input', prompt: '继续？' });
    journal.event(delta('b'));

    const seqs = journal.resume(0);
    expect(seqs.ok).toBe(true);
    if (!seqs.ok) {
      return;
    }
    expect(seqs.frames.map((f) => f.seq)).toEqual([1, 2, 3, 4]);
    expect(journal.lastSeq).toBe(4);
  });

  it('每帧都带上 runId、版本与时间戳', () => {
    const journal = createServerJournal({ runId: 'run-7', now: () => 555 });

    const frame = journal.event({ type: 'run.started', runId: 'run-7' });

    expect(frame).toMatchObject({
      runId: 'run-7',
      seq: 1,
      ts: 555,
      v: PROTOCOL_MAJOR_VERSION,
      kind: 'event',
    });
    // 缺省即本端次版本：本端多发了什么，就如实声明什么（为 0 时不写出）
    expect(frame.vMinor ?? 0).toBe(PROTOCOL_MINOR_VERSION);
  });

  it('次版本为 0 时不写出 vMinor：缺省即 0，每帧省下几个字节', () => {
    const journal = createServerJournal({ runId: 'run-7', now: () => 555, minorVersion: 0 });

    expect(journal.event({ type: 'run.started', runId: 'run-7' }).vMinor).toBeUndefined();
  });

  it('声明了非零次版本时，帧头如实带上 vMinor', () => {
    const journal = createServerJournal({ runId: 'run-7', now: () => 1, minorVersion: 3 });

    expect(journal.event({ type: 'run.started', runId: 'run-7' }).vMinor).toBe(3);
  });
});

describe('protocol/seq 断线续传', () => {
  it('resume 只补 fromSeq 之后的帧，拼出的文本不重复', () => {
    const journal = createServerJournal({ runId: 'run-1', now: () => 1 });
    const emitted = ['一', '二', '三', '四'].map((text) => journal.event(delta(text)));

    // 客户端只收到了前两帧就断线
    const received = emitted.slice(0, 2);
    const lastSeen = received[received.length - 1]?.seq ?? 0;

    const resumed = journal.resume(lastSeen);
    expect(resumed.ok).toBe(true);
    if (!resumed.ok) {
      return;
    }

    expect(resumed.frames.map((f) => f.seq)).toEqual([3, 4]);
    expect(collectText([...received, ...resumed.frames])).toBe('一二三四');
  });

  it('已追平时 resume 返回空集合，不重放任何已发送帧', () => {
    const journal = createServerJournal({ runId: 'run-1', now: () => 1 });
    journal.event(delta('a'));
    journal.event(delta('b'));

    const resumed = journal.resume(journal.lastSeq);

    expect(resumed).toEqual({ ok: true, frames: [] });
  });

  it('客户端声称的位置超前于服务端时明确报 ahead，而不是静默返回空', () => {
    const journal = createServerJournal({ runId: 'run-1', now: () => 1 });
    journal.event(delta('a'));

    const resumed = journal.resume(9);

    expect(resumed).toEqual({ ok: false, reason: 'ahead', lastSeq: 1 });
  });

  it('缓冲区已滚掉请求位置时报 gap，而不是补一段有洞的差量', () => {
    const journal = createServerJournal({ runId: 'run-1', now: () => 1, retain: 2 });
    journal.event(delta('a'));
    journal.event(delta('b'));
    journal.event(delta('c'));

    const resumed = journal.resume(0);

    expect(resumed).toEqual({ ok: false, reason: 'gap', earliestSeq: 2 });
  });
});

describe('protocol/seq 客户端帧工厂', () => {
  it('客户端帧有自己的单调序号，与服务端序号互不干扰', () => {
    const client = createClientFrames({ runId: 'run-1', now: () => 9 });

    const reply = client.reply('req-1', { type: 'permission', decision: 'allowed-once' });
    const interrupt = client.interrupt('user-stop');
    const resume = client.resume(42);

    expect([reply.seq, interrupt.seq, resume.seq]).toEqual([1, 2, 3]);
    expect(resume).toEqual({
      ...versionFields(),
      runId: 'run-1',
      seq: 3,
      ts: 9,
      kind: 'resume',
      fromSeq: 42,
    });
    expect([client.runId, client.lastSeq]).toEqual(['run-1', 3]);
  });

  it('interrupt 不带原因时不产生 reason 字段', () => {
    const client = createClientFrames({ runId: 'run-1', now: () => 9 });

    expect(client.interrupt()).toEqual({
      ...versionFields(),
      runId: 'run-1',
      seq: 1,
      ts: 9,
      kind: 'interrupt',
    });
  });
});
