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
