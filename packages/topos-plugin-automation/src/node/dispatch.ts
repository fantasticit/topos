import { bindingTarget } from './binding-target.js';
import { runScriptTask } from './script-runner.js';
import { cancelAutomationDelivery, registerAutomationDelivery } from './delivery.js';

import { parseUnattendedPreapproval, type UnattendedPreapproval } from '@topos/core';

import { ControlError as HostError } from '@topos/core/plugin-control';
import type { AutomationAgentRuntime, AutomationPlatformContext } from './host-context.js';

import type { AutomationTask, ScheduleWindow } from '@topos/plugin-automation';
import { windowStartOfKey } from '@topos/plugin-automation';

import type { RunOutcomeWatcher } from './outcome.js';
import { manualRefOfKey } from './manual-run.js';

const AUTOMATION_SESSION_PREFIX = 'auto';

export function automationSessionIdOf(taskId: string, windowStartEpochMs: number): string {
  return `${AUTOMATION_SESSION_PREFIX}-${taskId}-${windowStartEpochMs}`;
}

export function automationSessionIdOfRun(taskId: string, windowKey: string): string | undefined {
  const manual = manualRefOfKey(windowKey);
  if (manual !== undefined) {
    return manual.taskId === taskId
      ? `${AUTOMATION_SESSION_PREFIX}-manual-${taskId}-${manual.startEpochMs}-${manual.token}`
      : undefined;
  }
  const start = windowStartOfKey(windowKey);
  return start === undefined ? undefined : automationSessionIdOf(taskId, start);
}

export interface AutomationSessionRef {
  readonly taskId: string;
  readonly windowStartEpochMs: number;
}

export function automationRefOfSessionId(sessionId: string): AutomationSessionRef | undefined {
  const manualHead = `${AUTOMATION_SESSION_PREFIX}-manual-`;
  if (sessionId.startsWith(manualHead)) {
    const manual = /^(.+)-(\d+)-([0-9a-f-]{36})$/u.exec(sessionId.slice(manualHead.length));
    if (manual !== null) {
      return { taskId: manual[1]!, windowStartEpochMs: Number(manual[2]) };
    }
  }
  const head = `${AUTOMATION_SESSION_PREFIX}-`;
  if (!sessionId.startsWith(head)) {
    return undefined;
  }
  const rest = sessionId.slice(head.length);
  const cut = rest.lastIndexOf('-');
  // 切不出两截即中间那段任务标识是空的，不是一次触发。
  if (cut <= 0) {
    return undefined;
  }
  const tail = rest.slice(cut + 1);
  if (!/^\d+$/.test(tail)) {
    return undefined;
  }
  return { taskId: rest.slice(0, cut), windowStartEpochMs: Number(tail) };
}

function missingWorkspace(task: AutomationTask): HostError {
  return new HostError(
    'AUTOMATION_TASK_NO_WORKSPACE',
    `定时任务「${task.name}」未指定工作区，因此本次触发无法执行。` +
      '自动执行不会自行选择工作区，否则任务可能在您未预期的目录中运行。' +
      '请在「定时任务」中打开该任务，为它指定一个工作区后重新保存。',
    { rpcCode: -32602 },
  );
}

function preapprovalOf(task: AutomationTask): UnattendedPreapproval {
  try {
    return parseUnattendedPreapproval({
      // 界面上这一格叫「执行权限」；core 的拒绝与放行文本用这个称呼。
      label: '执行权限',
      approvedMode: task.approvedMode,
      allowedViolations: [],
      // 「允许读取网页」：开启的任务，无人值守时声明只读的网络取用按标准审批模式放行。
      networkAccess: task.networkRead ? 'read' : 'none',
    });
  } catch (error: unknown) {
    throw badPreapproval(task, error);
  }
}

export const PREAPPROVAL_REMEDY =
  '请在「定时任务」中打开该任务，重新选择它的「执行权限」后保存；' +
  '若保存后仍然如此，请删除该任务并重新创建。';

function badPreapproval(task: AutomationTask, cause: unknown): HostError {
  const reason = cause instanceof Error ? cause.message : String(cause);
  return new HostError(
    'AUTOMATION_TASK_BAD_PREAPPROVAL',
    `定时任务「${task.name}」的「执行权限」配置无法采信，因此本次触发无法执行。${reason}${PREAPPROVAL_REMEDY}`,
    { rpcCode: -32602, cause },
  );
}

function runtimeOf(context: AutomationPlatformContext): AutomationAgentRuntime {
  if (
    context.runtime === undefined ||
    context.userId === undefined ||
    context.agent === undefined
  ) {
    throw new HostError(
      'AUTOMATION_AGENT_UNAVAILABLE',
      '当前宿主没有提供定时任务所需的运行能力，本次触发无法执行。请稍后重试。',
    );
  }
  return {
    process: context.runtime,
    userId: context.userId,
    agent: context.agent,
    peers: context.peers,
  };
}

export function createAutomationDispatch(
  context: AutomationPlatformContext,

  outcomes?: Pick<RunOutcomeWatcher, 'expect' | 'forget'> | undefined,
) {
  const runtime = runtimeOf(context);
  return async (task: AutomationTask, window: ScheduleWindow): Promise<void> => {
    if (task.execution !== undefined || task.precheck !== undefined) {
      const result = await runScriptTask(
        { ...context, runtime: runtime.process, userId: runtime.userId },
        task,
        window,
      );
      if (task.execution !== undefined || result.state !== 'succeeded') {
        return;
      }
    }
    const workspaceId = task.workspaceId;
    if (workspaceId === undefined || workspaceId.trim() === '') {
      throw missingWorkspace(task);
    }
    const fallbackSessionId =
      automationSessionIdOfRun(task.taskId, window.idempotencyKey) ??
      automationSessionIdOf(task.taskId, window.startEpochMs);
    const target = await bindingTarget(context, task, fallbackSessionId);
    const sessionId = target.sessionId;
    if (target.create) {
      await runtime.agent.createSession(sessionId, workspaceId);
    }

    if (task.summon !== undefined) {
      // 名字不对时**当场抛**，由调用方留一条失败记录——静默忽略是这里唯一不许有的结局。
      await runtime.agent.selectSummon(workspaceId, sessionId, task.summon);
    }

    const inputId = `automation:${sessionId}`;
    if (task.deliveryTarget !== undefined) {
      await registerAutomationDelivery(runtime.peers, {
        sessionId,
        workspaceId,
        inputId,
        bindingId: task.deliveryTarget,
      });
    }
    outcomes?.expect(sessionId, target.task, window.idempotencyKey);
    try {
      await runtime.agent.submit({
        sessionId,
        text: task.prompt,
        // 真子集，见文件头第三条：这里不做转换，由编译器保证两边是同一套词。
        sandboxMode: task.approvedMode,
        ...(task.modelProfileId === undefined ? {} : { modelProfileId: task.modelProfileId }),
        preapproval: preapprovalOf(task),
        ...(task.deliveryTarget === undefined ? {} : { inputId }),
      });
    } catch (error: unknown) {
      // 提交本身没成：结局由调用方另记一条失败，这里别留一个永远等不到的盯梢。
      outcomes?.forget(sessionId);
      if (task.deliveryTarget !== undefined) {
        await cancelAutomationDelivery(runtime.peers, inputId);
      }
      throw error;
    }
  };
}
