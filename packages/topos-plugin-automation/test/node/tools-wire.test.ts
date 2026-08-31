/**
 * 工具贡献那条**接线**：`automationToolExtension()` 装出来的四件工具，用的是不是
 * 「这个数据根 + 这个用户」那一份 store。
 *
 * 与 `tools.test.ts` 的分工是刻意的：那一份直接把 store 递进去，测的是四件工具的行为；
 * 这一份从**真的组合根**装起（`createProcessContext → openWorkspaceContext →
 * openSessionContext → beginRun`），测的是"那些零件真的被接上了"。
 *
 * **接错的后果不响**：另造一个 store，四件工具照常能建能删，只是 `claimRun` 的进程内
 * 串行队列多了一条——而那条队列正是"同一个窗口只认领得到一次"今天唯一的依据。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import type { ToolContext, ToolSuiteConfig } from '@topos/core';
import {
  beginRun,
  createProcessContext,
  openSessionContext,
  openWorkspaceContext,
  type ProcessContext,
  type RunContext,
} from '@topos/core';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { AUTOMATION_BUILTIN_PLUGIN } from '@/node/builtin-plugin.js';
import { automationStoreFor } from '@/node/wiring.js';
import { automationToolExtension } from '@/node/tools/index.js';
import { createKernelPluginRegistry } from '@topos/core';

const USER = 'local';
const WORKSPACE = 'ws-wire';

/** 四件工具一个字段都不碰 `ToolContext`（理由见 `tools.test.ts`）。 */
const NO_TOOL_CONTEXT = {} as ToolContext;

/**
 * 装配这次运行要的最小配置。**两格是必填的**，且都是安全决定：部署缺省档位与
 * 本部署要求的执行完整性——core 刻意不给它们缺省值。
 */
const SUITE_CONFIG: ToolSuiteConfig = {
  deploymentMode: 'read-only',
  requiredEnforcement: 'partial',
};

const opened: Array<{ ctx: ProcessContext; dir: string }> = [];

afterEach(async () => {
  while (opened.length > 0) {
    const entry = opened.pop();
    if (entry === undefined) {
      continue;
    }
    entry.ctx.dispose();
    await rm(entry.dir, { recursive: true, force: true });
  }
});

async function runContext(): Promise<{ ctx: ProcessContext; run: RunContext }> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-wire-'));
  const ctx = createProcessContext({ home: dir, homedir: dir });
  opened.push({ ctx, dir });
  const workspace = await openWorkspaceContext(ctx, { userId: USER, workspaceId: WORKSPACE });
  const session = openSessionContext(workspace, { sessionId: 'session-1' });
  return { ctx, run: beginRun(session, { runId: 'run-1' }) };
}

const toolsOf = (run: RunContext) =>
  automationToolExtension()({ run, config: SUITE_CONFIG, knownToolNames: () => [] });

describe('四件工具的装配', () => {
  /**
   * **判据是引用相等，不是"盘上有没有这个文件"。**
   *
   * 这一格从前断的是 `automationStoreFor(ctx, USER).readTask('wired') !== null`，
   * 而那句话守不住本文件头注声称要守的东西：把装配点换成 `createAutomationStore`
   * 另造一个，落点算出来仍是同一个目录，文件照样在，**这条断言照样绿**——而进程内
   * 那条串行队列已经变成两条了，"同一个窗口只认领得到一次"当场失效。
   *
   * 有区分力的形态就在隔壁 `wiring.test.ts:56`：`toBe`。这里够不着工具手里的那个
   * 引用（`createAutomationTools` 不把它转出来），所以换一条等价的路——**在缓存那一份
   * 上包一层，看工具的调用是不是落在它身上**，并把接收者本身拿出来做引用比较。
   * 另造一个 store 的话，这一层一次都不会被调到。
   */
  it('用的是「这个数据根 + 这个用户」那一份 store，不是另造的一个', async () => {
    const { ctx, run } = await runContext();
    const store = automationStoreFor(ctx, USER);
    const receivers: unknown[] = [];
    const createTask = store.createTask.bind(store);
    store.createTask = function wrapped(this: unknown, task) {
      receivers.push(this);
      return createTask(task);
    };
    const create = toolsOf(run).find((tool) => tool.name === 'automation_create');

    const result = await create?.execute(
      {
        taskId: 'wired',
        name: '接线用的一条',
        prompt: '跑一下，把结果写进知识库。',
        workspaceId: WORKSPACE,
        trigger: { kind: 'interval', every: 15, unit: 'minutes' },
      },
      NO_TOOL_CONTEXT,
    );

    expect({ ok: result?.ok, calls: receivers.length }).toEqual({ ok: true, calls: 1 });
    expect(receivers[0]).toBe(store);
  });

  it('不给 workspaceId 时，列出的是这台机器上真的登记过的工作区', async () => {
    const { run } = await runContext();
    const create = toolsOf(run).find((tool) => tool.name === 'automation_create');

    const result = await create?.execute(
      {
        taskId: 'no-workspace',
        name: '缺一格',
        prompt: '跑一下。',
        trigger: { kind: 'interval', every: 15, unit: 'minutes' },
      },
      NO_TOOL_CONTEXT,
    );

    expect({ ok: result?.ok, lists: result?.output.includes(WORKSPACE) }).toEqual({
      ok: false,
      lists: true,
    });
  });

  it('统一运行贡献把组合根的后台健康 Adapter 接进工具回执', async () => {
    const { run } = await runContext();
    const registrar = createKernelPluginRegistry();
    await AUTOMATION_BUILTIN_PLUGIN.activate(
      registrar.forPlugin(AUTOMATION_BUILTIN_PLUGIN.manifest.id),
    );
    const daemonHealth = vi.fn(() => ({
      state: 'running' as const,
      reason: 'healthy' as const,
      supervision: 'platform' as const,
      lastScheduledEpochMs: 1,
      pid: 1,
    }));
    const patch = await registrar.runtimeContexts[0]?.contribution.contribute({
      run,
      config: SUITE_CONFIG as never,
      services: { daemonHealth },
    });
    const create = patch?.toolExtensions?.[0]?.({
      run,
      config: SUITE_CONFIG,
      knownToolNames: () => [],
    }).find((tool) => tool.name === 'automation_create');

    const result = await create?.execute(
      {
        taskId: 'runtime-health',
        name: '健康接线',
        prompt: '跑一下。',
        workspaceId: WORKSPACE,
        trigger: { kind: 'interval', every: 15, unit: 'minutes' },
      },
      NO_TOOL_CONTEXT,
    );
    expect({ ok: result?.ok, healthReads: daemonHealth.mock.calls.length }).toEqual({
      ok: true,
      healthReads: 1,
    });
  });
});
