import { describe, expect, it } from 'vitest';

import { WINDOWS_ACL_BACKEND_ID, createWindowsAclBackend } from '@/exec/backends/windows-acl';
import { classifyExecution } from '@/exec/classify';
import { SandboxUnavailableError, createSandbox, isSandboxError } from '@/exec/sandbox';
import type { SandboxHost, SandboxPolicy } from '@/exec/sandbox';

import { stubHost } from './support';

const LAUNCHER = 'C:\\Program Files\\Topos\\topos-confine.exe';

/** 一台「装了原生受限令牌启动器」的 Windows。 */
function windowsHost(overrides: Partial<SandboxHost> = {}): SandboxHost {
  return stubHost({
    platform: 'win32',
    tempDirs: ['C:\\Users\\runner\\AppData\\Local\\Temp'],
    isExecutable: (file: string) => file === LAUNCHER,
    ...overrides,
  });
}

const readOnly: SandboxPolicy = { mode: 'read-only', workspaceRoot: 'C:\\ws' };
const writable: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: 'C:\\ws' };

describe('exec/backends/windows-acl · 原生条件', () => {
  it('平台与启动器两个条件都成立才算可用', () => {
    const ok = createWindowsAclBackend({ host: windowsHost(), launcherPath: LAUNCHER });

    expect(ok.id).toBe(WINDOWS_ACL_BACKEND_ID);
    expect(ok.supports()).toBe(true);
  });

  it('原生扩展缺失时报告不可用——没配启动器路径，或路径指向的东西不可执行', () => {
    const unconfigured = createWindowsAclBackend({ host: windowsHost() });
    const wrongPath = createWindowsAclBackend({
      host: windowsHost(),
      launcherPath: 'C:\\Program Files\\Topos\\missing.exe',
    });

    expect(unconfigured.supports()).toBe(false);
    expect(wrongPath.supports()).toBe(false);
  });

  it('在非 Windows 主机上一律不可用，哪怕真有个同名可执行文件', () => {
    const onDarwin = createWindowsAclBackend({
      host: stubHost({ isExecutable: () => true }),
      launcherPath: LAUNCHER,
    });

    expect(onDarwin.supports()).toBe(false);
  });
});

describe('exec/backends/windows-acl · 包装 argv', () => {
  const backend = createWindowsAclBackend({ host: windowsHost(), launcherPath: LAUNCHER });

  it('受限令牌 + 工作区与临时区授权；载荷在 `--` 之后原样透传', () => {
    const confined = backend.confine(['git.exe', '-C', 'C:\\ws', 'status'], writable);

    expect(confined.argv).toEqual([
      LAUNCHER,
      '--restricted-token',
      '--deny-write-default',
      '--grant-write',
      'C:\\ws',
      '--grant-write',
      'C:\\Users\\runner\\AppData\\Local\\Temp',
      // 固定语言环境（design D6.1）。Windows 上它只管得住走 CRT 的工具，
      // Win32 自己的 `Access is denied.` 随 OS 界面语言走——这条限制记在后端文件头。
      '--setenv',
      'LC_ALL=C',
      '--setenv',
      'LC_MESSAGES=C',
      '--',
      'git.exe',
      '-C',
      'C:\\ws',
      'status',
    ]);
  });

  it('只读策略一个可写授权都不给', () => {
    const confined = backend.confine(['git.exe', 'status'], readOnly);

    expect(confined.argv.filter((arg) => arg === '--grant-write')).toEqual([]);
    expect(confined.argv.slice(-2)).toEqual(['git.exe', 'status']);
  });

  it('载荷 argv[0] 以 `-` 起头也不会被启动器的选项解析吃掉', () => {
    const confined = backend.confine(['-weird-tool.exe', '--flag'], readOnly);

    expect(confined.argv.slice(confined.argv.indexOf('--') + 1)).toEqual([
      '-weird-tool.exe',
      '--flag',
    ]);
  });

  it('路径带引号或控制字符时直接拒绝——Windows 命令行是单个字符串，拼错就是注入', () => {
    const quoted = caught(() =>
      backend.confine(['git.exe'], { mode: 'workspace-write', workspaceRoot: 'C:\\ws"evil' }),
    );
    const control = caught(() =>
      backend.confine(['git.exe'], { mode: 'workspace-write', workspaceRoot: 'C:\\ws\nevil' }),
    );

    expect(isSandboxError(quoted, 'INVALID_WORKSPACE_ROOT')).toBe(true);
    expect(isSandboxError(control, 'INVALID_WORKSPACE_ROOT')).toBe(true);
  });

  it('临时区里的坏路径同样拦下——宿主给的事实也不能无条件信', () => {
    const dirty = createWindowsAclBackend({
      host: windowsHost({ tempDirs: ['C:\\Temp"x'] }),
      launcherPath: LAUNCHER,
    });

    expect(
      isSandboxError(
        caught(() => dirty.confine(['git.exe'], writable)),
        'INVALID_WORKSPACE_ROOT',
      ),
    ).toBe(true);
  });
});

