/**
 * 流程要**真的走到工具面**。
 *
 * 这一条此前是彻底断的，且断法值得记下来：`workflow_load` / `workflow_start`
 * 有实现、有单元用例、从 `tools/index.ts` 转出，而**全仓没有任何组合根装配它们**——
 * 两个测试直接 `createWorkflowTools(...)` 构造，于是那些用例全绿，装配出来的 agent
 * 却一个流程工具都没有。`promptFlagsOf` 那边更彻底：它读的 `config.workflow`
 * 在 `ToolSuiteConfig` 上根本不存在，所以 `workflow` 标志恒为假，
 * 连提示词里那一节也永远装不上。
 *
 * 本文件的判据因此一律是**装配出来的东西**：工具表里有什么、提示词标志是什么。
 * 不调 `createWorkflowTools`，那正是漏掉的那一层。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createToolSuite } from '@/composition/tools';
import { promptFlagsOf } from '@/composition/prompt-flags';
import { WORKFLOW_TOOL_NAMES } from '@/tools/index';
import type { WorkflowMeta, WorkflowSource } from '@/workflow/index';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const BASE = {
  modelName: 'm',
  deploymentMode: 'workspace-write',
  requiredEnforcement: 'full',
} as const;

/** 一个只报"这儿有一个流程"的来源：本文件验装配，不验解析。 */
function stubSource(): WorkflowSource {
  const meta: WorkflowMeta = { name: 'review', description: '走查一遍' };
  return {
    list: async () => [meta],
    load: async (name) => (name === 'review' ? '# 走查\n\n- [ ] 读一遍\n' : null),
  };
}

function namesOf(suite: { tools: readonly { name: string }[] }): readonly string[] {
  return suite.tools.map((tool) => tool.name);
}

describe('流程工具的装配', () => {
  it('给了流程来源就装上两件套', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const suite = createToolSuite(fixture.run, {
      ...BASE,
      work: {},
      workflow: { source: stubSource() },
    });

    for (const name of WORKFLOW_TOOL_NAMES) {
      expect(namesOf(suite)).toContain(name);
    }
  });

  it('不给即整块不装——与工作项、记忆同一条规矩', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const suite = createToolSuite(fixture.run, { ...BASE, work: {} });

    for (const name of WORKFLOW_TOOL_NAMES) {
      expect(namesOf(suite)).not.toContain(name);
    }
  });

  /**
   * **流程离不开工作项**：`workflow_start` 干的事就是把模板落成一棵工作项子树。
   * 没有工作项存储时装上它，模型每次调用都会撞在一个没有落点的写入上。
   */
  it('没有工作项就不装流程——它没有可落的地方', async () => {
    fixture = await makeAgentFixture({ attempts: [] });

    const suite = createToolSuite(fixture.run, { ...BASE, workflow: { source: stubSource() } });

    for (const name of WORKFLOW_TOOL_NAMES) {
      expect(namesOf(suite)).not.toContain(name);
    }
  });
});

describe('流程的提示词标志', () => {
  it('装了流程，标志才为真', () => {
    expect(promptFlagsOf({ work: {}, workflow: { source: stubSource() } }).workflow).toBe(true);
  });

  it('只有工作项、没有流程时为假', () => {
    expect(promptFlagsOf({ work: {} }).workflow).toBe(false);
  });

  it('有流程但没有工作项时也为假——那时工具本来就没装', () => {
    expect(promptFlagsOf({ workflow: { source: stubSource() } }).workflow).toBe(false);
  });
});
