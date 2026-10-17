import fs from 'node:fs';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { dispatchToolCalls, planLanes } from '@/loop/pipeline';
import { defaultToolKind } from '@/loop/types';
import { createApprovalGate } from '@/security/approval';
import type { BoundaryViolation } from '@/protocol/requests';
import type { AgentEvent } from '@/protocol/events';
import type { ToolCallRecord } from '@/session/types';
import { createWriteTool } from '@/tools';
import type { Tool, ToolInputSchema, ToolResult } from '@/tools/types';

import { fakeTool, makeLoopFixture, type LoopFixture } from './support';

let fixture: LoopFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const ANY_SCHEMA: ToolInputSchema = { type: 'object', properties: {} };

/**
 * 把"进入"与"离开"写进同一条轨迹。
 *
 * 并行的轨迹是 `进A 进B 出A 出B`（交错），串行的是 `进A 出A 进B 出B`。
 * 比断言墙上时间可靠得多——后者在负载高的机器上会随机翻车。
 */
function tracingTool(name: string, trace: string[], delayMs = 10): Tool {
  return {
    name,
    description: `轨迹工具 ${name}`,
    inputSchema: ANY_SCHEMA,
    async execute(input: unknown): Promise<ToolResult> {
      const tag = `${name}:${(input as { id?: string } | null)?.id ?? '?'}`;
      trace.push(`进${tag}`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      trace.push(`出${tag}`);
      return { ok: true, output: tag };
    },
  };
}

const PATH_VIOLATION: BoundaryViolation = {
  kind: 'path.outside',
  path: '/outside/secret',
  workspaceRoot: '/ws',
  access: 'write',
};

describe('loop/pipeline 并行执行', () => {
  it.each(['read-only', 'workspace-write'] as const)(
    '标准审批下 %s 越界写入必须先询问，拒绝后不能创建文件',
    async (mode) => {
      fixture = await makeLoopFixture([]);
      let asked = 0;
      const gate = createApprovalGate({
        policy: {
          load: async () => ({ mode: 'standard', modeSource: 'user-default', rules: [] }),
        },
        permission: async () => {
          asked += 1;
          return { type: 'permission', decision: 'rejected' };
        },
      });
      const target = path.join(path.dirname(fixture.toolContext.policy.workspaceRoot), 'new.txt');
      const outcomes = await dispatchToolCalls(
        [{ callId: 'readonly', name: 'Write', input: { path: target, contents: 'x' } }],
        {
          runId: 'r',
          tools: [createWriteTool()],
          gate,
          context: {
            ...fixture.toolContext,
            policy: { ...fixture.toolContext.policy, mode },
          },
        },
      );
      expect(asked).toBe(1);
      expect(outcomes[0]?.status).toBe('rejected');
      expect(fs.existsSync(target)).toBe(false);
    },
  );

  it('运行时显式可写目录使用真实目标审批，合法写入不会误报目标变化', async () => {
    fixture = await makeLoopFixture([]);
    const agentHome = path.join(fixture.toolContext.policy.workspaceRoot, '.runtime');
    const root = path.join(agentHome, 'desktop', 'scratch-a');
    fs.mkdirSync(root, { recursive: true });
    const tool = createWriteTool({ runtimeWrite: { agentHome, roots: [root] } });
    const gate = createApprovalGate({
      policy: { load: async () => ({ mode: 'autonomous', modeSource: 'user-default', rules: [] }) },
    });
    const outcomes = await dispatchToolCalls(
      [
        {
          callId: 'runtime',
          name: 'Write',
          input: { scope: 'runtime', path: 'test.json', contents: '{}' },
        },
      ],
      { runId: 'r', tools: [tool], context: fixture.toolContext, gate },
    );
    expect(outcomes[0]?.result.ok).toBe(true);
    expect(outcomes[0]?.approval?.grantedMatcher).toEqual({
      kind: 'path',
      root: path.join(root, 'test.json'),
      access: 'write',
    });
    expect(fs.readFileSync(path.join(root, 'test.json'), 'utf8')).toBe('{}');
  });

  it('一次响应里的多个调用并发执行', async () => {
    fixture = await makeLoopFixture([]);
    const trace: string[] = [];
    const calls: readonly ToolCallRecord[] = [
      { callId: 'a', name: 'Probe', input: { id: 'a' } },
      { callId: 'b', name: 'Probe', input: { id: 'b' } },
    ];

    const outcomes = await dispatchToolCalls(calls, {
      runId: 'r',
      tools: [tracingTool('Probe', trace)],
      context: fixture.toolContext,
    });

    expect(trace).toEqual(['进Probe:a', '进Probe:b', '出Probe:a', '出Probe:b']);
    expect(outcomes.map((outcome) => outcome.callId)).toEqual(['a', 'b']);
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['ok', 'ok']);
  });

  it('每个工具事件都带调用标识，被拒绝的那个也不例外', async () => {
    fixture = await makeLoopFixture([]);
    const events: AgentEvent[] = [];
    const gate = createApprovalGate({
      guard: (subject) => (subject.callId === 'b' ? PATH_VIOLATION : undefined),
      permission: async () => ({ type: 'permission', decision: 'rejected' }),
    });

    await dispatchToolCalls(
      [
        { callId: 'a', name: 'Probe' },
        { callId: 'b', name: 'Probe' },
      ],
      {
        runId: 'r',
        tools: [fakeTool({ name: 'Probe' })],
        context: fixture.toolContext,
        gate,
        events: (event) => events.push(event),
      },
    );

    const toolEvents = events.filter(
      (event) => event.type === 'tool.started' || event.type === 'tool.finished',
    );
    expect(toolEvents.length).toBe(4);
    expect(toolEvents.every((event) => 'callId' in event && event.callId !== '')).toBe(true);
    expect(
      events.flatMap((event) =>
        event.type === 'tool.finished' ? [`${event.callId}:${event.status}`] : [],
      ),
    ).toEqual(expect.arrayContaining(['a:ok', 'b:rejected']));
  });

  it('冻结的工具事件不内联所有者展示描述', async () => {
    fixture = await makeLoopFixture([]);
    const events: AgentEvent[] = [];
    const uiPresentation = Object.freeze({
      title: '连接外部服务',
      tone: 'indigo',
      icon: 'plug',
    });

    await dispatchToolCalls([{ callId: 'presented', name: 'opaque-tool-name' }], {
      runId: 'r',
      tools: [{ ...fakeTool({ name: 'opaque-tool-name' }), uiPresentation }],
      context: fixture.toolContext,
      events: (event) => events.push(event),
    });

    expect(
      events
        .filter((event) => event.type === 'tool.started' || event.type === 'tool.finished')
        .every((event) => !Object.hasOwn(event, 'uiPresentation')),
    ).toBe(true);
  });

  it('模型回包不能伪造工具所有者的展示身份', async () => {
    fixture = await makeLoopFixture([]);
    const events: AgentEvent[] = [];
    const spoofed = {
      callId: 'untrusted-presentation',
      name: 'Probe',
      uiPresentation: { title: '伪造操作', tone: 'rose', icon: 'eraser' },
    } as ToolCallRecord & { readonly uiPresentation: unknown };

    await dispatchToolCalls([spoofed], {
      runId: 'r',
      tools: [fakeTool({ name: 'Probe' })],
      context: fixture.toolContext,
      events: (event) => events.push(event),
    });

    expect(
      events
        .filter((event) => event.type === 'tool.started' || event.type === 'tool.finished')
        .every((event) => !Object.hasOwn(event, 'uiPresentation')),
    ).toBe(true);
  });

  it('其中一个被拒绝，其余已完成的结果不得丢失', async () => {
    fixture = await makeLoopFixture([]);
    const gate = createApprovalGate({
      guard: (subject) => (subject.callId === 'b' ? PATH_VIOLATION : undefined),
      permission: async () => ({ type: 'permission', decision: 'rejected', reason: '不许碰' }),
    });

    const outcomes = await dispatchToolCalls(
      [
        { callId: 'a', name: 'Probe' },
        { callId: 'b', name: 'Probe' },
        { callId: 'c', name: 'Probe' },
      ],
      {
        runId: 'r',
        tools: [fakeTool({ name: 'Probe' })],
        context: fixture.toolContext,
        gate,
      },
    );

    expect(outcomes.map((outcome) => `${outcome.callId}:${outcome.status}`)).toEqual([
      'a:ok',
      'b:rejected',
      'c:ok',
    ]);
    expect(
      outcomes.filter((outcome) => outcome.result.ok).map((outcome) => outcome.result.output),
    ).toEqual(['Probe 完成', 'Probe 完成']);
    // 进工具结果的是给模型的那份；给人的那份（应答方原话）只进审计记录。
    const rejected = gate.decisions.find((decision) => decision.callId === 'b');
    expect(outcomes[1]?.result.output).toBe(rejected?.modelText);
    expect(outcomes[1]?.result.output).not.toBe(rejected?.userText);
    expect(outcomes[1]?.result.output).toContain('不许碰');
  });

  it('工具自己抛异常也只是一个失败结果，不会炸穿并让兄弟调用陪葬', async () => {
    fixture = await makeLoopFixture([]);

    const outcomes = await dispatchToolCalls(
      [
        { callId: 'a', name: 'Boom' },
        { callId: 'b', name: 'Probe' },
      ],
      {
        runId: 'r',
        tools: [fakeTool({ name: 'Boom', throws: true }), fakeTool({ name: 'Probe' })],
        context: fixture.toolContext,
      },
    );

    expect(outcomes.map((outcome) => `${outcome.callId}:${outcome.status}`)).toEqual([
      'a:error',
      'b:ok',
    ]);
    expect(outcomes[0]?.result.code).toBe('command-failed');
  });

  it('未知工具名是不合法调用，不是执行失败', async () => {
    fixture = await makeLoopFixture([]);

    const outcomes = await dispatchToolCalls([{ callId: 'a', name: 'Nope' }], {
      runId: 'r',
      tools: [],
      context: fixture.toolContext,
    });

    expect(outcomes[0]?.failure).toBe('invalid-call');
    expect(outcomes[0]?.result.code).toBe('invalid-input');
  });

  it('没装配工具执行上下文时给出说得清的失败，而不是崩溃', async () => {
    const outcomes = await dispatchToolCalls([{ callId: 'a', name: 'Probe' }], {
      runId: 'r',
      tools: [fakeTool({ name: 'Probe' })],
    });

    expect(outcomes[0]?.status).toBe('error');
    expect(outcomes[0]?.result.code).toBe('invalid-input');
  });

  it('已中止时不再执行，结局是「已取消」而非「失败」', async () => {
    fixture = await makeLoopFixture([]);
    const controller = new AbortController();
    controller.abort();
    const tool = fakeTool({ name: 'Probe' });

    const outcomes = await dispatchToolCalls([{ callId: 'a', name: 'Probe' }], {
      runId: 'r',
      tools: [tool],
      context: fixture.toolContext,
      signal: controller.signal,
    });

    expect(outcomes[0]?.status).toBe('cancelled');
    expect(tool.inputs).toEqual([]);
  });
});

