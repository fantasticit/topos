/**
 * P2-5：Claude Code 前台命令的实时输出——`getTaskOutput` 轮询、锚点增量、降级。
 *
 * 轮询只用假时钟推进（`vi.advanceTimersByTimeAsync`），没有墙钟等待。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  ClaudeTaskOutput,
  TASK_OUTPUT_POLL_MS,
  type TaskOutputChannel,
} from '@/providers/claude-task-output.js';

interface Reply {
  readonly output: string;
  readonly total_bytes: number;
  readonly truncated?: boolean;
}

const bytes = (text: string) => Buffer.byteLength(text);

function source(replies: Reply[] | (() => Promise<Reply>)) {
  const calls: string[] = [];
  return {
    calls,
    async getTaskOutput(taskId: string) {
      calls.push(taskId);
      if (typeof replies === 'function') {
        return replies();
      }
      return replies.shift() ?? replies.at(-1);
    },
  };
}

function bash(id: string) {
  return {
    type: 'assistant',
    message: {
      id: 'm',
      content: [{ type: 'tool_use', id, name: 'Bash', input: { command: 'x' } }],
    },
  };
}

function started(taskId: string, callId: string, backgrounded = false) {
  return {
    type: 'system',
    subtype: 'task_started',
    task_id: taskId,
    tool_use_id: callId,
    is_backgrounded: backgrounded,
    task_type: 'local_bash',
  };
}

function harness(reader: object, channel: TaskOutputChannel = { available: true }) {
  const emitted: { callId: string; text: string }[] = [];
  const output = new ClaudeTaskOutput({
    source: reader,
    channel,
    emit: (callId, text) => emitted.push({ callId, text }),
  });
  return { output, emitted, channel };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('前台命令输出轮询', () => {
  it('命令开始后按节奏读取：首段在结束前送出，之后只送新增的一截，任务通知后停', async () => {
    const first = 'first line\n';
    const both = `${first}second line\n`;
    const reader = source([
      { output: first, total_bytes: bytes(first) },
      { output: both, total_bytes: bytes(both) },
    ]);
    const { output, emitted } = harness(reader);
    output.observe(bash('call-1'));
    output.observe(started('task-1', 'call-1'));
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS);
    expect(emitted).toEqual([{ callId: 'call-1', text: first }]);
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS);
    expect(emitted.map((one) => one.text).join('')).toBe(both);
    output.observe({ type: 'system', subtype: 'task_notification', task_id: 'task-1' });
    const calls = reader.calls.length;
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS * 4);
    expect(reader.calls).toHaveLength(calls);
    expect(TASK_OUTPUT_POLL_MS).toBe(250);
  });

  it('同一任务同时只有一个在途请求', async () => {
    let release!: (reply: Reply) => void;
    const reader = source(
      () =>
        new Promise<Reply>((resolve) => {
          release = resolve;
        }),
    );
    const { output } = harness(reader);
    output.observe(bash('call-1'));
    output.observe(started('task-1', 'call-1'));
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS * 5);
    expect(reader.calls).toHaveLength(1);
    release({ output: '', total_bytes: 0 });
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS);
    expect(reader.calls).toHaveLength(2);
    output.stop();
  });

  it('后台任务、不是本轮命令、非命令工具的任务都不轮询', async () => {
    const reader = source([{ output: 'x', total_bytes: 1 }]);
    const { output } = harness(reader);
    output.observe(bash('call-1'));
    output.observe({
      type: 'assistant',
      message: { content: [{ type: 'tool_use', id: 'read-1', name: 'Read', input: {} }] },
    });
    output.observe(started('task-a', 'call-1', true));
    output.observe(started('task-b', 'unknown'));
    output.observe(started('task-c', 'read-1'));
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS * 3);
    expect(reader.calls).toEqual([]);
  });

  it('输出字节没长就不送；工具结果到达后迟到的响应丢弃', async () => {
    let release!: (reply: Reply) => void;
    const replies: (() => Promise<Reply>)[] = [
      async () => ({ output: 'a', total_bytes: 1 }),
      async () => ({ output: 'a', total_bytes: 1 }),
      () =>
        new Promise<Reply>((resolve) => {
          release = resolve;
        }),
    ];
    const reader = source(() => replies.shift()!());
    const { output, emitted } = harness(reader);
    output.observe(bash('call-1'));
    output.observe(started('task-1', 'call-1'));
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS * 3);
    expect(emitted.map((one) => one.text)).toEqual(['a']);
    output.observe({
      type: 'user',
      message: { content: [{ type: 'tool_result', tool_use_id: 'call-1', content: 'ab' }] },
    });
    release({ output: 'ab', total_bytes: 2 });
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS * 3);
    expect(emitted.map((one) => one.text)).toEqual(['a']);
  });

  it('尾部窗口滑动且含多字节字符：按锚点只送新增，不按字节差切（不重复）', async () => {
    const head = '构建步骤一完成\n'.repeat(100);
    const tail = '构建步骤二完成\n';
    // 第二次只给尾部窗口：去掉了开头一段，但上次末尾仍在其中。
    const window = `${head.slice(40)}${tail}`;
    const reader = source([
      { output: head, total_bytes: bytes(head), truncated: false },
      { output: window, total_bytes: bytes(head) + bytes(tail), truncated: true },
    ]);
    const { output, emitted } = harness(reader);
    output.observe(bash('call-1'));
    output.observe(started('task-1', 'call-1'));
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS * 2);
    expect(emitted.map((one) => one.text)).toEqual([head, tail]);
    output.stop();
  });

  it('两次读取之间超出窗口、找不到锚点：把新尾部整段补上，不插任何标记', async () => {
    const before = 'A'.repeat(300);
    const after = 'B'.repeat(300);
    const reader = source([
      { output: before, total_bytes: 300 },
      { output: after, total_bytes: 9000, truncated: true },
    ]);
    const { output, emitted } = harness(reader);
    output.observe(bash('call-1'));
    output.observe(started('task-1', 'call-1'));
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS * 2);
    expect(emitted.map((one) => one.text)).toEqual([before, after]);
    output.stop();
  });
});

describe('降级：读不到就等命令结束后整段显示', () => {
  it('实例上没有这个方法：整会话不轮询', async () => {
    const { output, channel } = harness({});
    output.observe(bash('call-1'));
    output.observe(started('task-1', 'call-1'));
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS * 3);
    expect(channel.available).toBe(false);
  });

  it('调用报错：本任务停轮询，同一会话后续命令也不再轮询', async () => {
    const reader = source(async () => {
      throw new Error('rejected');
    });
    const channel: TaskOutputChannel = { available: true };
    const first = harness(reader, channel);
    first.output.observe(bash('call-1'));
    first.output.observe(started('task-1', 'call-1'));
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS * 4);
    expect(reader.calls).toHaveLength(1);
    expect(channel.available).toBe(false);
    const next = harness(reader, channel);
    next.output.observe(bash('call-2'));
    next.output.observe(started('task-2', 'call-2'));
    await vi.advanceTimersByTimeAsync(TASK_OUTPUT_POLL_MS * 4);
    expect(reader.calls).toHaveLength(1);
    expect(next.emitted).toEqual([]);
  });
});
