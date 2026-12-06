/**
 * 经平台的真实执行入口调用工具：从组合根装起一个 agent，把本插件的工具贡献挂上去，
 * 用脚本化的模型发出工具调用，由平台的分发管线走预检、审批、执行。
 *
 * 审批策略是一份内存实现：规则记在数组里，审批卡的应答由用例给。这样用例能看到
 * 「平台为哪个站点出了卡、记下了哪条规则」，而不是自己模拟管线。
 */
import {
  type ApprovalPolicyRuntime,
  type ApprovalRule,
  type InputResponder,
  type PermissionResponder,
  type ToolCallOutcome,
  type ToolExtension,
  type ToolResult,
} from '@topos/core';
import {
  makeAgentFixture,
  textStep,
  toolStep,
  userInput,
  type ScriptedAttempt,
} from '@topos/core/testing';
import { BROWSER_TOOL_NAME } from '@/tool/browser-tool.js';

type ApprovalMode = Awaited<ReturnType<ApprovalPolicyRuntime['load']>>['mode'];
type PermissionRequest = Parameters<PermissionResponder>[0];

/** 用例对一张审批卡的应答：按哪个范围允许，或拒绝。 */
export type CardAnswer = 'call' | 'session' | 'workspace' | 'deny';

export interface HarnessOptions {
  readonly extension: ToolExtension;
  readonly mode?: ApprovalMode;
  readonly sandbox?: 'read-only' | 'workspace-write';
  readonly sessionId?: string;
  /** 缺省每张卡都按「本会话」允许。可以异步：用例借此让一张卡迟迟不答。 */
  readonly answer?: (request: PermissionRequest) => CardAnswer | Promise<CardAnswer>;
  /** 装配配置里的提问通道（工具扩展从 `config.ask` 取）；缺省不给，即这次装配没有提问通道。 */
  readonly ask?: InputResponder;
  /** 主模型的输入模态；含 `image` 即本次运行收图。缺省不给，即主模型只收文字。 */
  readonly modelInputModalities?: readonly ('text' | 'image')[];
}

export async function startToolHarness(options: HarnessOptions) {
  const attempts: ScriptedAttempt[] = [];
  const rules: ApprovalRule[] = [];
  /** 平台出过的每一张审批卡的目标。 */
  const cards: unknown[] = [];
  /** 平台出过的每一张审批卡的完整请求。 */
  const requests: PermissionRequest[] = [];
  const fixture = await makeAgentFixture({
    attempts,
    ...(options.sessionId === undefined ? {} : { sessionId: options.sessionId }),
  });

  const approvalPolicy: ApprovalPolicyRuntime = {
    load: async () => ({
      mode: options.mode ?? 'standard',
      modeSource: 'user-default',
      rules: [...rules],
    }),
    prepareSelection: async (candidate) => {
      const id = `rule-${String(rules.length + 1)}`;
      return {
        ruleId: id,
        publish: async () => {
          if (candidate.scope !== 'call' && candidate.matcher !== undefined) {
            rules.push({
              id,
              effect: candidate.action,
              scope: candidate.scope,
              matcher: candidate.matcher,
              enabled: true,
              createdAt: new Date(0).toISOString(),
            });
          }
        },
      };
    },
  };

  const permission: PermissionResponder = async (request) => {
    cards.push(request.target);
    requests.push(request);
    const answer = (await options.answer?.(request)) ?? 'session';
    const picked = (request.candidates ?? []).find(
      (candidate) => candidate.action === 'allow' && candidate.scope === answer,
    );
    return picked === undefined
      ? { type: 'permission', decision: 'rejected' }
      : { type: 'permission', decision: 'allowed-once', candidateId: picked.id };
  };

  const asking = {
    ...(options.ask === undefined ? {} : { ask: options.ask }),
    ...(options.modelInputModalities === undefined
      ? {}
      : { modelInputModalities: options.modelInputModalities }),
  };

  let serial = 0;
  /** 让模型发出一批工具调用（同一批在平台里并行分发），返回各自的结局。 */
  const callAll = async (inputs: readonly unknown[]): Promise<readonly ToolCallOutcome[]> => {
    const calls = inputs.map((input) => ({
      callId: `call-${String(++serial)}`,
      name: BROWSER_TOOL_NAME,
      input,
    }));
    attempts.push(toolStep(calls), textStep('done'));
    const agent = fixture.agent({
      toolExtensions: [options.extension],
      approvalPolicy,
      permission,
      deploymentMode: options.sandbox ?? 'workspace-write',
      ...asking,
    });
    const result = await agent.start({ input: userInput('go') });
    return calls.map((call) => {
      const outcome = result.toolOutcomes.find((one) => one.callId === call.callId);
      if (outcome === undefined) {
        throw new Error(`no outcome for ${call.callId}: ${result.status} ${String(result.error)}`);
      }
      return outcome;
    });
  };

  /**
   * 不经模型循环，直接执行一次工具：上下文取自同一份装配，取消信号由用例给，与分发层
   * 交给工具的一样。循环被中止时不等工具收场就返回，工具自己的结局只有这样才看得到。
   */
  const execute = (input: unknown, signal: AbortSignal): Promise<ToolResult> => {
    const agent = fixture.agent({
      toolExtensions: [options.extension],
      deploymentMode: options.sandbox ?? 'workspace-write',
      ...asking,
    });
    const tool = agent.tools.find((one) => one.name === BROWSER_TOOL_NAME);
    if (tool === undefined) {
      throw new Error('tool not assembled');
    }
    return tool.execute(input, { ...agent.toolContext, signal });
  };

  return {
    fixture,
    rules,
    cards,
    requests,
    callAll,
    execute,
    async call(input: unknown): Promise<ToolCallOutcome> {
      const [outcome] = await callAll([input]);
      return outcome as ToolCallOutcome;
    },
    cleanup: () => fixture.cleanup(),
  };
}

export type ToolHarness = Awaited<ReturnType<typeof startToolHarness>>;

/** 从结果正文里取出标签页标识。 */
export function tabIdOf(outcome: ToolCallOutcome): string {
  const match = /^tab: (\S+)$/mu.exec(outcome.result.output);
  if (match?.[1] === undefined) {
    throw new Error(`no tab id in:\n${outcome.result.output}`);
  }
  return match[1];
}

/** 从快照正文里按可访问名取出元素编号。 */
export function refOf(outcome: ToolCallOutcome, name: string): string {
  const match = new RegExp(`"${name}" \\[ref=([^\\]]+)\\]`, 'u').exec(outcome.result.output);
  if (match?.[1] === undefined) {
    throw new Error(`no ref for ${name} in:\n${outcome.result.output}`);
  }
  return match[1];
}