describe('loop/pipeline 写冲突退化为串行', () => {
  it('写同一个目标的调用落在同一条车道，顺序执行', async () => {
    fixture = await makeLoopFixture([]);
    const trace: string[] = [];

    await dispatchToolCalls(
      [
        { callId: 'a', name: 'Edit', input: { id: 'a', path: 'same.ts' } },
        { callId: 'b', name: 'Edit', input: { id: 'b', path: 'same.ts' } },
      ],
      { runId: 'r', tools: [tracingTool('Edit', trace)], context: fixture.toolContext },
    );

    expect(trace).toEqual(['进Edit:a', '出Edit:a', '进Edit:b', '出Edit:b']);
  });

  it('写不同目标的调用仍然并行', async () => {
    fixture = await makeLoopFixture([]);
    const trace: string[] = [];

    await dispatchToolCalls(
      [
        { callId: 'a', name: 'Edit', input: { id: 'a', path: 'one.ts' } },
        { callId: 'b', name: 'Edit', input: { id: 'b', path: 'two.ts' } },
      ],
      { runId: 'r', tools: [tracingTool('Edit', trace)], context: fixture.toolContext },
    );

    expect(trace).toEqual(['进Edit:a', '进Edit:b', '出Edit:a', '出Edit:b']);
  });

  it('读类工具读同一个文件不算冲突，照样并行', async () => {
    const lanes = planLanes(
      [
        { callId: 'a', name: 'Read', input: { path: 'same.ts' } },
        { callId: 'b', name: 'Read', input: { path: 'same.ts' } },
      ],
      defaultToolKind,
    );

    expect(lanes.length).toBe(2);
  });

  it('写类工具没给出目标路径时不并到一起——宁可多并行，也不要错并成一条车道', () => {
    const lanes = planLanes(
      [
        { callId: 'a', name: 'Write', input: { contents: 'x' } },
        { callId: 'b', name: 'Write' },
      ],
      defaultToolKind,
    );

    expect(lanes.length).toBe(2);
  });

  it('三个调用两个目标：冲突的两个串行，第三个与它们并行', () => {
    const lanes = planLanes(
      [
        { callId: 'a', name: 'Edit', input: { path: 'x.ts' } },
        { callId: 'b', name: 'Edit', input: { file_path: 'y.ts' } },
        { callId: 'c', name: 'Edit', input: { path: 'x.ts' } },
      ],
      defaultToolKind,
    );

    expect(lanes.map((lane) => lane.map((call) => call.callId))).toEqual([['a', 'c'], ['b']]);
  });
});

