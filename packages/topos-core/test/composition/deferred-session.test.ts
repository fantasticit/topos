/**
 * 会话级展开状态（D2）：从**投影后的模型历史**推导，压缩摘掉那条结果后自动回到未展开。
 *
 * 两层：纯函数用记录好的事件流重放（不起运行）；端到端用同一个会话连跑三次运行。
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { beginRun, createAgent, type AgentConfig, type RunContext } from '@/composition/index';
import { expandedGroupsOf } from '@/composition/deferred-session';
import { LOAD_CAPABILITY_TOOL_NAME } from '@/composition/deferred-tools';
import type { Disposer } from '@/registry/disposer';
import { deriveMessages } from '@/session/derive';
import { registerModelVisibleEvent } from '@/session/model-visible';
import type { ExtensionEvent, SessionEvent } from '@/session/types';
import type { StoredRecord } from '@/store/types';

import { textStep, toolStep, userInput } from '../loop/support';
import { makeAgentFixture, type AgentFixture } from '../integration/support/agent-fixture';

import {
  GROUP_A,
  GROUP_B,
  SECTION_BODY,
  pluginSectionDir,
  pluginTools,
  type SectionScratch,
} from './deferred-support';

/** 一条「顶掉前缀」的摘要，形态与压缩摘要一样：`replace` + 遮蔽边界。 */
const DIGEST = 'topos-test.deferred-digest';
let registered: Disposer | undefined;

beforeAll(() => {
  registered = registerModelVisibleEvent<ExtensionEvent>(DIGEST, (event) => ({
    kind: 'replace',
    role: 'user',
    replacesThroughSeq: Number(event.payload.replacesThroughSeq),
    content: [{ kind: 'text', text: String(event.payload.text) }],
  }));
});

afterAll(() => {
  registered?.();
});

const KEYS: ReadonlyMap<string, readonly string[]> = new Map([
  [GROUP_A.key, GROUP_A.toolNames],
  [GROUP_B.key, GROUP_B.toolNames],
]);

function recorded(events: readonly SessionEvent[]): readonly StoredRecord<SessionEvent>[] {
  return events.map((value, offset) => ({ seq: offset + 1, value }));
}

function loadCall(callId: string, names: readonly string[]): SessionEvent {
  return {
    type: 'assistant.message',
    toolCalls: [{ callId, name: LOAD_CAPABILITY_TOOL_NAME, input: { names } }],
  };
}

function loadResult(callId: string, isError = false): SessionEvent {
  return { type: 'tool.result', callId, name: LOAD_CAPABILITY_TOOL_NAME, output: '…', isError };
}

describe('纯函数：从投影历史推导已展开集合', () => {
  it('成功的加载调用算展开，失败的不算，未激活的组名不算', () => {
    const events: SessionEvent[] = [
      { type: 'user.message', text: '开始' },
      loadCall('c1', [GROUP_A.key, 'not-active']),
      loadResult('c1'),
      loadCall('c2', [GROUP_B.key]),
      loadResult('c2', true),
    ];
    const history = deriveMessages('s1', recorded(events));
    const restored = expandedGroupsOf(history.messages, KEYS);
    expect([...restored.advertised]).toEqual([GROUP_A.key]);
    expect([...restored.documented]).toEqual([GROUP_A.key]);
  });

  it('未加载就直接调组内工具、被拒：不算展开（说明从未送达）', () => {
    const events: SessionEvent[] = [
      { type: 'user.message', text: '开始' },
      {
        type: 'assistant.message',
        toolCalls: [{ callId: 'c1', name: 'example_tool_a', input: { mode: 'first' } }],
      },
      {
        type: 'tool.result',
        callId: 'c1',
        name: 'example_tool_a',
        output: '需先加载',
        isError: true,
        code: 'invalid-input',
      },
    ];
    const history = deriveMessages('s1', recorded(events));
    expect(expandedGroupsOf(history.messages, KEYS).advertised.size).toBe(0);
  });

  it('加载结果被压缩摘掉、但历史里还有组内工具的成功调用：在表上，说明却不算在历史里', () => {
    const events: SessionEvent[] = [
      { type: 'user.message', text: '开始' },
      loadCall('c1', [GROUP_A.key]),
      loadResult('c1'),
      {
        type: 'extension',
        extType: DIGEST,
        payload: { text: '此前的摘要', replacesThroughSeq: 3 },
      },
      {
        type: 'assistant.message',
        toolCalls: [{ callId: 'c2', name: 'example_tool_a', input: { mode: 'first' } }],
      },
      { type: 'tool.result', callId: 'c2', name: 'example_tool_a', output: '完成' },
    ];
    const history = deriveMessages('s1', recorded(events));
    const restored = expandedGroupsOf(history.messages, KEYS);
    expect([...restored.advertised]).toEqual([GROUP_A.key]);
    expect(restored.documented.size).toBe(0);
  });

  it('压缩摘掉那条结果之后回到未展开（原始日志里它仍在）', () => {
    const events: SessionEvent[] = [
      { type: 'user.message', text: '开始' },
      loadCall('c1', [GROUP_A.key]),
      loadResult('c1'),
      {
        type: 'extension',
        extType: DIGEST,
        payload: { text: '此前的摘要', replacesThroughSeq: 3 },
      },
    ];
    const history = deriveMessages('s1', recorded(events));
    expect(expandedGroupsOf(history.messages, KEYS).advertised.size).toBe(0);
  });
});

let fixture: AgentFixture | undefined;
let sections: SectionScratch | undefined;
const extraRuns: RunContext[] = [];

afterEach(async () => {
  for (const one of extraRuns.splice(0)) {
    one.dispose();
  }
  await fixture?.cleanup();
  await sections?.cleanup();
  fixture = undefined;
  sections = undefined;
});

