import { expect, it } from 'vitest';
import { createExternalAdapters } from '@/adapters.js';
import type { ProcessLaunch, ProviderTurn } from '@/ports.js';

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
