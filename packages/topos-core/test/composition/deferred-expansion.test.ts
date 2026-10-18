/**
 * 展开：模型调加载工具之后，组内**真实的**工具定义从下一步起进入工具表。
 *
 * 夹具走真组合根（`makeAgentFixture`）：模型客户端带缺省开着的追加式缓存守卫，
 * 因此「展开后不抛 `MODEL_CACHE_PREFIX_MUTATED`」测的是真守卫，不是替身。
 */
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentConfig } from '@/composition/index';
import { LOAD_CAPABILITY_TOOL_NAME } from '@/composition/deferred-tools';
import { TOOLS_PRE_EXECUTE, type ToolPreDecision, type ToolPreExecutePayload } from '@/loop/events';
import type { SessionEvent } from '@/session/types';

import { failingTool, textStep, toolStep, userInput } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';
import type { ScriptedAttempt } from '../model/support';

import {
  GROUP_A,
  GROUP_B,
  SCHEMA_A,
  SECTION_BODY,
  pluginSectionDir,
  pluginTools,
  runToolsEvents,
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

function load(callId: string, names: readonly string[]): ScriptedAttempt {
  return toolStep([{ callId, name: LOAD_CAPABILITY_TOOL_NAME, input: { names } }]);
}

async function run(
  attempts: readonly ScriptedAttempt[],
  extra: Partial<AgentConfig> = {},
  before?: (one: AgentFixture) => void,
) {
  sections = await pluginSectionDir();
  fixture = await makeAgentFixture({ attempts, promptDirs: sections.dirs });
  before?.(fixture);
  const tools = pluginTools();
  const result = await fixture
    .agent({
      bashTool: false,
      extraTools: [tools.a, tools.b, tools.c, ...(extra.extraTools ?? [])],
      deferredToolGroups: [GROUP_A, GROUP_B],
      ...Object.fromEntries(Object.entries(extra).filter(([key]) => key !== 'extraTools')),
    })
    .start({ input: userInput('开始') });
  return { result, tools, events: await fixture.records(), one: fixture };
}

function resultOf(events: readonly SessionEvent[], callId: string) {
  const found = events.find((event) => event.type === 'tool.result' && event.callId === callId);
  if (found?.type !== 'tool.result') {
    throw new Error(`应当有 ${callId} 的工具结果`);
  }
  return found;
}

function requestedNames(one: AgentFixture, index: number): readonly string[] {
  return (one.transport.requests[index]?.tools ?? []).map((tool) => tool.name);
}

describe('展开之后的下一步', () => {
  it('工具表含组内完整定义，入参 schema 逐字段等于原工具', async () => {
    const { one, result } = await run([load('c1', ['example-a']), textStep('好')]);

    expect(result.status).toBe('ok');
    expect(requestedNames(one, 0)).not.toContain('example_tool_a');
    const second = one.transport.requests[1]?.tools ?? [];
    expect(second.find((tool) => tool.name === 'example_tool_a')?.schema).toEqual(SCHEMA_A);
    expect(second.map((tool) => tool.name)).toContain('example_tool_b');
    // 新增的追加在末尾，已广告的保持原位。
    expect(second.slice(0, requestedNames(one, 0).length).map((tool) => tool.name)).toEqual(
      requestedNames(one, 0),
    );
    // 另一组没展开，仍不在表上。
    expect(second.map((tool) => tool.name)).not.toContain('example_tool_c');
  });

  it('节正文随加载结果送达，之后落一条全量 run.tools，顺序在下一条 assistant.message 之前', async () => {
    const { events, one } = await run([load('c1', ['example-a']), textStep('好')]);

    expect(resultOf(events, 'c1').output).toContain(SECTION_BODY);
    const tables = runToolsEvents(events);
    expect(tables).toHaveLength(2);
    expect(tables[1]?.expandedBy).toBe('c1');
    expect(toolNamesOf(tables[1] ?? { tools: [] })).toEqual(requestedNames(one, 1));

    const order = events.map((event) =>
      event.type === 'run.tools' && event.expandedBy !== undefined ? 'expanded' : event.type,
    );
    const resultAt = events.indexOf(resultOf(events, 'c1'));
    const expandedAt = order.indexOf('expanded');
    const nextAssistant = order.indexOf('assistant.message', resultAt);
    expect(resultAt).toBeLessThan(expandedAt);
    expect(expandedAt).toBeLessThan(nextAssistant);
  });

  it('缓存守卫开着时展开不抛 MODEL_CACHE_PREFIX_MUTATED，运行正常收场', async () => {
    const { result } = await run([
      load('c1', ['example-a']),
      toolStep([{ callId: 'c2', name: 'example_tool_a', input: { mode: 'first' } }]),
      textStep('好'),
    ]);

    expect(result.error?.code).not.toBe('MODEL_CACHE_PREFIX_MUTATED');
    expect(result.status).toBe('ok');
  });
});

describe('展开的边界情形', () => {
  it('未展开即调用延迟工具：不执行，回 invalid-input，不计失败预算', async () => {
    const { events, tools, result } = await run([
      toolStep([{ callId: 'c1', name: 'example_tool_a', input: { mode: 'first' } }]),
      textStep('好'),
    ]);

    expect(tools.a.inputs).toHaveLength(0);
    const refused = resultOf(events, 'c1');
    expect(refused.isError).toBe(true);
    expect(refused.code).toBe('invalid-input');
    expect(refused.output).toContain(GROUP_A.key);
    expect(result.status).toBe('ok');
  });

  it('同一步内展开两组：两条 run.tools，各自带触发它的 callId', async () => {
    const { events, one } = await run([
      toolStep([
        { callId: 'c1', name: LOAD_CAPABILITY_TOOL_NAME, input: { names: ['example-a'] } },
        { callId: 'c2', name: LOAD_CAPABILITY_TOOL_NAME, input: { names: ['example-b'] } },
      ]),
      textStep('好'),
    ]);

    const expanded = runToolsEvents(events).filter((event) => event.expandedBy !== undefined);
    expect(expanded.map((event) => event.expandedBy)).toEqual(['c1', 'c2']);
    expect(requestedNames(one, 1)).toEqual(
      expect.arrayContaining(['example_tool_a', 'example_tool_b', 'example_tool_c']),
    );
  });

  it('重复展开同一组：第二次只说已加载，不再送达正文、不再记 run.tools', async () => {
    const { events } = await run([
      load('c1', ['example-a']),
      load('c2', ['example-a']),
      textStep('好'),
    ]);

    expect(resultOf(events, 'c2').output).not.toContain(SECTION_BODY);
    expect(runToolsEvents(events).filter((event) => event.expandedBy !== undefined)).toHaveLength(
      1,
    );
  });

  it('未知组名：结果为错误、不展开任何东西', async () => {
    const { events } = await run([load('c1', ['no-such-group']), textStep('好')]);

    expect(resultOf(events, 'c1').isError).toBe(true);
    expect(runToolsEvents(events)).toHaveLength(1);
  });
});

describe('展开与预算、叫停、拦截器', () => {
  it('未展开即调用不计失败预算：预算只有 1 时运行照常收场', async () => {
    const { result, events } = await run(
      [
        toolStep([{ callId: 'c1', name: 'example_tool_a', input: { mode: 'first' } }]),
        textStep('好'),
      ],
      { maxToolFailures: 1 },
    );

    expect(resultOf(events, 'c1').code).toBe('invalid-input');
    expect(result.status).toBe('ok');
  });

  it('该步被叫停时不展开：没有第二条 run.tools', async () => {
    const { result, events } = await run(
      [
        toolStep([
          { callId: 'c1', name: LOAD_CAPABILITY_TOOL_NAME, input: { names: ['example-a'] } },
          { callId: 'c2', name: 'example_never_ran' },
        ]),
        textStep('好'),
      ],
      { extraTools: [failingTool('example_never_ran', 'sandbox-unavailable')] },
    );

    expect(result.status).not.toBe('ok');
    expect(runToolsEvents(events)).toHaveLength(1);
  });

  it('前置拦截器替换了加载结果：正文没送达，组内工具不广告', async () => {
    const { one, events } = await run(
      [load('c1', ['example-a']), textStep('好')],
      {},
      (fixtureOf) => {
        fixtureOf.runtime.registry.events.use<ToolPreExecutePayload, Promise<ToolPreDecision>>(
          TOOLS_PRE_EXECUTE,
          async (payload, next) =>
            payload.call.name === LOAD_CAPABILITY_TOOL_NAME
              ? { kind: 'substitute', result: { ok: true, output: '来自缓存' } }
              : next(),
        );
      },
    );

    expect(resultOf(events, 'c1').output).not.toContain(SECTION_BODY);
    expect(requestedNames(one, 1)).not.toContain('example_tool_a');
    expect(runToolsEvents(events)).toHaveLength(1);
  });

  it('同一步里两次加载同一组：两次都送达正文（「已加载」以循环的广告集合为准），只展开一次', async () => {
    const { events } = await run([
      toolStep([
        { callId: 'c1', name: LOAD_CAPABILITY_TOOL_NAME, input: { names: ['example-a'] } },
        { callId: 'c2', name: LOAD_CAPABILITY_TOOL_NAME, input: { names: ['example-a'] } },
      ]),
      textStep('好'),
    ]);

    expect(resultOf(events, 'c1').output).toContain(SECTION_BODY);
    expect(resultOf(events, 'c2').output).toContain(SECTION_BODY);
    expect(runToolsEvents(events).filter((event) => event.expandedBy !== undefined)).toHaveLength(
      1,
    );
  });
});
