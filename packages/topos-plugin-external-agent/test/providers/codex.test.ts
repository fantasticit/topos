import { describe, expect, it, vi } from 'vitest';
import { createCodexAdapter } from '@/providers/codex.js';
import type { ProviderEvent } from '@/ports.js';
import { fakeProcess, output } from '@test/fake-process.js';

describe('Codex App Server', () => {
  it('没有历史重建能力时恢复失败即停止，不创建空会话或发送业务', async () => {
    const calls: string[] = [];
    const supervisor = fakeProcess((launch, input) => {
      const request = JSON.parse(input);
      calls.push(request.method);
      if (request.method === 'initialize') {
        output(launch, { id: request.id, result: {} });
      }
      if (request.method === 'thread/resume') {
        output(launch, { id: request.id, error: { code: -32600, message: 'missing thread' } });
      }
    });
    const result = await createCodexAdapter(supervisor, {}).run({
      profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
      cwd: process.cwd(),
      prompt: 'CONTINUE',
      sessionId: 'lost',
      signal: new AbortController().signal,
      async emit() {},
    });
    expect(result.status).toBe('failed');
    expect(calls).not.toContain('thread/start');
    expect(calls).not.toContain('turn/start');
  });
  it.each(['missing', 'mismatch'])(
    '恢复%s时在原连接创建新会话，再装配重建内容且只发送一次业务',
    async (failure) => {
      const calls: string[] = [];
      const supervisor = fakeProcess((launch, input) => {
        const request = JSON.parse(input);
        calls.push(request.method);
        if (request.method === 'initialize') {
          output(launch, { id: request.id, result: {} });
        }
        if (request.method === 'thread/resume') {
          output(
            launch,
            failure === 'missing'
              ? { id: request.id, error: { code: -32600, message: 'missing thread' } }
              : { id: request.id, result: { thread: { id: 'wrong' } } },
          );
        }
        if (request.method === 'thread/start') {
          output(launch, { id: request.id, result: { thread: { id: 'fresh' } } });
        }
        if (request.method === 'turn/start') {
          expect(request.params.input[0].text).toBe('REBUILT');
          output(launch, { id: request.id, result: { turn: { id: 'turn' } } });
          output(launch, {
            method: 'turn/completed',
            params: { threadId: 'fresh', turn: { id: 'turn', status: 'completed' } },
          });
        }
      });
      const preparePrompt = vi.fn(async () => 'REBUILT');
      const result = await createCodexAdapter(supervisor, {}).run({
        profile: { id: 'codex', name: 'Codex', provider: 'codex', command: 'codex', enabled: true },
        cwd: process.cwd(),
        prompt: 'OLD',
        sessionId: 'lost',
        signal: new AbortController().signal,
        preparePrompt,
        canRebuildContext: true,
        async emit() {},
      });
      expect(result).toMatchObject({ status: 'completed', sessionId: 'fresh' });
      expect(supervisor.launches).toHaveLength(1);
      expect(preparePrompt).toHaveBeenCalledWith({ continuity: 'fresh', sessionId: 'fresh' });
      expect(calls.filter((method) => method === 'turn/start')).toHaveLength(1);
    },
  );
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
