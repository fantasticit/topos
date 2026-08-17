import { resolveWithinWorkspace, type PathResolver } from '@topos/core';
import { isCommandTool } from '@topos/core/deploy';
import type { BoundaryGuard, BoundaryViolation } from '@topos/core';

/**
 * 桌面缺省边界表：工作区外写 / 批量删除需要人。
 *
 * 库不自带默认表；不注入判定器即没有任何调用需要审批，缺省结局会变成「不可用」。
 */
export function createDesktopBoundary(
  workspaceRoot: string,
  resolver: PathResolver,
): BoundaryGuard {
  return (subject): BoundaryViolation | undefined => {
    const input = subject.input;
    const path = pathOf(input);
    if (path !== undefined && isWriteTool(subject.toolName)) {
      try {
        resolveWithinWorkspace(workspaceRoot, path, resolver);
      } catch {
        return {
          kind: 'path.outside',
          path,
          workspaceRoot,
          access: 'write',
        };
      }
    }
    const deleted = pathsOf(input);
    if (isCommandTool(subject.toolName) && looksLikeBulkDelete(input)) {
      return {
        kind: 'delete.bulk',
        count: deleted.length === 0 ? 1 : deleted.length,
        paths: deleted,
        root: workspaceRoot,
      };
    }
    return undefined;
  };
}

function isWriteTool(name: string): boolean {
  return name === 'Write' || name === 'Edit';
}

function pathOf(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const path = (input as { path?: unknown }).path;
  return typeof path === 'string' ? path : undefined;
}

function pathsOf(input: unknown): readonly string[] {
  if (typeof input !== 'object' || input === null) {
    return [];
  }
  const paths = (input as { paths?: unknown }).paths;
  return Array.isArray(paths)
    ? paths.filter((item): item is string => typeof item === 'string')
    : [];
}

function looksLikeBulkDelete(input: unknown): boolean {
  if (typeof input !== 'object' || input === null) {
    return false;
  }
  const command = (input as { command?: unknown }).command;
  if (typeof command !== 'string') {
    return false;
  }
  return /\brm\b/.test(command) && /(\s-r|\s-rf|\s--recursive)/.test(command);
}
