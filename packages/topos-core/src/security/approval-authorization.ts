import type {
  ApprovalCandidate,
  BoundaryViolation,
  PermissionRequest,
} from '../protocol/requests.js';

import type { ApprovalGateOptions } from './approval.js';
import {
  approvalSelectionOf,
  effectiveViolationOf,
  prepareApprovalPolicy,
} from './approval-policy-gate.js';
import {
  ABORTED,
  MISMATCHED,
  NO_CHANNEL,
  allowedTexts,
  answeredVerdict,
  deniedTexts,
  outcomeOf,
  outcomeTexts,
  sameText,
  snapshotApprovalSubject,
  type Verdict,
} from './approval-verdict.js';
import type {
  ApprovalContext,
  ApprovalOutcome,
  ApprovalSubject,
  PermissionAnswer,
  PermissionResponder,
  PreparedApprovalPolicy,
} from './types.js';

export type AskPermission = (
  responder: PermissionResponder,
  request: PermissionRequest,
  context: ApprovalContext,
) => Promise<Verdict | PermissionAnswer>;

interface AuthorizationRuntime {
  readonly options: ApprovalGateOptions;
  readonly decisions: ApprovalOutcome[];
  readonly nextId: () => string;
  readonly ask: AskPermission;
  readonly promptRevision?: (() => number) | undefined;
  readonly serializePrompt?:
    | ((
        operation: (waited: boolean, ask: AskPermission) => Promise<ApprovalOutcome>,
        preparedRevision?: number,
      ) => Promise<ApprovalOutcome>)
    | undefined;
}

type AuditedContext =
  | { readonly ok: true; readonly context: ApprovalContext }
  | { readonly ok: false; readonly outcome: ApprovalOutcome };

async function auditBefore(
  runtime: AuthorizationRuntime,
  context: ApprovalContext,
  policy: PreparedApprovalPolicy | undefined,
  violation: BoundaryViolation | undefined,
  action: string | undefined,
): Promise<AuditedContext> {
  const audit = runtime.options.policy?.audit;
  if (
    policy === undefined ||
    (policy.effect === 'read' && policy.action === 'allow') ||
    audit === undefined
  ) {
    return { ok: true, context };
  }
  try {
    const auditId = await audit.requested({
      context,
      policy,
      violation,
      ...(action === undefined ? {} : { action }),
    });
    return { ok: true, context: { ...context, auditId } };
  } catch (error) {
    audit.failed?.('before', error);
    const outcome: ApprovalOutcome = {
      ...outcomeOf(
        context,
        {
          decision: 'rejected',
          cause: 'send-failed',
          modelText:
            '本次操作未执行：执行前安全审计写入失败。重试无效，请告知用户重新打开应用后再次提出该请求。',
          userText:
            '执行前安全审计写入失败，操作未执行。请退出并重新打开应用，然后在对话中再次提出该请求。',
        },
        violation,
        policy,
      ),
      decisionSource: 'audit-failure',
    };
    runtime.decisions.push(outcome);
    return { ok: false, outcome };
  }
}

async function finishOutcome(
  runtime: AuthorizationRuntime,
  outcome: ApprovalOutcome,
  selection?: SelectedAnswer,
): Promise<ApprovalOutcome> {
  let recorded = outcome;
  const audit = runtime.options.policy?.audit;
  if (outcome.auditId !== undefined && audit !== undefined) {
    try {
      await audit.resolved(outcome);
    } catch (error) {
      audit.failed?.('after', error);
      recorded = {
        ...outcome,
        decision: 'rejected',
        cause: 'send-failed',
        decisionSource: 'audit-failure',
        ...outcomeTexts({
          modelText:
            '本次操作未执行：执行前安全审计的裁决记录写入失败。重试无效，请告知用户重新打开应用后再次提出该请求。',
          userText:
            '审批结果的审计记录写入失败，操作未执行。请退出并重新打开应用，然后在对话中再次提出该请求。',
        }),
      };
    }
  }
  if (recorded === outcome && selection?.publish !== undefined) {
    recorded = await publishSelection(runtime, outcome, selection);
  }
  runtime.decisions.push(recorded);
  return recorded;
}

