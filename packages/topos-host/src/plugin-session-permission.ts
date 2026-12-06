/**
 * **会话控制端口的权限申请一半（`PluginSessionControl.askPermission`）。**
 *
 * 被认领会话的执行方申请一次越界权限时，宿主不另造审批服务：交给 core 现成的审批闸门，接上
 * 与主循环同一份 `policyFor`（审批模式、拒绝规则、强制保护、超时、两本审计账）与同一个应答通道
 * （`permission-responder.ts`）。这一类请求在闸门上标 `userOnce` 与 `userSessionGrant`：宿主长期
 * 允许规则、自主模式与完全访问都不代放行，候选是「允许一次」与（目标稳定时）同一目标的「本次任务
 * 期间」；用户在本会话选过的会话级授权命中即放行。只读执行方的申请直接拒绝并入账。
 *
 * 宿主在这里只补四件中性的事：请求方身份（插件标识由端口身份盖章）、按请求撤回、同一会话
 * 队头串行、放行落定后复核归属 / 工作区 / 插件这一代。平台不认识请求方是谁。
 */
import {
  BOUNDARY_VIOLATION_KINDS,
  PERMISSION_CATEGORIES,
  openSessionContext,
  type ApprovalOutcome,
  type BoundaryViolation,
} from '@topos/core';
import { createApprovalGate } from '@topos/core/extension';
import type {
  PluginIdentity,
  PluginPermissionAnswer,
  PluginPermissionOptions,
  PluginPermissionRequest,
  PluginSessionRef,
} from '@topos/plugin-node-api';
import { randomUUID } from 'node:crypto';

import type { ToposHost } from './host.js';
import { hostPermissionResponder } from './permission-responder.js';
import { claimCardJournal } from './plugin-session-ask.js';

/** 认领记录里与权限申请有关的那几格；由会话控制端口持有。 */
export interface PermissionClaim {
  /** 本认领停着的槽（提问与审批）；收回认领时逐个按类型兑现。 */
  readonly asks: Set<string>;
  /** 收回认领或停止时中止：还在等的、排着队的申请一律以取消结算（停止后换新）。 */
  permissions: AbortController;
  /** 同一会话一次只出一张卡：申请与会话工具访问里的提问按到达顺序串行。 */
  permissionTail: Promise<unknown>;
  /** 按轮认领时这一轮的运行标识；卡片帧记在这一轮上（`claimCardJournal`）。 */
  readonly turn?: { readonly runId: string } | undefined;
}

export interface PluginPermissionScope {
  readonly host: ToposHost;
  readonly plugin: PluginIdentity;
  readonly session: PluginSessionRef;
  readonly claim: PermissionClaim;
  /** 这条会话此刻是否仍归这次认领、且仍在原工作区。 */
  readonly stillOwned: () => boolean;
}

const SANDBOX_MODES = ['read-only', 'workspace-write', 'danger-full-access'] as const;

/** 命令目标的 shell 按宿主所在系统填写；执行方自报的不作数。 */
function systemShell(): 'bash' | 'powershell' {
  return process.platform === 'win32' ? 'powershell' : 'bash';
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '';
}

function invalid(field: string): never {
  throw new TypeError(`权限申请的 ${field} 不合法，申请未提交。`);
}

/** 形状不合法即抛错、不出卡：没有越界就不该来问，缺越界更不能落到「无需审批」那一支。 */
function validatedViolation(request: PluginPermissionRequest): BoundaryViolation {
  if (typeof request !== 'object' || request === null) {
    invalid('request');
  }
  if (!nonEmpty(request.callId)) {
    invalid('callId');
  }
  if (!nonEmpty(request.toolName)) {
    invalid('toolName');
  }
  if (!SANDBOX_MODES.includes(request.sandboxMode)) {
    invalid('sandboxMode');
  }
  if (!nonEmpty(request.requester?.name)) {
    invalid('requester');
  }
  if (!PERMISSION_CATEGORIES.includes(request.category)) {
    invalid('category');
  }
  const violation = request.violation as BoundaryViolation | undefined;
  if (violation === undefined || !BOUNDARY_VIOLATION_KINDS.includes(violation.kind)) {
    invalid('violation');
  }
  return violation.kind === 'command.exact'
    ? { ...violation, shell: systemShell(), sandboxMode: request.sandboxMode }
    : violation;
}

