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
import { DEFAULT_TOOL_KINDS } from '@/loop/index';
import { DEFAULT_TOOL_NAMES } from '@/tools/index';
import { ASK_TOOL_NAME } from '@/security/index';
import type { Tool } from '@/tools/types';
import {
  TOOL_PRESENTATION_RECEIPT_TYPE,
  toolPresentationReceiptOf,
} from '@/protocol/tool-presentation';
import { replayEvents } from '@/session/replay';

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
  it('core 的缺省类别表只包含 core 自带工具', () => {
    expect(DEFAULT_TOOL_KINDS).toEqual({
      Read: 'read',
      Write: 'write',
      Edit: 'write',
      Glob: 'search',
      Grep: 'search',
      Bash: 'exec',
      PowerShell: 'exec',
      ask_user: 'ask',
    });
  });

  it('内置工具表按 design 的顺序装齐，且不含任何子代理类入口', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });

    const suite = createToolSuite(fixture.run, {
      deploymentMode: 'workspace-write',
      requiredEnforcement: 'full',
    });

    /*
     * **core 自己装出来的就是内置表本身，一个字都不多。**
     *
     * `blob_read`、产物三件套（`artifact_*`）都不在这里：前者随溢出搬去了
     * `@topos/plugin-context`，后者随交付面搬去了 `@topos/plugin-artifact`，
     * 两者都经 `toolExtensions` 贡献进来。core 自己装出来的表里再出现它们，
     * 就意味着有人把插件的东西写回了内置表——那会让「没装那个插件的部署」
     * 拿到一个每次调用都失败的工具。
     */
    expect(suite.tools.map((tool) => tool.name)).toEqual([...DEFAULT_TOOL_NAMES]);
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

    /*
     * 整体替换换掉的是**内置表**，`ask_user` 那一档与能力块贡献的那些都不在其中。
     * 两张表里都没有 `blob_read` 与 `artifact_*`：它们分别由 `@topos/plugin-context`
     * 与 `@topos/plugin-artifact` 经 `toolExtensions` 贡献，core 单独装配时压根不存在，
     * 也就谈不上被整体替换换掉或保留。
     */
    expect(replaced.tools.map((tool) => tool.name)).toEqual(['HostTool']);
    expect(appended.tools.map((tool) => tool.name)).toEqual([...DEFAULT_TOOL_NAMES, 'HostTool']);
  });

  it('工具所有者声明的类别进入会话事实，不由 core 按插件工具名猜', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'c1', name: 'HostTool' }]), textStep('完成')],
    });
    const tool = { ...NOOP_TOOL, kind: 'search' as const };

    await fixture.agent({ extraTools: [tool] }).start({ input: userInput('执行') });

    expect(
      fixture.events.flatMap((event) =>
        event.type === 'tool.started' ? [`${event.name}:${event.kind}`] : [],
      ),
    ).toEqual(['HostTool:search']);
  });

  it('工具所有者展示走追加回执，冻结事实不变且历史可重放', async () => {
    fixture = await makeAgentFixture({
      attempts: [toolStep([{ callId: 'c1', name: 'HostTool' }]), textStep('完成')],
    });
    const uiPresentation = Object.freeze({ title: '查看宿主资料', tone: 'blue', icon: 'search' });

    await fixture.agent({ extraTools: [{ ...NOOP_TOOL, uiPresentation }] }).start({
      input: userInput('执行'),
    });

    expect(fixture.events.map(toolPresentationReceiptOf).filter(Boolean)).toEqual([
      { callId: 'c1', uiPresentation },
    ]);
    const recorded = (await fixture.records()).find(
      (event) => event.type === 'assistant.message' && (event.toolCalls?.length ?? 0) > 0,
    );
    expect(recorded?.type === 'assistant.message' ? recorded.toolCalls?.[0] : undefined).toEqual({
      callId: 'c1',
      name: 'HostTool',
      input: undefined,
    });
    const receipt = (await fixture.records()).find(
      (event) => event.type === 'extension' && event.extType === TOOL_PRESENTATION_RECEIPT_TYPE,
    );
    expect(
      receipt?.type === 'extension' ? toolPresentationReceiptOf(receipt.payload) : undefined,
    ).toMatchObject({ callId: 'c1', uiPresentation, targetSeq: expect.any(Number) });
    expect(
      replayEvents(await fixture.session.log.records())
        .map(toolPresentationReceiptOf)
        .filter(Boolean),
    ).toContainEqual({ callId: 'c1', uiPresentation, owner: expect.any(String) });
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
      metadata: ['扩展清单：无'],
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
    expect(fixture.transport.requests.at(-1)?.metadata).toEqual(['扩展清单：无']);
    expect(fixture.transport.requests.at(-1)?.maxOutputTokens).toBe(256);
    // 额外可写根经解析后进了策略，不是原样塞进去的。
    expect(agent.policy.extraWritableRoots).toEqual([fixture.home]);
  });

  /*
   * 这里原本有两条溢出用例（`outputLimit 接的是溢出策略：…` 与
   * `spill: false 时输出原样进日志…`）。**溢出整块已经不在 core 了**——
   * `attachSpillPolicy` 住在 `@topos/plugin-context/src/spill-policy.ts`，
   * 由该包的 `register.ts` 以 order 20 注册成拦截器，`outputLimit` / `spill`
   * 也不再是 `AgentConfig` 的字段（改走 `AgentConfig.extensions` 那个不透明口袋）。
   *
   * 留在这里会变成空头支票：core 里没有任何东西会截断，那条"截断了"永远红、
   * 那条"没截断"永远绿——两条都不再对任何实现施加约束。等价覆盖应当由
   * `@topos/plugin-context` 自己的用例承担。
   */

  it('已关闭的运行装配不出 agent：关掉的作用域不该还能开出新东西', async () => {
    fixture = await makeAgentFixture({ attempts: [textStep('好')] });
    fixture.run.dispose();

    const boom = (): unknown => fixture?.agent();

    expect(boom).toThrow(/已关闭/);
  });
});

