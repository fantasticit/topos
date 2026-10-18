/**
 * 延迟加载组在装配处的行为：哪些组激活、系统提示词里留什么、首条工具表记什么。
 *
 * 激活判据只有一条——该组在**本次运行最终工具表**里至少还有一件工具。零工具的组
 * 连索引行都不出现，节照旧按今天的方式装。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { LOAD_CAPABILITY_TOOL_NAME } from '@/composition/deferred-tools';

import { textStep, userInput } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

import {
  GROUP_A,
  GROUP_B,
  SECTION_BODY,
  pluginSectionDir,
  pluginTools,
  runToolsEvents,
  systemPromptText,
  toolNamesOf,
  type SectionScratch,
} from './deferred-support';

let fixture: AgentFixture | undefined;
let sections: SectionScratch | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  await sections?.cleanup();
  fixture = undefined;
  sections = undefined;
});

async function setup(options: { readonly when?: string; readonly id?: string } = {}) {
  sections = await pluginSectionDir(options);
  fixture = await makeAgentFixture({ attempts: [textStep('好')], promptDirs: sections.dirs });
  return fixture;
}

describe('延迟组激活后的首步', () => {
  it('系统提示词含一行索引、不含延迟节正文；首条工具表与首个请求都不含延迟工具', async () => {
    const one = await setup();
    const tools = pluginTools();
    await one
      .agent({
        bashTool: false,
        extraTools: [tools.a, tools.b, tools.c],
        deferredToolGroups: [GROUP_A, GROUP_B],
      })
      .start({ input: userInput('开始') });

    const events = await one.records();
    const prompt = systemPromptText(events);
    expect(prompt).not.toContain(SECTION_BODY);
    expect(prompt).toContain(`${GROUP_A.title}（${GROUP_A.key}）：${GROUP_A.summary}`);
    expect(prompt).toContain(`${GROUP_B.title}（${GROUP_B.key}）：${GROUP_B.summary}`);

    const [first] = runToolsEvents(events);
    const names = toolNamesOf(first ?? { tools: [] });
    expect(names).toContain(LOAD_CAPABILITY_TOOL_NAME);
    expect(names).not.toContain('example_tool_a');
    expect(names).not.toContain('example_tool_c');
    const requested = (one.transport.requests[0]?.tools ?? []).map((tool) => tool.name);
    expect(requested).toEqual(names);
  });

  it('可执行全集仍含延迟工具：宿主读到的 agent.tools 不随广告子集缩小', async () => {
    const one = await setup();
    const tools = pluginTools();
    const agent = one.agent({
      bashTool: false,
      extraTools: [tools.a, tools.b],
      deferredToolGroups: [GROUP_A],
    });
    const names = agent.tools.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining(['example_tool_a', 'example_tool_b', LOAD_CAPABILITY_TOOL_NAME]),
    );
  });
});

describe('不激活即与今天逐字相同', () => {
  it('组在最终工具表里一件工具都没有：无索引、无加载工具、节照旧进系统提示词', async () => {
    const one = await setup();
    await one
      .agent({ bashTool: false, deferredToolGroups: [GROUP_A] })
      .start({ input: userInput('开始') });

    const events = await one.records();
    const prompt = systemPromptText(events);
    expect(prompt).toContain(SECTION_BODY);
    expect(prompt).not.toContain(GROUP_A.summary);
    expect(toolNamesOf(runToolsEvents(events)[0] ?? { tools: [] })).not.toContain(
      LOAD_CAPABILITY_TOOL_NAME,
    );
  });

  it('同名工具不属于组的所有者时不算数', async () => {
    const one = await setup();
    const tools = pluginTools();
    const impostor = { ...tools.a, owner: 'example-plugin-z' };
    await one
      .agent({ bashTool: false, extraTools: [impostor], deferredToolGroups: [GROUP_A] })
      .start({ input: userInput('开始') });

    const names = toolNamesOf(runToolsEvents(await one.records())[0] ?? { tools: [] });
    expect(names).toContain('example_tool_a');
    expect(names).not.toContain(LOAD_CAPABILITY_TOOL_NAME);
  });

  it('白名单运行不延迟：白名单点名的组内工具从第一步就在表上，节在系统提示词里', async () => {
    const one = await setup();
    const tools = pluginTools();
    await one
      .agent({
        bashTool: false,
        extraTools: [tools.a, tools.b],
        deferredToolGroups: [GROUP_A],
        expert: { toolNames: ['example_tool_a'] },
      })
      .start({ input: userInput('开始') });

    const events = await one.records();
    expect(systemPromptText(events)).toContain(SECTION_BODY);
    expect(toolNamesOf(runToolsEvents(events)[0] ?? { tools: [] })).toEqual(['example_tool_a']);
  });
});

describe('配置错误当场报错', () => {
  it('组名冲突在装配处拒绝', async () => {
    const one = await setup();
    const tools = pluginTools();
    expect(() =>
      one.agent({
        bashTool: false,
        extraTools: [tools.a, tools.c],
        deferredToolGroups: [GROUP_A, { ...GROUP_B, key: GROUP_A.key }],
      }),
    ).toThrow(/DEFERRED_GROUP_KEY_CONFLICT/u);
  });

  it('组引用的节 id 在所有者目录里不存在：运行起不来（fail-closed）', async () => {
    const one = await setup({ id: 'renamed-section' });
    const tools = pluginTools();
    await expect(
      one
        .agent({ bashTool: false, extraTools: [tools.a], deferredToolGroups: [GROUP_A] })
        .start({ input: userInput('开始') }),
    ).rejects.toThrow(/DEFERRED_SECTION_NOT_FOUND/u);
  });

  it('节存在但 when 为假是正常状态：运行照常，正文哪里都不出现', async () => {
    const one = await setup({ when: 'exampleFlag' });
    const tools = pluginTools();
    const result = await one
      .agent({
        bashTool: false,
        extraTools: [tools.a],
        deferredToolGroups: [GROUP_A],
        promptContext: { flags: { exampleFlag: false } },
      })
      .start({ input: userInput('开始') });

    expect(result.status).toBe('ok');
    expect(systemPromptText(await one.records())).not.toContain(SECTION_BODY);
  });
});
