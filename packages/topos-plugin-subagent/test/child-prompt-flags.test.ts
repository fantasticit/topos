/**
 * **子代理这一次运行的系统提示词里，不许出现它手上没有的工具。**
 *
 * `childAgentConfig` 用 `...base` 继承父代理的 `promptContext`，又从 `extensions` 口袋里
 * 删掉了工作项那个键、也不让子代理再派子代理——于是子运行的工具表里没有 `work_*`
 * 与 `subagent_*`，而 `plugin.topos_plugin_work` / `plugin.topos_plugin_subagent` 两个
 * 标志顺着 `...base` 原样为真，50-work / 51-approval / 66-subagent 三节照常渲染给一个
 * 调不动它们的运行。这是 design §一 原则 1 的直接反例：文本的条件与事实不同条件。
 *
 * 判据是结构的：**装出来的提示词里出现的反引号工具名 ⊆ 子运行的工具表**。
 * 对照组用父代理的标志装同一份，证明这条断言不是恒真。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createAgent } from '@core/composition/agent';
import { BUILTIN_PROMPTS_DIR, PROMPT_VAR_NAMES, promptFlagsOf } from '@core/composition';
import { createNodePromptFileSystem } from '@core/node/prompt-fs';
import { assemblePrompt, loadPromptSections } from '@core/prompt';
import { WORK_CATALOG_PROMPT_FLAG, WORK_PROMPTS_DIR } from '@topos/plugin-work';

import { childAgentConfig } from '@/child';
import {
  SUBAGENT_ASK_PROMPT_FLAG,
  SUBAGENT_PROMPTS_DIR,
  SUBAGENT_PROMPT_FLAG,
  subagentPromptVars,
} from '@/runtime';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';
import { wiring } from './support/wiring';

import type { AgentConfig } from '@core/composition/agent';
import type { ResolvedExpert } from '@core/expert/types';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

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

/** 父代理的配置：两个能力块都装着、两个标志都为真——真实宿主就是这个形状。 */
function parentConfig(): AgentConfig {
  return {
    modelName: 'topos-test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    retry: { baseDelayMs: 0, sleep: async () => {} },
    ...wiring({ subagent: SUBAGENT as never }),
    promptContext: {
      flags: {
        [WORK_CATALOG_PROMPT_FLAG]: true,
        [SUBAGENT_PROMPT_FLAG]: true,
        [SUBAGENT_ASK_PROMPT_FLAG]: true,
      },
      vars: {},
    },
  } as never as AgentConfig;
}

const VARS = Object.fromEntries(PROMPT_VAR_NAMES.map((name) => [name, `<${name}>`]));

/** 按某份配置的标志，把 core + 工作项 + 子代理三个目录装成一份系统提示词。 */
async function assembledTextOf(config: AgentConfig): Promise<string> {
  const fs = createNodePromptFileSystem();
  const sections = [
    ...(await loadPromptSections(fs, BUILTIN_PROMPTS_DIR)),
    ...(await loadPromptSections(fs, WORK_PROMPTS_DIR)),
    ...(await loadPromptSections(fs, SUBAGENT_PROMPTS_DIR)),
  ];
  return assemblePrompt(sections, {
    flags: {
      ...promptFlagsOf({ tools: [] }),
      [WORK_CATALOG_PROMPT_FLAG]: false,
      [SUBAGENT_PROMPT_FLAG]: false,
      [SUBAGENT_ASK_PROMPT_FLAG]: false,
      ...config.promptContext?.flags,
    },
    vars: { ...VARS, ...subagentPromptVars(3) },
  }).text;
}

/** 提示词里以反引号点到的 `xxx_yyy` 形工具名。 */
function backtickedToolNames(text: string): readonly string[] {
  return [...new Set([...text.matchAll(/`([a-z]+_[a-z_]+)`/gu)].map((match) => match[1] ?? ''))];
}

describe('子代理装配面：提示词点到的工具都在它手里', () => {
  it('父代理那份标志装出的提示词点到了子运行没有的工具——对照组，证明下面那条不是恒真', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const parent = parentConfig();
    const child = childAgentConfig(parent, EXPERT);
    const childTools = new Set(createAgent(fixture.run, child).tools.map((tool) => tool.name));

    const mentioned = backtickedToolNames(await assembledTextOf(parent));

    expect(mentioned.filter((name) => !childTools.has(name)).length).toBeGreaterThan(0);
  });

  it('子运行那份标志装出的提示词，点到的工具名都在子运行的工具表里', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const parent = parentConfig();
    const child = childAgentConfig(parent, EXPERT);
    const childTools = new Set(createAgent(fixture.run, child).tools.map((tool) => tool.name));

    const mentioned = backtickedToolNames(await assembledTextOf(child));

    expect(mentioned.filter((name) => !childTools.has(name))).toEqual([]);
  });
});
