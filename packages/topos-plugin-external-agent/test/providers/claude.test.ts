import { describe, expect, it } from 'vitest';
import { createClaudeAdapter } from '@/providers/claude.js';
import type { ProviderEvent } from '@/ports.js';
import { fakeProcess, output } from '@test/fake-process.js';

describe('Claude Code 轮次', () => {
  it('精确恢复会话且不重复 partial 与完整消息的文本', async () => {
    const supervisor = fakeProcess((launch) => {
      output(launch, { type: 'system', subtype: 'init', session_id: 'saved-session' });
      output(launch, {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          delta: { type: 'text_delta', text: '已修改' },
        },
      });
      output(launch, {
        type: 'assistant',
        message: {
          content: [{ type: 'text', text: '已修改' }],
        },
      });
      output(launch, { type: 'result', subtype: 'success', is_error: false });
    });
    const events: ProviderEvent[] = [];
    const result = await createClaudeAdapter(supervisor, {
      PATH: 'retained-path',
      HOME: 'cli-home',
      TOPOS_MODEL_KEY: 'topos-private',
      ANTHROPIC_API_KEY: 'model-private',
      CLAUDECODE: 'nested',
      GIT_DIR: 'caller-repository',
      GIT_COMMON_DIR: 'caller-common',
      GIT_WORK_TREE: 'caller-worktree',
      git_index_file: 'caller-index',
    }).run({
      profile: {
        id: 'claude',
        name: 'Claude Code',
        provider: 'claude',
        command: 'claude',
        enabled: true,
      },
      cwd: process.cwd(),
      prompt: '继续修改',
      sessionId: 'saved-session',
      signal: new AbortController().signal,
      async emit(event) {
        events.push(event);
      },
    });
    expect(result).toEqual({ status: 'completed', sessionId: 'saved-session' });
    expect(supervisor.launches[0]?.env).toEqual({ PATH: 'retained-path', HOME: 'cli-home' });
    expect(supervisor.inputs).toEqual(['继续修改']);
    expect(supervisor.launches[0]?.args).toContain('--resume');
    expect(supervisor.launches[0]?.args).toContain('saved-session');
    expect(events.filter((event) => event.kind === 'text')).toEqual([
      { kind: 'text', text: '已修改' },
      { kind: 'text', text: '', done: true },
    ]);
  });
});

it('思考流穿插 token 估算通知时合并元数据，不丢正文与计数', async () => {
  const supervisor = fakeProcess((launch) => {
    for (let index = 0; index < 10000; index += 1) {
      output(launch, {
        type: 'system',
        subtype: 'thinking_tokens',
        estimated_tokens: index + 1,
        estimated_tokens_delta: 1,
        uuid: String(index),
      });
      output(launch, {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          index: 0,
          delta: { type: 'thinking_delta', thinking: '.' },
        },
      });
    }
    output(launch, { type: 'result', subtype: 'success', is_error: false });
  });
  const events: ProviderEvent[] = [];
  const result = await createClaudeAdapter(supervisor, {}).run({
    profile: { id: 'claude', provider: 'claude', name: 'Claude', command: 'claude', enabled: true },
    cwd: process.cwd(),
    prompt: 'CHECK',
    signal: new AbortController().signal,
    emit: async (event) => {
      events.push(event);
    },
  });
  expect(result.status).toBe('completed');
  expect(events.length).toBeLessThan(10);
  const observations = events
    .filter((event) => event.kind === 'observation')
    .map((event) => event.data);
  expect(observations).toContainEqual(
    expect.objectContaining({
      subtype: 'thinking_tokens',
      estimated_tokens: 10000,
      estimated_tokens_delta: 10000,
      mergedEvents: 10000,
    }),
  );
  expect(observations).toContainEqual(
    expect.objectContaining({ delta: { type: 'thinking_delta', thinking: '.'.repeat(10000) } }),
  );
});

it('遥测事件也核验精确恢复的会话，不能混入其他会话', async () => {
  const supervisor = fakeProcess((launch) => {
    output(launch, {
      type: 'system',
      subtype: 'thinking_tokens',
      session_id: 'other',
      estimated_tokens: 1,
      estimated_tokens_delta: 1,
    });
    output(launch, { type: 'result', session_id: 'saved', subtype: 'success', is_error: false });
  });
  const events: ProviderEvent[] = [];
  const result = await createClaudeAdapter(supervisor, {}).run({
    profile: { id: 'claude', provider: 'claude', name: 'Claude', command: 'claude', enabled: true },
    cwd: process.cwd(),
    prompt: 'CHECK',
    sessionId: 'saved',
    signal: new AbortController().signal,
    emit: async (event) => {
      events.push(event);
    },
  });
  expect(result.status).toBe('failed');
  expect(events.filter((event) => event.kind === 'observation')).toEqual([]);
});

it('适配器用消息用量补足CLI全零终态，重复消息不重复计费', async () => {
  const supervisor = fakeProcess((launch) => {
    output(launch, {
      type: 'stream_event',
      event: {
        type: 'message_start',
        message: {
          id: 'm',
          usage: { input_tokens: 10, output_tokens: 0, cache_read_input_tokens: 20 },
        },
      },
    });
    output(launch, {
      type: 'stream_event',
      event: { type: 'message_delta', usage: { output_tokens: 7 } },
    });
    for (let index = 0; index < 2; index++) {
      output(launch, {
        type: 'assistant',
        message: {
          id: 'm',
          content: [{ type: 'text', text: 'FINAL' }],
          usage: { input_tokens: 10, output_tokens: 7, cache_read_input_tokens: 20 },
        },
      });
    }
    output(launch, {
      type: 'result',
      subtype: 'success',
      is_error: false,
      usage: { input_tokens: 0, output_tokens: 0 },
    });
  });
  const result = await createClaudeAdapter(supervisor, {}).run({
    profile: { id: 'claude', provider: 'claude', name: 'Claude', command: 'claude', enabled: true },
    cwd: process.cwd(),
    prompt: 'TASK',
    signal: new AbortController().signal,
    emit: async () => {},
  });
  expect(result.usage).toEqual({
    inputTokens: 30,
    outputTokens: 7,
    cachedInputTokens: 20,
    cacheWriteInputTokens: 0,
  });
});
