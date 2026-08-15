/**
 * 沙箱测试的**确定性替身**（design Migration Plan 第 1 条）。
 *
 * 真内核用例会在不合适的主机上自动跳过，而**会自动跳过的测试扛不住回归**——
 * 所以每条规则都必须先有一个不依赖内核的替身把它钉住，真内核用例只是加一层证据。
 */
import type { ConfinedArgv, SandboxBackend, SandboxHost, SandboxPolicy } from '@/exec/sandbox';

/**
 * 宿主事实的替身：默认是一台「有 sandbox-exec 的 macOS」。
 *
 * `env(1)` 也在可执行名单里——它是 Seatbelt 后端注入固定语言环境的原生依赖
 * （design D6.1），少了它该后端如实报告不可用。
 */
export function stubHost(overrides: Partial<SandboxHost> = {}): SandboxHost {
  const executables = new Set(['/usr/bin/sandbox-exec', '/usr/bin/env']);
  return {
    platform: 'darwin',
    tempDirs: ['/private/tmp'],
    isExecutable: (file: string) => executables.has(file),
    ...overrides,
  };
}

export interface StubBackendOptions {
  readonly id: string;
  readonly supported?: boolean;
  /** 记录每次调用，用来验证「provider 不保留跨调用可变状态」。 */
  readonly calls?: SandboxPolicy[];
}

/**
 * 后端替身：把 argv 前面加一个可辨认的前缀，便于断言「返回的不是原 argv」。
 */
export function stubBackend(options: StubBackendOptions): SandboxBackend {
  return {
    id: options.id,
    supports: () => options.supported !== false,
    confine: (argv: readonly string[], policy: SandboxPolicy): ConfinedArgv => {
      options.calls?.push(policy);
      return {
        backend: options.id,
        argv: [`stub:${options.id}`, policy.mode, policy.workspaceRoot, ...argv],
        enforcement: 'full',
        denialSignatures: [`${options.id}: denied`],
        runnerFailureRules: [
          { allowedExitCodes: [125], fatalSignatures: [`${options.id}: fatal`] },
        ],
      };
    },
  };
}
