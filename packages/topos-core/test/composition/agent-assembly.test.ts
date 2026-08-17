import { afterEach, describe, expect, it } from 'vitest';

import {
  beginRun,
  createAgent,
  createProcessContext,
  createToolSuite,
  isCompositionError,
  openSessionContext,
  openWorkspaceContext,
} from '@/composition/index';
import { TRUNCATION_MARKER } from '@/store';
import { ARTIFACT_TOOL_NAMES, CONTEXT_TOOL_NAMES, DEFAULT_TOOL_NAMES } from '@/tools/index';
import { ASK_TOOL_NAME } from '@/security/index';
import type { SkillSource } from '@/tools/ports';
import type { Tool } from '@/tools/types';

import { textStep, toolStep, userInput } from '../loop/support';
import {
  fakeSandbox,
  makeAgentFixture,
  type AgentFixture,
} from '../integration/support/agent-fixture';
import { dropHome, makeHome } from './support';

/**
 * 组合根把循环、工具面与审批装配起来之后，**接缝还得是接缝**。
 *
 * 这一条最容易在装配阶段丢掉：把实现直接 `new` 在装配函数里，配置项就变成了摆设，
 * 而"换成远程沙箱""换个端点"这类承诺要到真的去换的那天才发现兑现不了。
 * 因此本文件逐个接缝地问同一个问题——**传进去的那一个，是不是真的被用上了**。
 */
let fixture: AgentFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

const NOOP_TOOL: Tool = {
  name: 'HostTool',
  description: '宿主自己的工具',
  inputSchema: { type: 'object', properties: {} },
  execute: async () => ({ ok: true, output: '宿主工具跑过了' }),
};

describe('组合根装配 agent：工具面', () => {
  it('内置工具表按 design 的顺序装齐，且不含任何子代理类入口', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const suite = createToolSuite(fixture.run, {
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
    });

    // 产物三件套不在 `DEFAULT_TOOL_NAMES` 里（它们要一份工作区级的资料库，
    // 装配点在组合根），但缺省装上——交付面是任务的正常组成部分。
    expect(suite.tools.map((tool) => tool.name)).toEqual([
      ...DEFAULT_TOOL_NAMES,
      ...CONTEXT_TOOL_NAMES,
      ...ARTIFACT_TOOL_NAMES,
    ]);
  });

  it('宿主接管交付面时可以关掉产物三件套，其余工具一个不少', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const suite = createToolSuite(fixture.run, {
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
      artifactTools: false,
    });

    expect(suite.tools.map((tool) => tool.name)).toEqual([
      ...DEFAULT_TOOL_NAMES,
      ...CONTEXT_TOOL_NAMES,
    ]);
  });

  it('没有应答通道就不注册提问工具——模型看不见一个永远等不到回答的选项', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const base = { deploymentMode: 'workspace-write', requiredEnforcement: 'full' } as const;

    const without = createToolSuite(fixture.run, base);
    const withChannel = createToolSuite(fixture.run, {
      ...base,
      ask: async () => ({ outcome: 'answered', value: '好' }),
    });

    expect(without.tools.map((tool) => tool.name)).not.toContain(ASK_TOOL_NAME);
    expect(withChannel.tools.map((tool) => tool.name)).toContain(ASK_TOOL_NAME);
  });

  it('宿主可以整体换掉工具表，也可以只追加自己的工具', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const base = { deploymentMode: 'workspace-write', requiredEnforcement: 'full' } as const;

    const replaced = createToolSuite(fixture.run, { ...base, tools: [NOOP_TOOL] });
    const appended = createToolSuite(fixture.run, { ...base, extraTools: [NOOP_TOOL] });

    // 产物三件套与 `ask_user` 同规矩：它们不属于「内置工具表」，因此整体替换
    // 换掉的是内置表，交付面照旧挂着——宿主要连它一起摘，用 `artifactTools: false`。
    expect(replaced.tools.map((tool) => tool.name)).toEqual([
      'HostTool',
      ...CONTEXT_TOOL_NAMES,
      ...ARTIFACT_TOOL_NAMES,
    ]);
    expect(appended.tools.map((tool) => tool.name)).toEqual([
      ...DEFAULT_TOOL_NAMES,
      ...CONTEXT_TOOL_NAMES,
      ...ARTIFACT_TOOL_NAMES,
      'HostTool',
    ]);
  });

  it('工作区根就是沙箱边界，且解析过——全局只此一份事实', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const suite = createToolSuite(fixture.run, {
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
    });

    expect(suite.policy.workspaceRoot).toBe(fixture.workspace.scope.root);
    expect(suite.policy.sessionId).toBe(fixture.session.sessionId);
    expect(suite.modeSource).toBe('deployment');
  });

  it('模式优先级在装配处就生效：本次批准的模式盖过会话与部署默认', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const suite = createToolSuite(fixture.run, {
      deploymentMode: 'read-only',
      sessionMode: 'workspace-write',
      approvedMode: 'read-only',
      requiredEnforcement: 'full',
    });

    expect(suite.policy.mode).toBe('read-only');
    expect(suite.modeSource).toBe('approval');
  });

  it('「先读后写」登记册一次运行一份：换一次运行，读过的记录不跟着走', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const base = { deploymentMode: 'workspace-write', requiredEnforcement: 'full' } as const;

    const first = createToolSuite(fixture.run, base);
    const second = createToolSuite(fixture.run, base);

    // 两次装配各拿一份：登记册若是共享的，昨天读过的文件今天还算读过，
    // 而它早就被别人改了——精确替换会匹配上一段过期认知里的内容。
    expect(first.context.ledger).not.toBe(second.context.ledger);
    // 端口本身则是共享的：它们是主机事实，与运行无关。
    expect(first.context.fs).toBe(second.context.fs);
    expect(first.context.resolver).toBe(second.context.resolver);
  });
});

