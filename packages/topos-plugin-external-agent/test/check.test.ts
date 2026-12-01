import { describe, expect, it } from 'vitest';
import { checkExternalProfile } from '@/check.js';
import { fakeProcess } from '@test/fake-process.js';

/** 平台进程能力拒绝启动的真实形态：稳定码挂在 `error.code` 上（不只写在文案里）。 */
function denial(code: string) {
  return Object.assign(new Error(`process capability 拒绝启动：${code}`), { code });
}

it.each([true, false])('Antigravity 检查帮助参数，不把兼容性当成已登录：%s', async (compatible) => {
  const calls: readonly string[][] = [];
  const supervisor = fakeProcess(() => {});
  supervisor.launch = async (options) => {
    (calls as string[][]).push([...options.args]);
    const help = compatible
      ? '--input-format --output-format --conversation --dangerously-skip-permissions --add-dir --model --effort'
      : '--version --help';
    options.stderr(Buffer.from(options.args[0] === '--help' ? help : ''));
    options.stdout(Buffer.from(options.args[0] === '--version' ? '1.2.3' : ''));
    return {
      exited: Promise.resolve({ code: 0 }),
      write: async () => {},
      end() {},
      stop: async () => {},
    };
  };
  const result = await checkExternalProfile(
    { id: 'ag', provider: 'antigravity', name: 'AG', command: 'agy', enabled: true },
    supervisor,
    {},
    process.cwd(),
  );
  expect(result.state).toBe(compatible ? 'auth-unknown' : 'incompatible');
  expect(calls).toEqual([['--version'], ['--help']]);
});

describe('外部 Agent 可用性', () => {
  it('缺少进程授权时不误报版本不兼容', async () => {
    const supervisor = fakeProcess(() => {});
    supervisor.launch = async () => {
      throw denial('grant-missing-or-revoked');
    };
    const result = await checkExternalProfile(
      { id: 'codex', name: 'Codex', provider: 'codex', enabled: true, command: 'codex' },
      supervisor,
      {},
      process.cwd(),
    );
    expect(result.state).toBe('permission-required');
  });

  it('进程后端启动失败时不误报版本不兼容', async () => {
    const supervisor = fakeProcess(() => {});
    supervisor.launch = async () => {
      throw denial('backend-launch-failed');
    };
    const result = await checkExternalProfile(
      { id: 'claude', name: 'Claude Code', provider: 'claude', enabled: true, command: 'claude' },
      supervisor,
      {},
      process.cwd(),
    );
    expect(result.state).toBe('check-failed');
  });

  it('发行策略缺失不能通过用户授权修复', async () => {
    const supervisor = fakeProcess(() => {});
    supervisor.launch = async () => {
      throw denial('deployment-ceiling');
    };
    const result = await checkExternalProfile(
      { id: 'codex', name: 'Codex', provider: 'codex', enabled: true, command: 'codex' },
      supervisor,
      {},
      process.cwd(),
    );
    expect(result.state).toBe('check-failed');
  });

  it('版本检查后授权被撤销仍显示需要授权', async () => {
    const supervisor = fakeProcess(() => {});
    let launches = 0;
    supervisor.launch = async (options) => {
      launches += 1;
      if (launches > 1) {
        throw denial('grant-missing-or-revoked');
      }
      options.stdout(Buffer.from('2.1.302'));
      return {
        exited: Promise.resolve({ code: 0 }),
        write: async () => {},
        end() {},
        stop: async () => {},
      };
    };
    const result = await checkExternalProfile(
      { id: 'claude', name: 'Claude Code', provider: 'claude', enabled: true, command: 'claude' },
      supervisor,
      {},
      process.cwd(),
    );
    expect(result.state).toBe('permission-required');
  });

  it('程序不存在时仅返回检测状态，不破坏宿主启动', async () => {
    const supervisor = fakeProcess(() => {});
    supervisor.launch = async () => {
      throw Object.assign(new Error('missing'), { code: 'ENOENT' });
    };
    const result = await checkExternalProfile(
      {
        id: 'claude',
        name: 'Claude Code',
        provider: 'claude',
        enabled: true,
        command: 'missing',
      },
      supervisor,
      {},
      process.cwd(),
    );
    expect(result.state).toBe('not-installed');
  });
});

it.each([
  [0, '', 'auth-unknown'],
  // 退出非零又说不清原因：只能判检查失败，不能冒充版本不兼容（P0-A 诊断 E4）。
  [1, 'usage', 'check-failed'],
  [0, 'not-json', 'auth-unknown'],
  [1, '{"loggedIn":false}', 'not-authenticated'],
  [1, '{"loggedIn":true}', 'check-failed'],
  [0, '{"loggedIn":true}', 'ready'],
] as const)('Claude认证退出%s和输出%s分别归类', async (code, output, expected) => {
  const supervisor = fakeProcess(() => {});
  supervisor.launch = async (options) => {
    const auth = options.args[0] === 'auth';
    const info =
      options.args[0] === '--version'
        ? '2.1.263'
        : '--print --output-format --verbose --permission-mode --permission-prompts --include-partial-messages --resume';
    options.stdout(new TextEncoder().encode(auth ? output : info));
    return {
      exited: Promise.resolve({ code: auth ? code : 0 }),
      write: async () => {},
      end() {},
      stop: async () => {},
    };
  };
  const result = await checkExternalProfile(
    { id: 'claude', name: 'Claude Code', provider: 'claude', command: 'claude', enabled: true },
    supervisor,
    {},
    process.cwd(),
  );
  expect(result.state).toBe(expected);
  if (expected === 'auth-unknown' || expected === 'check-failed') {
    expect(result.detail).toBeDefined();
  }
});

it('Gemini版本和必需参数可用不等于已登录，运行失败与缺失分开', async () => {
  const profile = {
    id: 'gemini',
    name: 'Gemini CLI',
    provider: 'gemini' as const,
    enabled: true,
    command: 'gemini',
  };
  const supervisor = fakeProcess(() => {});
  supervisor.launch = async (options) => {
    options.stdout(
      new TextEncoder().encode(
        options.args[0] === '--version'
          ? '0.59.0'
          : '--output-format --resume --approval-mode --skip-trust',
      ),
    );
    return {
      exited: Promise.resolve({ code: 0 }),
      write: async () => {},
      end() {},
      stop: async () => {},
    };
  };
  expect((await checkExternalProfile(profile, supervisor, {}, process.cwd())).state).toBe(
    'auth-unknown',
  );
  supervisor.launch = async () => {
    throw new Error('Node version is incompatible');
  };
  // 启动就抛错、没有已证实的能力缺失：归检查失败，不靠文案里的词猜版本问题。
  expect((await checkExternalProfile(profile, supervisor, {}, process.cwd())).state).toBe(
    'check-failed',
  );
});
