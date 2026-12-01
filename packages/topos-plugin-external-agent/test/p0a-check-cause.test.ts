/**
 * 可用性检查按**结构化字段**分类，不靠正则猜文案：平台进程拒绝读 `error.code`，宿主与命令行
 * 的失败保留真实类别。网络、退出码 127 的依赖缺失、握手中途退出都不得冒充「版本不兼容」；
 * 只有已证实的能力缺失才判不兼容。真实原因进入详情前先脱敏。
 */
import { describe, expect, it } from 'vitest';

import { checkExternalProfile } from '@/check.js';
import type { DuplexProcess, ProcessLaunch, ProcessSupervisor } from '@/ports.js';

const CODEX = {
  id: 'codex',
  name: 'Codex',
  provider: 'codex' as const,
  enabled: true,
  command: 'codex',
};
const CLAUDE = {
  id: 'claude',
  name: 'Claude Code',
  provider: 'claude' as const,
  enabled: true,
  command: 'claude',
};
const CLAUDE_HELP =
  '--print --output-format --verbose --permission-mode --permission-prompts --include-partial-messages --resume';
const encode = (text: string) => new TextEncoder().encode(text);

/** 平台进程能力拒绝启动时抛出的真实形态：稳定码挂在 `error.code` 上。 */
function denial(code: string, message = `process capability 拒绝启动：${code}`) {
  return Object.assign(new Error(message), { code });
}

function oneShot(code: number | null, error?: string): DuplexProcess {
  return {
    exited: Promise.resolve(error === undefined ? { code } : { code, error }),
    async write() {},
    end() {},
    async stop() {},
  };
}

interface Step {
  readonly code?: number | null;
  readonly stdout?: string;
  readonly stderr?: string;
  readonly error?: string;
  readonly throws?: Error;
}

/** 按参数前缀给出每一步的结果；未列出的步骤走缺省成功。 */
function supervisorOf(
  steps: Readonly<Record<string, Step>>,
  appServer?: (launch: ProcessLaunch) => DuplexProcess,
) {
  const supervisor: ProcessSupervisor = {
    async launch(options) {
      const key = options.args.join(' ');
      const step = steps[key];
      if (step?.throws !== undefined) {
        throw step.throws;
      }
      if (key === 'app-server' && appServer !== undefined && step === undefined) {
        return appServer(options);
      }
      options.stdout(encode(step?.stdout ?? (key === '--version' ? '0.20.0' : '')));
      options.stderr(encode(step?.stderr ?? ''));
      return oneShot(step?.code ?? 0, step?.error);
    },
    async dispose() {},
  };
  return supervisor;
}

/** app-server：按方法应答；`account` 给 `account/read` 的结果，`accountError` 给它的错误。 */
function appServerOf(answer: { account?: unknown; accountError?: unknown; exitWith?: string }) {
  return (options: ProcessLaunch): DuplexProcess => {
    let finish!: (value: { code: number }) => void;
    const exited = new Promise<{ code: number }>((resolve) => {
      finish = resolve;
    });
    return {
      exited,
      async write(data) {
        const request = JSON.parse(data) as { id?: number; method?: string };
        if (answer.exitWith !== undefined) {
          options.stderr(encode(answer.exitWith));
          finish({ code: 1 });
          return;
        }
        if (request.id === undefined) {
          return;
        }
        const reply =
          request.method === 'account/read' && answer.accountError !== undefined
            ? { id: request.id, error: answer.accountError }
            : { id: request.id, result: request.method === 'account/read' ? answer.account : {} };
        options.stdout(encode(`${JSON.stringify(reply)}\n`));
      },
      end() {},
      async stop() {
        finish({ code: 0 });
      },
    };
  };
}

