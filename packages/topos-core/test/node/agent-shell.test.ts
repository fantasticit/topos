/**
 * `topos-windows-runnable` D-W1：Windows 上讲 **PowerShell**，而且不捆绑任何东西。
 *
 * 这里守三件事：
 *
 *  1. **兜底那条必然存在**。`System32\WindowsPowerShell\v1.0\powershell.exe` 随系统
 *     出厂，所以「这台 Windows 上有一个能跑的壳」不需要用户装任何东西，也不需要
 *     我们往安装包里塞东西。候选表里**没有任何 bash**——那正是上一版方案的错处。
 *  2. **方言跟着解析结果走，不跟着平台走**。有人把 `TOPOS_SHELL` 指到 bash.exe，
 *     工具就该叫 `Bash` 并用 `-c`；反过来在 macOS 上指到 pwsh 也一样。名字与
 *     实际跑的东西对不上，就是上一版拒绝「PowerShell 冒充 Bash」时说的那个谎言。
 *  3. **解析不成功不抛**。这台机器上还能读文件、能查找，把整个 agent 的装配拉黑
 *     是过度反应；失败该落在真正要用命令工具的那一次。
 */
import { describe, expect, it } from 'vitest';

import { resolveAgentShell } from '@/node/agent-shell';
import { AGENT_SHELL_ENV } from '@/protocol';

const PWSH7 = 'C:\\Program Files\\PowerShell\\7\\pwsh.exe';
const SYSTEM_PWSH = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe';
const PATH_PWSH = 'C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\pwsh.exe';

const WINDOWS_ENV = {
  ProgramFiles: 'C:\\Program Files',
  SystemRoot: 'C:\\Windows',
  PATH: '"C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps";C:\\nope',
};

/** 只有登记过的那几个路径算「本机真有这个文件」。 */
function executable(...present: readonly string[]): (file: string) => boolean {
  return (file: string): boolean => present.includes(file);
}

function windows(present: readonly string[], env: Record<string, string> = {}) {
  return resolveAgentShell({
    platform: 'win32',
    env: { ...WINDOWS_ENV, ...env },
    isExecutable: executable(...present),
  });
}

describe('resolveAgentShell：Windows', () => {
  it('候选表里一个 bash 都没有——上一版的捆绑件已经取消', () => {
    const shell = windows([SYSTEM_PWSH]);

    expect(shell.argv.join(' ')).not.toMatch(/bash|busybox|sh\.exe/i);
  });

  it('PowerShell 7 装了就用它', () => {
    const shell = windows([PWSH7, PATH_PWSH, SYSTEM_PWSH]);

    expect(shell.argv[0]).toBe(PWSH7);
    expect(shell.found).toBe(true);
  });

  it('没有 7 就用宿主 PATH 里的 pwsh（含 Store 的执行别名，条目可能带引号）', () => {
    const shell = windows([PATH_PWSH, SYSTEM_PWSH]);

    expect(shell.argv[0]).toBe(PATH_PWSH);
  });

  it('都没有就用系统自带的 5.1——**这条是开箱即用的全部依据**', () => {
    const shell = windows([SYSTEM_PWSH]);

    expect(shell.argv[0]).toBe(SYSTEM_PWSH);
    expect(shell.found).toBe(true);
  });

  it('调用形态是 `-NoLogo -NoProfile -NonInteractive -Command`', () => {
    const shell = windows([SYSTEM_PWSH]);

    expect(shell.argv.slice(1)).toEqual(['-NoLogo', '-NoProfile', '-NonInteractive', '-Command']);
  });

  it('`-NoProfile` 是 `--norc` 的对应物，一个都不能少', () => {
    // 部署方的 profile 会把 agent 的环境悄悄换成另一副样子，而故障现场毫无线索。
    expect(windows([SYSTEM_PWSH]).argv).toContain('-NoProfile');
  });

  it('连系统自带那份都不在时如实说没解析到，且不抛', () => {
    const shell = windows([]);

    expect(shell.found).toBe(false);
    expect(shell.argv[0]).toBe(SYSTEM_PWSH);
  });

  it('宿主没有 SystemRoot 时兜底路径仍算得出来', () => {
    const shell = resolveAgentShell({
      platform: 'win32',
      env: {},
      isExecutable: executable(SYSTEM_PWSH),
    });

    expect(shell.argv[0]).toBe(SYSTEM_PWSH);
  });
});

