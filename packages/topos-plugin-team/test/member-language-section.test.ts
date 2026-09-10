/**
 * **团队成员这一次运行的装配面里，语言那一节真的在。**
 *
 * 与 `@topos/plugin-subagent` 的 `child-language-section.test.ts` 是同一条性质的两个
 * 见证——理由与那两份同名的 `derived-run-assembles-own-tools.test.ts` 一字不差：
 * `member.ts` 与 `child.ts` 形状相同但**各写各的代码**，只改一处时另一处纹丝不动。
 *
 * ## 它守的是什么
 *
 * `90-language.md` 在 core 的内置目录里、也在 `ALWAYS_ON` 名单上，但那条用例
 * （`@topos/core` 的 `test/composition/prompts.test.ts`）守的是**主 agent 的装配面**：
 * 它直接问 `workspace.prompts.assemble(...)`，一步都不经过 `memberAgentConfig`。
 *
 * 成员这一次运行的提示词是**重新装配**出来的：`createMemberStarter` 开一条自己的会话、
 * `createAgent` 在 `start()` 里重跑一遍 `recordPrompt`。这条路上有三处一改就能把那一节
 * 弄没，且**一处都不会报错**：`memberAgentConfig` 写进一个 `systemPrompt: false`；
 * 成员改成开自己的工作区却没带 `promptDirs`；覆盖白名单从 `persona` 一格放宽。
 * 三种形态的现象完全一样——成员照跑，只是它交回来的东西换了语言。
 *
 * ## 判据落在成员自己那条会话日志上
 *
 * 断 `memberAgentConfig` 的返回值不够：那份配置上压根没有"提示词"这样东西，它只是
 * **没有**把开关关掉。真正的真相在成员自己那条日志的 `system.prompt` 事件里
 * ——core 的不变量是「模型可见即已记录」，那条事件就是"模型看见了什么"的唯一凭据。
 *
 * ## 断的是节的 id，不是正文
 *
 * 事件里存的是各节的**来源路径**，本文件经注册表把它映回 id 再断言。断正文会撞上
 * `topos/no-presentation-assertion`，而且那是在测措辞。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { openSessionContext } from '@topos/core';

import { createMemberStarter } from '@/member';
import { createMemberRegistry } from '@/member-registry';
import { memberAssignee, type TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';
import { wiring } from './support/wiring';

import type { SystemPromptEvent } from '@core/session/types';
import type { WorkItem } from '@topos/plugin-work';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/**
 * 语言那一节的 id（core 的 `prompts/90-language.md`）。
 *
 * **写 id 不写正文**：正文是面向模型的措辞、随时会改；id 是它在装配面上的身份，
 * 改它等于换一节，而那正是这条用例要拦住的事。
 */
const LANGUAGE_SECTION_ID = 'language';

const TEAM: TeamConfig = {
  name: 'delivery',
  description: '交付团队',
  leader: 'planner',
  members: [{ name: '审阅', expert: 'reviewer' }],
  charter: '把这次交付做完',
};

const SUBAGENT = {
  experts: { load: async () => null, list: async () => [] },
  lifecycleId: 'life-1',
  newId: () => 'sub-1',
} as const;

function itemFor(member: string): WorkItem {
  return {
    id: `w-${member}`,
    title: `${member}要做的事`,
    detail: '细节在这里',
    status: 'in_progress',
    scope: 'session',
    assignee: memberAssignee(TEAM.name, member),
    origin: { kind: 'model' },
  } as WorkItem;
}

/**
 * 某条会话日志里，**这次运行实际装配了哪几节**（按 id，按装配顺序）。
 *
 * 事件里存的是来源路径，因此要先经工作区的注册表把路径映回 id。映不回来的原样留着
 * ——那样一条陌生来源会以路径的形态出现在断言的失败输出里，比悄悄消失好查。
 */
async function assembledSectionIds(
  target: AgentFixture,
  sessionId: string,
): Promise<readonly string[]> {
  const idBySource = new Map(
    (await target.workspace.prompts.sections()).map((section) => [section.source, section.id]),
  );
  const session = openSessionContext(target.workspace, { sessionId });
  try {
    const records = await session.log.records();
    const recorded = records
      .map((record) => record.value)
      .find((event): event is SystemPromptEvent => event.type === 'system.prompt');
    return (recorded?.sections ?? []).map((source) => idBySource.get(source) ?? source);
  } finally {
    session.dispose();
  }
}

/** 真的把一位**内部**成员跑起来（外部委托那条路不进模型，装不出提示词）。 */
async function runMember(): Promise<readonly string[]> {
  fixture = await makeAgentFixture({ attempts: [textStep('我做完了，结论是三条。')] });
  const base = {
    modelName: 'm',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    ...wiring({
      team: { actor: { team: TEAM.name, role: 'leader' }, config: TEAM },
      subagent: SUBAGENT as never,
    }),
  } as never;
  // 先装出团长那一份工具面再当裁剪源交下去——产线路径就是这么走的。
  const leader = fixture.agent(base);
  const starter = createMemberStarter(fixture.run, base, {
    members: createMemberRegistry(),
    inheritedTools: leader.tools,
    experts: fixture.run.session.workspace.experts,
  });

  const started = await starter(itemFor('审阅'), { emit: () => undefined });
  const outcome = await started.done;

  return assembledSectionIds(fixture, outcome.sessionId);
}

describe('成员装配面：语言那一节', () => {
  it('成员这一次运行的系统提示词里有它', async () => {
    const ids = await runMember();

    expect(ids).toContain(LANGUAGE_SECTION_ID);
  });

  /**
   * **它排在最后，不是巧合，也不会被挤掉。**
   *
   * 插件能用的 order 区间上界是 89（`prompt/section.ts` 的 `PLUGIN_ORDER_RANGE`），
   * 而这一节是 90——装配面上多出多少插件节，都落在它前面。装配这条路上**没有任何
   * 长度上界或截断**（`prompt/assemble.ts` 全文只有排序、过滤与拼接），
   * 所以"提示词太长把收尾那一节挤掉"这个失效路径在今天的实现里不存在。
   *
   * 哪天有人给它改 order、或把插件区间的上界抬过 90，这里会红，
   * 而不是等到线上冒出一段用户读不懂的推理。
   */
  it('它排在装配面的最后一位——插件区间的上界就是为它留的', async () => {
    const ids = await runMember();

    // 对照：装配面确实不止这一节，否则"最后一位"这句话什么都不守。
    expect(ids.length).toBeGreaterThan(1);
    expect(ids.at(-1)).toBe(LANGUAGE_SECTION_ID);
  });
});
