/**
 * P2-5 回放契约：录制 `claude-stream-1796133520809.jsonl`（`--task-output` 诊断运行，两段输出命令）
 * 经真实 SDK + 线协议假进程重放进引擎会话。
 *
 * 录制里 SDK 消息到 `task_started`（第 35 行）为止先发；假进程**收到 `get_task_output` 控制请求之后**
 * 才发其余消息（任务通知第 38 行、工具结果第 41 行……终态第 79 行），所以「首段先于结束」由请求次序
 * 强制，不靠墙钟。轮询应答取录制第 36 行的形状：`total_bytes` 28、只含首段标记；它是第 41 行工具结果
 * （57 字符、两段标记都有）的开头 28 个字符——录制只给长度与标记，这里据此构造，不编造内容。
 */
import { tmpdir } from 'node:os';

import { describe, expect, it, vi } from 'vitest';
import type { AgentEvent } from '@topos/core/protocol';

import { engineProfile, externalEngineOf } from '@/engine/engines.js';
import type { ProviderEvent, ProviderTurn } from '@/ports.js';
import { createProviderPresentation } from '@/presentation.js';
import { createClaudeAdapter } from '@/providers/claude.js';
import { contentText } from '@/providers/engine-events.js';
import { record } from '@/providers/shared.js';
import { fakeClaudeCli, type ControlAnswer } from '@test/fixtures/engine/fake-claude-cli.js';
import { claudeShape, loadRecording } from '@test/fixtures/engine/recording.js';

const FILE = 'claude-stream-1796133520809.jsonl';
const SHA = 'decc22b125936f41a3e355f017b15bc2d7887959d05fc577aad1c6806f0c22a4';

const lines = loadRecording(FILE, SHA, { fields: ['thinking', 'signature'], shape: claudeShape });
const sdkEvents = lines.filter((line) => line.event === 'sdk-event');
const beforePoll = sdkEvents.filter((line) => line.line <= 35).map((line) => line.data);
const afterPoll = sdkEvents.filter((line) => line.line > 35).map((line) => line.data);
const toolResult = record(
  (record(record(lines.find((line) => line.line === 41)!.data).message).content as unknown[])[0],
);
const callId = String(toolResult.tool_use_id);
const finalOutput = contentText(toolResult.content);
const poll = record(lines.find((line) => line.line === 36)!.data);
const firstSegment = finalOutput.slice(0, Number(poll.total_bytes));

function replay(taskOutput: (request: Record<string, unknown>) => ControlAnswer) {
  return fakeClaudeCli({
    onUser: (process) => {
      for (const message of beforePoll) {
        process.send(message);
      }
    },
    onControl: (process, request) => {
      if (request.subtype !== 'get_task_output') {
        return undefined;
      }
      queueMicrotask(() => {
        for (const message of afterPoll) {
          process.send(message);
        }
      });
      return taskOutput(request);
    },
  });
}

function turn(events: ProviderEvent[], sessionId?: string): ProviderTurn {
  return {
    profile: engineProfile(externalEngineOf('claude-cli')!, 'claude-opus-4-8'),
    cwd: tmpdir(),
    prompt: '',
    preparePrompt: async () => '运行两段输出的命令',
    sessionKey: 'task-live',
    signal: new AbortController().signal,
    access: { level: 'full' },
    emit: async (event) => {
      events.push(event);
    },
    ...(sessionId === undefined ? {} : { sessionId }),
  };
}

function shownOutput(events: readonly ProviderEvent[]): string {
  const presentation = createProviderPresentation('claude', 'turn-live');
  return events
    .flatMap((event) => presentation.project(event).events)
    .filter(
      (frame): frame is Extract<AgentEvent, { type: 'tool.progress' }> =>
        frame.type === 'tool.progress' && frame.callId === `turn-live:${callId}`,
    )
    .map((frame) => frame.text)
    .join('');
}

const indexOf = (events: readonly ProviderEvent[], phase: 'progress' | 'end') =>
  events.findIndex(
    (event) => event.kind === 'tool' && event.phase === phase && event.callId === callId,
  );

describe('Claude 引擎会话：前台命令输出边执行边进工具行', () => {
  it('首段在命令结束前送出，结束后只补余下部分，原文只出现一次', async () => {
    expect(firstSegment).toHaveLength(28);
    const cli = replay((request) => {
      expect(request.task_id).toBe(record(beforePoll.at(-1)).task_id);
      return { ok: { output: firstSegment, total_bytes: 28, truncated: false } };
    });
    const adapter = createClaudeAdapter(cli, {});
    const events: ProviderEvent[] = [];
    const result = await adapter.run(turn(events));
    await adapter.dispose?.();
    expect(result.status).toBe('completed');
    const progress = indexOf(events, 'progress');
    expect(progress).toBeGreaterThanOrEqual(0);
    expect(progress).toBeLessThan(indexOf(events, 'end'));
    expect(events[progress]).toMatchObject({ text: firstSegment });
    expect(shownOutput(events)).toBe(finalOutput);
  });

  it('读取被拒绝：执行中不送输出，结束后整段一次；同一会话后续命令不再读取', async () => {
    const cli = replay(() => ({ error: 'unavailable' }));
    const adapter = createClaudeAdapter(cli, {});
    const first: ProviderEvent[] = [];
    const firstResult = await adapter.run(turn(first));
    expect(firstResult.status).toBe('completed');
    expect(indexOf(first, 'progress')).toBe(-1);
    expect(shownOutput(first)).toBe(finalOutput);

    // 第二句：程序照旧报出前台命令开始，但会话已降级，不会再发读取请求，消息改由用例直接放行。
    const process = cli.processes[0]!;
    const second: ProviderEvent[] = [];
    const pending = adapter.run(turn(second, firstResult.sessionId));
    await vi.waitFor(() => expect(process.userMessages).toHaveLength(2));
    for (const message of afterPoll) {
      process.send(message);
    }
    expect((await pending).status).toBe('completed');
    await adapter.dispose?.();
    expect(process.controls.filter((one) => one.subtype === 'get_task_output')).toHaveLength(1);
    expect(shownOutput(second)).toBe(finalOutput);
  });
});
