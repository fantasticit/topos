import path from 'node:path';

import { resolveFromWorkspace } from '../scope/paths.js';
import { approvalCommandDigest } from '../security/approval-policy-gate.js';

import { runtimeScopeField } from './fs-scope.js';
import { guardWritePath, type PathGuardOutcome } from './guard.js';
import type { ApprovalMatcher } from '../protocol/requests.js';
import {
  stringField,
  type ShellDialect,
  type ToolContext,
  type ToolSecurityDeclaration,
} from './types.js';

export function requiresSandboxWriteApproval(
  target: ApprovalMatcher | undefined,
  context: ToolContext | undefined,
): boolean {
  return (
    context !== undefined &&
    target?.kind === 'path' &&
    target.access === 'write' &&
    guardWritePath(context, target.root).kind === 'rejected'
  );
}

export function fileSecurity(
  effect: 'read' | 'write',
  access: 'read' | 'write',
  runtimeTarget?: (requested: string, context: ToolContext) => PathGuardOutcome,
): ToolSecurityDeclaration {
  return {
    effect,
    target(input, context) {
      const requested = stringField(input, 'path');
      const scope = runtimeScopeField(input);
      if (requested === undefined || scope === null) {
        return undefined;
      }
      if (scope === 'runtime') {
        const guarded = runtimeTarget?.(requested, context);
        return guarded?.kind === 'ok'
          ? { kind: 'path', root: path.dirname(guarded.path), access }
          : undefined;
      }
      const resolved = resolveFromWorkspace(
        context.policy.workspaceRoot,
        requested,
        context.resolver,
      );
      return { kind: 'path', root: path.dirname(resolved), access };
    },
  };
}

export function searchSecurity(): ToolSecurityDeclaration {
  return {
    effect: 'read',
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
      return {
        kind: 'command',
        shell,
        cwd: context.policy.workspaceRoot,
        sandboxMode: context.policy.mode,
        commandHash: approvalCommandDigest(command),
      };
    },
  };
}