describe('exec/backends/windows-acl · 如实报告执行完整性', () => {
  const backend = createWindowsAclBackend({ host: windowsHost(), launcherPath: LAUNCHER });

  it('两种受限模式都报告 partial：Everyone 既有授权与硬链接管不住，不许伪装成 full', () => {
    expect(backend.confine(['git.exe'], readOnly).enforcement).toBe('partial');
    expect(backend.confine(['git.exe'], writable).enforcement).toBe('partial');
  });

  it('拒绝方言只用 Windows 自己的那份，不掺别的后端', () => {
    const dialect = backend.confine(['git.exe'], readOnly).denialSignatures;

    expect(dialect).toContain('Access is denied.');
    expect(dialect).not.toContain('Operation not permitted');
    expect(dialect).not.toContain('Read-only file system');
  });
});

describe('exec/backends/windows-acl · 失败归因', () => {
  const backend = createWindowsAclBackend({ host: windowsHost(), launcherPath: LAUNCHER });
  const confined = backend.confine(['rg.exe', 'needle'], readOnly);

  const informational = confined.runnerFailureRules[0]?.informationalLines?.[0] ?? '';

  it('启动器每次都打的良性提示带着致命签名的前缀，因此必须先按整行剔除', () => {
    // 这一行本身就含 `topos-confine: `——不先整行剔除，它会连同规则约定的退出码
    // 一起把一次正常执行误报成沙箱不可用，正是 design D6 记的那次真实故障。
    expect(informational).toContain('topos-confine: ');
    expect(
      classifyExecution({ exitCode: 125, stderr: `${informational}\n` }, confined).verdict,
    ).toBe('ordinary');
  });

  it('良性提示 + 载荷「无匹配」的退出码 1 同样不是运行器失败', () => {
    const outcome = { exitCode: 1, stderr: `${informational}\n` };

    expect(classifyExecution(outcome, confined).verdict).toBe('ordinary');
  });

  it('启动器建不出受限令牌 → 致命行 + 规则约定的退出码 → 运行器失败', () => {
    const outcome = {
      exitCode: 125,
      stderr: 'topos-confine: CreateRestrictedToken failed: 1314\n',
    };

    const attribution = classifyExecution(outcome, confined);
    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence).toEqual(['topos-confine: CreateRestrictedToken failed: 1314']);
  });

  it('载荷自己打印同样的致命行但退出码不过闸时不算运行器失败——共享前缀不是协议', () => {
    const outcome = { exitCode: 1, stderr: 'topos-confine: CreateRestrictedToken failed: 1314\n' };

    expect(classifyExecution(outcome, confined).verdict).toBe('ordinary');
  });

  it('被拒绝的写入命中方言，判为 denied 而不是运行器失败', () => {
    const outcome = { exitCode: 1, stderr: 'git.exe: C:\\outside\\x.txt: Access is denied.\n' };

    expect(classifyExecution(outcome, confined).verdict).toBe('denied');
  });
});

describe('exec/backends/windows-acl · fail-closed', () => {
  it('原生扩展缺失且它是唯一候选时抛 SANDBOX_UNAVAILABLE，绝不把原 argv 还回去', () => {
    const sandbox = createSandbox({
      backends: [createWindowsAclBackend({ host: windowsHost() })],
    });
    // 接缝的根校验走**宿主的**路径语义（`node:path` 在本机是 POSIX 版），
    // 因此这条穿过接缝的用例用 POSIX 形态的根；Windows 形态的根在上面直接对后端断言。
    const posixRoot: SandboxPolicy = { mode: 'read-only', workspaceRoot: '/ws' };

    let returned: unknown = 'never-assigned';
    try {
      returned = sandbox.confine(['git.exe', 'status'], posixRoot);
      expect.unreachable('缺原生扩展时必须拒绝');
    } catch (error) {
      expect(isSandboxError(error, 'SANDBOX_UNAVAILABLE')).toBe(true);
      expect((error as SandboxUnavailableError).attempted).toEqual([WINDOWS_ACL_BACKEND_ID]);
    }

    expect(returned).toBe('never-assigned');
  });

  it('绕过 supports() 直接包装同样拒绝——没有启动器就没有受限令牌，不许拼出一条假命令行', () => {
    const backend = createWindowsAclBackend({ host: windowsHost() });

    const error = caught(() => backend.confine(['git.exe'], writable));

    expect(isSandboxError(error, 'SANDBOX_UNAVAILABLE')).toBe(true);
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
