/**
 * **只读专家必须知道自己是只读的。**
 *
 * ## 事故原文
 *
 * 一个只读子代理被要求把报告存到某个目录。它的工具面里**没有** `Write` / `Edit`
 * （专家白名单裁掉了），但 `Bash` 还在——仓里四个只读专家
 * （`researcher` / `explorer` / `debugger` / `fact-checker`）的工具表都是
 * `["Skill","Read","Glob","Grep","Bash"]`。于是它走 shell 去写，被沙箱拒；
 * 换语言运行时的文件 API，又被拒；**反复十几次直到失败预算耗尽**。
 *
 * 根因有两半，用户只认了自己那一半（任务设计里要求了一个只读代理做不到的事）。
 * 另一半是我们的：**它从头到尾没被告知过自己是只读的**。
 * `guardWriteMode` 的措辞很清楚（"只读是这次运行的固定属性，换路径没用"），
 * 但那句话只在模型调 `Write` / `Edit` 之后才出现——而它的工具面里压根没有那两个。
 *
 * ## 这条用例守的接线
 *
 * 判据只有一个，落在**模型真的收到的那一层**：子代理那次运行落盘的 `system.prompt`
 * 里有没有那句话。它串起三段本来各自独立的东西——
 *
 *  1. `childAgentConfig` 把专家的 `mode` 覆盖进 `deploymentMode`，并清掉另外两档
 *     （否则父运行的 `approvedMode` 会把只读专家变成全权限）；
 *  2. `createToolSuite` 把它解析成 `policy.mode`；
 *  3. `recordPrompt` 拿**解析后**的那个值去点亮 `readOnly` 标志。
 *
 * 任何一段断了这条都红，而在此之前，三段全断也不会有任何东西报错。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { childAgentConfig } from '@/child';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep, userInput } from './support/loop';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

/** 仓里那四个只读专家的形状：工具表里**有 `Bash`**，那正是绕过写入闸的那条路。 */
const READ_ONLY_EXPERT = {
  name: 'researcher',
  description: '只读调研',
  toolNames: ['Read', 'Glob', 'Grep', 'Bash'],
  promptSections: [],
  tier: 'fast',
  mode: 'read-only',
} as const;

const WRITING_EXPERT = { ...READ_ONLY_EXPERT, name: 'builder', mode: 'workspace-write' } as const;

async function promptOf(expert: typeof READ_ONLY_EXPERT | typeof WRITING_EXPERT): Promise<string> {
  const one = await makeAgentFixture({ attempts: [textStep('好')] });
  fixture = one;
  const base = {
    modelName: 'topos-test-model',
    /*
     * **父运行是全权限的**——这正是实测里的形态（宿主每次运行都同时写
     * `deploymentMode` 与 `approvedMode`，两行都是用户选的那一档）。
     * 只读专家在这样一个父运行里仍然必须是只读的，且必须**知道**自己是。
     */
    deploymentMode: 'danger-full-access',
    approvedMode: 'danger-full-access',
    requiredEnforcement: 'full',
    retry: { baseDelayMs: 0, sleep: async () => {} },
  };
  const child = childAgentConfig(base as never, expert as never);
  await one.agent(child as never).start({ input: userInput('把报告存到 drafts/') });
  const recorded = (await one.records()).find((event) => event.type === 'system.prompt');
  return recorded?.type === 'system.prompt' ? recorded.text : '';
}

describe('只读专家的系统提示词', () => {
  it('只读专家那次运行的提示词里明写着本次运行是只读的', async () => {
    expect(await promptOf(READ_ONLY_EXPERT)).toContain('本次运行是只读的');
  });

  /**
   * **对照组同样重要。**
   *
   * 少了它，实现完全可以退化成"给每个子代理都贴上只读"——那时可写专家会读到一段
   * 关于自己没有的限制的话，然后**放弃它本来做得到的事**。这比不说更坏：不说至少
   * 只是让它多试几次。
   */
  it('可写专家那次运行的提示词里一个字都没有', async () => {
    expect(await promptOf(WRITING_EXPERT)).not.toContain('本次运行是只读的');
  });
});