/** 插件这一代此刻是否仍在运行；权限申请与会话工具访问的放行后复核共用。 */
export function generationActive(host: ToposHost, plugin: PluginIdentity): boolean {
  const registry = host.pluginContributions;
  return registry === undefined || registry.generationState(plugin) === 'active';
}

type ExecutionResult = Parameters<PluginPermissionAnswer['recordExecution']>[0];

function answerOf(
  outcome: ApprovalOutcome,
  record: (
    outcome: ApprovalOutcome,
    result: ExecutionResult,
  ) => Promise<'recorded' | 'not-required' | 'unknown'>,
): PluginPermissionAnswer {
  let reported = false;
  return Object.freeze({
    decision: outcome.decision,
    scope:
      outcome.decision === 'allowed-once' && outcome.actualScope === 'session' ? 'session' : 'call',
    cause: outcome.cause,
    modelText: outcome.modelText,
    input: outcome.input,
    async recordExecution(result: ExecutionResult) {
      // 只有放行过的动作才有执行记录，且只记一次。
      if (reported || outcome.decision !== 'allowed-once') {
        return 'not-required' as const;
      }
      reported = true;
      return record(outcome, result);
    },
  } satisfies PluginPermissionAnswer);
}

async function authorize(
  scope: PluginPermissionScope,
  request: PluginPermissionRequest,
  violation: BoundaryViolation,
  options: PluginPermissionOptions,
  signal: AbortSignal,
): Promise<PluginPermissionAnswer> {
  const { host, plugin, session, claim } = scope;
  const workspace = await host.workspaceOf(session.workspaceId);
  const context = openSessionContext(workspace, { sessionId: session.sessionId });
  try {
    const requester = {
      name: request.requester.name,
      ...(request.requester.product === undefined ? {} : { product: request.requester.product }),
      owner: plugin.id,
    };
    const gate = createApprovalGate({
      guard: () => violation,
      signal,
      permission: hostPermissionResponder(
        host,
        session.sessionId,
        claimCardJournal(host, session.sessionId, claim, () =>
          host.journalOf(session.sessionId, randomUUID()),
        ),
        { parked: (id) => claim.asks.add(id) },
      ),
      policy: host.security.policyFor({
        workspaceId: session.workspaceId,
        session: context.log,
        unattended: options.unattended === true,
        requester: { owner: plugin.id, name: requester.name },
      }),
      revalidate: () => !signal.aborted && scope.stillOwned() && generationActive(host, plugin),
    });
    const outcome = await gate.authorize({
      callId: request.callId,
      toolName: request.toolName,
      input: request.input,
      sandboxMode: request.sandboxMode,
      requester,
      category: request.category,
      userOnce: true,
      userSessionGrant: true,
    });
    claim.asks.delete(outcome.approvalId);
    return answerOf(outcome, async (approved, result) =>
      gate.recordExecution === undefined ? 'not-required' : gate.recordExecution(approved, result),
    );
  } finally {
    await context.dispose();
  }
}

/** 形状校验当场做（不合法即拒绝、不排队）；合法的按到达顺序串行进闸门。 */
export async function askPluginPermission(
  scope: PluginPermissionScope,
  request: PluginPermissionRequest,
  options: PluginPermissionOptions = {},
): Promise<PluginPermissionAnswer> {
  const violation = validatedViolation(request);
  const { claim } = scope;
  const signal =
    options.signal === undefined
      ? claim.permissions.signal
      : AbortSignal.any([claim.permissions.signal, options.signal]);
  const result = claim.permissionTail.then(() =>
    authorize(scope, request, violation, options, signal),
  );
  claim.permissionTail = result.catch(() => undefined);
  return result;
}