describe('平台进程拒绝按 error.code 分类', () => {
  it.each([
    ['executable-mismatch', 'permission-required', 'program-changed'],
    ['grant-missing-or-revoked', 'permission-required', 'grant-missing'],
    ['grant-missing-or-stale', 'check-failed', 'platform-denied'],
    ['executable-resolution-failed', 'check-failed', 'platform-denied'],
    ['plugin-inactive', 'check-failed', 'platform-denied'],
  ] as const)('%s → %s / %s', async (code, state, cause) => {
    const result = await checkExternalProfile(
      CODEX,
      supervisorOf({ '--version': { throws: denial(code) } }),
      {},
      process.cwd(),
    );
    expect(result).toMatchObject({ state, cause });
    if (cause === 'platform-denied') {
      expect(result.reason).toBe(code);
    }
  });

  it('文案被包装过也照样读出拒绝码，不靠匹配文字', async () => {
    const result = await checkExternalProfile(
      CODEX,
      supervisorOf({ '--version': { throws: denial('executable-mismatch', '启动失败') } }),
      {},
      process.cwd(),
    );
    expect(result).toMatchObject({ state: 'permission-required', cause: 'program-changed' });
  });

  it('握手之后才被拒绝启动时同样分类，并保留已取到的版本', async () => {
    const result = await checkExternalProfile(
      CODEX,
      supervisorOf({ 'app-server': { throws: denial('executable-mismatch') } }),
      {},
      process.cwd(),
    );
    expect(result).toMatchObject({
      state: 'permission-required',
      cause: 'program-changed',
      version: '0.20.0',
    });
  });

  it('找不到程序判为未安装', async () => {
    const missing = Object.assign(new Error('spawn codex ENOENT'), { code: 'ENOENT' });
    const result = await checkExternalProfile(
      CODEX,
      supervisorOf({ '--version': { throws: missing } }),
      {},
      process.cwd(),
    );
    expect(result).toMatchObject({ state: 'not-installed', cause: 'program-missing' });
  });
});

describe('其余失败保留真实类别，不冒充版本不兼容', () => {
  it('E3：服务进程以网络错误退出 → 检查失败（网络）', async () => {
    const result = await checkExternalProfile(
      CODEX,
      supervisorOf({}, appServerOf({ exitWith: 'network error: connection refused' })),
      {},
      process.cwd(),
    );
    expect(result).toMatchObject({ state: 'check-failed', cause: 'transport' });
  });

  it('E4：登录状态命令网络失败且无 JSON → 检查失败（网络）', async () => {
    const result = await checkExternalProfile(
      CLAUDE,
      supervisorOf({
        '--version': { stdout: '2.1.0 (Claude Code)' },
        '--help': { stdout: CLAUDE_HELP },
        'auth status --json': { code: 1, stderr: 'fetch failed: ENOTFOUND' },
      }),
      {},
      process.cwd(),
    );
    expect(result).toMatchObject({ state: 'check-failed', cause: 'transport' });
  });

  it('E5：取版本退出码 127、缺运行环境 → 检查失败（依赖）', async () => {
    const result = await checkExternalProfile(
      CODEX,
      supervisorOf({
        '--version': { code: 127, stdout: '', stderr: 'env: node: No such file or directory' },
      }),
      {},
      process.cwd(),
    );
    expect(result).toMatchObject({ state: 'check-failed', cause: 'dependency' });
  });

  it('未识别的启动失败兜底为检查失败（未知），不是版本不兼容', async () => {
    const result = await checkExternalProfile(
      CODEX,
      supervisorOf({ '--version': { code: null, error: '动态库加载失败' } }),
      {},
      process.cwd(),
    );
    expect(result).toMatchObject({ state: 'check-failed', cause: 'unknown' });
  });

  it('详情里的主目录路径与令牌先脱敏', async () => {
    const result = await checkExternalProfile(
      CODEX,
      supervisorOf({
        '--version': {
          code: 2,
          stderr: 'failed at /home/sample-user/.config/x token sk-abcdefghijklmnopqrstuvwxyz0123',
        },
      }),
      {},
      process.cwd(),
    );
    expect(result.detail).toBeDefined();
    expect(result.detail).not.toContain('sample-user');
    expect(result.detail).not.toContain('sk-abcdefghijklmnopqrstuvwxyz0123');
  });
});

describe('只有已证实的能力缺失才判版本不兼容', () => {
  it('必需方法返回 -32600 未知变体 → 版本不兼容（能力缺失）', async () => {
    const result = await checkExternalProfile(
      CODEX,
      supervisorOf(
        {},
        appServerOf({
          accountError: {
            code: -32600,
            message: 'Invalid request: unknown variant `account/read`',
          },
        }),
      ),
      {},
      process.cwd(),
    );
    expect(result).toMatchObject({ state: 'incompatible', cause: 'capability-missing' });
  });

  it('帮助里缺少所需参数 → 版本不兼容（能力缺失）', async () => {
    const result = await checkExternalProfile(
      CLAUDE,
      supervisorOf({ '--version': { stdout: '2.0.0' }, '--help': { stdout: '--print' } }),
      {},
      process.cwd(),
    );
    expect(result).toMatchObject({ state: 'incompatible', cause: 'capability-missing' });
  });

  it('明确未登录仍判未登录', async () => {
    const result = await checkExternalProfile(
      CODEX,
      supervisorOf({}, appServerOf({ account: { account: null, requiresOpenaiAuth: true } })),
      {},
      process.cwd(),
    );
    expect(result).toMatchObject({ state: 'not-authenticated', cause: 'signed-out' });
  });
});
