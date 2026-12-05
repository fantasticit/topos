import { expect, it } from 'vitest';
import { createCodexAdapter } from '@/providers/codex.js';
import { fakeProcess, output } from '@test/fake-process.js';

it.each([true, undefined])('工作树内执行时按任务授权配置网络：%s', async (allowNetwork) => {
  const requests: { method: string; params?: Record<string, unknown> }[] = [];
  const supervisor = fakeProcess((launch, text) => {
    const request = JSON.parse(text);
    requests.push(request);
    if (request.method === 'initialize') {
      output(launch, { id: request.id, result: {} });
    }
    if (request.method === 'thread/start') {
      output(launch, { id: request.id, result: { thread: { id: 'repair' } } });
    }
    if (request.method === 'turn/start') {
      const turn = { id: 'turn', status: 'completed' };
      output(launch, { id: request.id, result: { turn } });
      output(launch, { method: 'turn/completed', params: { turn } });
    }
  });
  const result = await createCodexAdapter(supervisor, {}).run({
    profile: { id: 'codex', provider: 'codex', command: 'codex', name: 'Codex', enabled: true },
    cwd: process.cwd(),
    prompt: '运行修复验证',
    access: { level: 'workspace-write', ...(allowNetwork ? { allowNetwork } : {}) },
    signal: new AbortController().signal,
    async emit() {},
  });
  expect(result.status).toBe('completed');
  const params = requests.find((request) => request.method === 'thread/start')?.params;
  expect(params?.sandbox).toBe('workspace-write');
  expect((params?.config as Record<string, unknown>).sandbox_workspace_write).toEqual(
    allowNetwork ? { network_access: true } : undefined,
  );
});