async function publishSelection(
  runtime: AuthorizationRuntime,
  outcome: ApprovalOutcome,
  selection: SelectedAnswer,
): Promise<ApprovalOutcome> {
  try {
    await selection.publish!();
    return outcome;
  } catch (error) {
    const audit = runtime.options.policy?.audit;
    audit?.failed?.('after', error);
    try {
      await selection.rollback?.();
    } catch (rollbackError) {
      audit?.failed?.('after', rollbackError);
    }
    const rejected: ApprovalOutcome = {
      ...outcome,
      decision: 'rejected',
      cause: 'persistence-failed',
      actualScope: 'call',
      grantedMatcher: undefined,
      matchedRuleId: undefined,
      ...outcomeTexts({
        modelText:
          '本次操作未执行：审批规则发布失败。重试无效，请告知用户重新打开应用后再次提出该请求。',
        userText:
          '审批规则发布失败，操作未执行。请退出并重新打开应用，然后在对话中再次提出该请求。',
      }),
    };
    // 追加更正事实，不覆盖先前的人工裁决；执行从未获得放行。
    if (rejected.auditId !== undefined && audit !== undefined) {
      try {
        await audit.resolved(rejected);
      } catch (auditError) {
        audit.failed?.('after', auditError);
      }
    }
    return rejected;
  }
}

async function recordRuleHit(
  runtime: AuthorizationRuntime,
  policy: PreparedApprovalPolicy | undefined,
): Promise<void> {
  const record = runtime.options.policy?.recordRuleHit;
  if (policy?.matchedRuleId === undefined || record === undefined) {
    return;
  }
  try {
    for (const id of policy.matchedRuleIds ?? [policy.matchedRuleId]) {
      await record(id);
    }
  } catch (error) {
    runtime.options.policy?.audit?.failed?.('after', error);
  }
}

async function policyOutcome(
  runtime: AuthorizationRuntime,
  context: ApprovalContext,
  policy: PreparedApprovalPolicy | undefined,
  violation: BoundaryViolation | undefined,
): Promise<ApprovalOutcome | undefined> {
  if (policy?.action === 'deny') {
    return finishOutcome(
      runtime,
      outcomeOf(
        context,
        {
          decision: policy.source === 'no-channel' ? 'unavailable' : 'rejected',
          cause: policy.source === 'no-channel' ? 'no-channel' : 'not-required',
          ...deniedTexts(policy),
        },
        violation,
        policy,
      ),
    );
  }
  if (policy?.action !== 'allow') {
    return undefined;
  }
  return finishOutcome(runtime, {
    ...outcomeOf(
      context,
      {
        decision: 'allowed-once',
        cause: policy.source === 'task-preapproval' ? 'preapproved' : 'not-required',
        ...allowedTexts(policy),
      },
      violation,
      policy,
    ),
    actualScope: policy.matchedRuleScope ?? 'call',
    grantedMatcher: policy.target,
  });
}

/**
 * 请求帧的 `userOnce` 是「这张卡只能允许一次」：只认人工放行、且卡上确实没有会话级候选时才带。
 * 带了本次任务期间候选的卡不再标它，否则界面那句「每次都需要确认」就与卡上的选项自相矛盾。
 */
function onlyOnce(subject: ApprovalSubject, policy: PreparedApprovalPolicy | undefined): boolean {
  return (
    subject.userOnce === true &&
    !(policy?.candidates.some((candidate) => candidate.scope === 'session') ?? false)
  );
}

