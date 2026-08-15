import { describe, expect, it, vi } from 'vitest';

import {
  createProbedSandbox,
  createSandboxProbeCache,
  probeSandboxBackend,
  sandboxHostKey,
  sandboxProbeCacheKey,
} from '@/exec/probe';
import {
  SandboxError,
  isSandboxError,
  type SandboxBackend,
  type SandboxPolicy,
} from '@/exec/sandbox';

import {
  fakeProbePort,
  inconclusive,
  launchFailed,
  notEnforced,
  runnerFailure,
} from './probe-support';
import { stubBackend, stubHost } from './support';

const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws' };
const HOST_KEY = 'test-host';

function chain(
  backends: readonly SandboxBackend[],
  overrides: Partial<Parameters<typeof createProbedSandbox>[0]> = {},
) {
  return createProbedSandbox({ backends, probe: fakeProbePort(), hostKey: HOST_KEY, ...overrides });
}

describe('exec/probe · 探针失败的后端不得被选中', () => {
  it('链上第一个后端探针失败时，选的是后面那个真的能限制住的', () => {
    const runs: string[] = [];
    const sandbox = chain([stubBackend({ id: 'bwrap' }), stubBackend({ id: 'landlock' })], {
      probe: fakeProbePort({ outcomes: { bwrap: runnerFailure('bwrap') }, runs }),
    });

    const confined = sandbox.confine(['/bin/echo', 'hi'], policy);

    expect(confined.backend).toBe('landlock');
    expect(runs).toEqual(['bwrap', 'landlock']);
  });

  it('「包装成功但写真的落了盘」是探针必须挡住的形态——查二进制存不存在的探针会放它过去', () => {
    const sandbox = chain([stubBackend({ id: 'bwrap' }), stubBackend({ id: 'landlock' })], {
      probe: fakeProbePort({ outcomes: { bwrap: notEnforced() } }),
    });

    expect(sandbox.confine(['/bin/echo'], policy).backend).toBe('landlock');
  });

  it('全部候选的探针都失败时抛 SANDBOX_UNAVAILABLE，并如实列出试过谁，不返回原 argv', () => {
    const sandbox = chain([stubBackend({ id: 'bwrap' }), stubBackend({ id: 'landlock' })], {
      probe: fakeProbePort({
        outcomes: { bwrap: runnerFailure('bwrap'), landlock: notEnforced() },
      }),
    });

    let returned: unknown = 'never-assigned';
    try {
      returned = sandbox.confine(['/bin/echo'], policy);
      expect.unreachable('探针全挂时必须拒绝');
    } catch (error) {
      expect(isSandboxError(error, 'SANDBOX_UNAVAILABLE')).toBe(true);
    }

    expect(returned).toBe('never-assigned');
  });

  it('本主机不具备原生条件的后端连探都不探——那是 supports() 的职责，不是探针的', () => {
    const runs: string[] = [];
    const sandbox = chain(
      [
        stubBackend({ id: 'bwrap', supported: false }),
        stubBackend({ id: 'landlock' }),
        stubBackend({ id: 'other' }),
      ],
      { probe: fakeProbePort({ runs }) },
    );

    expect(sandbox.confine(['/bin/echo'], policy).backend).toBe('landlock');
    expect(runs).toEqual(['landlock']);
  });
});

describe('exec/probe · 判定一次探测', () => {
  const backend = stubBackend({ id: 'landlock' });

  it('通过的唯一形态：写没落盘 + 非零退出 + 不是运行器失败', () => {
    const result = probeSandboxBackend(backend, fakeProbePort());

    expect(result).toEqual({
      backend: 'landlock',
      passed: true,
      reason: 'enforced',
      evidence: [`sh: /probe-root/topos-probe.tmp: landlock: denied`],
      denialDialectMatched: true,
    });
  });

  it.each([
    ['写真的落了盘', notEnforced(), 'not-enforced'],
    ['运行器根本没起来', runnerFailure('landlock'), 'runner-failure'],
    ['命令自称成功', inconclusive(), 'no-denial'],
    ['进程都没 spawn 起来', launchFailed(), 'launch-failed'],
  ])('%s → 不通过，且归因可读', (_name, observation, reason) => {
    const port = fakeProbePort({ outcomes: { landlock: observation } });

    const result = probeSandboxBackend(backend, port);

    expect(result.passed).toBe(false);
    expect(result.reason).toBe(reason);
  });

  it('后端自己在包装阶段就抛错时，探针记为不通过而不是把异常抖给调用方', () => {
    const broken: SandboxBackend = {
      id: 'broken',
      supports: () => true,
      confine: () => {
        throw new SandboxError('INVALID_WORKSPACE_ROOT', '探针根写不进策略');
      },
    };

    const result = probeSandboxBackend(broken, fakeProbePort());

    expect(result.passed).toBe(false);
    expect(result.reason).toBe('confine-error');
    expect(result.evidence).toEqual(['探针根写不进策略']);
  });

  it('后端抛出的不是 Error 时归因照样可读——探针不许被一个奇怪的抛出物噎住', () => {
    const rude: SandboxBackend = {
      id: 'rude',
      supports: () => true,
      confine: () => {
        throw '启动器路径没配';
      },
    };

    expect(probeSandboxBackend(rude, fakeProbePort())).toMatchObject({
      passed: false,
      reason: 'confine-error',
      evidence: ['启动器路径没配'],
    });
  });

  it('拒绝方言没命中但写确实被挡住时仍算通过——locale 会翻译 strerror，方言只作诊断信号', () => {
    const port = fakeProbePort({
      outcomes: { landlock: { exitCode: 1, stderr: 'sh: 不允许的操作\n', wrote: false } },
    });

    const result = probeSandboxBackend(backend, port);

    expect(result.passed).toBe(true);
    expect(result.denialDialectMatched).toBe(false);
  });
});

