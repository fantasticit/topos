import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProcessContext, type ProcessContext } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import type {
  PluginControlContext,
  PluginDiagnosticsAccess,
  PluginDiagnosticsSessionIndex,
} from '@topos/plugin-node-api';
import {
  idempotencyKeyOf,
  type AutomationRunRecord,
  type AutomationTask,
} from '@topos/plugin-automation';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { automationControl } from '@/node/control.js';
import {
  DIAGNOSTICS_BUNDLE_KIND,
  DIAGNOSTICS_BUNDLE_VERSION,
  bundleOf,
} from '@/node/diagnostics/bundle.js';
import { createDiagnostics, diagnosticsRevealCommandOf } from '@/node/diagnostics/export.js';
import { selectionOf } from '@/node/diagnostics/selection.js';
import { collectDiagnosticsTargets } from '@/node/diagnostics/targets.js';
import type { DiagnosticsContext } from '@/node/diagnostics/context.js';
import { automationSessionIdOf } from '@/node/dispatch.js';
import { automationStoreFor, provideAutomationScheduler } from '@/node/host-state.js';
import { automationTaskKey } from '@/node/user-data.js';

const USER = 'local';
const T0 = Date.UTC(2026, 5, 1, 1, 0, 0);

const TASK: AutomationTask = {
  taskId: 'daily-report',
  name: '每日晨报',
  enabled: true,
  workspaceId: 'w1',
  prompt: '汇总昨天的进展。',
  approvedMode: 'read-only',
  networkRead: false,
  timeZone: 'Asia/Shanghai',
  graceSeconds: 300,
  effectiveRange: { fromDate: null, untilDate: null },
  trigger: { kind: 'calendar', cadence: { unit: 'daily' }, at: { hour: 9, minute: 0 } },
};

const opened: Array<{ process: ProcessContext; dir: string }> = [];

afterEach(async () => {
  while (opened.length > 0) {
    const entry = opened.pop();
    if (entry === undefined) {
      continue;
    }
    entry.process.dispose();
    await rm(entry.dir, { recursive: true, force: true });
  }
});

interface DiagnosticsFixture {
  readonly host: DiagnosticsContext;
  readonly access: PluginDiagnosticsAccess;
  readonly refs: Array<readonly { readonly sessionId: string; readonly workspaceId: string }[]>;
}

async function fixture(
  options: {
    readonly doctorError?: boolean;
    readonly heartbeatError?: boolean;
  } = {},
): Promise<DiagnosticsFixture> {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'topos-automation-diagnostics-'));
  const process = createProcessContext({ home: dir, homedir: dir });
  opened.push({ process, dir });
  const automatic = automationSessionIdOf(TASK.taskId, T0);
  const index: PluginDiagnosticsSessionIndex = {
    homeOf: new Map([
      ['manual-session', 'w2'],
      [automatic, 'w1'],
      ['manual-session--sub-a1', 'w2'],
    ]),
    siblingsOf: new Map(),
    derivedIds: new Set(['manual-session--sub-a1']),
    unreadableWorkspaces: ['broken-workspace'],
  };
  const refs: Array<readonly { readonly sessionId: string; readonly workspaceId: string }[]> = [];
  const access: PluginDiagnosticsAccess = {
    indexSessions: async () => index,
    collectSessions: async (requested) => {
      refs.push(requested);
      return requested.map((ref) => ({
        sessionId: ref.sessionId,
        workspaceId: ref.workspaceId,
        ...(ref.metadata === undefined ? {} : { metadata: ref.metadata }),
        records: [
          {
            seq: 3,
            value: {
              type: 'tool.finished',
              callId: 'call-1',
              kind: 'function',
              name: 'workspace_read',
              status: 'error',
              durationMs: 12,
              error: { message: '读取失败' },
            },
          },
          { seq: 4, value: { type: 'tool.finished', status: 'ok' } },
        ],
        children: [
          {
            sessionId: `${ref.sessionId}--sub-a1`,
            records: [
              {
                seq: 1,
                value: {
                  type: 'tool.finished',
                  callId: 'child-call',
                  kind: 'function',
                  name: 'exec',
                  status: 'error',
                },
              },
            ],
          },
        ],
      })) as unknown as Awaited<ReturnType<PluginDiagnosticsAccess['collectSessions']>>;
    },
    listEntries: async () => [
      {
        workspaceId: 'w1',
        unreadable: false,
        entries: [
          { sessionId: automatic, createdAt: T0 + 2, derived: false },
          { sessionId: 'same-time-b', createdAt: T0, derived: false },
          { sessionId: 'same-time-a', createdAt: T0, derived: false },
          { sessionId: 'without-time', derived: false },
          { sessionId: 'derived', createdAt: T0 + 3, derived: true },
        ],
      },
      { workspaceId: 'broken-workspace', unreadable: true, entries: [] },
    ],
    firstText: async (_workspaceId, sessionId) =>
      sessionId === 'without-time' ? undefined : `标题：${sessionId}`,
    doctor: async () => {
      if (options.doctorError === true) {
        throw new Error('自检失败');
      }
      return { status: 'ok' };
    },
    heartbeat: async (at) => {
      if (options.heartbeatError === true) {
        throw '心跳失败';
      }
      return { at };
    },
  };
  return { host: { process, userId: USER, pid: 42, diagnostics: access }, access, refs };
}

