import { expect, it } from 'vitest';
import { createExternalAdapters } from '@/adapters.js';
import type { ProcessLaunch, ProviderTurn } from '@/ports.js';

it('生产适配器保留会话准备与摘要隔离能力，不为未支持的运行时补造能力', () => {
  const adapters = createExternalAdapters(
    {
      async launch() {
        throw new Error('读取能力不得启动进程');
      },
      async dispose() {},
    },
    {},
  );
  for (const provider of ['codex', 'claude', 'gemini'] as const) {
    expect(adapters[provider].preparesSession).toBe(true);
    expect(adapters[provider].summaryIsolation).toBe(
      provider === 'claude' ? 'no-tools' : 'read-only',
    );
  }
  expect(adapters.antigravity.summaryIsolation).toBeUndefined();
});

it('生产执行入口拒绝旧版参数，升级后同一档案无需重启即可执行', async () => {
  const launches: ProcessLaunch[] = [];
  let help = '--print --output-format --include-partial-messages --verbose --permission-mode';
  const supervisor = {
    async launch(launch: ProcessLaunch) {
      launches.push(launch);
      if (launch.args[0] === '--help') {
        launch.stdout(new TextEncoder().encode(help));
      }
      return {
        exited: Promise.resolve({ code: 0 }),
        async write() {
          launch.stdout(
            new TextEncoder().encode('{"type":"result","subtype":"success","is_error":false}\n'),
          );
        },
        end() {},
        stop: async () => {},
      };
    },
    dispose: async () => {},
  };
  const turn: ProviderTurn = {
    profile: {
      id: 'claude',
      name: 'Claude Code',
      provider: 'claude',
      command: 'claude',
      enabled: true,
    },
    cwd: process.cwd(),
    prompt: '测试',
    signal: new AbortController().signal,
    emit: async () => {},
  };
  const adapter = createExternalAdapters(supervisor, {}).claude;
  await expect(adapter.run(turn)).rejects.toThrow('--permission-prompts');
  expect(launches.map((launch) => launch.args[0])).toEqual(['--help']);
  help += ' --permission-prompts';
  expect((await adapter.run(turn)).status).toBe('completed');
  expect(launches.map((launch) => launch.args[0])).toEqual(['--help', '--help', '-p']);
});

it('生产摘要入口能检查无值开关，不把 MCP 配置值识别为参数', async () => {
  const launches: ProcessLaunch[] = [];
  const supervisor = {
    async launch(launch: ProcessLaunch) {
      launches.push(launch);
      if (launch.args[0] === '--help') {
        launch.stdout(
          new TextEncoder().encode(
            '--print --output-format --include-partial-messages --verbose --permission-mode --permission-prompts --tools --strict-mcp-config --mcp-config',
          ),
        );
      }
      return {
        exited: Promise.resolve({ code: 0 }),
        async write() {
          launch.stdout(
            new TextEncoder().encode('{"type":"result","subtype":"success","is_error":false}\n'),
          );
        },
        end() {},
        async stop() {},
      };
    },
    async dispose() {},
  };
  const result = await createExternalAdapters(supervisor, {}).claude.run({
    profile: {
      id: 'claude',
      name: 'Claude Code',
      provider: 'claude',
      command: 'claude',
      enabled: true,
    },
    cwd: process.cwd(),
    prompt: 'SUMMARY',
    purpose: 'summary',
    signal: new AbortController().signal,
    async emit() {},
  });
  expect(result.status).toBe('completed');
  const args = launches[1]!.args;
  expect(args[args.indexOf('--tools') + 1]).toBe('');
  expect(args[args.indexOf('--mcp-config') + 1]).toBe('{"mcpServers":{}}');
});
