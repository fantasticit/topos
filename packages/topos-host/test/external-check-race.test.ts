import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import type { DuplexProcess, ProcessLaunch, ProcessSupervisor } from '@topos/plugin-external-agent';
import { ToposHost } from '@test/test-host.js';
import { handleExternalAgent } from '@/external-agent-rpc.js';
import { closeExternalRuntime } from '@/external-agent-runtime.js';

/** Gemini 的检查最短：一次 `--version`、一次 `--help`，两次都看标准输出。 */
const GEMINI_HELP = '--output-format --resume --approval-mode --skip-trust';

function scriptedSupervisor(): ProcessSupervisor {
  return {
    async launch(options: ProcessLaunch): Promise<DuplexProcess> {
      const answer = options.args.includes('--version') ? '0.9.1' : GEMINI_HELP;
      options.stdout(new TextEncoder().encode(answer));
      return {
        exited: Promise.resolve({ code: 0 }),
        async write() {},
        end() {},
        async stop() {},
      };
    },
    async dispose() {},
  };
}

interface ListedConfig {
  readonly profiles: readonly { readonly id: string }[];
  readonly checks: readonly { readonly profileId: string; readonly checkedAt: number }[];
}

it('检查中换程序后，旧结果拒绝写回且新配置仍可重新检查', async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-check-stale-'));
  let started!: () => void;
  const inspecting = new Promise<void>((resolve) => {
    started = resolve;
  });
  let release!: () => void;
  const pending = new Promise<{ code: number }>((resolve) => {
    release = () => resolve({ code: 0 });
  });
  const native = scriptedSupervisor();
  const host = new ToposHost({
    home,
    homedir: home,
    processSupervisor: {
      ...native,
      async launch(options) {
        if (options.command === 'old-cli' && options.args.includes('--help')) {
          started();
          options.stdout(new TextEncoder().encode('--output-format'));
          return {
            exited: pending,
            write: async () => {},
            end() {},
            stop: async () => {
              release();
            },
          };
        }
        return native.launch(options);
      },
    },
  });
  const profile = {
    id: 'gemini',
    provider: 'gemini',
    name: 'Gemini CLI',
    enabled: true,
    command: 'old-cli',
  };
  try {
    await handleExternalAgent(host, 'external-agent.upsert', { profile });
    const checking = handleExternalAgent(host, 'external-agent.check', { id: profile.id }).then(
      (value) => ({ value, error: undefined }),
      (error: unknown) => ({ value: undefined, error }),
    );
    await inspecting;
    await handleExternalAgent(host, 'external-agent.upsert', {
      profile: { ...profile, command: 'new-cli' },
    });
    expect(
      ((await handleExternalAgent(host, 'external-agent.list', {})) as ListedConfig).checks,
    ).toEqual([]);
    const fresh = await handleExternalAgent(host, 'external-agent.check', { id: profile.id });
    expect(fresh).toMatchObject({ state: 'auth-unknown' });
    release();
    const result = await checking;
    expect(result.error).toBeInstanceOf(Error);
    expect(
      ((await handleExternalAgent(host, 'external-agent.list', {})) as ListedConfig).checks,
    ).toEqual([fresh]);
  } finally {
    release?.();
    await closeExternalRuntime(host);
    host.dispose();
    await rm(home, { recursive: true, force: true });
  }
});
