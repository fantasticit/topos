/**
 * Windows 后端：**它包装的是别人的 runner**（`topos-windows-runnable` D-W6）。
 *
 * 启动器是 `@deepseek-ai/dsh-sandbox-windows-acl` 的 `runner`（MIT），一个用 koffi
 * 直接发 `CreateRestrictedToken` / `CreateProcessAsUser` 的 Node 脚本。因此本文件
 * 守的每一条契约都**属于那个 runner**，不是我们起的：命令行的形状、
 * `windows-acl-run: ` 这个前缀、退出码 127。照抄它而不是让它迁就我们，理由与 D6
 * 一致——这些字符串必须与真正打印它们的那份代码同源。
 */
import { describe, expect, it } from 'vitest';

import { WINDOWS_ACL_BACKEND_ID, createWindowsAclBackend } from '@/exec/backends/windows-acl';
import { classifyExecution } from '@/exec/classify';
import { SandboxUnavailableError, createSandbox, isSandboxError } from '@/exec/sandbox';
import type { SandboxHost, SandboxPolicy } from '@/exec/sandbox';

import { stubHost } from './support';

const NODE = 'C:\\Program Files\\Topos\\node.exe';
const RUNNER = 'C:\\Program Files\\Topos\\resources\\windows-acl-runner.js';
const LAUNCHER = [NODE, RUNNER];
const TEMP = 'C:\\Users\\runner\\AppData\\Local\\Temp';

/** 一台「装了受限令牌启动器」的 Windows。 */
function windowsHost(overrides: Partial<SandboxHost> = {}): SandboxHost {
  return stubHost({
    platform: 'win32',
    tempDirs: [TEMP],
    // 两项都得在：`argv[0]` 是 node（永远存在），只查它等于什么都没查。
    isExecutable: (file: string) => file === NODE || file === RUNNER,
    ...overrides,
  });
}

const readOnly: SandboxPolicy = { mode: 'read-only', workspaceRoot: 'C:\\ws' };
const writable: SandboxPolicy = { mode: 'workspace-write', workspaceRoot: 'C:\\ws' };

describe('exec/backends/windows-acl · 原生条件', () => {
  it('平台与启动器两个条件都成立才算可用', () => {
    const ok = createWindowsAclBackend({ host: windowsHost(), launcherArgv: LAUNCHER });

    expect(ok.id).toBe(WINDOWS_ACL_BACKEND_ID);
    expect(ok.supports()).toBe(true);
  });

  it('原生扩展缺失时报告不可用——没配启动器，或那条 argv 的程序名不可执行', () => {
    const unconfigured = createWindowsAclBackend({ host: windowsHost() });
    const empty = createWindowsAclBackend({ host: windowsHost(), launcherArgv: [] });
    const wrongPath = createWindowsAclBackend({
      host: windowsHost(),
      launcherArgv: ['C:\\Program Files\\Topos\\missing.exe', RUNNER],
    });

    expect(unconfigured.supports()).toBe(false);
    expect(empty.supports()).toBe(false);
    expect(wrongPath.supports()).toBe(false);
  });

  /**
   * **只验 `argv[0]` 等于什么都没验**：那是 `process.execPath`，永远存在。
   *
   * runner 脚本配错或安装树被裁过时，后端谎报可用 → `node <不存在的>.js` 打
   * `Cannot find module` 并以 **1** 退出 → 失败规则要求「127 ∧ 前缀」，闸门不过
   * → 归因成 `ordinary`：模型被告知「你的命令失败了」，而真相是沙箱压根没起来。
   */
  it('runner 脚本不在时报告不可用——不许只验 node 在不在', () => {
    const runnerMissing = createWindowsAclBackend({
      host: windowsHost({ isExecutable: (file: string) => file === NODE }),
      launcherArgv: LAUNCHER,
    });

    expect(runnerMissing.supports()).toBe(false);
  });

  it('只给一项（光有 node、没有 runner）同样不可用', () => {
    const halfArgv = createWindowsAclBackend({ host: windowsHost(), launcherArgv: [NODE] });

    expect(halfArgv.supports()).toBe(false);
  });

  it('在非 Windows 主机上一律不可用，哪怕真有个同名可执行文件', () => {
    const onDarwin = createWindowsAclBackend({
      host: stubHost({ isExecutable: () => true }),
      launcherArgv: LAUNCHER,
    });

    expect(onDarwin.supports()).toBe(false);
  });
});