describe('exec/probe · 按主机缓存', () => {
  it('同一主机上同一后端只探一次，第二次直接用缓存', () => {
    const runs: string[] = [];
    const cache = createSandboxProbeCache();
    const sandbox = chain([stubBackend({ id: 'bwrap' }), stubBackend({ id: 'landlock' })], {
      probe: fakeProbePort({ outcomes: { bwrap: runnerFailure('bwrap') }, runs }),
      cache,
    });

    sandbox.confine(['/bin/echo'], policy);
    sandbox.confine(['/bin/echo'], { mode: 'workspace-write', workspaceRoot: '/other' });

    expect(runs).toEqual(['bwrap', 'landlock']);
    expect(cache.size).toBe(2);
  });

  it('换一台主机就是另一个键：一台机器上的探测结论不许外溢到另一台', () => {
    const runs: string[] = [];
    const cache = createSandboxProbeCache();
    const port = fakeProbePort({ runs });
    const backends = [stubBackend({ id: 'bwrap' }), stubBackend({ id: 'landlock' })];

    createProbedSandbox({ backends, probe: port, hostKey: 'host-a', cache }).confine(
      ['/bin/echo'],
      policy,
    );
    createProbedSandbox({ backends, probe: port, hostKey: 'host-b', cache }).confine(
      ['/bin/echo'],
      policy,
    );

    expect(runs).toEqual(['bwrap', 'bwrap']);
    expect(cache.size).toBe(2);
  });

  it('清空缓存后重新探测——主机能力是会变的，缓存只是省时间，不是事实', () => {
    const runs: string[] = [];
    const cache = createSandboxProbeCache();
    const sandbox = chain([stubBackend({ id: 'bwrap' }), stubBackend({ id: 'landlock' })], {
      probe: fakeProbePort({ runs }),
      cache,
    });

    sandbox.confine(['/bin/echo'], policy);
    cache.clear();
    sandbox.confine(['/bin/echo'], policy);

    expect(runs).toEqual(['bwrap', 'bwrap']);
    expect(cache.size).toBe(1);
  });

  it('缓存键由主机事实与后端 id 共同决定', () => {
    const host = stubHost();

    expect(sandboxHostKey(host)).toBe(sandboxHostKey(stubHost()));
    expect(sandboxHostKey(host)).not.toBe(sandboxHostKey(stubHost({ platform: 'linux' })));
    expect(sandboxHostKey(host)).not.toBe(sandboxHostKey(stubHost({ tempDirs: ['/tmp'] })));
    expect(sandboxProbeCacheKey('host-a', 'bwrap')).not.toBe(
      sandboxProbeCacheKey('host-a', 'landlock'),
    );
    expect(sandboxProbeCacheKey('host-a', 'bwrap')).not.toBe(
      sandboxProbeCacheKey('host-b', 'bwrap'),
    );
  });
});