/*
 * **「插件资产来源随工作区」那个 describe 搬走了。**
 *
 * 工作区可复用指令来源随能力外置一起删掉了（core 不该为一个插件的资产去认识
 * 它的类型），于是那两条断言在这里连编译都过不去。判据一字未改地搬进
 * 对应能力包的工作区来源用例——**隔离**仍然落在
 * 「一个工作区里的资产不出现在另一个工作区的清单里」，进程层没有它那一条也在。
 */

/** 取一次调用抛出的东西。`expect().toThrow` 只看形状，拿不到实例做码断言。 */
function catchOf(fn: () => unknown): unknown {
  try {
    fn();
    return undefined;
  } catch (error: unknown) {
    return error;
  }
}

/**
 * **两份失败预算真的到得了循环。**
 *
 * 上面那条「每一个可选配置都真的被接到下游」里也写着 `maxToolFailures: 2`，但那次运行
 * 一个工具都没失败——**摘掉 `composition/agent.ts` 里那一行透传，它照样全绿**
 * （独立评审的变异实测：0 红）。断言"配置传进去了"和断言"配置起作用了"是两回事，
 * 而这个包只有后者算数：宿主把预算调到 200，若中途被一层展开吃掉，现象是运行在第
 * 12 次失败时停下，而没有任何一处报错。
 *
 * 判据落在**运行怎么收的场**：预算设成 1，第一次失败就该以预算耗尽终止。
 */
describe('组合根装配 agent：失败预算', () => {
  /** 一个永远以指定失败码收场的宿主工具。 */
  function failing(code: 'command-failed' | 'timeout'): Tool {
    return {
      name: 'HostTool',
      description: '宿主自己的工具',
      inputSchema: { type: 'object', properties: {} },
      execute: async () => ({ ok: false, code, output: `失败（${code}）` }),
    };
  }

  const CALLS_HOST_TOOL = [toolStep([{ callId: 'c1', name: 'HostTool' }])];

  it('主预算传到了循环：设成 1 时第一次「命令跑了但失败」就终止', async () => {
    fixture = await makeAgentFixture({ attempts: CALLS_HOST_TOOL });

    const agent = fixture.agent({
      extraTools: [failing('command-failed')],
      maxTurns: 10,
      maxToolFailures: 1,
    });
    const result = await agent.start({ input: userInput('跑一下') });

    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('TOOL_FAILURE_BUDGET_EXHAUSTED');
    // 库的缺省是 12：透传被吃掉的话这里会一路跑到轮数上限。
    expect(result.steps).toBe(1);
  });

  /*
   * **超时那一份单独钉一条**：它是这次新增的一格，而两格是各自独立透传的——
   * 主预算那一行还在、超时那一行被吃掉，是一个完全说得通的半坏状态。
   */
  it('重试预算传到了循环：设成 1 时第一次超时就终止，且主预算再宽也拦不住', async () => {
    fixture = await makeAgentFixture({ attempts: CALLS_HOST_TOOL });

    const agent = fixture.agent({
      extraTools: [failing('timeout')],
      maxTurns: 10,
      maxToolFailures: 500,
      maxRetryableFailures: 1,
    });
    const result = await agent.start({ input: userInput('跑一下') });

    expect(result.status).toBe('error');
    expect(result.error?.code).toBe('TOOL_FAILURE_BUDGET_EXHAUSTED');
    expect(result.steps).toBe(1);
  });
});
