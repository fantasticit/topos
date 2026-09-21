import { expect, it } from 'vitest';
import { checkExecutionCompatibility } from '@/compatibility.js';
import { createExternalAdapters } from '@/adapters.js';
import type { ProcessSupervisor, ProviderTurn } from '@/ports.js';

const CLAUDE_HELP =
  '--print --output-format --verbose --include-partial-messages --permission-mode --permission-prompts';
const GEMINI_HELP = '--output-format --approval-mode --skip-trust';
const ANTIGRAVITY_HELP = '--input-format --output-format --dangerously-skip-permissions';

it.each(['claude', 'gemini'] as const)('%s 摘要必须先确认隔离参数均可用', async (provider) => {
  const configured = { ...turn(provider), purpose: 'summary' as const };
  const base = provider === 'claude' ? `${CLAUDE_HELP} --tools --strict-mcp-config` : GEMINI_HELP;
  const isolation = provider === 'claude' ? '--mcp-config' : '--allowed-mcp-server-names';
  expect(await checkExecutionCompatibility(configured, supervisor(base), {})).toContain(isolation);
  expect(
    await checkExecutionCompatibility(configured, supervisor(`${base} ${isolation}`), {}),
  ).toBeUndefined();
});
function turn(provider: 'claude' | 'gemini' | 'antigravity'): ProviderTurn {
  return {
    profile: { id: provider, name: provider, provider, command: provider, enabled: true },
    cwd: process.cwd(),
    prompt: '测试',
    signal: new AbortController().signal,
    emit: async () => {},
  };
}
function supervisor(help: string): ProcessSupervisor {
  return {
    async launch(options) {
      options.stdout(new TextEncoder().encode(help));
      return {
        exited: Promise.resolve({ code: 0 }),
        write: async () => {},
        end() {},
        stop: async () => {},
      };
    },
    dispose: async () => {},
  };
}

it.each(['claude', 'gemini', 'antigravity'] as const)(
  '%s 检测真实恢复、模型与额外目录参数且不接受同名前缀',
  async (provider) => {
    const spec = turn(provider);
    const base = { claude: CLAUDE_HELP, gemini: GEMINI_HELP, antigravity: ANTIGRAVITY_HELP }[
      provider
    ];
    const directoryFlag = provider === 'gemini' ? '--include-directories' : '--add-dir';
    const resumeFlag = provider === 'antigravity' ? '--conversation' : '--resume';
    const configured = {
      ...spec,
      sessionId: 'session',
      profile: { ...spec.profile, model: '--not-an-option' },
      access: { level: 'read-only' as const, extraDirs: ['--directory-value'] },
    };
    const incompatible = await checkExecutionCompatibility(
      configured,
      supervisor(`${base} ${resumeFlag}-extra`),
      {},
    );
    for (const flag of [resumeFlag, '--model', directoryFlag]) {
      expect(incompatible).toContain(flag);
    }
    expect(
      await checkExecutionCompatibility(
        configured,
        supervisor(`${base} ${resumeFlag} --model ${directoryFlag}`),
        {},
      ),
    ).toBeUndefined();
  },
);

it('Claude 配置思考强度后要求程序公开该能力', async () => {
  const spec = turn('claude');
  const configured = { ...spec, profile: { ...spec.profile, effort: 'high' } };
  expect(await checkExecutionCompatibility(configured, supervisor(CLAUDE_HELP), {})).toContain(
    '--effort',
  );
  expect(
    await checkExecutionCompatibility(configured, supervisor(`${CLAUDE_HELP} --effort`), {}),
  ).toBeUndefined();
});

it('Antigravity 受限权限在能力检查与任务进程启动前拒绝', async () => {
  let launches = 0;
  const process: ProcessSupervisor = {
    launch: async () => {
      launches++;
      throw new Error('不应启动');
    },
    dispose: async () => {},
  };
  const result = await createExternalAdapters(process, {}).antigravity.run({
    ...turn('antigravity'),
    access: { level: 'read-only' },
  });
  expect(result.status).toBe('failed');
  expect(result.error?.length).toBeGreaterThan(0);
  expect(launches).toBe(0);
});

it('检查期间取消会停止检查进程且不启动执行进程', async () => {
  const abort = new AbortController();
  let launched!: () => void;
  const started = new Promise<void>((resolve) => {
    launched = resolve;
  });
  let exits!: (value: { code: number }) => void;
  let launches = 0;
  let stopped = 0;
  const process: ProcessSupervisor = {
    async launch() {
      launches++;
      const exited = new Promise<{ code: number }>((resolve) => {
        exits = resolve;
      });
      launched();
      return {
        exited,
        write: async () => {},
        end() {},
        async stop() {
          stopped++;
          exits({ code: 0 });
        },
      };
    },
    dispose: async () => {},
  };
  const result = createExternalAdapters(process, {}).claude.run({
    ...turn('claude'),
    signal: abort.signal,
  });
  await started;
  abort.abort();
  await expect(result).resolves.toMatchObject({
    status: 'cancelled',
  });
  expect(launches).toBe(1);
  expect(stopped).toBeGreaterThan(0);
});
