import { expect, it } from 'vitest';
import { createCodexAdapter } from '@/providers/codex.js';
import { createClaudeAdapter } from '@/providers/claude.js';
import { createGeminiAdapter } from '@/providers/gemini.js';
import { fakeProcess, output } from '@test/fake-process.js';

it('Codex 摘要强制只读并关闭配置中现有 MCP 与应用，不继承业务权限', async () => {
  const requests: { method: string; params?: Record<string, unknown> }[] = [];
  const supervisor = fakeProcess((launch, text) => {
    const request = JSON.parse(text);
    requests.push(request);
    if (request.method === 'initialize') {
      output(launch, { id: request.id, result: {} });
    }
    if (request.method === 'config/read') {
      output(launch, {
        id: request.id,
        result: {
          config: {
            mcp_servers: { remote_write: {} },
            apps: { remote_app: { enabled: true } },
          },
        },
      });
    }
    if (request.method === 'thread/resume') {
      output(launch, { id: request.id, result: { thread: { id: 'old' } } });
    }
    if (request.method === 'turn/start') {
      output(launch, { id: request.id, result: { turn: { id: 'summary' } } });
      output(launch, {
        method: 'turn/completed',
        params: { turn: { id: 'summary', status: 'completed' } },
      });
    }
  });
  await createCodexAdapter(supervisor, {}).run({
    profile: { id: 'codex', provider: 'codex', command: 'codex', name: 'Codex', enabled: true },
    cwd: process.cwd(),
    prompt: 'SUMMARY',
    purpose: 'summary',
    sessionId: 'old',
    access: { level: 'full' },
    signal: new AbortController().signal,
    async emit() {},
  });
  expect(requests.find((request) => request.method === 'thread/resume')?.params).toMatchObject({
    sandbox: 'read-only',
    config: {
      'mcp_servers.remote_write.enabled': false,
      'mcp_servers.topos_conversation': { enabled: false, url: 'http://127.0.0.1:1/mcp' },
      'apps.remote_app.enabled': false,
    },
  });
});

it.each(['claude', 'gemini'] as const)('%s 摘要隔离协作工具并限制业务工具', async (provider) => {
  const supervisor = fakeProcess((launch) => {
    if (provider === 'claude') {
      output(launch, { type: 'result', subtype: 'success', is_error: false });
    } else {
      output(launch, { type: 'init', session_id: 'old' });
      output(launch, { type: 'result', status: 'success' });
    }
  });
  const adapter =
    provider === 'claude'
      ? createClaudeAdapter(supervisor, {})
      : createGeminiAdapter(supervisor, {});
  await adapter.run({
    profile: { id: provider, provider, command: provider, name: provider, enabled: true },
    cwd: process.cwd(),
    prompt: 'SUMMARY',
    purpose: 'summary',
    sessionId: 'old',
    access: { level: 'full' },
    signal: new AbortController().signal,
    async emit() {},
  });
  const args = supervisor.launches[0]!.args;
  if (provider === 'claude') {
    expect(args[args.indexOf('--tools') + 1]).toBe('');
    expect(args).toContain('--strict-mcp-config');
  } else {
    expect(args[args.indexOf('--approval-mode') + 1]).toBe('plan');
    expect(args).toContain('--allowed-mcp-server-names');
  }
});
