import { resolveFromWorkspace, resolveRealPath, resolveWithinWorkspace } from '../scope/paths.js';
import { approvalCommandDigest } from '../security/approval-policy-gate.js';

import { runtimeScopeField } from './fs-scope.js';
import { guardWritePath, type PathGuardOutcome } from './guard.js';
import type { ApprovalMatcher } from '../protocol/requests.js';
import {
  fieldOf,
  stringField,
  type ShellDialect,
  type ToolContext,
  type ToolSecurityDeclaration,
} from './types.js';

export function requiresSandboxWriteApproval(
  target: ApprovalMatcher | undefined,
  context: ToolContext | undefined,
  declaration?: ToolSecurityDeclaration,
  input?: unknown,
): boolean {
  return (
    context !== undefined &&
    target?.kind === 'path' &&
    target.access === 'write' &&
    (declaration?.requiresWriteApproval?.(input, context) ??
      guardWritePath(context, target.root).kind === 'rejected')
  );
}

export function fileSecurity(
  effect: 'read' | 'write',
  access: 'read' | 'write',
  runtimeTarget?: (requested: string, context: ToolContext) => PathGuardOutcome,
): ToolSecurityDeclaration {
  return {
    effect,
    pathTarget: 'file',
    requiresWriteApproval(input, context) {
      const requested = stringField(input, 'path');
      if (
        runtimeScopeField(input) === 'runtime' &&
        requested !== undefined &&
        runtimeTarget?.(requested, context).kind === 'ok'
      ) {
        return false;
      }
      return undefined;
    },
    target(input, context) {
      const requested = stringField(input, 'path');
      const scope = runtimeScopeField(input);
      if (requested === undefined || scope === null) {
        return undefined;
      }
      if (scope === 'runtime') {
        const guarded = runtimeTarget?.(requested, context);
        return guarded?.kind === 'ok' ? { kind: 'path', root: guarded.path, access } : undefined;
      }
      const resolved = resolveFromWorkspace(
        context.policy.workspaceRoot,
        requested,
        context.resolver,
      );
      return { kind: 'path', root: resolved, access };
    },
  };
}

export function searchSecurity(): ToolSecurityDeclaration {
  return {
    effect: 'read',
    searchesDescendants: true,
    target(input, context) {
      const requested = stringField(input, 'path') ?? context.policy.workspaceRoot;
      const resolved = resolveFromWorkspace(
        context.policy.workspaceRoot,
        requested,
        context.resolver,
      );
      return { kind: 'path', root: resolved, access: 'read' };
    },
  };
}

export function commandSecurity(shell: ShellDialect): ToolSecurityDeclaration {
  return {
    effect: 'process',
    target(input, context) {
      const command = stringField(input, 'command');
      if (command === undefined) {
        return undefined;
      }
      const rawCwd = fieldOf(input, 'cwd');
      if (rawCwd !== undefined && (typeof rawCwd !== 'string' || rawCwd.trim() === '')) {
        return undefined;
      }
      const requestedCwd = typeof rawCwd === 'string' ? rawCwd : undefined;
      let cwd: string;
      try {
        cwd =
          requestedCwd === undefined && context.cwd === undefined
            ? resolveRealPath(context.policy.workspaceRoot, context.resolver)
            : resolveWithinWorkspace(
                context.policy.workspaceRoot,
                requestedCwd ?? context.cwd ?? '',
                context.resolver,
              );
      } catch {
        // 入参错误由工具本体返回结构化失败；审批层不应因目标算不出来而抛异常。
        return undefined;
      }
      return {
        kind: 'command',
        shell,
        cwd,
        sandboxMode: context.policy.mode,
        commandHash: approvalCommandDigest(command),
      };
    },
  };
}
