/**
 * **Wire：组合根真的把预先批准传下去了。**
 *
 * 这份用例是补写的，而它补的是一个**实测存在过的空洞**：`ToolSuiteConfig.preapproval`
 * 加好了、`resolveSandboxPolicy` 收下了、`applyPreapproval` 也实现了，但把它们连起来的
 * 那一行**没有任何用例守着**——把 `composition/tools.ts` 里那句 spread 删掉，
 * `@topos/core` 的 2738 条全绿。
 *
 * 那正是本仓被点名过多次的形态（`orphanJobsOf`：有实现、有用例、有导出，零调用者），
 * 而这一次的后果比那次重：**空洞的现象是"预批准配了但不生效"**——无人值守的运行在
 * 没人应答时照样停在审批那一步，用户看到的是"我明明批了"，而没有任何一处报错。
 *
 * 判据因此落在**装配出来的那份策略上**，不是"函数被调过"。
 */
import fs from 'node:fs';

import { afterEach, describe, expect, it } from 'vitest';

import type { AgentConfig } from '@/composition/agent';
import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@/composition/index';
import { createToolSuite } from '@/composition/tools';
import { parseUnattendedPreapproval } from '@/security/index';

import { dropHome, makeHome } from './support';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

async function fixture(label: string) {
  const home = fs.realpathSync.native(await makeHome(label));
  homes.push(home);
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  return { home, homedir: runtime.homedir, run: beginRun(session, { runId: 'r1' }) };
}

/** 一份合法的预批准。**只能由解析层造**——那道闸拒 `danger-full-access` 与未知类别。 */
const PREAPPROVAL = parseUnattendedPreapproval({
  approvedMode: 'workspace-write',
  allowedViolations: ['path.outside'],
});

describe('Wire：预先批准从组合根传到了这一次装配的策略上', () => {
  /**
   * **这条是那个空洞的正面证据。**
   *
   * `workspace-write` 在本仓实际放行的是**整个 `$HOME`**（`defaultWritableRootsFor`
   * 非 Windows 下返回 `[homedir]`，由 `run-driver.ts` 当 `extraWritableRoots` 传进去）。
   * 预批准一旦生效，可写集合必须被收窄回"工作区根 + 临时区"——主目录进不来。
   *
   * 断的是**可写集合本身**，不是某个标志位：标志位对不对与"这次到底写得进哪儿"
   * 是两件事，而用户丢数据的是后者。
   */
  it('给了预批准：主目录进不了可写集合，哪怕宿主把它当额外可写根传了进来', async () => {
    const { homedir, run } = await fixture('preapproval-wire-on');
    try {
      const suite = createToolSuite(run, {
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        extraWritableRoots: [homedir],
        preapproval: PREAPPROVAL,
      } as unknown as AgentConfig);

      const writable = suite.context.policy.extraWritableRoots ?? [];

      expect(writable).not.toContain(homedir);
    } finally {
      run.dispose();
    }
  });

  /**
   * **负控制**：不给预批准时行为一个字不变。
   *
   * 少了它，上面那条会因为"收窄总是发生"而恒绿——那样它守的就不是接线，
   * 是一条与预批准无关的性质。
   */
  it('不给预批准：宿主传进来的额外可写根照旧生效', async () => {
    const { homedir, run } = await fixture('preapproval-wire-off');
    try {
      const suite = createToolSuite(run, {
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        extraWritableRoots: [homedir],
      } as unknown as AgentConfig);

      expect(suite.context.policy.extraWritableRoots ?? []).toContain(homedir);
    } finally {
      run.dispose();
    }
  });

  /**
   * 模式来源要说得出是**预批准**放的行，不冒充"用户当场点了头"。
   *
   * 两者在 `ApprovalOutcome` 里此前逐字节不可区分（`answeredVerdict` 给放行填的
   * 固定文案是「用户本次允许该操作。」）。分不开的后果是：一个从未有人点头的运行，
   * 日志里写着用户批准过。
   */
  it('模式来源记的是 preapproval，不是 approval', async () => {
    const { run } = await fixture('preapproval-wire-source');
    try {
      const suite = createToolSuite(run, {
        deploymentMode: 'read-only',
        requiredEnforcement: 'full',
        preapproval: PREAPPROVAL,
      } as unknown as AgentConfig);

      expect(suite.context.policy.mode).toBe('workspace-write');
    } finally {
      run.dispose();
    }
  });
});