describe('组合根装配 agent：端点与审批', () => {
  it('没有端点就在装配处拒绝，而不是等第一次模型调用才炸', async () => {
    // 一个"忘了配端点"的进程：其余一切照常，装配得起来，但装不出 agent。
    const home = await makeHome('agent-no-transport');
    const runtime = createProcessContext({ home, sandbox: fakeSandbox() });
    const workspace = await openWorkspaceContext(runtime, { userId: 'u1', workspaceId: 'w1' });
    const session = openSessionContext(workspace, { sessionId: 's1' });
    const run = beginRun(session, { runId: 'r1' });
    const config = {
      modelName: 'm',
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
    } as const;

    const boom = (): unknown => createAgent(run, config);

    expect(boom).toThrow(/端点/);
    expect(isCompositionError(catchOf(boom), 'MODEL_TRANSPORT_MISSING')).toBe(true);
    // 但**装配进程本身照常成功**：没有端点不该让一个只想读日志的宿主连进程都起不来。
    expect(runtime.disposed).toBe(false);
    // 传进来的端点能顶上进程层的缺席——同一进程里对不同运行用不同端点就靠它。
    expect(() => createAgent(run, { ...config, transport: { id: 'per-run' } })).not.toThrow();

    run.dispose();
    workspace.dispose();
    runtime.dispose();
    await dropHome(home);
  });

  it('不注入边界判定器即没有任何调用需要审批——这是明知的选择，不是遗忘', async () => {
    fixture = await makeAgentFixture({
      attempts: [textStep('不需要任何工具。')],
    });

    const agent = fixture.agent();
    await agent.start({ input: userInput('随便说点什么') });

    expect(agent.gate.decisions).toEqual([]);
  });

  it('每一个可选配置都真的被接到下游，而不是接了个寂寞', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    const telemetry: Readonly<Record<string, string | number>>[] = [];
    const clock = (): number => 1_700_000_000_000;

    const agent = fixture.agent({
      telemetry: (fields) => telemetry.push(fields),
      // 关掉缓存：端点明确不支持时的正路。
      cache: false,
      // 关掉系统提示词：宿主自己往日志里写。
      systemPrompt: false,
      metadata: ['技能清单：无'],
      maxTurns: 3,
      maxToolFailures: 2,
      maxOutputTokens: 256,
      invariant: { mode: 'strict' },
      kindOf: () => 'other',
      now: clock,
      env: { PATH: '/usr/bin' },
      timeoutMs: 1_000,
      askTimeoutMs: 500,
      extraWritableRoots: [fixture.home],
      approvalTimeoutMs: 1_000,
    });
    const result = await agent.start({ input: userInput('说句话') });

    expect(result.status).toBe('ok');
    // 关掉系统提示词就真的一条都不落，而不是"看起来关了"。
    expect((await fixture.records()).some((event) => event.type === 'system.prompt')).toBe(false);
    // 遥测接上了：不接它就是观测黑洞。
    expect(telemetry.at(-1)?.['topos.model.name']).toBe('topos-test-model');
    // 关掉缓存后不再有断点，`topos.cache.read_tokens` 恒为 0 即可识别。
    expect(telemetry.at(-1)?.['topos.cache.enabled']).toBe(0);
    // 元数据随请求下发（缓存断点②的内容）。
    expect(fixture.transport.requests.at(-1)?.metadata).toEqual(['技能清单：无']);
    expect(fixture.transport.requests.at(-1)?.maxOutputTokens).toBe(256);
    // 额外可写根经解析后进了策略，不是原样塞进去的。
    expect(agent.policy.extraWritableRoots).toEqual([fixture.home]);
  });

  it('outputLimit 接的是溢出策略：超阈的工具输出在落进日志前就被截断了', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'c1', name: 'Bulk' }]), textStep('看完了')],
    });
    const full = 'x'.repeat(5_000);
    const agent = fixture.agent({
      outputLimit: 100,
      extraTools: [
        {
          name: 'Bulk',
          description: '吐一大坨',
          inputSchema: { type: 'object', properties: {} },
          // 工具自己不截断——截断是策略的事，这正是本用例要证明的。
          execute: async () => ({ ok: true, output: full }),
        },
      ],
    });

    await agent.start({ input: userInput('跑一下') });

    const results = (await fixture.records()).filter((event) => event.type === 'tool.result');
    expect(results).toHaveLength(1);
    const output = results[0]?.type === 'tool.result' ? results[0].output : '';
    expect(output).toContain(TRUNCATION_MARKER);
    expect(output.length).toBeLessThan(full.length);
  });

  it('spill: false 时输出原样进日志——宿主自己接管截断的那条路', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'c1', name: 'Bulk' }]), textStep('看完了')],
    });
    const full = 'x'.repeat(5_000);
    const agent = fixture.agent({
      spill: false,
      outputLimit: 100,
      extraTools: [
        {
          name: 'Bulk',
          description: '吐一大坨',
          inputSchema: { type: 'object', properties: {} },
          execute: async () => ({ ok: true, output: full }),
        },
      ],
    });

    await agent.start({ input: userInput('跑一下') });

    const results = (await fixture.records()).filter((event) => event.type === 'tool.result');
    const output = results[0]?.type === 'tool.result' ? results[0].output : '';
    expect(output).toBe(full);
    // 不溢出就没有定位符可回读，回读工具也就不该出现在模型眼前——
    // 一个每次调用都被白名单拒绝的选项，只会让模型反复试它。
    expect(agent.tools.map((tool) => tool.name)).not.toContain('blob_read');
  });

  it('已关闭的运行装配不出 agent：关掉的作用域不该还能开出新东西', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    fixture.run.dispose();

    const boom = (): unknown => fixture?.agent();

    expect(boom).toThrow(/已关闭/);
  });
});