describe('exec/backends/windows-acl · 包装 argv', () => {
  const backend = createWindowsAclBackend({ host: windowsHost(), launcherArgv: LAUNCHER });

  it('按 runner 的契约给出模式、工作区与临时区根；载荷在 `--` 之后原样透传', () => {
    const confined = backend.confine(['pwsh.exe', '-Command', 'ls'], writable);

    expect(confined.argv).toEqual([
      NODE,
      RUNNER,
      '--mode',
      'workspace-write',
      '--workspace',
      'C:\\ws',
      '--writable',
      'C:\\ws',
      // 临时区给的是**根**：runner 在它下面开一个本次专用的私有子目录、派生一个
      // 可撤销的 SID、并把子进程的 TMP / TEMP 改写过去。环境临时区根本身从不被授权。
      '--temp',
      TEMP,
      '--',
      'pwsh.exe',
      '-Command',
      'ls',
    ]);
  });

  it('只读策略把模式如实传下去——授权形态由 runner 按模式定', () => {
    const confined = backend.confine(['pwsh.exe'], readOnly);

    expect(confined.argv.slice(2, 4)).toEqual(['--mode', 'read-only']);
    expect(confined.argv.slice(-1)).toEqual(['pwsh.exe']);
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
      backend.confine(['pwsh.exe'], { mode: 'workspace-write', workspaceRoot: 'C:\\ws"evil' }),
    );
    const control = caught(() =>
      backend.confine(['pwsh.exe'], { mode: 'workspace-write', workspaceRoot: 'C:\\ws\nevil' }),
    );

    expect(isSandboxError(quoted, 'INVALID_WORKSPACE_ROOT')).toBe(true);
    expect(isSandboxError(control, 'INVALID_WORKSPACE_ROOT')).toBe(true);
  });

  it('临时区里的坏路径同样拦下——宿主给的事实也不能无条件信', () => {
    const dirty = createWindowsAclBackend({
      host: windowsHost({ tempDirs: ['C:\\Temp"x'] }),
      launcherArgv: LAUNCHER,
    });

    expect(
      isSandboxError(
        caught(() => dirty.confine(['pwsh.exe'], writable)),
        'INVALID_WORKSPACE_ROOT',
      ),
    ).toBe(true);
  });

  it('本机没有临时区时拒绝——runner 要一个根才开得出私有子目录', () => {
    const noTemp = createWindowsAclBackend({
      host: windowsHost({ tempDirs: [] }),
      launcherArgv: LAUNCHER,
    });

    expect(
      isSandboxError(
        caught(() => noTemp.confine(['pwsh.exe'], writable)),
        'INVALID_WRITABLE_ROOT',
      ),
    ).toBe(true);
  });
});

describe('exec/backends/windows-acl · 如实报告执行完整性', () => {
  const backend = createWindowsAclBackend({ host: windowsHost(), launcherArgv: LAUNCHER });

  it('两种受限模式都报告 partial：Everyone 既有授权与硬链接管不住，不许伪装成 full', () => {
    expect(backend.confine(['pwsh.exe'], readOnly).enforcement).toBe('partial');
    expect(backend.confine(['pwsh.exe'], writable).enforcement).toBe('partial');
  });

  it('拒绝方言只用 Windows 自己的那份，不掺别的后端', () => {
    const dialect = backend.confine(['pwsh.exe'], readOnly).denialSignatures;

    expect(dialect).toContain('Access is denied.');
    expect(dialect).not.toContain('Operation not permitted');
    expect(dialect).not.toContain('Read-only file system');
  });

  /**
   * **PowerShell 的措辞与 Win32 那句不是同一个字符串。**
   *
   * Windows 上的命令工具就是 PowerShell（D-W1），它（经 .NET）说的是
   * `Access to the path 'C:\x' is denied.`——只登记 `Access is denied.` 会漏掉
   * 绝大多数真实拒绝，而漏掉的后果是把一次「沙箱正常工作」读成一次普通命令失败。
   */
  it('认得 PowerShell / .NET 的那句拒绝，不只是 Win32 的那句', () => {
    const confined = backend.confine(['pwsh.exe'], readOnly);
    const outcome = {
      exitCode: 1,
      stderr: "out-file : Access to the path 'C:\\outside\\x.txt' is denied.\n",
    };

    expect(classifyExecution(outcome, confined).verdict).toBe('denied');
  });
});