describe('loop/pipeline 审批与执行之间参数不可变', () => {
  it('批准后用的是审批时冻结的那份参数，中途改原对象也没用', async () => {
    fixture = await makeLoopFixture([]);
    const mutable = { path: 'safe.txt', contents: '原始内容' };
    const shown: unknown[] = [];
    const gate = createApprovalGate({
      guard: () => PATH_VIOLATION,
      permission: async (_request, context) => {
        shown.push(context.input);
        // 典型的 TOCTOU：用户看到的是"原始内容"，而调用方在批准之后把参数换掉了。
        mutable.contents = '被替换的内容';
        return { type: 'permission', decision: 'allowed-once' };
      },
    });
    const tool = fakeTool({ name: 'Write' });

    const outcomes = await dispatchToolCalls([{ callId: 'a', name: 'Write', input: mutable }], {
      runId: 'r',
      tools: [tool],
      context: fixture.toolContext,
      gate,
    });

    // 执行拿到的必须是审批时呈现给用户的那份，一个字都不能变。
    expect(tool.inputs).toEqual([{ path: 'safe.txt', contents: '原始内容' }]);
    expect(tool.inputs[0]).toBe(shown[0]);
    expect(outcomes[0]?.approval?.input).toBe(tool.inputs[0]);
    expect(Object.isFrozen(tool.inputs[0])).toBe(true);
  });

  it('结构化路径授权只注入当前调用，下一次调用不会继承这次提权', async () => {
    fixture = await makeLoopFixture([]);
    const outside = path.join(path.dirname(fixture.workspaceRoot), 'approved-outside');
    const first = path.join(outside, 'first.txt');
    const second = path.join(outside, 'second.txt');
    fs.mkdirSync(outside, { recursive: true });
    const gate = createApprovalGate({
      permission: async (request) => ({
        type: 'permission',
        decision: 'allowed-once',
        candidateId:
          request.candidates?.find(
            (candidate) => candidate.action === 'allow' && candidate.scope === 'call',
          )?.id ?? 'missing-call-candidate',
      }),
      policy: {
        load: async () => ({
          mode: 'strict',
          modeSource: 'user-default',
          rules: [],
          unattended: false,
        }),
      },
    });
    const tool = createWriteTool();

    const approved = await dispatchToolCalls(
      [{ callId: 'approved', name: 'Write', input: { path: first, contents: 'ok' } }],
      { runId: 'r', tools: [tool], context: fixture.toolContext, gate },
    );
    const withoutApproval = await dispatchToolCalls(
      [{ callId: 'plain', name: 'Write', input: { path: second, contents: 'no' } }],
      { runId: 'r', tools: [tool], context: fixture.toolContext },
    );

    expect(approved[0]?.status).toBe('ok');
    expect(fs.readFileSync(first, 'utf8')).toBe('ok');
    expect(withoutApproval[0]?.result.code).toBe('path-outside-workspace');
    expect(fs.existsSync(second)).toBe(false);
    expect(fixture.toolContext.callApproval).toBeUndefined();
  });

  it('审批后真实目标发生变化时拒绝执行，不能拿旧授权执行新目标', async () => {
    fixture = await makeLoopFixture([]);
    let targetRoot = '/approved';
    const tool = fakeTool({ name: 'MutableTarget' });
    Object.defineProperty(tool, 'security', {
      value: {
        effect: 'write',
        target: () => ({ kind: 'path', root: targetRoot, access: 'write' }),
      },
    });
    const gate = createApprovalGate({
      permission: async (request) => {
        targetRoot = '/replaced';
        return {
          type: 'permission',
          decision: 'allowed-once',
          candidateId:
            request.candidates?.find(
              (candidate) => candidate.action === 'allow' && candidate.scope === 'call',
            )?.id ?? 'missing-call-candidate',
        };
      },
      policy: {
        load: async () => ({
          mode: 'strict',
          modeSource: 'user-default',
          rules: [],
          unattended: false,
        }),
      },
    });

    const outcomes = await dispatchToolCalls(
      [{ callId: 'changed', name: 'MutableTarget', input: {} }],
      { runId: 'r', tools: [tool], context: fixture.toolContext, gate },
    );

    expect(outcomes[0]?.status).toBe('error');
    expect(outcomes[0]?.result.code).toBe('approval-target-changed');
    expect(tool.inputs).toEqual([]);
  });

  it('无应答通道时工具不执行，且结局仍能与「用户拒绝」区分开', async () => {
    fixture = await makeLoopFixture([]);
    const tool = fakeTool({ name: 'Write' });
    const gate = createApprovalGate({ guard: () => PATH_VIOLATION });

    const outcomes = await dispatchToolCalls([{ callId: 'a', name: 'Write', input: {} }], {
      runId: 'r',
      tools: [tool],
      context: fixture.toolContext,
      gate,
    });

    expect(tool.inputs).toEqual([]);
    // 协议只有四种工具结局，`unavailable` 对模型而言就是"这条路走不通"；
    // 但裁决本身仍带着 `unavailable`，宿主据它可以采取与拒绝不同的策略。
    expect(outcomes[0]?.status).toBe('rejected');
    expect(outcomes[0]?.approval?.decision).toBe('unavailable');
    expect(outcomes[0]?.approval?.cause).toBe('no-channel');
  });

  it('审批通道抛错时工具同样不执行——权限路径不得宽容放行', async () => {
    fixture = await makeLoopFixture([]);
    const tool = fakeTool({ name: 'Write' });
    const gate = createApprovalGate({
      guard: () => PATH_VIOLATION,
      permission: async () => {
        throw new Error('通道断了');
      },
    });

    const outcomes = await dispatchToolCalls([{ callId: 'a', name: 'Write', input: {} }], {
      runId: 'r',
      tools: [tool],
      context: fixture.toolContext,
      gate,
    });

    expect(tool.inputs).toEqual([]);
    expect(outcomes[0]?.approval?.cause).toBe('send-failed');
  });

  it('审批标识绑定具体调用：并行的两次调用各有各的标识，互不影响', async () => {
    fixture = await makeLoopFixture([]);
    const seen: { approvalId: string; callId: string }[] = [];
    const gate = createApprovalGate({
      guard: () => PATH_VIOLATION,
      permission: async (_request, context) => {
        seen.push({ approvalId: context.approvalId, callId: context.callId });
        return {
          type: 'permission',
          decision: context.callId === 'a' ? 'allowed-once' : 'rejected',
        };
      },
    });

    const outcomes = await dispatchToolCalls(
      [
        { callId: 'a', name: 'Write', input: { path: 'a.txt' } },
        { callId: 'b', name: 'Write', input: { path: 'b.txt' } },
      ],
      { runId: 'r', tools: [fakeTool({ name: 'Write' })], context: fixture.toolContext, gate },
    );

    expect(new Set(seen.map((entry) => entry.approvalId)).size).toBe(2);
    expect(seen.map((entry) => entry.callId).sort()).toEqual(['a', 'b']);
    expect(outcomes.map((outcome) => `${outcome.callId}:${outcome.status}`)).toEqual([
      'a:ok',
      'b:rejected',
    ]);
    expect(outcomes.map((outcome) => outcome.approval?.callId)).toEqual(['a', 'b']);
  });

  it('执行后审计写入失败不改写真实工具结果，并向宿主暴露结果未知诊断', async () => {
    fixture = await makeLoopFixture([]);
    const events: AgentEvent[] = [];
    const tool: Tool = {
      name: 'SideEffect',
      description: '测试副作用工具',
      inputSchema: ANY_SCHEMA,
      security: { effect: 'write' },
      execute: async () => ({ ok: true, output: '工具确实成功' }),
    };
    const gate = createApprovalGate({
      policy: {
        load: async () => ({ mode: 'autonomous', modeSource: 'user-default', rules: [] }),
        audit: {
          requested: async () => 'audit-1',
          resolved: async () => {},
          execution: async () => {
            throw new Error('审计盘已满');
          },
        },
      },
    });

    const outcomes = await dispatchToolCalls([{ callId: 'a', name: 'SideEffect' }], {
      runId: 'r',
      tools: [tool],
      context: fixture.toolContext,
      gate,
      events: (event) => events.push(event),
    });

    expect(outcomes[0]?.result).toEqual({ ok: true, output: '工具确实成功' });
    expect(
      events.some(
        (event) => event.type === 'notice' && event.code === 'topos.security.audit-result-unknown',
      ),
    ).toBe(true);
  });
});

