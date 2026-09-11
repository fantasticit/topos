/**
 * **子代理这一次运行的装配面里，语言那一节真的在。**
 *
 * ## 为什么要单立一条
 *
 * `90-language.md` 在 core 的内置目录里、也在 `ALWAYS_ON` 名单上，但那条用例
 * （`@topos/core` 的 `test/composition/prompts.test.ts`）守的是**主 agent 的装配面**：
 * 它直接问 `workspace.prompts.assemble(...)`，一步都不经过 `childAgentConfig`。
 *
 * 子代理这一次运行的提示词却是**重新装配**出来的：`createChildSessionStarter` 起一条
 * 自己的会话、`createAgent` 在 `start()` 里重跑一遍 `recordPrompt`。这条路上有三处
 * 一改就能把那一节弄没，且**一处都不会报错**：
 *
 *  1. `childAgentConfig` 把 `systemPrompt: false` 写进去（子代理这条路上本来就有用例
 *     这么配，见 `subagent-driver.test.ts` 的 `baseConfig`）——整份提示词一个字都不发；
 *  2. 子代理改成开一个自己的工作区（而不是 `parent.session.workspace`）却忘了带
 *     `promptDirs`——`builtinPrompts` 缺省为真只在同一个工作区上下文里成立；
 *  3. 覆盖白名单哪天从 `persona` 一格放宽到「专家想换哪节换哪节」。
 *
 * 三种形态的现象完全一样：子代理照跑，只是它的思考与回答换了语言，而没有任何一条
 * 用例会红。这就是本仓说的「Wire 未完成不算完成」——装配代码看着继承了，
 * 而没有任何东西证明请求里真有它。
 *
 * ## 判据落在会话日志上，不落在配置对象上
 *
 * 断 `childAgentConfig` 的返回值不够：那份配置上压根没有"提示词"这样东西，
 * 它只是**没有**把开关关掉。真正会出问题的是下一步——把那份配置装成一个真 agent、
 * 让它跑一轮。那一轮记下的 `system.prompt` 事件，就是"模型看见了什么"的唯一真相
 * （core 的不变量：模型可见即已记录）。
 *
 * ## 断的是节的 id，不是正文
 *
 * 事件里存的是各节的**来源路径**；本文件把它经注册表映回 id 再断言。断正文会撞上
 * `topos/no-presentation-assertion`，而且那是在测措辞——措辞随时会改，
 * "这一节在不在"才是这条用例要守的东西。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { openSessionContext } from '@topos/core';

import { childSessionIdOf, createChildSessionStarter } from '@/child';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';
import { wiring } from './support/wiring';

import type { AgentConfig } from '@core/composition/agent';
import type { ResolvedExpert } from '@core/expert/types';
import type { SystemPromptEvent } from '@core/session/types';
import type { SubagentSpec } from '@/types';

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

const SUBAGENT = {
  experts: { load: async () => null, list: async () => [] },
  lifecycleId: 'life-1',
  newId: () => 'sub-1',
} as const;

const EXPERT: ResolvedExpert = {
  name: 'scout',
  description: '只读调研',
  mode: 'read-only',
  tier: 'fast',
  toolNames: ['Read'],
};

const SPEC: SubagentSpec = {
  id: 'sub-1',
  expert: 'scout',
  task: '去看看配置里超时是多少',
};

/**
 * 一份**没有把提示词关掉**的父配置。
 *
 * 本包既有的驱动用例（`subagent-driver.test.ts`）一律带着 `systemPrompt: false`
 * ——它们测的是防火墙与边界，装配提示词只会拖慢。**这里刻意不带**：带上它这条用例
 * 恒绿，且绿得毫无声息。
 */
function baseOf(): AgentConfig {
  return {
    modelName: 'topos-test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    retry: { baseDelayMs: 0, sleep: async () => {} },
    ...wiring({ subagent: SUBAGENT as never }),
  } as never as AgentConfig;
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

describe('子代理装配面：语言那一节', () => {
  it('子代理这一次运行的系统提示词里有它', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('结论：超时是 30 秒。')] });
    const start = createChildSessionStarter(fixture.run, baseOf());

    await start(SPEC, EXPERT).done;

    const ids = await assembledSectionIds(
      fixture,
      childSessionIdOf(fixture.session.sessionId, SPEC.id),
    );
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
   * 这一条把那件事钉住：哪天有人给它改 order、或者把插件区间的上界抬过 90，
   * 这里会红，而不是等到线上冒出一段用户读不懂的推理。
   */
  it('它排在装配面的最后一位——插件区间的上界就是为它留的', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('结论：超时是 30 秒。')] });
    const start = createChildSessionStarter(fixture.run, baseOf());

    await start(SPEC, EXPERT).done;

    const ids = await assembledSectionIds(
      fixture,
      childSessionIdOf(fixture.session.sessionId, SPEC.id),
    );
    // 对照：装配面确实不止这一节，否则"最后一位"这句话什么都不守。
    expect(ids.length).toBeGreaterThan(1);
    expect(ids.at(-1)).toBe(LANGUAGE_SECTION_ID);
  });
});
