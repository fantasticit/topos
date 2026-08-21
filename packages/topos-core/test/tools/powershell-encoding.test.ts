/**
 * PowerShell 那一支的输出编码（`topos-windows-runnable` D-W1 的一处缺口）。
 *
 * ## 这条用例守的是什么
 *
 * `process-runner.ts` 把子进程两路输出**硬编码按 UTF-8 解**。那在 Unix 上成立，
 * 在 Windows 上不成立：Windows PowerShell 5.1 是 .NET Framework 控制台程序，
 * 它写字符串时用 `[Console]::OutputEncoding`，而那个值默认跟随控制台代码页
 * ——中文系统上是 936（GBK）。于是 `中文` 走的是 `d6 d0 ce c4` 四个字节，
 * 按 UTF-8 解出来是三个 U+FFFD。**这个损失不可逆**：模型此后再也看不到那几个字。
 *
 * 修在源头 = 让 PowerShell 自己讲 UTF-8，而不是在解码端猜代码页
 * （猜要知道本机 `GetACP()`，且 pwsh 7 与 5.1 缺省还不一样，native 工具又各说各话）。
 *
 * ## 为什么断言落在 argv 上
 *
 * 开发机是 macOS，跑不了 PowerShell，「输出真的变成 UTF-8 了吗」在这里造不出来。
 * 能确定造出来的是**交给运行器的那条 argv 长什么样**——与 `agent-shell.test.ts`
 * 逐条测平台分支同一个手法。真机行为仍是缺口，如实记在 change 的「已知口子」里。
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBashTool, createPowerShellTool } from '@/tools';

import { makeFixture, recordingSandbox, scriptedRunner, type Fixture } from './support';

let fixture: Fixture;

const SHELL = ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-Command'];

beforeEach(() => {
  fixture = makeFixture('powershell-encoding');
});

afterEach(() => {
  fixture.cleanup();
});

/** 交给运行器的最后一个 argv 元素——`-Command` 的载荷位。 */
async function payloadOf(command: string): Promise<string> {
  const runner = scriptedRunner();
  const tool = createPowerShellTool({
    requiredEnforcement: 'full',
    runner: runner.runner,
    sandbox: recordingSandbox(),
    shell: SHELL,
  });

  await tool.execute({ command }, fixture.ctx);

  const argv = runner.requests[0]?.argv ?? [];
  return argv[argv.length - 1] ?? '';
}

describe('PowerShell 载荷自带把输出编码钉成 UTF-8 的前奏', () => {
  it('载荷不再等于模型写的那条命令——前面多了一段前奏', async () => {
    const payload = await payloadOf('Get-ChildItem');

    expect(payload).not.toBe('Get-ChildItem');
    expect(payload.endsWith('Get-ChildItem')).toBe(true);
  });

  it('前奏把 `[Console]::OutputEncoding` 换成 UTF-8——它就是那个吐 936 字节的编码器', async () => {
    const prelude = (await payloadOf('x')).slice(0, -1);

    expect(prelude).toContain('[Console]::OutputEncoding');
    expect(prelude).toContain('UTF8Encoding');
  });

  it('管道送给原生命令的那一路也钉成同一个编码', async () => {
    // PS 5.1 的 `$OutputEncoding` 缺省是 ASCII：不动它，`… | native.exe` 这一路
    // 的中文会被逐字换成 `?`，而那同样是不可逆的。
    const prelude = (await payloadOf('x')).slice(0, -1);

    expect(prelude).toContain('$OutputEncoding');
  });

  it('赋值被 try/catch 兜住——没有控制台时 setter 会抛，一次编码修复不许把命令整条弄挂', async () => {
    const prelude = (await payloadOf('x')).slice(0, -1);

    expect(prelude).toMatch(/try\s*\{[^}]*\[Console\]::OutputEncoding/);
    expect(prelude).toMatch(/catch\s*\{\s*\}/);
  });

  it('前奏不引入换行——PowerShell 报错的行号必须还指着模型写的那一行', async () => {
    const payload = await payloadOf('line1\nline2');

    expect(payload.split('\n')).toHaveLength(2);
    expect(payload.split('\n')[1]).toBe('line2');
  });

  it('前奏与命令在同一个 argv 元素里，不是新增一个 token', async () => {
    // `-Command` 之后的多个 token 由 PowerShell 自己按空格拼回去，拼法与引号处理
    // 都不在我们手上。多发一个 token 等于把前奏的成立条件交给那套拼接。
    const runner = scriptedRunner();
    const tool = createPowerShellTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
      shell: SHELL,
    });

    await tool.execute({ command: 'Get-ChildItem' }, fixture.ctx);

    const argv = runner.requests[0]?.argv ?? [];
    expect(argv.filter((token) => token.includes('Get-ChildItem'))).toHaveLength(1);
    expect(argv.filter((token) => token.includes('OutputEncoding'))).toHaveLength(1);
  });
});

describe('Unix 那一支一个字都不许多', () => {
  it('Bash 的载荷逐字节等于模型写的命令', async () => {
    const runner = scriptedRunner();
    const tool = createBashTool({
      requiredEnforcement: 'full',
      runner: runner.runner,
      sandbox: recordingSandbox(),
    });

    await tool.execute({ command: 'echo 中文' }, fixture.ctx);

    const argv = runner.requests[0]?.argv ?? [];
    expect(argv[argv.length - 1]).toBe('echo 中文');
  });
});