describe('组合根装配 agent：技能来源随工作区', () => {
  it('技能来源可被宿主替换，且它是工作区级的资产', async () => {
    const skills: SkillSource = {
      load: async (name) => (name === 'demo' ? '# 技能正文' : null),
      list: async () => ['demo'],
    };
    fixture = await makeAgentFixture({
      attempts: [{ chunks: [] }],
    });

    // 换一个工作区就换一份技能来源；进程层没有它。
    const { openWorkspaceContext } = await import('@/composition/index');
    const other = await openWorkspaceContext(fixture.runtime, {
      userId: 'u1',
      workspaceId: 'w2',
      skills,
    });

    expect(await other.skills.list()).toEqual(['demo']);
    /*
     * 这里断的是**隔离**：`w2` 的技能不许串到 `w1` 去。
     *
     * 从前写的是 `toEqual([])`——那借的是"默认工作区恰好是空的"这个巧合，
     * 而不是隔离本身。包自带一批技能之后那个巧合没了，但要守的东西一个字没变。
     */
    expect(await fixture.workspace.skills.list()).not.toContain('demo');
    expect(Object.keys(fixture.runtime)).not.toContain('skills');
    other.dispose();
  });
});

/** 取一次调用抛出的东西。`expect().toThrow` 只看形状，拿不到实例做码断言。 */
function catchOf(fn: () => unknown): unknown {
  try {
    fn();
    return undefined;
  } catch (error: unknown) {
    return error;
  }
}
