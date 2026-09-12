/**
 * **接线证据**：工具面的写入边界真的从组合根拿到了它要的两个宿主事实。
 *
 * 本仓有过一次「有实现、有用例、有导出，全仓零调用者」的先例（`orphanJobsOf`）。
 * 边界代码尤其吃这一套：`guardWritePath` 的单测再绿，只要 `createToolSuite` 少写那
 * 两行，用户拿到的仍然是原来那副样子，而**没有任何一处会报错**：
 *
 *  - `tempDirs` 没接上 → `workspace-write` 档下 `bash` 写得进 `/tmp` 而 `Write` 写不进
 *    （上游正是为了消灭这种不对称才让 fs 与 bash 共用一个 `writableRoots`）；
 *  - `agentHome` 没接上 → `danger-full-access` 档下模型能覆盖自己的会话日志，
 *    而审计链被改过之后没有任何地方看得出来。
 *
 * 两条都断在**同一性**上（与沙箱后端拿的是同一份 `sandboxHost`），不是断"它非空"：
 * 各造一份也能非空，而各造一份正是漂移的形态。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@/composition/index';
import type { SandboxMode } from '@/exec/index';
import type { Tool } from '@/tools';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

const BASE = { requiredEnforcement: 'full' } as const;

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function suiteOf(
  one: AgentFixture,
  deploymentMode: SandboxMode,
): ReturnType<typeof createToolSuite> {
  return createToolSuite(one.run, { ...BASE, deploymentMode });
}

function writeToolOf(suite: ReturnType<typeof createToolSuite>): Tool {
  const tool = suite.tools.find((candidate: Tool) => candidate.name === 'Write');
  if (tool === undefined) {
    throw new Error('工具表里没有 Write');
  }
  return tool;
}

describe('工具面拿到的宿主事实与沙箱那条路同源', () => {
  it('命令的默认 cwd 取会话作用域那一份，不在工具层重算', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const suite = suiteOf(fixture, 'workspace-write');

    expect(suite.context.cwd).toBe(fixture.session.scope.cwd);
  });

  it('临时区取的就是沙箱后端那一份，不是另算的一份', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const suite = suiteOf(fixture, 'workspace-write');

    // 同一性：`writableRootsFor` 两处调用喂进去的必须是同一份事实。
    expect(suite.context.tempDirs).toBe(fixture.runtime.sandboxHost.tempDirs);
    // 空表会让上面那条在「两边都没接」时假绿——临时区在真实主机上不可能一个都没有。
    expect(suite.context.tempDirs?.length ?? 0).toBeGreaterThan(0);
  });

  it('数据根接上了，完全访问档下也覆盖不了会话日志', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const log = path.join(fixture.workspace.scope.paths.sessions, 'forged.jsonl');
    const suite = suiteOf(fixture, 'danger-full-access');

    const result = await writeToolOf(suite).execute({ path: log, contents: '伪造' }, suite.context);

    expect(suite.context.agentHome).toBe(fixture.runtime.home);
    expect(result.ok).toBe(false);
    expect(fs.existsSync(log)).toBe(false);
  });

  /*
   * **用户视角那条走完整装配再来一遍。**
   *
   * 工具单测里的 `ToolContext` 是手搭的，接线错了它照样绿；这一条从
   * `createProcessContext → … → createToolSuite` 装起来，断的是用户真正会遇到的那条路。
   */
  it('完全访问档下，工作区之外的路径真的写得进去', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const outside = path.join(fixture.home, 'outside', 'note.txt');
    const suite = suiteOf(fixture, 'danger-full-access');

    const result = await writeToolOf(suite).execute(
      { path: outside, contents: '完全访问档写的' },
      suite.context,
    );

    expect(result.ok).toBe(true);
    expect(fs.readFileSync(outside, 'utf8')).toBe('完全访问档写的');
  });

  /*
   * 落点刻意取在**用户主目录**下而不是夹具的临时目录里：后者本身就在临时区之内，
   * 而临时区在 `workspace-write` 档下是可写的（`writableRootsFor`，`bash` 也写得进）。
   * 拿它当"越界"的样本，测的就不是边界了——这条是写这份用例时真撞出来的。
   */
  it('缺省档下用户主目录仍然写不进——放开的是那一档，不是所有档', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const userDir = fs.realpathSync.native(
      fs.mkdtempSync(path.join(os.homedir(), '.topos-wiring-')),
    );
    const suite = suiteOf(fixture, 'workspace-write');

    try {
      const result = await writeToolOf(suite).execute(
        { path: path.join(userDir, 'note.txt'), contents: '越界' },
        suite.context,
      );

      expect(result.code).toBe('path-outside-workspace');
      expect(fs.existsSync(path.join(userDir, 'note.txt'))).toBe(false);
    } finally {
      fs.rmSync(userDir, { recursive: true, force: true });
    }
  });
});