describe('resolveAgentShell：显式配置', () => {
  it('`TOPOS_SHELL` 优先于一切候选', () => {
    const shell = windows([PWSH7, SYSTEM_PWSH], { [AGENT_SHELL_ENV]: 'C:\\Git\\bin\\bash.exe' });

    expect(shell.argv[0]).toBe('C:\\Git\\bin\\bash.exe');
  });

  it('方言跟着解析出来的那个可执行文件走：指到 bash 就用 `-c`，工具就该叫 Bash', () => {
    const shell = windows([], { [AGENT_SHELL_ENV]: 'C:\\Git\\bin\\bash.exe' });

    expect(shell.dialect).toBe('bash');
    expect(shell.argv).toEqual(['C:\\Git\\bin\\bash.exe', '-c']);
  });

  it('在 macOS 上指到 pwsh 也一样：方言是 powershell', () => {
    const shell = resolveAgentShell({
      platform: 'darwin',
      env: { [AGENT_SHELL_ENV]: '/usr/local/bin/pwsh' },
      isExecutable: executable('/usr/local/bin/pwsh'),
    });

    expect(shell.dialect).toBe('powershell');
    expect(shell.argv).toEqual([
      '/usr/local/bin/pwsh',
      '-NoLogo',
      '-NoProfile',
      '-NonInteractive',
      '-Command',
    ]);
  });

  it('指向一个不存在的文件时如实说没解析到', () => {
    const shell = windows([SYSTEM_PWSH], { [AGENT_SHELL_ENV]: 'C:\\gone\\pwsh.exe' });

    expect(shell.found).toBe(false);
  });

  it('相对路径与空白视为未配置——信任根不能是一个要靠 cwd 才说得清的东西', () => {
    const shell = windows([SYSTEM_PWSH], { [AGENT_SHELL_ENV]: '  pwsh.exe  ' });

    expect(shell.argv[0]).toBe(SYSTEM_PWSH);
  });

  it('已有的 `shell` 配置压过环境变量，且原样带过', () => {
    const shell = resolveAgentShell({
      platform: 'win32',
      explicit: ['C:\\msys64\\usr\\bin\\bash.exe', '-c'],
      env: { ...WINDOWS_ENV, [AGENT_SHELL_ENV]: 'C:\\other\\pwsh.exe' },
      isExecutable: executable(SYSTEM_PWSH),
    });

    expect(shell.argv).toEqual(['C:\\msys64\\usr\\bin\\bash.exe', '-c']);
    expect(shell.found).toBe(true);
  });
});

describe('resolveAgentShell：非 Windows', () => {
  it('仍是 bash，且带上不读 rc 的标志', () => {
    const shell = resolveAgentShell({
      platform: 'darwin',
      env: {},
      isExecutable: executable('/bin/bash'),
    });

    expect(shell.argv).toEqual(['/bin/bash', '--norc', '-c']);
    expect(shell.dialect).toBe('bash');
    expect(shell.found).toBe(true);
  });

  it('登录标志不会由本函数产生', () => {
    for (const platform of ['win32', 'darwin', 'linux']) {
      const shell = resolveAgentShell({
        platform,
        env: WINDOWS_ENV,
        isExecutable: () => true,
      });
      const flags = shell.argv.filter((token) => token.startsWith('-'));
      expect(flags).not.toContain('-l');
      expect(flags).not.toContain('--login');
    }
  });
});
