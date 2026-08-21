/**
 * **沙箱不可用时降级，而不是等第一次调用杀整轮**（`topos-windows-runnable` D-W5）。
 *
 * 今天的兜底全部发生在「模型第一次调 Bash」那一刻，而那一刻的代价是
 * `sandbox-unavailable` → `never-ran` → **终止运行**。用户看见的是"第一句话还没说完
 * 就停了"，而他手上其实还有读文件、查找、记忆一整套能用的东西。
 *
 * **这不违反 D7 的 fail-closed。** fail-closed 禁止的是「沙箱不可用却照样不受限地
 * 执行」；不提供这个工具与之相反——它连执行的机会都不给。悄悄放行仍然非法，
 * `danger-full-access` 仍然只能由用户显式选择。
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

function namesOf(one: AgentFixture, bashTool?: boolean): readonly string[] {
  const suite = createToolSuite(one.run, {
    ...BASE,
    ...(bashTool === undefined ? {} : { bashTool }),
  });
  return suite.tools.map((tool) => tool.name);
}

describe('命令类工具的降级', () => {
  it('关掉之后工具表里没有 Bash', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    expect(namesOf(fixture, false)).not.toContain('Bash');
  });

  it('关掉的只有 Bash：读写与查找一个都不少', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    // `Skill` 不在这份清单里了：它随 `@topos/plugin-skill` 出了包，core 的工具面
    // 里根本没有它。留着它这条断言会从"降级只关掉 Bash"变成"技能插件装没装"，
    // 而那不是本文件守的东西。
    const names = namesOf(fixture, false);
    for (const kept of ['Read', 'Write', 'Edit', 'Glob', 'Grep']) {
      expect(names).toContain(kept);
    }
  });

  it('缺省仍然装上——降级是部署方显式做的决定，不是库替他做的', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    expect(namesOf(fixture)).toContain('Bash');
    expect(namesOf(fixture, true)).toContain('Bash');
  });
});