async function seedRun(host: DiagnosticsContext): Promise<void> {
  const store = automationStoreFor(host);
  await store.writeTask(TASK);
  await store.appendRun({
    task: TASK,
    taskId: TASK.taskId,
    windowKey: idempotencyKeyOf(TASK.taskId, T0),
    at: T0,
    status: 'claimed',
  } as AutomationRunRecord);
}

describe('诊断目标', () => {
  it('按最近使用排序，过滤派生会话，并保留不可读工作区', async () => {
    const { host } = await fixture();
    await automationStoreFor(host).writeTask(TASK);
    await host.process.docs.write(automationTaskKey(USER, 'broken-task'), '{ 不是 JSON');

    const targets = await collectDiagnosticsTargets(host);

    expect(targets.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ taskId: TASK.taskId, name: TASK.name, runCount: 0 }),
        expect.objectContaining({
          taskId: 'broken-task',
          name: 'broken-task',
          enabled: false,
          unreadable: expect.any(String),
        }),
      ]),
    );
    expect(targets.sessions.map((one) => one.sessionId)).toEqual([
      automationSessionIdOf(TASK.taskId, T0),
      'same-time-a',
      'same-time-b',
      'without-time',
    ]);
    expect(targets.sessions[0]).toMatchObject({ automationTaskId: TASK.taskId });
    expect(targets.sessions.at(-1)).not.toHaveProperty('title');
    expect(targets.unreadableWorkspaces).toEqual(['broken-workspace']);
  });
});

describe('诊断包', () => {
  it('全量导出任务、运行、去重后的会话与失败工具调用', async () => {
    const { host, refs } = await fixture();
    await seedRun(host);

    const result = await bundleOf(host, T0 + 99);

    expect(result.bundle).toMatchObject({
      kind: DIAGNOSTICS_BUNDLE_KIND,
      version: DIAGNOSTICS_BUNDLE_VERSION,
      exportedAt: T0 + 99,
      selection: { all: true, taskIds: [], sessionIds: [], missingTaskIds: [] },
      environment: { userId: USER, pid: 42, home: host.process.home },
      doctor: { status: 'ok' },
      heartbeat: { at: T0 + 99 },
    });
    expect(result.runCount).toBe(1);
    expect(result.sessionCount).toBe(2);
    expect(refs[0]?.map((one) => one.sessionId)).toEqual([
      'manual-session',
      automationSessionIdOf(TASK.taskId, T0),
    ]);
    expect(result.bundle.toolFailures.map((one) => one.name)).toEqual([
      'workspace_read',
      'exec',
      'workspace_read',
      'exec',
    ]);
  });

  it('显式选择保留缺失任务，并把自检、心跳和调度探针错误降级进包', async () => {
    const { host, refs } = await fixture({ doctorError: true, heartbeatError: true });
    await seedRun(host);
    const revoke = provideAutomationScheduler(host, () => {
      throw new Error('调度探针失败');
    });

    const result = await bundleOf(host, T0, {
      taskIds: [TASK.taskId, 'missing-task'],
      sessionIds: ['manual-session'],
    });
    revoke();

    expect(result.bundle.selection).toEqual({
      all: false,
      taskIds: [TASK.taskId, 'missing-task'],
      sessionIds: ['manual-session'],
      missingTaskIds: ['missing-task'],
    });
    expect(result.bundle.doctor).toMatchObject({ note: expect.stringContaining('自检失败') });
    expect(result.bundle.heartbeat).toMatchObject({ note: expect.stringContaining('心跳失败') });
    expect(result.bundle.scheduler).toMatchObject({
      state: 'unhealthy',
      probeErrors: ['调度探针失败'],
    });
    expect(refs[0]?.map((one) => one.sessionId)).toEqual([
      'manual-session',
      automationSessionIdOf(TASK.taskId, T0),
    ]);
  });
});

