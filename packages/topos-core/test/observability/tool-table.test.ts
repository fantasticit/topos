/**
 * 「`run.tools` 能重建每一步的工具表」：拿真组合根跑一次带展开的运行，逐步比对
 * 按日志重建出来的表与传输层实际收到的那一张。
 */
import { afterEach, describe, expect, it } from 'vitest';

import { LOAD_CAPABILITY_TOOL_NAME } from '@/composition/deferred-tools';
import { toolTableAt } from '@/observability/tool-table';

import { textStep, toolStep, userInput } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';
import {
  GROUP_A,
  pluginSectionDir,
  pluginTools,
  type SectionScratch,
} from '../composition/deferred-support';

let fixture: AgentFixture | undefined;
let sections: SectionScratch | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  await sections?.cleanup();
  fixture = undefined;
  sections = undefined;
});

describe('按步重建工具表', () => {
  it('每一步 assistant.message 之前最近的那条 run.tools 就是那一步发出的表', async () => {
    sections = await pluginSectionDir();
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          { callId: 'c1', name: LOAD_CAPABILITY_TOOL_NAME, input: { names: [GROUP_A.key] } },
        ]),
        toolStep([{ callId: 'c2', name: 'example_tool_a', input: { mode: 'first' } }]),
        textStep('好'),
      ],
      promptDirs: sections.dirs,
    });
    const tools = pluginTools();
    await fixture
      .agent({ bashTool: false, extraTools: [tools.a, tools.b], deferredToolGroups: [GROUP_A] })
      .start({ input: userInput('开始') });

    const records = await fixture.session.log.records();
    const steps = records.filter((record) => record.value.type === 'assistant.message');
    expect(steps).toHaveLength(3);
    const rebuilt = steps.map((step) =>
      (toolTableAt(records, step.seq) ?? []).map((tool) => tool.name),
    );
    const sent = fixture.transport.requests.map((request) =>
      (request.tools ?? []).map((tool) => tool.name),
    );
    expect(rebuilt).toEqual(sent);
    expect(rebuilt[0]).not.toEqual(rebuilt[1]);
  });

  it('还没有任何 run.tools 时说不出', () => {
    expect(
      toolTableAt([{ seq: 1, value: { type: 'user.message', text: '开始' } }], 2),
    ).toBeUndefined();
  });
});