describe('exec/backends/windows-acl · 失败归因', () => {
  const backend = createWindowsAclBackend({ host: windowsHost(), launcherArgv: LAUNCHER });
  const confined = backend.confine(['pwsh.exe', '-Command', 'ls'], readOnly);

  it('启动器建不出受限令牌 → 致命行 + 规则约定的退出码 → 运行器失败', () => {
    const outcome = {
      exitCode: 127,
      stderr: 'windows-acl-run: CreateRestrictedToken failed (Win32 1314)\n',
    };

    const attribution = classifyExecution(outcome, confined);
    expect(attribution.verdict).toBe('runner-failure');
    expect(attribution.evidence).toEqual([
      'windows-acl-run: CreateRestrictedToken failed (Win32 1314)',
    ]);
  });

  /**
   * **清理失败打同一个前缀，但退出码是载荷的。**
   *
   * runner 撤销临时授权失败时会打 `windows-acl-run: cleanup: …`，随后仍以子进程的
   * 退出码收场。退出码闸门与致命签名**合取**，正是为了让这种情形不被误报成
   * 「命令根本没执行」——那会以 `never-ran` 终止整轮。
   */
  it('清理失败的同前缀行不算运行器失败——闸门与签名是合取的', () => {
    const outcome = { exitCode: 1, stderr: 'windows-acl-run: cleanup: revoke failed\n' };

    expect(classifyExecution(outcome, confined).verdict).toBe('ordinary');
  });

  /**
   * **合取只是把误判压小，没有消灭它。** 载荷自己的退出码恰好是 127（shell 里
   * 「命令找不到」的常见码，PowerShell 原样透传原生退出码）时，清理失败的那一行
   * 会与闸门合取成立，一次本该继续的运行被判成 `never-ran` 而终止。
   *
   * 钉住它是为了**别再有人把这句话写成「不会误判」**——本文件的注释一度就是那么
   * 写的，被独立评审实测证伪。根治要靠 runner 侧把两类失败分成两个前缀。
   */
  it('已知误判：清理失败 + 载荷自己恰好退 127 → 被判成运行器失败', () => {
    const outcome = { exitCode: 127, stderr: 'windows-acl-run: cleanup: EBUSY\n' };

    expect(classifyExecution(outcome, confined).verdict).toBe('runner-failure');
  });

  it('载荷「无匹配」的退出码 1 不是运行器失败', () => {
    expect(classifyExecution({ exitCode: 1, stderr: '' }, confined).verdict).toBe('ordinary');
  });

  it('成功路径没有良性提示要剔除——那个 runner 一行都不打', () => {
    expect(confined.runnerFailureRules[0]?.informationalLines ?? []).toEqual([]);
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
      returned = sandbox.confine(['pwsh.exe'], posixRoot);
      expect.unreachable('缺原生扩展时必须拒绝');
    } catch (error) {
      expect(isSandboxError(error, 'SANDBOX_UNAVAILABLE')).toBe(true);
      expect((error as SandboxUnavailableError).attempted).toEqual([WINDOWS_ACL_BACKEND_ID]);
    }

    expect(returned).toBe('never-assigned');
  });

  it('绕过 supports() 直接包装同样拒绝——没有启动器就没有受限令牌，不许拼出一条假命令行', () => {
    const backend = createWindowsAclBackend({ host: windowsHost() });

    const error = caught(() => backend.confine(['pwsh.exe'], writable));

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
