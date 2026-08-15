import { describe, expect, it } from 'vitest';

import {
  CONFINED_SANDBOX_MODES,
  SANDBOX_MODES,
  SandboxUnavailableError,
  assertConfinedPolicy,
  createSandbox,
  isConfinedMode,
  isSandboxError,
  type SandboxExecutionPolicy,
  type SandboxPolicy,
} from '@/exec/sandbox';

import { stubBackend } from './support';

const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws' };

describe('exec/sandbox 接缝：fail-closed', () => {
  it('一个后端都没有时抛 SANDBOX_UNAVAILABLE，而不是把原 argv 还回去', () => {
    const sandbox = createSandbox({ backends: [] });

    let returned: unknown = 'never-assigned';
    expect(() => {
      returned = sandbox.confine(['/bin/echo', 'hi'], policy);
    }).toThrow(SandboxUnavailableError);
    // 「没返回原 argv」必须单独钉住：只断言抛错，仍可能有分支先返回再抛。
    expect(returned).toBe('never-assigned');
  });

  it('候选后端都报告本主机不具备条件时同样拒绝，并如实列出试过谁', () => {
    const sandbox = createSandbox({
      backends: [
        stubBackend({ id: 'seatbelt', supported: false }),
        stubBackend({ id: 'bwrap', supported: false }),
      ],
    });

    try {
      sandbox.confine(['/bin/echo'], policy);
      expect.unreachable('无可用后端时必须抛错');
    } catch (error) {
      expect(isSandboxError(error, 'SANDBOX_UNAVAILABLE')).toBe(true);
      expect((error as SandboxUnavailableError).attempted).toEqual(['seatbelt', 'bwrap']);
    }
  });

  it('选中链上第一个可用的后端，返回包装后的 argv 而非原 argv', () => {
    const sandbox = createSandbox({
      backends: [
        stubBackend({ id: 'unavailable', supported: false }),
        stubBackend({ id: 'seatbelt' }),
      ],
    });

    const confined = sandbox.confine(['/bin/echo', 'hi'], policy);

    expect(confined.backend).toBe('seatbelt');
    expect(confined.argv).toEqual(['stub:seatbelt', 'read-only', '/ws', '/bin/echo', 'hi']);
    expect(confined.argv).not.toEqual(['/bin/echo', 'hi']);
  });

  it('接缝只做包装，不代为启动进程：返回值里没有任何进程句柄', () => {
    const sandbox = createSandbox({ backends: [stubBackend({ id: 'seatbelt' })] });

    const confined = sandbox.confine(['/bin/echo'], policy);

    expect(Object.keys(confined).sort()).toEqual([
      'argv',
      'backend',
      'denialSignatures',
      'enforcement',
      'runnerFailureRules',
    ]);
  });
});

describe('exec/sandbox 入参校验', () => {
  it('空 argv 直接拒绝——包装一个不存在的命令行毫无意义', () => {
    const sandbox = createSandbox({ backends: [stubBackend({ id: 'seatbelt' })] });

    expect(
      isSandboxError(
        caught(() => sandbox.confine([], policy)),
        'INVALID_ARGV',
      ),
    ).toBe(true);
    expect(
      isSandboxError(
        caught(() => sandbox.confine([''], policy)),
        'INVALID_ARGV',
      ),
    ).toBe(true);
  });

  it('工作区根必须是已解析的绝对路径：相对路径与含 .. 的路径一律拒绝', () => {
    const sandbox = createSandbox({ backends: [stubBackend({ id: 'seatbelt' })] });

    const relative = caught(() =>
      sandbox.confine(['/bin/echo'], { mode: 'read-only', workspaceRoot: 'ws' }),
    );
    const dotted = caught(() =>
      sandbox.confine(['/bin/echo'], { mode: 'read-only', workspaceRoot: '/ws/../etc' }),
    );

    expect(isSandboxError(relative, 'INVALID_WORKSPACE_ROOT')).toBe(true);
    expect(isSandboxError(dotted, 'INVALID_WORKSPACE_ROOT')).toBe(true);
  });
});

describe('exec/sandbox 不受限模式进不了 provider', () => {
  it('类型层就拒绝：danger-full-access 不属于 ConfinedSandboxMode', () => {
    // @ts-expect-error 编译期即拒绝——若类型放行，这行的 ts-expect-error 反而会报错
    const illegal: SandboxPolicy = { mode: 'danger-full-access', workspaceRoot: '/ws' };

    expect(illegal.mode).toBe('danger-full-access');
    expect(CONFINED_SANDBOX_MODES).not.toContain('danger-full-access');
    expect(SANDBOX_MODES).toContain('danger-full-access');
  });

  it('运行时断言兜底：配置来自 JSON 时类型系统挡不住，接缝必须自己拦', () => {
    const fromJson = { mode: 'danger-full-access', workspaceRoot: '/ws' } as SandboxExecutionPolicy;
    const sandbox = createSandbox({ backends: [stubBackend({ id: 'seatbelt' })] });

    expect(
      isSandboxError(
        caught(() => assertConfinedPolicy(fromJson)),
        'SANDBOX_MODE_NOT_CONFINABLE',
      ),
    ).toBe(true);
    expect(
      isSandboxError(
        caught(() => sandbox.confine(['/bin/echo'], fromJson as SandboxPolicy)),
        'SANDBOX_MODE_NOT_CONFINABLE',
      ),
    ).toBe(true);
  });

  it('assertConfinedPolicy 放行两个受限模式，并原样返回收窄后的策略', () => {
    for (const mode of CONFINED_SANDBOX_MODES) {
      const input: SandboxExecutionPolicy = { mode, workspaceRoot: '/ws' };

      expect(assertConfinedPolicy(input)).toEqual({ mode, workspaceRoot: '/ws' });
      expect(isConfinedMode(mode)).toBe(true);
    }
    expect(isConfinedMode('danger-full-access')).toBe(false);
  });
});

function caught(action: () => unknown): unknown {
  try {
    action();
    return null;
  } catch (error) {
    return error;
  }
}
