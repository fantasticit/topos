/**
 * **接线：Windows 上的 Glob / Grep 不许 spawn Unix 二进制**
 * （`topos-windows-runnable` D-W3）。
 *
 * `createWorkspaceSearchEngine` 自己全绿不说明任何事——组合根不注入它，Windows 上
 * 的 Glob 照样去 spawn `/usr/bin/find`，而那个文件在那台机器上不存在。判据因此落在
 * **查找运行器有没有被调用**上：`searchRunner.calls` 为空就是「这条路径根本没起进程」
 * 的证据，反过来也一样。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@/composition/index';
import { createReadLedger } from '@/tools/index';
import type { SearchCommands } from '@/tools/search';
import type { Tool, ToolContext } from '@/tools/types';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const BASE = { deploymentMode: 'workspace-write', requiredEnforcement: 'full' } as const;

/**
 * win32 装配必须带上壳：命令工具在那个平台上是 PowerShell，而它**没有缺省壳**
 * ——可执行文件的落点是部署事实，`@topos/core` 不猜（`topos-windows-runnable` D-W1）。
 * 本用例只关心查找，但装配是一整套，少了它连工具表都建不出来。
 */
const PWSH = [
  'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
  '-NoLogo',
  '-NoProfile',
  '-NonInteractive',
  '-Command',
];

function toolOf(
  one: AgentFixture,
  name: string,
  platform: string,
  commands?: SearchCommands,
): Tool {
  const suite = createToolSuite(one.run, {
    ...BASE,
    platform,
    ...(platform === 'win32' ? { shell: PWSH } : {}),
    ...(commands === undefined ? {} : { searchCommands: commands }),
  });
  const tool = suite.tools.find((candidate) => candidate.name === name);
  if (tool === undefined) {
    throw new Error(`工具表里没有 ${name}`);
  }
  return tool;
}

/** 工具执行需要一份 `ToolContext`；除了工作区根，其余取运行时自己的那份。 */
function contextOf(one: AgentFixture): ToolContext {
  const runtime = one.run.session.workspace.process;
  return {
    blobs: runtime.blobs,
    fs: runtime.workspaceFs,
    ledger: createReadLedger(),
    policy: { mode: 'workspace-write', workspaceRoot: one.workspaceRoot },
    resolver: runtime.pathResolver,
  };
}

describe('组合根按平台选查找实现', () => {
  it('win32 且未显式配命令时，Glob 一次进程都不起', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    fs.writeFileSync(path.join(fixture.workspaceRoot, 'a.ts'), '');
    const glob = toolOf(fixture, 'Glob', 'win32');

    const result = await glob.execute({ pattern: '*.ts' }, contextOf(fixture));

    expect(fixture.searchRunner.calls).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.output).toBe('a.ts');
  });

  it('win32 上 Grep 同样走引擎，且读到的是真实文件内容', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    fs.writeFileSync(path.join(fixture.workspaceRoot, 'a.txt'), 'needle\n');
    const grep = toolOf(fixture, 'Grep', 'win32');

    const result = await grep.execute({ pattern: 'needle' }, contextOf(fixture));

    expect(fixture.searchRunner.calls).toEqual([]);
    expect(result.output).toBe('a.txt:1:needle');
  });

  it('非 win32 维持 POSIX 命令那条路：仍然经查找运行器', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const glob = toolOf(fixture, 'Glob', 'darwin');

    await glob.execute({ pattern: '*.ts' }, contextOf(fixture));

    expect(fixture.searchRunner.calls[0]?.argv[0]).toBe('/usr/bin/find');
  });

  it('显式配了查找命令时，平台缺省不许顶掉它——即便在 win32 上', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const commands: SearchCommands = {
      glob: ({ pattern }) => ['/opt/rg', '--files', pattern],
      grep: ({ pattern }) => ['/opt/rg', pattern],
    };
    const glob = toolOf(fixture, 'Glob', 'win32', commands);

    await glob.execute({ pattern: '*.ts' }, contextOf(fixture));

    expect(fixture.searchRunner.calls[0]?.argv[0]).toBe('/opt/rg');
  });
});
