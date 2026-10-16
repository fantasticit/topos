/**
 * **成员装出的系统提示词里点到的工具，都在成员自己的工具表里。**
 *
 * 守卫切片的装配矩阵抓到的事实：成员运行把 `subagent_*` 从工具表剔掉了，而
 * `plugin.topos_plugin_subagent` 是「插件在场即真」的合成标志，`...base` 原样带下来，
 * `66-subagent.md` 便照常教成员去派一件它没有的工具。工作项那两节同病：白名单里没有
 * `work_*` 的成员照样收到整节 `work_create` 的用法。
 *
 * 判据落在**装出来的文本**而不是某个标志的值：提示词里出现的每个 `xxx_yyy` 形工具名
 * 都得在成员的工具表里；团长那一份作对照（它确实点名了 `subagent_start`），否则这条在
 * 子代理节根本没装进来时也绿。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { BUILTIN_PROMPTS_DIR, PROMPT_VAR_NAMES, promptFlagsOf } from '@core/composition';
import type { AgentConfig } from '@core/composition/agent';
import type { ResolvedExpert } from '@core/expert/types';
import { createNodePromptFileSystem } from '@core/node/prompt-fs';
import { assemblePrompt, loadPromptSections, type PromptContext } from '@core/prompt';
import {
  SUBAGENT_ASK_PROMPT_FLAG,
  SUBAGENT_PROMPT_FLAG,
  subagentPromptDir,
} from '@topos/plugin-subagent';
import { WORK_CATALOG_PROMPT_FLAG, WORK_TOOL_NAMES, workPromptDir } from '@topos/plugin-work';

import { memberAgentConfig } from '@/member';
import { teamPromptVars } from '@/prompt';
import { TEAM_PROMPTS_DIR, teamPromptFlags } from '@/runtime';
import type { TeamConfig } from '@/types';

import { makeAgentFixture, type AgentFixture } from './support/agent-fixture';
import { textStep } from './support/loop';
import { wiring } from './support/wiring';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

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

const BASE_VARS = {
  ...Object.fromEntries(PROMPT_VAR_NAMES.map((name) => [name, `<${name}>`])),
  skillCatalog: '（无）',
  expertCatalog: '（无）',
  expertRoster: '0 位',
  ...teamPromptVars(TEAM),
};

/** 团长那一份配置：与宿主装配同形——插件合成标志由宿主算好放进 `promptContext`。 */
function leaderBase(): AgentConfig {
  const wired = wiring({
    team: { actor: { team: TEAM.name, role: 'leader' }, config: TEAM },
    subagent: SUBAGENT as never,
  });
  const extensions = wired.extensions;
  return {
    modelName: 'm',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    ...wired,
    promptContext: {
      flags: {
        ...promptFlagsOf({}),
        [SUBAGENT_PROMPT_FLAG]: true,
        [SUBAGENT_ASK_PROMPT_FLAG]: true,
        [WORK_CATALOG_PROMPT_FLAG]: true,
        ...teamPromptFlags({ extensions }),
      },
      vars: BASE_VARS,
    },
  } as never as AgentConfig;
}

async function assembleWith(flags: Readonly<Record<string, boolean>>) {
  const fs = createNodePromptFileSystem();
  const sections = [
    ...(await loadPromptSections(fs, BUILTIN_PROMPTS_DIR)),
    ...(await loadPromptSections(fs, TEAM_PROMPTS_DIR)),
    ...(await loadPromptSections(fs, workPromptDir().dir)),
    ...(await loadPromptSections(fs, subagentPromptDir().dir)),
  ];
  return assemblePrompt(sections, { flags, vars: BASE_VARS } as PromptContext);
}

/** 提示词里 `xxx_yyy` 形的记号。工具名全是这个形状；状态词（`in_progress`）不在团队节里。 */
function snakeTokensOf(text: string): readonly string[] {
  return [...new Set(text.match(/`([a-z][a-z0-9]*(?:_[a-z0-9]+)+)`/g) ?? [])].map((token) =>
    token.slice(1, -1),
  );
}

function expertOf(toolNames: readonly string[]): ResolvedExpert {
  return {
    name: 'reviewer',
    description: '只读审阅',
    mode: 'read-only',
    tier: 'balanced',
    toolNames,
  };
}

describe('成员提示词里点到的工具 ⊆ 成员工具表', () => {
  it('对照：团长那一份确实点名了子代理与工作项工具', async () => {
    const base = leaderBase();

    const prompt = await assembleWith(base.promptContext?.flags ?? {});

    expect(prompt.text).toContain('subagent_start');
    expect(prompt.text).toContain(WORK_TOOL_NAMES[0]);
  });

  it.each([
    { name: '只读白名单', toolNames: ['Read'] },
    { name: '白名单里只有部分工作项工具', toolNames: ['Read', WORK_TOOL_NAMES[0]] },
    { name: '白名单覆盖整套工作项工具', toolNames: ['Read', ...WORK_TOOL_NAMES] },
  ])('$name：成员装出的提示词里每个工具名都在它的工具表里', async ({ toolNames }) => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const base = leaderBase();

    const config = memberAgentConfig(base, TEAM.members[0] as never, expertOf(toolNames), {});
    const memberTools = fixture.agent(config as never).tools.map((tool) => tool.name);
    const prompt = await assembleWith(config.promptContext?.flags ?? {});

    expect(memberTools.length).toBeGreaterThan(0);
    expect(snakeTokensOf(prompt.text).filter((name) => !memberTools.includes(name))).toEqual([]);
  });

  it('成员配置里子代理那枚合成标志被压成假，团长那一份不受影响', () => {
    const base = leaderBase();

    const config = memberAgentConfig(base, TEAM.members[0] as never, expertOf(['Read']), {});

    expect(config.promptContext?.flags?.[SUBAGENT_PROMPT_FLAG]).toBe(false);
    expect(config.promptContext?.flags?.[SUBAGENT_ASK_PROMPT_FLAG]).toBe(false);
    expect(base.promptContext?.flags?.[SUBAGENT_PROMPT_FLAG]).toBe(true);
  });
});
