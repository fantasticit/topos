/**
 * **凡是「对命令工具做点什么」的地方，都必须按名字集合判断**
 * （`topos-windows-runnable` D-W1）。
 *
 * Windows 上命令工具叫 `PowerShell`。与 `'Bash'` 等值比较的写法在那台机器上会
 * **静默失效**——不抛错、不告警，只是守卫不再拦、预算不再计数。这类失效的代价
 * 恰恰在最不该出事的地方：一条 `Remove-Item -Recurse` 不再需要人点头，
 * 一堆命令并发起来不再受子进程预算约束。
 *
 * 判据落在两个消费者的**行为**上，且两个名字都要过一遍：只测 `Bash` 的话，
 * 把实现改回等值比较照样全绿。
 */
import { describe, expect, it } from 'vitest';

import type { PathResolver } from '@topos/core';
import { COMMAND_TOOL_NAMES } from '@topos/core/deploy';

import { createDesktopBoundary } from '@/boundary.js';
import { PROCESS_TOOLS } from '@/budget.js';

const ROOT = '/tmp/topos-boundary-fixture';
const HOMEDIR = '/tmp/topos-boundary-home';
const AGENT_HOME = `${HOMEDIR}/.topos`;

/**
 * 边界判定器要一份路径解析端口，但**批量删除那条分支根本不碰它**（它只看命令文本）。
 * 用恒等替身而不是真实现：这条用例验的是「守卫认不认这个工具名」，
 * 把真 realpath 拉进来只会让失败原因多一种可能。
 */
const RESOLVER: PathResolver = { realpath: (p: string) => p, readlink: (p: string) => p };

/** 一条一眼可见的批量删除。判据是「要不要人点头」，不是这条命令本身。 */
const BULK_DELETE = { command: 'rm -rf ./build ./dist ./out' };

describe('命令工具的消费者按集合判断', () => {
  it('批量删除守卫对两个名字都生效', () => {
    const guard = createDesktopBoundary({
      agentHome: AGENT_HOME,
      homedir: HOMEDIR,
      resolver: RESOLVER,
      workspaceRoot: ROOT,
    });

    for (const name of COMMAND_TOOL_NAMES) {
      const violation = guard({ callId: 'c1', toolName: name, input: BULK_DELETE });

      expect(violation?.kind, `${name} 上没拦住批量删除`).toBe('delete.bulk');
    }
  });

  it('子进程预算对两个名字都计数', () => {
    for (const name of COMMAND_TOOL_NAMES) {
      expect(PROCESS_TOOLS.has(name), `${name} 不吃子进程预算`).toBe(true);
    }
  });

  it('不是命令工具的照旧不受这两条约束', () => {
    const guard = createDesktopBoundary({
      agentHome: AGENT_HOME,
      homedir: HOMEDIR,
      resolver: RESOLVER,
      workspaceRoot: ROOT,
    });

    expect(guard({ callId: 'c1', toolName: 'Read', input: BULK_DELETE })).toBeUndefined();
    expect(PROCESS_TOOLS.has('Read')).toBe(false);
  });
});
