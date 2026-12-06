import { createHash } from 'node:crypto';
import path from 'node:path';

import {
  isKernelEnforced,
  type ApprovalCandidate,
  type ApprovalMatcher,
  type BoundaryViolation,
  type PermissionReply,
  type PermissionRequest,
} from '../protocol/requests.js';

import { evaluateApprovalPolicy, type ToolEffect } from './approval-policy.js';
import { suggestCommandPatterns } from './command-pattern.js';
import type { ApprovalPolicyRuntime, ApprovalSubject, PreparedApprovalPolicy } from './types.js';

export interface ApprovalSelection {
  readonly candidate: ApprovalCandidate | undefined;
  readonly invalid: boolean;
}

function legacyWorkspaceCandidate(
  request: PermissionRequest,
  answer: PermissionReply,
): ApprovalCandidate | undefined {
  if (answer.approvalScope !== 'workspace') {
    return undefined;
  }
  return request.candidates?.find(
    (item) =>
      item.action === 'allow' &&
      item.scope === 'workspace' &&
      item.matcher?.kind !== 'command-pattern',
  );
}

export function approvalSelectionOf(
  request: PermissionRequest,
  answer: PermissionReply,
): ApprovalSelection {
  const candidate =
    answer.candidateId === undefined
      ? legacyWorkspaceCandidate(request, answer)
      : request.candidates?.find((item) => item.id === answer.candidateId);
  if (
    candidate === undefined &&
    (answer.candidateId !== undefined ||
      (answer.approvalScope === 'workspace' && request.candidates !== undefined))
  ) {
    return { candidate: undefined, invalid: true };
  }
  if (
    candidate !== undefined &&
    ((candidate.action === 'allow' && answer.decision !== 'allowed-once') ||
      (candidate.action === 'deny' && answer.decision !== 'rejected'))
  ) {
    return { candidate: undefined, invalid: true };
  }
  return { candidate, invalid: false };
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonical);
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const source = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(source)
      .sort()
      .filter((key) => source[key] !== undefined)
      .map((key) => [key, canonical(source[key])]),
  );
}

export function approvalInputDigest(input: unknown): string {
  const serialized = JSON.stringify(canonical(input));
  return createHash('sha256')
    .update(serialized === undefined ? 'undefined' : serialized)
    .digest('hex');
}

export function approvalCommandDigest(command: string): string {
  return createHash('sha256').update(command).digest('hex');
}

function userOnceViolationOf(subject: ApprovalSubject): BoundaryViolation {
  const effect = subject.effect;
  return effect === undefined || effect === 'read' || effect === 'unknown'
    ? {
        kind: 'tool.unknown-side-effect',
        tool: subject.toolName,
        inputHash: approvalInputDigest(subject.input),
      }
    : { kind: 'tool.side-effect', tool: subject.toolName, effect };
}

export function effectiveViolationOf(
  subject: ApprovalSubject,
  violation: BoundaryViolation | undefined,
  policy: Pick<PreparedApprovalPolicy, 'effect' | 'target'> | undefined,
): BoundaryViolation | undefined {
  if (violation === undefined && policy === undefined && subject.userOnce === true) {
    // 不带审批策略时没有模式与规则可判；单次放行本身就是要当场经用户的边界，不能按未越界放行。
    return userOnceViolationOf(subject);
  }
  if (violation !== undefined || policy === undefined || policy.effect === 'read') {
    return violation;
  }
  const input = subject.input as { command?: unknown } | null;
  if (policy.target.kind === 'command' && typeof input?.command === 'string') {
    const { shell, cwd, sandboxMode } = policy.target;
    return { kind: 'command.exact', command: input.command, shell, cwd, sandboxMode };
  }
  if (policy.effect === 'unknown') {
    return {
      kind: 'tool.unknown-side-effect',
      tool: subject.toolName,
      inputHash:
        policy.target.kind === 'exact-call'
          ? policy.target.inputHash
          : approvalInputDigest(subject.input),
    };
  }
  return { kind: 'tool.side-effect', tool: subject.toolName, effect: policy.effect };
}

