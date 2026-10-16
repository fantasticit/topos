/**
 * **只读的成员也要交得出产出。**
 *
 * ## 实测事故
 *
 * 用户派了一队人做调研，两位成员的产出被截断、工作项落 `failed`。根因不只是模型的
 * 输出上限：**成员手里根本没有产出的通道**。它的工具面是
 * `EXPERT_PACKAGE_DEFAULTS`（`Read` / `Glob` / `Grep` / `Bash` + 可选 `Skill`）加上
 * 团队自带的黑板读写，一件写文件或交付的工具都没有；而 `writable` 缺省为假，
 * 沙箱模式是 `read-only`。
 *
 * 于是一份长报告只有一条路能回来：**塞进模型的输出**——先写黑板、最后再由
 * `lastAssistantText` 取一段。两处都受单次输出上限管，长产出必然在半路断掉。
 *
 * ## 为什么不是"把成员改成可写"
 *
 * `expert-package-defaults.ts` 那段裁决是对的，不该动：默认给写入的失败**看不见**
 * ——多改掉的文件不会有任何提示，而那份配置来自一个第三方包。
 *
 * 但「只读」的本意是**不许改别人的东西**，不是**不许产出**。交付这件事与它正交：
 * 落点由运行时决定（模型碰不到路径）、名字过两道闸、内容进的是内容寻址的资料库。
 *
 * 所以这里用的是 `extraWritableRoots`——`exec/sandbox.ts` 的 `writableRootsFor` 明写
 * 「两种模式都再加上策略**显式列名**的额外可写根」，`read-only` 也不例外。这不是给
 * 沙箱开后门，正是那个机制存在的理由（`AgentConfig.extraWritableRoots` 的说明举的
 * 例子就是"受限子代理的状态目录"）。
 *
 * **两条断言必须同时成立**，这份用例的价值全在这个"同时"上：交付目录进得去，
 * 而模式仍然是 `read-only`。少断后一条，一次"顺手把成员改成 workspace-write"的改动
 * 照样全绿。
 *
 * ## 这一格装的不只是交付目录
 *
 * 独立评审指出的回归：此前成员靠 `...base` 继承团长那一份额外可写根，而**那一份是整个
 * `$HOME`**（`run-driver.ts` 上写着理由：`npm install` 要写 `~/.npm`、pip 要写
 * `~/.cache`，一个都写不了的话「正常的任务都无法执行」）。把它整个换成交付目录，
 * `workspace-write` 的成员（内置的 `engineer` / `writer` / `product-director` 三个专家
 * 就是）当场丢掉那一格，回到那个已经记录在案的故障里。
 *
 * 所以这一格的语义是**「这次交给这个派生运行的全部额外可写根」**，由组合根决定装什么
 * ——它既知道交付目录在哪，也知道这台机器上还该开哪些。**不靠继承**：继承会把团长那份
 * 一起带下来，而那是为"用户直接在对话的那个 agent"开的。
 */
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@core/composition/tools';
import type { AgentConfig } from '@core/composition/agent';
import { memberAgentConfig } from '@/member';
import type { TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const TEAM: TeamConfig = {
  name: 'delivery',
  charter: '把活干完',
  members: [{ name: 'writer', expert: 'writer' }],
} as unknown as TeamConfig;

const READ_ONLY_EXPERT = {
  name: 'writer',
  description: '写东西的',
  mode: 'read-only',
  tier: 'standard',
  toolNames: ['Read'],
} as never;

const BASE = {
  bashTool: false,
  team: { actor: { team: 'delivery', role: 'leader' }, config: TEAM },
  /*
   * **它没有缺省值**（`tools/guard.ts` 的 `assertEnforcementRequirement`：接受降级还是
   * 要求绝对边界是部署方的决定，库不替它选）。团长那份配置里一定有，成员顺着 `...base`
   * 拿到；这份替身里少了它，`createToolSuite` 会在造 `Bash` 那一步当场抛
   * `ToolConfigError`，而那与本文件要断的可写根一点关系都没有。
   */
  requiredEnforcement: 'full',
} as unknown as AgentConfig;

/** 组合根交下来的那一份：交付与草稿两个落点，加上这台机器上该开的其余根。 */
function deliverableRoots(root: string): readonly string[] {
  return [path.join(root, 'out'), path.join(root, 'drafts')];
}

function rootsByMode(root: string, workspaceWrite = deliverableRoots(root)) {
  return { readOnly: deliverableRoots(root), workspaceWrite, workspaceRootIdentity: root } as const;
}

describe('成员的交付落点', () => {
  it('缺省只读的成员，交付目录仍在它的可写根里——而模式没有被放宽', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const roots = deliverableRoots(fixture.workspaceRoot);

    const config = memberAgentConfig(BASE, TEAM.members[0] as never, READ_ONLY_EXPERT, {
      extraWritableRootsByMode: rootsByMode(fixture.workspaceRoot),
    });
    const suite = createToolSuite(fixture.run, config);

    // 能产出。
    expect(suite.policy.extraWritableRoots ?? []).toEqual(expect.arrayContaining([...roots]));
    // **同时**仍然改不了工作区里已有的东西——这一条少不得。
    expect(suite.policy.mode).toBe('read-only');
  });

  /**
   * 组合根没给这个事实时**一个根都不开**（fail-closed）。一个把它当成"缺省给交付目录"
   * 的实现，会在任何一个忘了接线的宿主上悄悄放开一个可写根。
   */
  it('组合根没给交付落点时，一个额外可写根都没有', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const config = memberAgentConfig(BASE, TEAM.members[0] as never, READ_ONLY_EXPERT, {});
    const suite = createToolSuite(fixture.run, config);

    expect(suite.policy.extraWritableRoots ?? []).toEqual([]);
    expect(suite.policy.mode).toBe('read-only');
  });

  /**
   * **团长那一份额外可写根不许顺着 `...base` 漏给成员。** 与 `runtimeWritableRoots`
   * 那条裁决同源（`member.ts` 里那段：只属于"用户直接在对话的那个 agent"）——
   * 成员拿到的额外可写根只能是这次显式交给它的那些。
   */
  it('团长的额外可写根不继承，成员只拿到交给它的那些', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const roots = deliverableRoots(fixture.workspaceRoot);
    const leader = {
      ...BASE,
      extraWritableRoots: [path.join(fixture.workspaceRoot, 'leader-only')],
    };

    const config = memberAgentConfig(
      leader as AgentConfig,
      TEAM.members[0] as never,
      READ_ONLY_EXPERT,
      {
        extraWritableRootsByMode: rootsByMode(fixture.workspaceRoot),
      },
    );
    const suite = createToolSuite(fixture.run, config);

    expect(suite.policy.extraWritableRoots ?? []).toEqual(expect.arrayContaining([...roots]));
    expect((suite.policy.extraWritableRoots ?? []).join('|')).not.toContain('leader-only');
  });

  /**
   * 团长（主运行）交的是按档位的那一份（`extraWritableRootsByMode`）。成员不继承它：
   * 继承下来会与成员自己的三格同时在场，core 构造期抛，整个成员起不来。
   */
  it('团长按档位的可写根不继承，成员照常装配', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const leaderOnly = path.join(fixture.workspaceRoot, 'leader-only');
    const leader = {
      ...BASE,
      extraWritableRootsByMode: { readOnly: [leaderOnly], workspaceWrite: [leaderOnly] },
    };

    const config = memberAgentConfig(
      leader as AgentConfig,
      TEAM.members[0] as never,
      READ_ONLY_EXPERT,
      { extraWritableRootsByMode: rootsByMode(fixture.workspaceRoot) },
    );
    const suite = createToolSuite(fixture.run, config);

    expect(suite.policy.extraWritableRoots ?? []).toEqual(deliverableRoots(fixture.workspaceRoot));
  });

  /**
   * **组合根交什么，成员就拿到什么——这一格不只装交付目录。**
   *
   * 独立评审抓到的回归：此前成员靠 `...base` 继承团长那一份，而那一份是整个 `$HOME`
   * （`npm install` 要写 `~/.npm`、pip 要写 `~/.cache`）。改成"整个换掉"之后，
   * 一个 `workspace-write` 的成员跑构建会当场 `EPERM`——回到 `run-driver.ts` 上记着的
   * 那个「正常的任务都无法执行」。
   *
   * 这条断言钉住的是**这一格照单全收**：组合根把缓存目录一并交下来时，它必须原样到达
   * 策略里。一个只挑出"看起来像交付目录"的实现会让这条红。
   */
  it('组合根交下来的其余可写根一并生效，不只是交付目录', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    // 组合根在真机上交的是 `$HOME`；这里用工作区内一个替身，避免用例依赖真实家目录。
    const cacheRoot = path.join(fixture.workspaceRoot, 'pretend-home');
    const roots = [...deliverableRoots(fixture.workspaceRoot), cacheRoot];

    const config = memberAgentConfig(BASE, TEAM.members[0] as never, READ_ONLY_EXPERT, {
      extraWritableRootsByMode: rootsByMode(fixture.workspaceRoot, roots),
    });
    const suite = createToolSuite(fixture.run, config);

    expect(suite.policy.extraWritableRoots ?? []).toEqual(deliverableRoots(fixture.workspaceRoot));
  });

  it('可写成员取得落点与平台缺省根，只读成员只取得 owner 落点', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const home = path.join(fixture.workspaceRoot, 'pretend-home');
    const byMode = rootsByMode(fixture.workspaceRoot, [
      ...deliverableRoots(fixture.workspaceRoot),
      home,
    ]);
    const writableMember = { ...TEAM.members[0], writable: true } as never;

    const readOnly = createToolSuite(
      fixture.run,
      memberAgentConfig(BASE, TEAM.members[0] as never, READ_ONLY_EXPERT, {
        extraWritableRootsByMode: byMode,
      }),
    );
    const writable = createToolSuite(
      fixture.run,
      memberAgentConfig(BASE, writableMember, READ_ONLY_EXPERT, {
        extraWritableRootsByMode: byMode,
      }),
    );

    expect(readOnly.policy.extraWritableRoots).toEqual(byMode.readOnly);
    expect(writable.policy.extraWritableRoots).toEqual(byMode.workspaceWrite);
    expect(readOnly.policy.workspaceConstrainedWritableRoots).toEqual(byMode.readOnly);
    expect(writable.policy.workspaceConstrainedWritableRoots).toEqual(byMode.readOnly);
    expect(writable.policy.workspaceConstrainedRootIdentity).toBe(fixture.workspaceRoot);
  });
});
