import { describe, expect, it, vi } from 'vitest';

import { selectSandbox } from '@/composition/sandbox';
import { SandboxUnavailableError, isSandboxError, type SandboxPolicy } from '@/exec/sandbox';
import { resolveWindowsConfineLauncher } from '@/node';

import { fakeProbePort, notEnforced, runnerFailure } from './probe-support';
import { stubBackend, stubHost } from './support';

const policy: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws' };
const LAUNCHER = 'C:\\Program Files\\Topos\\node.exe';

/**
 * 注意：`assertConfinedPolicy` 用的是**宿主的**路径语义（`node:path` 在 macOS 上就是
 * POSIX 版），因此在本机跑不了 `C:\ws` 形态的工作区根。真正的 Windows 路径形态在
 * `windows-acl.test.ts` 里直接对后端断言，那条路不经过接缝的根校验。
 * 这里的临时区因此也用 POSIX 形态——本组用例要钉的是**选链与 fail-closed**，不是路径方言。
 */
const RUNNER = 'runner.js';
/** 启动器是 `[node, runner.js]`——**两项都得在**，只验第一项等于只验「有没有 node」。 */
const windowsHost = (executable: boolean) =>
  stubHost({
    platform: 'win32',
    tempDirs: ['/win-temp'],
    isExecutable: (file: string) => executable && (file === LAUNCHER || file === RUNNER),
  });

describe('composition/sandbox · 按平台组链', () => {
  it('macOS 上链里只有 Seatbelt，唯一候选因此不探测', () => {
    const runs: string[] = [];
    const sandbox = selectSandbox({ host: stubHost(), probe: fakeProbePort({ runs }) });

    expect(sandbox.confine(['/bin/echo'], policy).backend).toBe('seatbelt');
    expect(runs).toEqual([]);
  });

  it('Windows 上配了原生启动器就用受限令牌后端，并如实报告 partial', () => {
    const sandbox = selectSandbox({
      host: windowsHost(true),
      windowsLauncherArgv: [LAUNCHER, RUNNER],
    });

    const confined = sandbox.confine(['git.exe', 'status'], {
      mode: 'workspace-write',
      workspaceRoot: '/ws',
    });

    expect(confined.backend).toBe('windows-acl');
    expect(confined.enforcement).toBe('partial');
    expect(confined.argv[0]).toBe(LAUNCHER);
    // 契约属于被消费的那个 runner（D-W6）：模式、工作区、临时区根。
    expect(confined.argv).toContain('--mode');
    expect(confined.argv).toContain('--workspace');
  });

  it('Windows 上原生扩展缺失时报告不可用——不受限运行必须由部署方显式选，不能默认回退', () => {
    const sandbox = selectSandbox({
      host: windowsHost(false),
      windowsLauncherArgv: [LAUNCHER, RUNNER],
    });

    try {
      sandbox.confine(['git.exe'], policy);
      expect.unreachable('缺原生扩展时必须拒绝');
    } catch (error) {
      expect(isSandboxError(error, 'SANDBOX_UNAVAILABLE')).toBe(true);
      expect((error as SandboxUnavailableError).attempted).toEqual(['windows-acl']);
    }
  });

  it('没显式给启动器路径时回落到部署方的环境变量；没配就是没有原生扩展', () => {
    const sandbox = selectSandbox({ host: windowsHost(true) });

    const error = caught(() => sandbox.confine(['git.exe'], policy));

    expect(isSandboxError(error, 'SANDBOX_UNAVAILABLE')).toBe(true);
    expect((error as SandboxUnavailableError).attempted).toEqual(['windows-acl']);
  });

  it('Linux 上组 bwrap + Landlock 两候选；原生依赖一个都没装时 fail-closed 并如实列出试过谁', () => {
    const runs: string[] = [];
    const sandbox = selectSandbox({
      host: stubHost({ platform: 'linux', tempDirs: ['/tmp'], isExecutable: () => false }),
      probe: fakeProbePort({ runs }),
    });

    const error = caught(() => sandbox.confine(['/bin/echo'], policy));

    expect(isSandboxError(error, 'SANDBOX_UNAVAILABLE')).toBe(true);
    expect((error as SandboxUnavailableError).attempted).toEqual(['bwrap', 'landlock']);
    // 原生条件都不具备时连探都不该探——那是 supports() 的职责。
    expect(runs).toEqual([]);
  });

  it('本包没有内置候选的平台上，装配照常成功，confine 才 fail-closed', () => {
    const sandbox = selectSandbox({ host: stubHost({ platform: 'freebsd', tempDirs: ['/tmp'] }) });

    const error = caught(() => sandbox.confine(['/bin/echo'], policy));

    expect(isSandboxError(error, 'SANDBOX_UNAVAILABLE')).toBe(true);
    expect((error as SandboxUnavailableError).attempted).toEqual([]);
  });

  it('后端可注入：模块一旦就位（或换成远程/容器后端）不必改选择器本身', () => {
    const sandbox = selectSandbox({
      host: stubHost({ platform: 'linux', tempDirs: ['/tmp'] }),
      backends: [stubBackend({ id: 'bwrap' }), stubBackend({ id: 'landlock' })],
      probe: fakeProbePort({ outcomes: { bwrap: runnerFailure('bwrap') } }),
    });

    expect(sandbox.confine(['/bin/echo'], policy).backend).toBe('landlock');
  });

  it('注入的多后端链同样受探针仲裁与遥测约束', () => {
    const telemetry = vi.fn();
    const sandbox = selectSandbox({
      host: stubHost({ platform: 'linux', tempDirs: ['/tmp'] }),
      backends: [stubBackend({ id: 'bwrap' }), stubBackend({ id: 'landlock' })],
      probe: fakeProbePort({ outcomes: { bwrap: notEnforced(), landlock: notEnforced() } }),
      telemetry,
    });

    expect(
      isSandboxError(
        caught(() => sandbox.confine(['/bin/echo'], policy)),
        'SANDBOX_UNAVAILABLE',
      ),
    ).toBe(true);
    expect(telemetry).toHaveBeenCalledWith(
      expect.objectContaining({
        'topos.sandbox.backend': 'none',
        'topos.sandbox.probe_rejected': 'bwrap:not-enforced,landlock:not-enforced',
      }),
    );
  });
});

describe('node/windows 启动器路径由部署方显式给出', () => {
  it('配了环境变量就用它', () => {
    expect(resolveWindowsConfineLauncher({ TOPOS_WINDOWS_CONFINE_EXE: LAUNCHER })).toBe(LAUNCHER);
  });

  it('没配、或配了空串，一律视为「没有原生扩展」，绝不猜一个路径出来', () => {
    expect(resolveWindowsConfineLauncher({})).toBeUndefined();
    expect(resolveWindowsConfineLauncher({ TOPOS_WINDOWS_CONFINE_EXE: '   ' })).toBeUndefined();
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
