/**
 * **Wire：运行时那几个落点的禁区由组合根自己挖，不问宿主要。**
 *
 * 从前这份保护在 `Bash` 那条路上是**顺带**成立的——可写集合只有工作区与临时区，
 * `<home>` 根本不在里面。部署方把用户主目录放进可写集合之后（不放开的话
 * `npm install` / pip / cargo 全部撞 `EPERM`），那份顺带就没了。
 *
 * 做成配置字段是不行的：那等于给每个宿主一次"忘了传"的机会，而忘了的后果**不响**
 * ——沙箱照常起来、命令照常跑，只是 `rm -rf` 够得着会话日志了。所以判据落在
 * 「宿主什么都没说时，策略里也已经有禁区」。
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import type { AgentConfig } from '@/composition/agent';
import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
} from '@/composition/index';
import { createToolSuite } from '@/composition/tools';
import { resolveRealPath } from '@/scope/paths';
import { homeEscapePaths, runtimeCriticalPaths } from '@/scope/runtime-access';

import { dropHome, makeHome } from './support';

const homes: string[] = [];
const commandFixture =
  process.platform === 'win32' ? { shell: ['powershell.exe', '-Command'] } : {};

afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => dropHome(home)));
});

/**
 * 禁区与可写根一样要「先 realpath 再词法规范化」（`resolveSandboxPolicy` 做的），
 * 所以断言这一侧也得拿解析后的那份。macOS 的 `/var` 是指向 `/private/var` 的软链，
 * 差的正是这一段——而**一个没解析的禁区可以被软链绕过去**，那才是这里真正要的性质。
 */
async function fixture(label: string) {
  const home = fs.realpathSync.native(await makeHome(label));
  homes.push(home);
  const runtime = createProcessContext({ home });
  const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
  const session = openSessionContext(workspace, { sessionId: 's1' });
  return {
    home,
    homedir: runtime.homedir,
    resolver: runtime.pathResolver,
    run: beginRun(session, { runId: 'r1' }),
  };
}

describe('运行时禁区接到了组合根', () => {
  it('宿主一个字没说，策略里也已经挖好了那几个洞', async () => {
    const { home, homedir, resolver, run } = await fixture('denied-roots-default');
    try {
      const suite = createToolSuite(run, {
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        ...commandFixture,
      } as unknown as AgentConfig);

      const denied = suite.context.policy.deniedWritableRoots ?? [];
      /*
       * **两份禁区都要在，且逐条比对**（不是只数个数）：
       *
       *  - `runtimeCriticalPaths(home)` —— 数据根之下的自我保护。少了 `users` 那一条，
       *    丢的就是审计链。
       *  - `homeEscapePaths(homedir)` —— 用户主目录之下的逃逸面。少了 `.zshrc` 那一条，
       *    模型写一行进去，用户下次开终端就是**沙箱外任意命令执行**。
       *
       * 两个根不是一回事（`process.ts` 明写 `home` 与 `homedir` 不同），所以这里
       * 分开取、合起来比——只比其中一份的话，另一份整个漏掉也是绿的。
       */
      const expected = [...runtimeCriticalPaths(home), ...homeEscapePaths(homedir)]
        .map((root) => resolveRealPath(root, resolver))
        .sort();
      expect([...denied].sort()).toEqual(expected);
    } finally {
      run.dispose();
    }
  });

  /**
   * **放开主目录之后禁区仍在**，这条才是它真正要防的那个形态：父根一旦被放行，
   * 禁区是唯一还站着的东西。
   */
  it('主目录被放进可写集合时，禁区照样在策略里', async () => {
    const { home, run } = await fixture('denied-roots-with-home');
    try {
      const suite = createToolSuite(run, {
        deploymentMode: 'workspace-write',
        requiredEnforcement: 'full',
        extraWritableRoots: [home],
        ...commandFixture,
      } as unknown as AgentConfig);

      expect(suite.context.policy.extraWritableRoots).toContain(home);
      expect(suite.context.policy.deniedWritableRoots).toContain(path.join(home, 'users'));
    } finally {
      run.dispose();
    }
  });
});
