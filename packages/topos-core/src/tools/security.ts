import path from 'node:path';

import { resolveFromWorkspace } from '../scope/paths.js';
import { approvalCommandDigest } from '../security/approval-policy-gate.js';

import { runtimeScopeField } from './fs-scope.js';
import { stringField, type ShellDialect, type ToolSecurityDeclaration } from './types.js';

export function fileSecurity(
  effect: 'read' | 'write',
  access: 'read' | 'write',
): ToolSecurityDeclaration {
  return {
    effect,
    target(input, context) {
      const requested = stringField(input, 'path');
      if (requested === undefined || runtimeScopeField(input) !== 'workspace') {
        return undefined;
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