function effectOf(violation: BoundaryViolation | undefined): ToolEffect {
  if (violation === undefined) {
    return 'unknown';
  }
  switch (violation.kind) {
    case 'path.outside':
    case 'path.changed':
      return violation.access === 'read' ? 'read' : 'write';
    case 'command.exact':
      return 'process';
    case 'network.egress':
    case 'host.tool':
      return 'external';
    case 'delete.bulk':
      return 'destructive';
    case 'tool.side-effect':
      return violation.effect;
    case 'quota':
      return 'external';
    case 'tool.unknown-side-effect':
      return 'unknown';
  }
}

function matcherOf(
  subject: ApprovalSubject,
  violation: BoundaryViolation | undefined,
): ApprovalMatcher {
  if (subject.target !== undefined) {
    return subject.target;
  }
  if (violation === undefined) {
    return {
      kind: 'exact-call',
      toolId: subject.toolName,
      inputHash: approvalInputDigest(subject.input),
    };
  }
  switch (violation.kind) {
    case 'path.outside':
      return { kind: 'path', root: violation.path, access: violation.access };
    case 'path.changed':
      return { kind: 'path', root: violation.currentPath, access: violation.access };
    case 'command.exact':
      return {
        kind: 'command',
        shell: violation.shell,
        cwd: violation.cwd,
        sandboxMode: violation.sandboxMode,
        commandHash: approvalCommandDigest(violation.command),
      };
    case 'network.egress':
      return {
        kind: 'network',
        protocol: violation.protocol ?? 'tcp',
        host: violation.host,
        port: violation.port ?? 0,
      };
    case 'delete.bulk':
      return {
        kind: 'bulk-delete',
        root: violation.root ?? path.dirname(violation.paths[0] ?? '.'),
        maxCount: violation.count,
      };
    case 'host.tool':
      return {
        kind: 'external-tool',
        provider: violation.provider ?? 'host',
        ...(violation.service === undefined ? {} : { service: violation.service }),
        tool: violation.tool,
        configDigest:
          violation.configDigest ?? approvalInputDigest(violation.address ?? violation.tool),
      };
    case 'quota':
      return { kind: 'quota', resource: violation.resource, max: violation.requested };
    case 'tool.side-effect':
      return {
        kind: 'exact-call',
        toolId: violation.tool,
        inputHash: approvalInputDigest(subject.input),
      };
    case 'tool.unknown-side-effect':
      return { kind: 'exact-call', toolId: violation.tool, inputHash: violation.inputHash };
  }
}

function candidatesOf(
  approvalId: string,
  target: ApprovalMatcher,
  allowHighRisk: boolean,
  pathTarget: ApprovalSubject['pathTarget'],
): readonly ApprovalCandidate[] {
  const suggested =
    target.kind === 'path' && pathTarget === 'file'
      ? { ...target, root: path.dirname(target.root) }
      : target;
  const persistentAllow =
    (target.kind !== 'bulk-delete' && target.kind !== 'quota') || allowHighRisk;
  const serviceTarget =
    target.kind === 'external-tool' && target.service !== undefined && target.tool !== undefined
      ? {
          kind: 'external-tool' as const,
          provider: target.provider,
          service: target.service,
          configDigest: target.configDigest,
        }
      : undefined;
  return [
    { id: `${approvalId}:allow:call`, action: 'allow', scope: 'call', matcher: target },
    { id: `${approvalId}:allow:session`, action: 'allow', scope: 'session', matcher: suggested },
    ...(persistentAllow
      ? [
          {
            id: `${approvalId}:allow:workspace`,
            action: 'allow' as const,
            scope: 'workspace' as const,
            matcher: suggested,
          },
        ]
      : []),
    ...(persistentAllow && serviceTarget !== undefined
      ? [
          {
            id: `${approvalId}:allow:workspace-service`,
            action: 'allow' as const,
            scope: 'workspace' as const,
            matcher: serviceTarget,
          },
        ]
      : []),
    { id: `${approvalId}:deny:call`, action: 'deny', scope: 'call' },
    { id: `${approvalId}:deny:workspace`, action: 'deny', scope: 'workspace', matcher: suggested },
  ];
}

