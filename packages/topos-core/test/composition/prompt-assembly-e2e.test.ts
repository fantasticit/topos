import { afterEach, describe, expect, it } from 'vitest';

import { beginRun, createAgent, promptFlagsOf, BUILTIN_PROMPTS_DIR } from '@/composition';
import { assemblePrompt, loadPromptSections } from '@/prompt';
import { createNodePromptFileSystem } from '@/node/prompt-fs';

import { textStep, userInput } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

// 清单变量与 `workspaceRoot` 同一个先例：全量装配确实需要它们，给个假值即可。
const VARS = { workspaceRoot: '/tmp/ws', skillCatalog: '- 某技能', expertCatalog: '- 某专家' };

describe('组合根接线：按能力装配系统提示词', () => {
  it('createAgent 走两条线装配；指纹未变则 system.prompt 不追加', async () => {
    fixture = await makeAgentFixture({
      attempts: [textStep('好'), textStep('也好')],
    });
    const base = {
      work: {},
      artifactTools: false,
    } as const;

    await fixture.agent(base).start({ input: userInput('一') });
    const run2 = beginRun(fixture.session, { runId: 'r2' });
    await createAgent(run2, {
      modelName: 'topos-test-model',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      retry: { baseDelayMs: 0, sleep: async () => {} },
      ...base,
    }).start({ input: userInput('二') });

    const prompts = (await fixture.records()).filter((event) => event.type === 'system.prompt');
    expect(prompts).toHaveLength(1);
  });

  it('装了工作项与技能、没装子代理与产物时，前两节在后两节一个字都没有', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    await fixture.agent({ work: {}, artifactTools: false }).start({ input: userInput('做') });
    const prompt = (await fixture.records()).find((event) => event.type === 'system.prompt');

    expect(prompt?.type).toBe('system.prompt');
    if (prompt === undefined || prompt.type !== 'system.prompt') {
      throw new Error('应当记下系统提示词');
    }
    expect(prompt.text).toContain('awaiting-user:');
    expect(prompt.text).toContain('按名加载');
    expect(prompt.text).not.toContain('输入输出比');
    /*
     * 判据是 `artifact_publish` 而不是 `out/`：目录约定住在**恒启用**的工作区节里，
     * 拿 `out/` 当产物节的指纹会永远为真。不是放宽断言，是挪到有区分力的那一层。
     */
    expect(prompt.text).not.toContain('artifact_publish');
  });

  it('全部可选能力关闭与全部开启的字符数可按节相减', async () => {
    const sections = await loadPromptSections(createNodePromptFileSystem(), BUILTIN_PROMPTS_DIR);
    const closedFlags = promptFlagsOf({ tools: [], artifactTools: false });
    const openedFlags = promptFlagsOf({
      work: {},
      permission: {},
      workflow: {},
      subagent: {},
      context: { mode: 'auto' },
      memory: {},
      team: {},
    });
    const closed = assemblePrompt(sections, { flags: closedFlags, vars: VARS });
    const opened = assemblePrompt(sections, { flags: openedFlags, vars: VARS });

    const rows = sections
      .map((section) => ({
        id: section.id,
        order: section.order,
        chars: section.render(VARS).trim().length,
      }))
      .sort((left, right) => left.order - right.order);

    expect(closed.telemetry['topos.prompt.chars']).toBeGreaterThan(200);
    expect(opened.telemetry['topos.prompt.chars']).toBeGreaterThan(
      closed.telemetry['topos.prompt.chars'] as number,
    );
    expect(opened.sections.map((section) => section.id)).toContain('work');
    expect(closed.sections.map((section) => section.id)).not.toContain('work');
    expect(rows.every((row) => row.chars > 0)).toBe(true);
    expect(rows.map((row) => row.id)).toEqual([
      'identity',
      'loop',
      'tools',
      'errors',
      'work',
      'memory',
      'approval',
      'skills',
      'workspace',
      'workflow',
      'artifacts',
      'subagent',
      'team',
      'context',
      'safety',
      'language',
    ]);
  });
});