function config(): AgentConfig {
  const tools = pluginTools();
  return {
    modelName: 'topos-test-model',
    deploymentMode: 'workspace-write',
    requiredEnforcement: 'full',
    retry: { baseDelayMs: 0, sleep: async () => {} },
    bashTool: false,
    extraTools: [tools.a, tools.b, tools.c],
    deferredToolGroups: [GROUP_A, GROUP_B],
  };
}

async function nextRun(
  one: AgentFixture,
  runId: string,
  text: string,
  extra: Partial<AgentConfig> = {},
): Promise<void> {
  const run = beginRun(one.session, { runId });
  extraRuns.push(run);
  await createAgent(run, { ...config(), ...extra }).start({ input: userInput(text) });
}

function requested(one: AgentFixture, index: number): readonly string[] {
  return (one.transport.requests[index]?.tools ?? []).map((tool) => tool.name);
}

describe('端到端：同一会话的下一次运行', () => {
  it('恢复出来的组内工具按上一次运行的展开顺序排在表尾：新运行首步的表与上一步逐项相同', async () => {
    sections = await pluginSectionDir();
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          { callId: 'c1', name: LOAD_CAPABILITY_TOOL_NAME, input: { names: [GROUP_B.key] } },
        ]),
        toolStep([
          { callId: 'c2', name: LOAD_CAPABILITY_TOOL_NAME, input: { names: [GROUP_A.key] } },
        ]),
        textStep('好'),
        textStep('第二次'),
      ],
      promptDirs: sections.dirs,
    });
    await createAgent(fixture.run, config()).start({ input: userInput('开始') });
    await nextRun(fixture, 'r2', '继续');

    // 全集顺序是 a、b、c；上一次运行先展开乙再展开甲，表尾是 c、a、b。
    expect(requested(fixture, 2).slice(-3)).toEqual([
      'example_tool_c',
      'example_tool_a',
      'example_tool_b',
    ]);
    expect(requested(fixture, 3)).toEqual(requested(fixture, 2));
  });

  it('上一次运行展开过的组从第一步就在表上；压缩之后的运行回到未展开', async () => {
    sections = await pluginSectionDir();
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          { callId: 'c1', name: LOAD_CAPABILITY_TOOL_NAME, input: { names: [GROUP_A.key] } },
        ]),
        textStep('好'),
        textStep('第二次'),
        textStep('第三次'),
      ],
      promptDirs: sections.dirs,
    });
    await createAgent(fixture.run, config()).start({ input: userInput('开始') });

    await nextRun(fixture, 'r2', '继续');
    expect(requested(fixture, 2)).toContain('example_tool_a');
    expect(requested(fixture, 2)).not.toContain('example_tool_c');

    const records = await fixture.session.log.records();
    const through = records.at(-1)?.seq ?? 0;
    await fixture.session.log.append([
      {
        type: 'extension',
        extType: DIGEST,
        payload: { text: '此前的摘要', replacesThroughSeq: through },
      },
    ]);
    await nextRun(fixture, 'r3', '再继续');
    expect(requested(fixture, 3)).not.toContain('example_tool_a');
    expect(requested(fixture, 3)).toContain(LOAD_CAPABILITY_TOOL_NAME);
  });
});

describe('端到端：只靠组内工具调用恢复的组，再加载仍送达正文', () => {
  it('加载结果被压缩摘掉、组内工具的成功调用还在：下一次运行它在表上，再加载拿到的是正文', async () => {
    sections = await pluginSectionDir();
    fixture = await makeAgentFixture({
      attempts: [
        toolStep([
          { callId: 'c1', name: LOAD_CAPABILITY_TOOL_NAME, input: { names: [GROUP_A.key] } },
        ]),
        toolStep([{ callId: 'c2', name: 'example_tool_a', input: { mode: 'first' } }]),
        textStep('好'),
        toolStep([
          { callId: 'c3', name: LOAD_CAPABILITY_TOOL_NAME, input: { names: [GROUP_A.key] } },
        ]),
        textStep('第二次'),
      ],
      promptDirs: sections.dirs,
    });
    await createAgent(fixture.run, config()).start({ input: userInput('开始') });
    const records = await fixture.session.log.records();
    const loaded = records.find(
      ({ value }) => value.type === 'tool.result' && value.callId === 'c1',
    );
    await fixture.session.log.append([
      {
        type: 'extension',
        extType: DIGEST,
        payload: { text: '此前的摘要', replacesThroughSeq: loaded?.seq ?? 0 },
      },
    ]);
    await nextRun(fixture, 'r2', '继续');

    expect(requested(fixture, 3)).toContain('example_tool_a');
    const again = (await fixture.records()).find(
      (event) => event.type === 'tool.result' && event.callId === 'c3',
    );
    expect(again?.type === 'tool.result' ? again.output : '').toContain(SECTION_BODY);
  });
});

describe('退回留痕：同一会话里同组同原因只记一次', () => {
  it('连跑两次运行，退回原因只落在第一次的 run.tools 上', async () => {
    sections = await pluginSectionDir();
    fixture = await makeAgentFixture({
      attempts: [textStep('好'), textStep('第二次')],
      promptDirs: sections.dirs,
    });
    const rejected = { deferredToolGroupRejections: [{ group: GROUP_A, reason: '示例原因' }] };
    await createAgent(fixture.run, { ...config(), ...rejected }).start({
      input: userInput('开始'),
    });
    await nextRun(fixture, 'r2', '继续', rejected);

    const recorded = (await fixture.records()).flatMap((event) =>
      event.type === 'run.tools' ? [(event.deferredFallbacks ?? []).length] : [],
    );
    expect(recorded).toEqual([1, 0]);
  });
});