describe('导出与揭示', () => {
  it('两次导出不覆盖，回执字节数与文件一致', async () => {
    const { host } = await fixture();
    await seedRun(host);
    const diagnostics = createDiagnostics(host, { now: () => T0 });

    const first = await diagnostics.export({ taskIds: [TASK.taskId] });
    const second = await diagnostics.export({ taskIds: [TASK.taskId] });
    const text = await readFile(first.path, 'utf8');

    expect(second.path).not.toBe(first.path);
    expect(first.bytes).toBe(Buffer.byteLength(text));
    expect(first).toMatchObject({ taskCount: 1, runCount: 1, sessionCount: 1 });
  });

  it.each([
    ['darwin', 'open'],
    ['win32', 'explorer.exe'],
    ['linux', 'xdg-open'],
  ])('%s 使用对应文件管理器', async (platform, command) => {
    const { host } = await fixture();
    const run = vi.fn(async () => undefined);

    const receipt = await createDiagnostics(host, { platform, run }).reveal();

    expect(run).toHaveBeenCalledWith({ command, args: [receipt.path] });
  });

  it('未知平台明确拒绝，不假装已经揭示', async () => {
    const { host } = await fixture();
    await expect(createDiagnostics(host, { platform: 'other' }).reveal()).rejects.toMatchObject({
      code: 'REVEAL_UNSUPPORTED',
    });
    expect(diagnosticsRevealCommandOf('other', '/tmp/x')).toBeUndefined();
  });
});

describe('旧导出目录搬家', () => {
  it('上一代放在家目录根 diagnostics/ 的导出，首次访问时搬进用户层数据目录', async () => {
    const { host } = await fixture();
    const legacy = path.join(host.process.layout.root, 'diagnostics');
    await mkdir(legacy, { recursive: true });
    await writeFile(path.join(legacy, 'diagnostics-old.json'), '{"old":true}\n');

    const receipt = await createDiagnostics(host, { now: () => T0 }).export({});

    expect(path.basename(path.dirname(receipt.path))).toBe('diagnostics');
    expect(receipt.path.startsWith(host.process.layout.user(host.userId).dir)).toBe(true);
    expect(
      await readFile(path.join(path.dirname(receipt.path), 'diagnostics-old.json'), 'utf8'),
    ).toBe('{"old":true}\n');
  });
});

describe('诊断选择与标准 control', () => {
  it('选择只接受非空字符串数组', () => {
    expect(selectionOf({ taskIds: ['one'], sessionIds: ['two'] })).toEqual({
      taskIds: ['one'],
      sessionIds: ['two'],
    });
    expect(selectionOf({})).toEqual({});
    for (const invalid of ['one', [1], ['']]) {
      expect(() => selectionOf({ taskIds: invalid })).toThrow(ControlError);
    }
  });

  it('标准 control 用通用上下文完成目标与导出调用', async () => {
    const { host, access } = await fixture();
    await seedRun(host);
    const context: PluginControlContext = {
      home: host.process.home,
      runtime: host.process,
      userId: host.userId,
      pid: host.pid,
      diagnostics: access,
    };

    const targets = await automationControl.handle(context, 'automation.diagnostics.targets', {});
    const exported = await automationControl.handle(context, 'automation.diagnostics.export', {
      taskIds: [TASK.taskId],
    });
    const listed = await automationControl.handle(context, 'automation.list', {});

    expect(targets).toMatchObject({ tasks: [expect.objectContaining({ taskId: TASK.taskId })] });
    expect(exported).toMatchObject({ taskCount: 1, runCount: 1 });
    expect(listed).toMatchObject({ tasks: [expect.objectContaining({ task: TASK })] });
  });

  it('运行时或诊断端口缺席时拒绝调用', async () => {
    await expect(
      automationControl.handle({ home: '/tmp' }, 'automation.list', {}),
    ).rejects.toMatchObject({
      code: 'AUTOMATION_RUNTIME_UNAVAILABLE',
    });
    await expect(
      automationControl.handle({ home: '/tmp' }, 'automation.diagnostics.targets', {}),
    ).rejects.toMatchObject({ code: 'AUTOMATION_DIAGNOSTICS_UNAVAILABLE' });
  });
});
