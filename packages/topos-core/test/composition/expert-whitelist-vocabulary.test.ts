/**
 * 专家白名单词表：扩展声明的、白名单里可以写但不是工具名的名字。
 *
 * 判据三条：
 *  - 词表进白名单校验与通配展开（写了词表里的名字不判「声明了未注册的工具」）；
 *  - 出口裁剪**不认**词表：只按工具名裁，词表里的名字自己点不到任何工具；
 *  - 词表落到哪件工具上由声明它的贡献方决定：它读 `expertToolNames()` 交出相应的工具，
 *    并把那件工具的名字放进 `optionalExpertToolNames`。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { createAgent, expertWhitelistNamesOf, type ToolExtension } from '@/composition/index';
import { instantiateExpertTools, resolveExpertConfig } from '@/expert/resolve';
import type { Tool, ToolResult } from '@/tools/types';

import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const VOCABULARY = ['remote__alpha', 'remote__beta'] as const;

function tool(name: string): Tool {
  return {
    name,
    description: name,
    inputSchema: { type: 'object', properties: {} },
    execute: async (): Promise<ToolResult> => ({ ok: true, output: '' }),
  };
}

describe('专家白名单词表', () => {
  const SUITE = { deploymentMode: 'workspace-write', requiredEnforcement: 'full' } as const;
  const config = { ...SUITE, expertWhitelistVocabulary: [() => VOCABULARY, () => ['Read']] };

  it('可写的名字是工具名加各词表，去重、保序，不改工具表', () => {
    const pool = [tool('Read'), tool('Glob')];

    expect(expertWhitelistNamesOf(pool, config)).toEqual([
      'Read',
      'Glob',
      'remote__alpha',
      'remote__beta',
    ]);
    expect(expertWhitelistNamesOf(pool, SUITE)).toEqual(['Read', 'Glob']);
  });

  it('白名单写词表里的名字与通配都通过校验；词表外的名字照样报未注册', () => {
    const known = expertWhitelistNamesOf([tool('Read')], config);

    expect(
      resolveExpertConfig({ name: 'one', description: 'one', tools: ['remote__beta'] }, known)
        .toolNames,
    ).toEqual(['remote__beta']);
    expect(
      resolveExpertConfig({ name: 'wide', description: 'wide', tools: ['remote__*'] }, known)
        .toolNames,
    ).toEqual([...VOCABULARY]);
    expect(() =>
      resolveExpertConfig({ name: 'typo', description: 'typo', tools: ['remote__gamma'] }, known),
    ).toThrow(/remote__gamma/u);
  });

  it('出口裁剪只认工具名：词表里的名字点不到任何工具', () => {
    const picked = instantiateExpertTools({ toolNames: ['remote__alpha', 'Read'] }, [
      tool('Read'),
      tool('gateway_remote'),
    ]);

    expect(picked.map((one) => one.name)).toEqual(['Read']);
  });
});

describe('贡献方按白名单交出工具', () => {
  /** 白名单写了词表里的名字才交出那件工具；没有白名单时照常交出。 */
  const contribute: ToolExtension = ({ expertToolNames }) => {
    const allowed = expertToolNames();
    return allowed === undefined || VOCABULARY.some((name) => allowed.includes(name))
      ? [tool('gateway_remote')]
      : [];
  };
  const BASE = {
    modelName: 'm',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    tools: [tool('Read')],
    toolExtensions: [contribute],
    expertWhitelistVocabulary: [() => VOCABULARY],
    optionalExpertToolNames: ['gateway_remote'],
  } as const;

  it('白名单写了词表里的名字：交出的那件过出口裁剪', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const agent = createAgent(fixture.run, {
      ...BASE,
      expert: { toolNames: ['Read', 'remote__beta'] },
    });

    expect(agent.tools.map((one) => one.name)).toEqual(['Read', 'gateway_remote']);
  });

  it('白名单一个都没写：贡献方不交，出口裁剪后也没有', async () => {
    fixture = await makeAgentFixture({ attempts: [] });
    const agent = createAgent(fixture.run, { ...BASE, expert: { toolNames: ['Read'] } });

    expect(agent.tools.map((one) => one.name)).toEqual(['Read']);
  });
});
