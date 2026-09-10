import { describe, expect, it } from 'vitest';
import { createCodexAdapter } from '@/providers/codex.js';
import type { ProviderEvent } from '@/ports.js';
import { fakeProcess, output } from '@test/fake-process.js';

describe('Codex App Server', () => {
  it('初始化后恢复精确线程，开始轮次并以协议终态结算', async () => {
    const requests: Record<string, unknown>[] = [];
    const supervisor = fakeProcess((launch, input) => {
      const request = JSON.parse(input) as Record<string, unknown>;
      requests.push(request);
      if (request.method === 'initialize') {
        output(launch, { id: request.id, result: {} });
      }
      if (request.method === 'thread/resume') {
        output(launch, { id: request.id, result: { thread: { id: 'thread-1' } } });
      }
      if (request.method === 'turn/start') {
        output(launch, { id: request.id, result: { turn: { id: 'turn-1' } } });
        output(launch, {
          method: 'item/agentMessage/delta',
          params: { threadId: 'thread-1', turnId: 'turn-1', itemId: 'item-1', delta: '完成' },
        });
        output(launch, {
          method: 'item/completed',
          params: {
            threadId: 'thread-1',
            turnId: 'turn-1',
            item: { id: 'item-1', type: 'agentMessage', text: '完成' },
          },
        });
        output(launch, {
          method: 'turn/completed',
          params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } },
        });
      }
    });
    const events: ProviderEvent[] = [];
    const result = await createCodexAdapter(supervisor, {
      PATH: 'retained-path',
      HOME: 'cli-home',
      TOPOS_MODEL_KEY: 'topos-private',
      OPENAI_API_KEY: 'model-private',
      GIT_DIR: 'caller-repository',
      GIT_COMMON_DIR: 'caller-common',
      GIT_WORK_TREE: 'caller-worktree',
      git_index_file: 'caller-index',
    }).run({
      profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
      cwd: process.cwd(),
      prompt: '继续任务',
      sessionId: 'thread-1',
      signal: new AbortController().signal,
      async emit(event) {
        events.push(event);
      },
    });
    expect(result).toEqual({ status: 'completed', sessionId: 'thread-1' });
    expect(supervisor.launches[0]?.env).toEqual({ PATH: 'retained-path', HOME: 'cli-home' });
    expect(requests.map((request) => request.method)).toEqual([
      'initialize',
      'initialized',
      'thread/resume',
      'turn/start',
    ]);
    expect(requests[2]?.params).toMatchObject({
      threadId: 'thread-1',
      cwd: process.cwd(),
      approvalPolicy: 'never',
      sandbox: 'danger-full-access',
    });
    expect(events.filter((event) => event.kind === 'text')).toEqual([
      { kind: 'text', text: '完成', messageId: 'item-1' },
      { kind: 'text', text: '', messageId: 'item-1', done: true },
    ]);
  });
});
