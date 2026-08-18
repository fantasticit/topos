/**
 * **命令工具的名字必须和它实际讲的语言一致**（`topos-windows-runnable` D-W1）。
 *
 * Windows 上跑的是 PowerShell，工具就得叫 `PowerShell`。叫 `Bash` 而底下跑
 * PowerShell 是一个会让模型一直写错语法、且从工具表上看不出来的谎言——它每次
 * 都会写 `ls -la`、`grep`、`&&`，每次都失败，而失败原因在工具名里毫无线索。
 *
 * 判据落在**模型看得见的东西**上：工具表里的名字，以及描述里有没有把
 * 「路径是 `C:\...`」「环境变量读 `$env:NAME`」「每次调用是全新进程」讲清楚。
 * 最后一条尤其要紧：模型默认假设 `cd` 能跨调用保留，而这里不能。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@/composition/index';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const BASE = { deploymentMode: 'workspace-write', requiredEnforcement: 'full' } as const;

const PWSH = [
  'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  '-NoLogo',
  '-NoProfile',
  '-NonInteractive',
  '-Command',
];

function suiteOf(one: AgentFixture, extra: Record<string, unknown>) {
  return createToolSuite(one.run, { ...BASE, ...extra });
}

describe('命令工具按方言取名', () => {
  it('win32 上是 `PowerShell`，且没有 `Bash`', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const names = suiteOf(fixture, { platform: 'win32', shell: PWSH }).tools.map((t) => t.name);

    expect(names).toContain('PowerShell');
    expect(names).not.toContain('Bash');
  });

  it('其余平台仍是 `Bash`，且没有 `PowerShell`', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const names = suiteOf(fixture, { platform: 'darwin' }).tools.map((t) => t.name);

    expect(names).toContain('Bash');
    expect(names).not.toContain('PowerShell');
  });

  it('方言压过平台：macOS 上把壳指到 pwsh，工具也叫 `PowerShell`', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const names = suiteOf(fixture, {
      platform: 'darwin',
      shell: ['/usr/local/bin/pwsh', '-NoLogo', '-NoProfile', '-NonInteractive', '-Command'],
      shellDialect: 'powershell',
    }).tools.map((t) => t.name);

    expect(names).toContain('PowerShell');
  });

  it('Windows 上把壳指到 bash，工具就叫回 `Bash`', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const names = suiteOf(fixture, {
      platform: 'win32',
      shell: ['C:\\Git\\bin\\bash.exe', '-c'],
      shellDialect: 'bash',
    }).tools.map((t) => t.name);

    expect(names).toContain('Bash');
    expect(names).not.toContain('PowerShell');
  });

  it('PowerShell 的描述讲清三件模型会猜错的事', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const tool = suiteOf(fixture, { platform: 'win32', shell: PWSH }).tools.find(
      (candidate) => candidate.name === 'PowerShell',
    );
    const said = `${tool?.description ?? ''}${JSON.stringify(tool?.inputSchema ?? {})}`;

    // 路径形态：模型默认会写 `/c/Users/...` 或 `~`。
    expect(said).toContain('C:\\');
    // 读环境变量的写法与 bash 完全不同。
    expect(said).toContain('$env:');
    // 每次调用是全新进程——模型默认假设 `cd` 跨调用保留。
    expect(said).toMatch(/全新进程|不跨调用|不保留/);
  });

  it('降级路径对两个名字同时成立', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const names = suiteOf(fixture, {
      platform: 'win32',
      shell: PWSH,
      bashTool: false,
    }).tools.map((t) => t.name);

    expect(names).not.toContain('PowerShell');
    expect(names).not.toContain('Bash');
    expect(names).toContain('Glob');
  });
});