/**
 * **「本次任务内，这个工具不再逐条问」那一档。**
 *
 * 只在两类目标上给：`command`（整条命令的哈希）与 `exact-call`（整份入参的摘要）——
 * 这两类的身份就是"这一次调用"，下一次必然不匹配，而 78% 的真实命令连
 * `command-pattern` 都推不出来（理由与实测数据写在 `ApprovalMatcher` 的 `tool` 上）。
 * 其余几类各自绑着一个具体资源，那是另一个问题，不该由一条按工具的规则盖过。
 *
 * **拿不到沙箱模式就一档都不给**（fail-closed）：这一档的全部安全性建在那个模式上。
 * 会话级无条件给，长期那一档要先开高风险长期授权（`assertHighRiskEnabled`）。
 */
function toolCandidates(
  approvalId: string,
  target: ApprovalMatcher,
  toolName: string,
  sandboxMode: ApprovalSubject['sandboxMode'],
  allowHighRisk: boolean,
): readonly ApprovalCandidate[] {
  if (
    sandboxMode === undefined ||
    toolName === '' ||
    (target.kind !== 'command' && target.kind !== 'exact-call')
  ) {
    return [];
  }
  const matcher: ApprovalMatcher = { kind: 'tool', toolId: toolName, sandboxMode };
  return [
    { id: `${approvalId}:allow:session-tool`, action: 'allow', scope: 'session', matcher },
    /*
     * **长期那一档要先开高风险长期授权**（`assertHighRiskEnabled` 那道闸）。
     * 没开时它在这里就不生成——比生成出来再被存储层拒掉好：后者让用户点完才知道不行。
     */
    ...(allowHighRisk
      ? [
          {
            id: `${approvalId}:allow:workspace-tool`,
            action: 'allow' as const,
            scope: 'workspace' as const,
            matcher,
          },
        ]
      : []),
  ];
}

function patternCandidates(
  approvalId: string,
  target: ApprovalMatcher,
  command?: string,
): readonly ApprovalCandidate[] {
  if (
    target.kind !== 'command' ||
    command === undefined ||
    approvalCommandDigest(command) !== target.commandHash
  ) {
    return [];
  }
  const patterns = suggestCommandPatterns(command, target.shell);
  if (patterns === undefined) {
    return [];
  }
  const matcher: ApprovalMatcher = {
    kind: 'command-pattern',
    shell: target.shell,
    cwd: target.cwd,
    sandboxMode: target.sandboxMode,
    patterns,
  };
  return [
    { id: `${approvalId}:allow:session-pattern`, action: 'allow', scope: 'session', matcher },
    { id: `${approvalId}:allow:workspace-pattern`, action: 'allow', scope: 'workspace', matcher },
    { id: `${approvalId}:deny:workspace-pattern`, action: 'deny', scope: 'workspace', matcher },
  ];
}

async function validCandidates(
  runtime: ApprovalPolicyRuntime,
  candidates: readonly ApprovalCandidate[],
  singleUseOnly: boolean,
): Promise<readonly ApprovalCandidate[]> {
  const checked = await Promise.all(
    candidates.map(async (candidate) => {
      if (candidate.scope === 'call') {
        return [candidate];
      }
      if (singleUseOnly && candidate.action === 'allow') {
        return [];
      }
      try {
        await runtime.validateSelection?.(candidate);
        return [candidate];
      } catch {
        return [];
      }
    }),
  );
  return checked.flat();
}