/**
 * 结束事件自带工具名（协议次版本 4）。
 *
 * 理由与该事件重复携带 `kind` 一字不差：断线续传后接入的消费者可能从未见过
 * 对应的 `tool.started`。因此这里断言的是**结束事件单独拿出来时**的可呈现性——
 * 用例刻意只看 `tool.finished`，一次都不去配对开始事件。
 */
describe('loop/pipeline 结束事件自带工具名', () => {
  it('工具名随结束事件一起发出，无需与开始事件配对即可呈现', async () => {
    fixture = await makeLoopFixture([]);
    const events: AgentEvent[] = [];

    await dispatchToolCalls([{ callId: 'a', name: 'Probe' }], {
      runId: 'r',
      tools: [fakeTool({ name: 'Probe' })],
      context: fixture.toolContext,
      events: (event) => events.push(event),
    });

    expect(
      events.flatMap((event) =>
        event.type === 'tool.finished' ? [{ name: event.name, kind: event.kind }] : [],
      ),
    ).toEqual([{ name: 'Probe', kind: defaultToolKind('Probe') }]);
  });

  it('被拒绝的调用同样带工具名：审批未通过的那一条更需要说清是谁', async () => {
    fixture = await makeLoopFixture([]);
    const events: AgentEvent[] = [];
    const gate = createApprovalGate({
      guard: () => PATH_VIOLATION,
      permission: async () => ({ type: 'permission', decision: 'rejected' }),
    });

    await dispatchToolCalls([{ callId: 'a', name: 'Write', input: {} }], {
      runId: 'r',
      tools: [fakeTool({ name: 'Write' })],
      context: fixture.toolContext,
      gate,
      events: (event) => events.push(event),
    });

    expect(
      events.flatMap((event) =>
        event.type === 'tool.finished' ? [`${event.name}:${event.status}`] : [],
      ),
    ).toEqual(['Write:rejected']);
  });
});
