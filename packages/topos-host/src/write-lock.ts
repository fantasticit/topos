import type { ToolPreDecision, ToolResult } from '@topos/core';

const WRITE_TOOLS = new Set(['Write', 'Edit']);
const READ_TOOLS = new Set(['Read', 'Glob', 'Grep']);

export function createWriteLockMap(): WriteLockMap {
  return new WriteLockMap();
}

export class WriteLockMap {
  private readonly holders = new Map<string, string>();

  tryAcquire(sessionId: string, realpath: string): boolean {
    const owner = this.holders.get(realpath);
    if (owner === undefined) {
      this.holders.set(realpath, sessionId);
      return true;
    }
    return owner === sessionId;
  }

  release(sessionId: string, realpath: string): void {
    if (this.holders.get(realpath) === sessionId) {
      this.holders.delete(realpath);
    }
  }

  releaseAll(sessionId: string): void {
    for (const [path, owner] of this.holders) {
      if (owner === sessionId) {
        this.holders.delete(path);
      }
    }
  }

  ownerOf(realpath: string): string | undefined {
    return this.holders.get(realpath);
  }
}

export function pathOfInput(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null) {
    return undefined;
  }
  const path = (input as { path?: unknown }).path;
  return typeof path === 'string' ? path : undefined;
}

export function decideWriteLock(options: {
  readonly toolName: string;
  readonly sessionId: string;
  readonly realpath: string | undefined;
  readonly locks: WriteLockMap;
}): ToolPreDecision {
  if (!WRITE_TOOLS.has(options.toolName) || options.realpath === undefined) {
    return { kind: 'proceed' };
  }
  if (options.locks.tryAcquire(options.sessionId, options.realpath)) {
    return { kind: 'proceed' };
  }
  const result: ToolResult = {
    ok: false,
    code: 'invalid-input',
    output: `文件正忙：${options.realpath} 正被另一会话写入。`,
  };
  return { kind: 'substitute', result };
}

export function isReadTool(toolName: string): boolean {
  return READ_TOOLS.has(toolName);
}

export function busyResult(realpath: string): ToolResult {
  return {
    ok: false,
    code: 'invalid-input',
    output: `文件正忙：${realpath} 正被另一会话写入。`,
  };
}