function requestOf(
  subject: ApprovalSubject,
  violation: BoundaryViolation,
  policy: PreparedApprovalPolicy | undefined,
): PermissionRequest {
  const command = (subject.input as { command?: unknown } | null)?.command;
  return {
    type: 'permission',
    ...(subject.requester === undefined ? {} : { requester: subject.requester }),
    ...(subject.category === undefined ? {} : { category: subject.category }),
    ...(policy?.target.kind === 'command' && typeof command === 'string' ? { command } : {}),
    violation,
    callId: subject.callId,
    toolName: subject.toolName,
    ...(subject.toolTitle === undefined ? {} : { toolTitle: subject.toolTitle }),
    ...(subject.action === undefined ? {} : { action: subject.action }),
    ...(onlyOnce(subject, policy) ? { userOnce: true } : {}),
    ...(policy === undefined
      ? {}
      : {
          candidates: policy.candidates,
          approvalMode: policy.mode,
          approvalModeSource: policy.modeSource,
          effect: policy.effect,
          target: policy.target,
        }),
  };
}

interface SelectedAnswer {
  readonly verdict: Verdict;
  readonly candidate?: ApprovalCandidate | undefined;
  readonly persistedRuleId?: string | undefined;
  readonly publish?: (() => Promise<void>) | undefined;
  readonly rollback?: (() => Promise<void>) | undefined;
}

async function selectedAnswer(
  runtime: AuthorizationRuntime,
  request: PermissionRequest,
  context: ApprovalContext,
  policy: PreparedApprovalPolicy | undefined,
  received: Verdict | PermissionAnswer,
): Promise<SelectedAnswer> {
  const verdict = 'type' in received ? answeredVerdict(received) : received;
  if (policy === undefined || !('type' in received)) {
    return { verdict };
  }
  const selection = approvalSelectionOf(request, received);
  if (selection.invalid) {
    return { verdict: MISMATCHED };
  }
  const candidate = selection.candidate;
  const prepare = runtime.options.policy?.prepareSelection;
  if (candidate === undefined || candidate.scope === 'call' || prepare === undefined) {
    return { verdict, candidate };
  }
  try {
    await runtime.options.policy?.validateSelection?.(candidate);
    const persisted = await prepare(candidate, context);
    return {
      verdict,
      candidate,
      persistedRuleId: persisted.ruleId,
      publish: persisted.publish,
      rollback: persisted.rollback,
    };
  } catch {
    return {
      verdict: {
        decision: 'rejected',
        cause: 'persistence-failed',
        modelText:
          '本次操作未执行：审批规则保存失败。重试无效，请告知用户重新打开应用后再次提出该请求。',
        userText:
          '审批规则保存失败，操作未执行。请退出并重新打开应用，然后在对话中再次提出该请求。',
      },
    };
  }
}

function answeredOutcome(
  context: ApprovalContext,
  violation: BoundaryViolation,
  policy: PreparedApprovalPolicy | undefined,
  received: Verdict | PermissionAnswer,
  selected: SelectedAnswer,
): ApprovalOutcome {
  const fromUser =
    policy !== undefined && 'type' in received && received.decision !== 'unavailable';
  return {
    ...outcomeOf(context, selected.verdict, violation, policy),
    ...(fromUser ? { decisionSource: 'user' as const } : {}),
    ...(fromUser && selected.verdict.decision === 'allowed-once' && policy !== undefined
      ? { grantedMatcher: policy.target }
      : {}),
    ...(selected.candidate === undefined
      ? {}
      : {
          actualScope: selected.candidate.scope,
          ...(selected.candidate.matcher === undefined
            ? {}
            : { grantedMatcher: selected.candidate.matcher }),
          ...(selected.persistedRuleId === undefined
            ? {}
            : { matchedRuleId: selected.persistedRuleId }),
        }),
  };
}

interface PreparedAuthorization {
  readonly subject: ApprovalSubject;
  readonly context: ApprovalContext;
  readonly violation: BoundaryViolation | undefined;
  readonly policy: PreparedApprovalPolicy | undefined;
}

/**
 * 预批准里**唯一由闸门交给策略的一格**：无人值守时接不接受工具自报的只读网络取用。
 * 越界类别那条仍只在 `loop/pipeline.ts` 处置（openspec「按任务放开只读网络取用」design §1.5）。
 */
