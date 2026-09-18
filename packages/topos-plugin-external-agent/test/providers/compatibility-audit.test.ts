import { expect, it } from 'vitest';
import { checkExternalProfile } from '@/check.js';
import { createClaudeAdapter } from '@/providers/claude.js';
import { createCodexAdapter } from '@/providers/codex.js';
import { createGeminiAdapter } from '@/providers/gemini.js';
import { createAntigravityAdapter } from '@/providers/antigravity.js';
import type { ExternalProvider, ProviderEvent, ProviderTurn } from '@/ports.js';
import { fakeProcess, output } from '@test/fake-process.js';

function turn(provider: ExternalProvider, events: ProviderEvent[]): ProviderTurn {
  return {
    profile: { id: provider, name: provider, provider, command: provider, enabled: true },
    cwd: process.cwd(),
    prompt: '诊断测试',
    signal: new AbortController().signal,
    async emit(event) {
      events.push(event);
    },
  };
}

it.each([
  ['claude', createClaudeAdapter],
  ['codex', createCodexAdapter],
  ['gemini', createGeminiAdapter],
  ['antigravity', createAntigravityAdapter],
] as const)('%s 过早退出导致 stdin 写入失败时仍保留 stderr 原因', async (provider, create) => {
  const diagnostic = 'startup option rejected';
  const supervisor = fakeProcess(() => {});
  const launchProcess = supervisor.launch.bind(supervisor);
  supervisor.launch = async (launch) => {
    const child = await launchProcess(launch);
    launch.stderr(new TextEncoder().encode(diagnostic));
    return {
      ...child,
      write: async () => {
        throw new Error('EPIPE');
      },
    };
  };
  const result = await create(supervisor, {}).run(turn(provider, []));
  expect(result.status).toBe('failed');
  expect(result.error).toContain(diagnostic);
});

// stderr 原文是跨进程交付的数据，不是表现层文案。
it.each([
  ['claude', createClaudeAdapter],
  ['codex', createCodexAdapter],
  ['gemini', createGeminiAdapter],
  ['antigravity', createAntigravityAdapter],
] as const)('%s 启动失败应把 stderr 原因交给调用方和错误事件', async (provider, create) => {
  const diagnostic = 'unsupported startup option';
  const events: ProviderEvent[] = [];
  const supervisor = fakeProcess((launch, _input, exit) => {
    launch.stderr(new TextEncoder().encode(diagnostic));
    exit(1);
  }, 1);
  const result = await create(supervisor, {}).run(turn(provider, events));
  expect(result.status).toBe('failed');
  expect(events).toContainEqual({ kind: 'observation', data: { stderr: diagnostic } });
  expect(result.error).toContain(diagnostic);
  expect(events).toContainEqual({ kind: 'error', message: result.error });
});

it('Claude 缺失实际启动必需参数时应报告不兼容', async () => {
  const supervisor = fakeProcess(() => {});
  supervisor.launch = async (launch) => {
    const replies: Record<string, string> = {
      '--version': '2.0.0',
      '--help': '--include-partial-messages --resume',
      auth: '{"loggedIn":true}',
    };
    const value = replies[launch.args[0]!]!;
    launch.stdout(new TextEncoder().encode(value));
    return {
      exited: Promise.resolve({ code: 0 }),
      write: async () => {},
      end() {},
      stop: async () => {},
    };
  };
  const result = await checkExternalProfile(
    turn('claude', []).profile,
    supervisor,
    {},
    process.cwd(),
  );
  expect(result.state).toBe('incompatible');
});

it('Codex 初始化协议不兼容不应归类为认证未知', async () => {
  const supervisor = fakeProcess((launch, input) => {
    const request = JSON.parse(input);
    output(launch, { id: request.id, error: { code: -32601, message: 'Method not found' } });
  });
  const launchProcess = supervisor.launch.bind(supervisor);
  supervisor.launch = async (launch) => {
    if (launch.args[0] === 'app-server' && launch.args.length === 1) {
      return launchProcess(launch);
    }
    launch.stdout(new TextEncoder().encode('diagnostic-version'));
    return {
      exited: Promise.resolve({ code: 0 }),
      write: async () => {},
      end() {},
      stop: async () => {},
    };
  };
  const result = await checkExternalProfile(
    turn('codex', []).profile,
    supervisor,
    {},
    process.cwd(),
  );
  expect(result.state).toBe('incompatible');
});

it('Claude 无结果且无 stderr 退出也应提供失败原因', async () => {
  const result = await createClaudeAdapter(
    fakeProcess(() => {}, 1),
    {},
  ).run(turn('claude', []));
  expect(result.status).toBe('failed');
  expect(result.error).toBeTruthy();
});

it.each(['claude', 'gemini'] as const)('%s 的 stderr 警告不覆盖成功终态', async (provider) => {
  const supervisor = fakeProcess((launch) => {
    launch.stderr(new TextEncoder().encode('warning: optional feature unavailable'));
    if (provider === 'claude') {
      output(launch, { type: 'result', subtype: 'success', is_error: false });
    } else {
      output(launch, { type: 'init', session_id: 'session' });
      output(launch, { type: 'result', status: 'success' });
    }
  });
  const create = provider === 'claude' ? createClaudeAdapter : createGeminiAdapter;
  const events: ProviderEvent[] = [];
  expect((await create(supervisor, {}).run(turn(provider, events))).status).toBe('completed');
  expect(events.filter((event) => event.kind === 'error')).toEqual([]);
});

it('Claude 保留 UTF-8 分片错误尾部且不无限积累启动输出', async () => {
  const diagnostic = '参数不兼容';
  const bytes = new TextEncoder().encode(diagnostic);
  const supervisor = fakeProcess((launch, _input, exit) => {
    launch.stderr(new TextEncoder().encode('x'.repeat(9000)));
    launch.stderr(bytes.slice(0, 2));
    launch.stderr(bytes.slice(2));
    exit(1);
  });
  const result = await createClaudeAdapter(supervisor, {}).run(turn('claude', []));
  expect(result.error?.endsWith(diagnostic)).toBe(true);
  expect(result.error?.length).toBeLessThanOrEqual(8192);
});
