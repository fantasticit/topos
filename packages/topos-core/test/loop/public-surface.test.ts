import { describe, expect, it } from 'vitest';

import * as loop from '@/loop';
import * as security from '@/security';
import * as runtimeEntry from '@/index';

/**
 * 两个新模块的公开面。
 *
 * 包入口转出的是**类型、常量、拦截点定义与三类分流表**，不转出**装配函数**
 * （`runAgentLoop` / `createApprovalGate` / `createAskTools`）。这条界线与
 * `createLocal*` / `createNode*` 那条是同一条（见 `src/index.ts` 的说明）：
 * 接缝的具体化只发生在组合根，包外多一个装配点，就多一套绕开配置的实现。
 *
 * 反过来，类型与常量**必须**出包：宿主拿不到 `AGENT_PRE_STEP` 就没法
 * `bus.use(...)` 挂工作项注入；拿不到 `TOOL_FAILURE_CLASSIFICATION` 就只能去
 * 匹配错误文案才能判断一次运行为什么终止。
 */
describe('loop / security 公开面', () => {
  it('循环桶转出主流程、三类分流与四个拦截点', () => {
    const missing = [
      'runAgentLoop',
      'dispatchToolCalls',
      'planLanes',
      'trimHistory',
      'classifyToolFailure',
      'countsAgainstBudget',
      'isFatalFailure',
      'TOOL_FAILURE_CLASSIFICATION',
      'TOOL_FAILURE_CLASSES',
      'LOOP_ERROR_CODES',
      'AGENT_PRE_STEP',
      'AGENT_TURN_STOPPING',
      'TOOLS_PRE_EXECUTE',
      'TOOLS_POST_EXECUTE',
      'TURN_NOTICE_CODES',
      'DEGRADATION_NOTICE_CODES',
      'DEFAULT_MAX_TURNS',
      'DEFAULT_MAX_TOOL_FAILURES',
    ].filter((name) => !(name in loop));

    expect(missing).toEqual([]);
  });

  it('审批桶转出闸门、提问工具与超时接缝', () => {
    const missing = [
      'createApprovalGate',
      'createAskTools',
      'createAskUserTool',
      'settleWithin',
      'defaultTimeoutSeam',
      'APPROVAL_CAUSES',
      'ASK_OUTCOMES',
      'ASK_TOOL_NAME',
      'DEFAULT_APPROVAL_TIMEOUT_MS',
      'DEFAULT_ASK_TIMEOUT_MS',
    ].filter((name) => !(name in security));

    expect(missing).toEqual([]);
  });

  it('四个拦截点的域与派发语义写死：全是瀑布，且没有一个落在会话域', () => {
    const points = [
      loop.AGENT_PRE_STEP,
      loop.AGENT_TURN_STOPPING,
      loop.TOOLS_PRE_EXECUTE,
      loop.TOOLS_POST_EXECUTE,
    ];

    expect(points.map((point) => point.mode)).toEqual([
      'waterfall',
      'waterfall',
      'waterfall',
      'waterfall',
    ]);
    // 会话域是既成事实，禁止瀑布——拦截点一个都不许挂在那里。
    expect(points.filter((point) => point.domain === 'session')).toEqual([]);
    expect(points.map((point) => point.domain)).toEqual([
      'agent',
      'agent',
      'capability',
      'capability',
    ]);
  });

  it('审批的四种成因与提问的四种结局各自成套，没有被合并成一条轴', () => {
    expect([...security.APPROVAL_CAUSES]).toEqual([
      'not-required',
      'answered',
      'no-channel',
      'timeout',
      'send-failed',
      'aborted',
      'mismatched',
      // 「按任务预批准策略放行」——与「人按下同意」分开的那一格（topos-automation §3.3）。
      'preapproved',
      'persistence-failed',
    ]);
    expect([...security.ASK_OUTCOMES]).toEqual([
      'answered',
      'unanswered',
      'cancelled',
      'unavailable',
    ]);
  });

  it('装配函数不出包：拿到它们就能在组合根之外自起一次运行、自建一个审批闸门', () => {
    expect('runAgentLoop' in runtimeEntry).toBe(false);
    expect('createApprovalGate' in runtimeEntry).toBe(false);
    expect('createAskTools' in runtimeEntry).toBe(false);
    expect('createAskUserTool' in runtimeEntry).toBe(false);
    expect('dispatchToolCalls' in runtimeEntry).toBe(false);
    expect('createTerminalGate' in runtimeEntry).toBe(false);
  });

  it('宿主真正需要的那几样必须出包，否则拦截点与分流表等于没有', () => {
    const missing = [
      // 拿不到它就没法 bus.use(...) 挂工作项注入、记忆注入、上下文提醒。
      'AGENT_PRE_STEP',
      'AGENT_TURN_STOPPING',
      'TOOLS_PRE_EXECUTE',
      'TOOLS_POST_EXECUTE',
      // 拿不到它就只能去匹配错误文案才能判断一次运行为什么终止。
      'TOOL_FAILURE_CLASSIFICATION',
      'LOOP_ERROR_CODES',
      // 审批四态的成因轴；宿主据它区分"超时导致的拒绝"与"用户按下的拒绝"。
      'APPROVAL_CAUSES',
      'ASK_OUTCOMES',
    ].filter((name) => !(name in runtimeEntry));

    expect(missing).toEqual([]);
  });
});