export async function prepareApprovalPolicy(
  runtime: ApprovalPolicyRuntime,
  subject: ApprovalSubject,
  violation: BoundaryViolation | undefined,
  approvalId: string,
  hasPermissionChannel: boolean,
  unattendedNetworkRead = false,
): Promise<PreparedApprovalPolicy> {
  const loaded = await runtime.load();
  const target = matcherOf(subject, violation);
  const rawCommand = (subject.input as { command?: unknown } | null)?.command;
  const command =
    typeof rawCommand === 'string' &&
    target.kind === 'command' &&
    approvalCommandDigest(rawCommand) === target.commandHash
      ? rawCommand
      : undefined;
  const effect = subject.effect ?? effectOf(violation);
  const effectiveViolation = effectiveViolationOf(subject, violation, { target, effect });
  // 命令指纹只能绑定执行字节，不能证明独立的路径、数量或配额边界。
  const independentBoundary =
    target.kind === 'command' && violation !== undefined && violation.kind !== 'command.exact';
  const decision = evaluateApprovalPolicy({
    mode: loaded.mode,
    modeSource: loaded.modeSource,
    effect,
    target,
    toolId: subject.toolName,
    ...(subject.sandboxMode === undefined ? {} : { sandboxMode: subject.sandboxMode }),
    command,
    searchesDescendants: subject.searchesDescendants,
    networkAccess: subject.networkAccess,
    rules: independentBoundary
      ? loaded.rules.filter((rule) => rule.effect === 'deny')
      : loaded.rules,
    unattended: loaded.unattended ?? !hasPermissionChannel,
    unattendedNetworkRead,
    hardBlocked: violation === undefined ? false : isKernelEnforced(violation),
    taskPreapproved:
      loaded.taskPreapproved ?? runtime.isTaskPreapproved?.(effectiveViolation) ?? false,
    boundaryRequired: violation !== undefined || subject.requiresApproval === true,
    userOnce: subject.userOnce === true,
    userSessionGrant: subject.userSessionGrant === true,
  });
  return {
    ...decision,
    effect,
    target,
    candidates:
      decision.action === 'prompt'
        ? await promptCandidates(runtime, subject, violation, approvalId, {
            target,
            command,
            allowHighRisk: loaded.allowHighRiskPersistentGrants ?? false,
            independentBoundary,
          })
        : [],
  };
}

/**
 * 只认人工放行的那一类：只出「允许一次」，带 `userSessionGrant` 时再加同一目标的本次任务期间
 * （逐次入参摘要的目标除外，理由见 `ApprovalSubject.userSessionGrant`）。长期范围与拒绝候选在源头
 * 就不产生，界面也就画不出对应的动作。会话级候选与别的候选一样先经宿主校验可保存性。
 */
function userOnceCandidates(
  runtime: ApprovalPolicyRuntime,
  subject: ApprovalSubject,
  approvalId: string,
  target: ApprovalMatcher,
  independentBoundary: boolean,
): Promise<readonly ApprovalCandidate[]> {
  const once: ApprovalCandidate = {
    id: `${approvalId}:allow:call`,
    action: 'allow',
    scope: 'call',
    matcher: target,
  };
  if (subject.userSessionGrant !== true || target.kind === 'exact-call') {
    return Promise.resolve([once]);
  }
  return validCandidates(
    runtime,
    [
      once,
      { id: `${approvalId}:allow:session`, action: 'allow', scope: 'session', matcher: target },
    ],
    independentBoundary,
  );
}

async function promptCandidates(
  runtime: ApprovalPolicyRuntime,
  subject: ApprovalSubject,
  violation: BoundaryViolation | undefined,
  approvalId: string,
  facts: {
    readonly target: ApprovalMatcher;
    readonly command: string | undefined;
    readonly allowHighRisk: boolean;
    readonly independentBoundary: boolean;
  },
): Promise<readonly ApprovalCandidate[]> {
  const { target, command, allowHighRisk } = facts;
  if (subject.userOnce === true) {
    return userOnceCandidates(runtime, subject, approvalId, target, facts.independentBoundary);
  }
  return validCandidates(
    runtime,
    [
      ...candidatesOf(
        approvalId,
        target,
        allowHighRisk,
        subject.pathTarget ??
          (violation?.kind === 'path.outside' || violation?.kind === 'path.changed'
            ? 'file'
            : undefined),
      ),
      ...patternCandidates(approvalId, target, command),
      ...toolCandidates(approvalId, target, subject.toolName, subject.sandboxMode, allowHighRisk),
    ],
    facts.independentBoundary,
  );
}
