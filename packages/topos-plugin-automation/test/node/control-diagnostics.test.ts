import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  activateKernelPluginDefinition,
  createKernelPluginRegistry,
  createProcessContext,
  type KernelPluginRegistrar,
  type PluginControlContext,
  type ProcessContext,
} from '@topos/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AUTOMATION_BUILTIN_PLUGIN } from '@/node/builtin-plugin';
import { automationStoreFor } from '@/node/wiring';
import { automationTaskKey, type AutomationTask } from '@/index';
import { automationSessionIdOf } from '@/node/dispatch';
import type { AutomationControlResult } from '@/node/control';

const NOW = Date.UTC(2026, 5, 1, 12);
function task(taskId = 'daily'): AutomationTask {
  return {
    taskId,
    name: taskId,
    enabled: true,
    workspaceId: 'w1',
    prompt: '汇总进展',
    approvedMode: 'read-only',
    timeZone: 'UTC',
    graceSeconds: 300,
    effectiveRange: { fromDate: null, untilDate: null },
    trigger: { kind: 'interval', every: 5, unit: 'minutes', anchorEpochMs: NOW },
  };
}

describe('定时任务定义的控制与诊断真实存储接线', () => {
  let process: ProcessContext;
  let registry: KernelPluginRegistrar;
  let context: PluginControlContext;
  beforeEach(async () => {
    process = createProcessContext({
      home: await mkdtemp(path.join(os.tmpdir(), 'topos-automation-control-')),
    });
    registry = createKernelPluginRegistry();
    await activateKernelPluginDefinition(registry, AUTOMATION_BUILTIN_PLUGIN);
    context = {
      process,
      adapters: {
        host: {
          userId: 'local',
          now: () => NOW,
          previousAliveEpochMs: NOW - 900_000,
          daemonHealth: () => ({
            state: 'running',
            reason: 'healthy',
            supervision: 'platform',
            pid: 1,
            lastScheduledEpochMs: NOW,
          }),
        },
      },
    };
  });
  afterEach(async () => {
    registry.dispose();
    process.dispose();
    await rm(process.home, { recursive: true, force: true });
  });
  async function control(
    name: string,
    params = {},
    input = context,
  ): Promise<AutomationControlResult> {
    const method = registry.controlMethods.find((one) => one.contribution.name === name);
    if (method === undefined) {
      throw new Error(`控制贡献缺失：${name}`);
    }
    return (await method.contribution.run(input, params)) as AutomationControlResult;
  }
  it('保存、列表、读取、历史、删除共享用户存储且附带实时后台状态', async () => {
    expect(await control('save', { task: task() })).toMatchObject({
      scheduler: { state: 'running' },
      task: { nextRun: { state: 'scheduled' } },
    });
    await control('save', { task: { ...task('off'), enabled: false } });
    await control('save', {
      task: { ...task('past'), trigger: { kind: 'once', atEpochMs: NOW - 900_000 } },
    });
    expect(await control('list')).toMatchObject({
      tasks: expect.arrayContaining([
        expect.objectContaining({
          task: expect.objectContaining({ taskId: 'daily' }),
          missedRuns: expect.any(Object),
        }),
        expect.objectContaining({
          task: expect.objectContaining({ taskId: 'off' }),
          nextRun: { state: 'disabled' },
        }),
        expect.objectContaining({
          task: expect.objectContaining({ taskId: 'past' }),
          nextRun: { state: 'exhausted' },
        }),
      ]),
    });
    expect(await control('read', { taskId: 'daily' })).toMatchObject({
      task: { task: { taskId: 'daily' } },
    });
    expect(await control('runs', { taskId: 'daily' })).toMatchObject({ runs: [] });
    expect(await control('delete', { taskId: 'daily' })).toMatchObject({ deleted: true });
    expect(await control('delete', { taskId: 'daily' })).toMatchObject({ deleted: false });
    await expect(control('read', { taskId: 'daily' })).rejects.toMatchObject({
      code: 'AUTOMATION_TASK_NOT_FOUND',
      rpcCode: -32602,
    });
  });
  it('无Adapter、参数与坏文档明确拒绝，不冒充空列表', async () => {
    await expect(control('list', {}, { process, adapters: {} })).rejects.toMatchObject({
      code: 'PLUGIN_ADAPTER_MISSING',
    });
    await expect(control('read', { taskId: ' ' })).rejects.toMatchObject({
      code: 'INVALID_PARAMS',
    });
    for (const value of [null, [], 'task']) {
      await expect(control('save', { task: value })).rejects.toMatchObject({
        code: 'INVALID_PARAMS',
      });
    }
    await expect(control('save', { task: {} })).rejects.toMatchObject({
      code: 'AUTOMATION_TASK_INVALID',
      rpcCode: -32602,
    });
    await process.docs.write(automationTaskKey('local', 'broken'), '{}');
    await expect(control('read', { taskId: 'broken' })).rejects.toMatchObject({
      code: 'AUTOMATION_TASK_CORRUPT',
      rpcCode: -32000,
    });
  });
  it('无时间及探针Adapter时仍可管理，列表没有停机窗口猜测', async () => {
    const minimal = { process, adapters: { host: { userId: 'local' } } };
    await control('save', { task: task() }, minimal);
    expect(await control('list', {}, minimal)).toMatchObject({
      scheduler: { state: 'unavailable' },
      tasks: [expect.not.objectContaining({ missedRuns: expect.anything() })],
    });
  });
  it('诊断选集保留坏任务、运行关联、缺失资源与探针故障', async () => {
    const store = automationStoreFor(process, 'local');
    await store.writeTask(task());
    await store.writeTask({ ...task('off'), enabled: false });
    await process.docs.write(automationTaskKey('local', 'broken'), '{}');
    await store.appendRun({
      task: task(),
      windowKey: `sched.v1:daily:${NOW}`,
      status: 'succeeded',
      detail: '完成',
    });
    const sessions = [
      { workspaceId: 'w1', sessionId: automationSessionIdOf('daily', NOW) },
      { workspaceId: 'w1', sessionId: 'manual' },
    ];
    const diagnostic = registry.diagnostics[0]!.contribution;
    expect(await diagnostic.targets!(context, sessions)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ resourceId: 'daily', sessionRefs: [sessions[0]] }),
        expect.objectContaining({ resourceId: 'broken' }),
      ]),
    );
    const archive = await diagnostic.archive!(context, {
      resourceIds: ['daily', 'missing'],
      sessions,
    });
    expect(archive).toMatchObject({ resourceCount: 1, missingResourceIds: ['missing'] });
    expect(archive.sessionRefs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ sessionId: sessions[0]!.sessionId, viaRecord: true }),
      ]),
    );
    expect(
      await diagnostic.archive!(
        {
          process,
          adapters: {
            host: {
              userId: 'local',
              daemonHealth() {
                throw 'offline';
              },
            },
          },
        },
        { sessions: [] },
      ),
    ).toMatchObject({
      resourceCount: 3,
      data: { scheduler: { state: 'unhealthy', probeErrors: ['offline'] } },
    });
    await expect(diagnostic.targets!({ process, adapters: {} }, [])).rejects.toThrow();
    expect(await diagnostic.collect!({ process, adapters: {} })).toMatchObject({
      state: 'unavailable',
    });
    expect(await diagnostic.collect!(context)).toMatchObject({ state: 'running' });
  });
});