function unattendedNetworkReadOf(runtime: AuthorizationRuntime): boolean {
  return runtime.options.preapproval?.networkAccess === 'read';
}

export async function authorizeApproval(
  runtime: AuthorizationRuntime,
  subject: ApprovalSubject,
): Promise<ApprovalOutcome> {
  const preparedRevision = runtime.promptRevision?.();
  const frozenSubject = snapshotApprovalSubject(subject);
  const context: ApprovalContext = {
    approvalId: runtime.nextId(),
    callId: subject.callId,
    toolName: subject.toolName,
    input: frozenSubject.input,
    signal: runtime.options.signal,
  };
  const violation = runtime.options.guard?.(frozenSubject);
  const policy =
    runtime.options.policy === undefined
      ? undefined
      : await prepareApprovalPolicy(
          runtime.options.policy,
          frozenSubject,
          violation,
          context.approvalId,
          runtime.options.permission !== undefined,
          unattendedNetworkReadOf(runtime),
        );
  const prepared = { subject: frozenSubject, context, violation, policy };
  if (policy?.action === 'prompt' && runtime.serializePrompt !== undefined) {
    return runtime.serializePrompt(async (waited, ask) => {
      // 等待或准备期间跨过其他裁决后重新读取规则；复用原编号和冻结入参。
      const latest =
        waited && !runtime.options.signal?.aborted
          ? await refreshAuthorization(runtime, prepared)
          : prepared;
      return finishAuthorization({ ...runtime, ask }, latest);
    }, preparedRevision);
  }
  return finishAuthorization(runtime, prepared);
}

async function refreshAuthorization(
  runtime: AuthorizationRuntime,
  prepared: PreparedAuthorization,
): Promise<PreparedAuthorization> {
  const violation = runtime.options.guard?.(prepared.subject);
  const policy = await prepareApprovalPolicy(
    runtime.options.policy!,
    prepared.subject,
    violation,
    prepared.context.approvalId,
    runtime.options.permission !== undefined,
    unattendedNetworkReadOf(runtime),
  );
  return { ...prepared, violation, policy };
}

async function finishAuthorization(
  runtime: AuthorizationRuntime,
  prepared: PreparedAuthorization,
): Promise<ApprovalOutcome> {
  const { subject: frozenSubject, violation, policy } = prepared;
  let context = prepared.context;
  const effectiveViolation = effectiveViolationOf(frozenSubject, violation, policy);
  const audited = await auditBefore(
    runtime,
    context,
    policy,
    effectiveViolation,
    frozenSubject.action,
  );
  if (!audited.ok) {
    return audited.outcome;
  }
  context = audited.context;
  if (
    runtime.options.signal?.aborted &&
    effectiveViolation !== undefined &&
    policy?.action !== 'allow' &&
    policy?.action !== 'deny'
  ) {
    return finishOutcome(runtime, outcomeOf(context, ABORTED, effectiveViolation, policy));
  }
  await recordRuleHit(runtime, policy);
  const automatic = await policyOutcome(runtime, context, policy, effectiveViolation);
  if (automatic !== undefined) {
    return automatic;
  }
  if (effectiveViolation === undefined) {
    const outcome = outcomeOf(
      context,
      {
        decision: 'allowed-once',
        cause: 'not-required',
        ...sameText('本次调用未穿越需要审批的边界。'),
      },
      undefined,
    );
    runtime.decisions.push(outcome);
    return outcome;
  }
  const request = requestOf(frozenSubject, effectiveViolation, policy);
  const responder = runtime.options.permission;
  const received =
    responder === undefined ? NO_CHANNEL : await runtime.ask(responder, request, context);
  const selected = await selectedAnswer(runtime, request, context, policy, received);
  return finishOutcome(
    runtime,
    answeredOutcome(context, effectiveViolation, policy, received, selected),
    selected,
  );
}

export type { AuthorizationRuntime };