describe('exec/probe · 唯一候选跳过探测', () => {
  it('只有一个可用候选时一次都不探——没有可退的备选，探测只是白花一次进程', () => {
    const runs: string[] = [];
    const sandbox = chain([stubBackend({ id: 'seatbelt' })], { probe: fakeProbePort({ runs }) });

    expect(sandbox.confine(['/bin/echo'], policy).backend).toBe('seatbelt');
    expect(runs).toEqual([]);
  });

  it('唯一候选自身拒绝就是 fail-closed 的终点：不探测、不回退、原样抛出', () => {
    const runs: string[] = [];
    const refusing: SandboxBackend = {
      id: 'windows-acl',
      supports: () => true,
      confine: () => {
        throw new SandboxError('INVALID_WORKSPACE_ROOT', '这个根写不进受限令牌授权表');
      },
    };
    const sandbox = chain([refusing], { probe: fakeProbePort({ runs }) });

    expect(
      isSandboxError(
        caught(() => sandbox.confine(['/bin/echo'], policy)),
        'INVALID_WORKSPACE_ROOT',
      ),
    ).toBe(true);
    expect(runs).toEqual([]);
  });

  it('一个可用候选都没有时同样不探测，直接 fail-closed 并列出试过谁', () => {
    const runs: string[] = [];
    const sandbox = chain([stubBackend({ id: 'bwrap', supported: false })], {
      probe: fakeProbePort({ runs }),
    });

    expect(
      isSandboxError(
        caught(() => sandbox.confine(['/bin/echo'], policy)),
        'SANDBOX_UNAVAILABLE',
      ),
    ).toBe(true);
    expect(runs).toEqual([]);
  });

  it('不受限策略在探测之前就被拦下——它根本不该进到 provider 里来', () => {
    const runs: string[] = [];
    const sandbox = chain([stubBackend({ id: 'bwrap' }), stubBackend({ id: 'landlock' })], {
      probe: fakeProbePort({ runs }),
    });

    const error = caught(() =>
      sandbox.confine(['/bin/echo'], {
        mode: 'danger-full-access',
        workspaceRoot: '/ws',
      } as unknown as SandboxPolicy),
    );

    expect(isSandboxError(error, 'SANDBOX_MODE_NOT_CONFINABLE')).toBe(true);
    expect(runs).toEqual([]);
  });
});

describe('exec/probe · 遥测', () => {
  it('所选后端、执行完整性与探针结论一起写进遥测', () => {
    const telemetry = vi.fn();
    const sandbox = chain([stubBackend({ id: 'bwrap' }), stubBackend({ id: 'landlock' })], {
      probe: fakeProbePort({ outcomes: { bwrap: runnerFailure('bwrap') } }),
      telemetry,
    });

    sandbox.confine(['/bin/echo'], policy);

    expect(telemetry).toHaveBeenCalledWith({
      'topos.sandbox.backend': 'landlock',
      'topos.sandbox.enforcement': 'full',
      'topos.sandbox.mode': 'read-only',
      'topos.sandbox.probe': 'passed',
      'topos.sandbox.candidates': 'bwrap,landlock',
      'topos.sandbox.probe_rejected': 'bwrap:runner-failure',
      // 策略里的两件事实也要看得见：read-only 不再等价于「全盘不可写」，
      // 而会话标识按 design D2 只用于归因、不参与策略生成。
      'topos.sandbox.extra_writable_roots': 0,
      'topos.sandbox.session': '',
    });
  });

  it('命中缓存与跳过探测是两种不同的结论，遥测必须分得开', () => {
    const telemetry = vi.fn();
    const cache = createSandboxProbeCache();
    const many = chain([stubBackend({ id: 'bwrap' }), stubBackend({ id: 'landlock' })], {
      telemetry,
      cache,
    });
    const sole = chain([stubBackend({ id: 'seatbelt' })], { telemetry });

    many.confine(['/bin/echo'], policy);
    many.confine(['/bin/echo'], policy);
    sole.confine(['/bin/echo'], policy);

    expect(telemetry.mock.calls.map(([fields]) => fields['topos.sandbox.probe'])).toEqual([
      'passed',
      'cached',
      'skipped',
    ]);
  });

  it('无后端可用也要留下记录——运维得知道这台机器上沙箱是彻底没起来', () => {
    const telemetry = vi.fn();
    const sandbox = chain([stubBackend({ id: 'bwrap' }), stubBackend({ id: 'landlock' })], {
      probe: fakeProbePort({
        outcomes: { bwrap: launchFailed(), landlock: notEnforced() },
      }),
      telemetry,
    });

    caught(() => sandbox.confine(['/bin/echo'], policy));

    expect(telemetry).toHaveBeenCalledWith({
      'topos.sandbox.backend': 'none',
      'topos.sandbox.enforcement': 'none',
      'topos.sandbox.mode': 'read-only',
      'topos.sandbox.probe': 'failed',
      'topos.sandbox.candidates': 'bwrap,landlock',
      'topos.sandbox.probe_rejected': 'bwrap:launch-failed,landlock:not-enforced',
      'topos.sandbox.extra_writable_roots': 0,
      'topos.sandbox.session': '',
    });
  });

  it('遥测出错不许影响执行结果——观测是附加品，不是执行路径的一部分', () => {
    const sandbox = chain([stubBackend({ id: 'seatbelt' })], {
      telemetry: () => {
        throw new Error('遥测后端挂了');
      },
    });

    expect(sandbox.confine(['/bin/echo'], policy).backend).toBe('seatbelt');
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
