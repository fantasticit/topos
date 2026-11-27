import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { openSessionLog, listSessionIds } from '@topos/core';
import { ToposHost } from '@/host.js';
import { dispatchControl } from '@/control.js';
import { exportTaskFile } from '@/task-export.js';
import {
  previewTaskImport,
  commitTaskImport,
  cancelTaskImport,
  recoverTaskImports,
} from '@/task-import.js';
import { readTaskEvidence } from '@/task-evidence.js';
import { publishTaskSeed } from '@/task-seed.js';

const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((home) => rm(home, { recursive: true, force: true })));
});
async function setup() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-task-import-'));
  homes.push(home);
  const host = new ToposHost({ home, homedir: path.join(home, 'home') });
  await host.createWorkspace('one', '甲');
  await host.createWorkspace('two', '乙');
  await host.createSession('source', 'one');
  const workspace = await host.workspaceOf('one');
  const log = openSessionLog({ store: workspace.events, sessionId: 'source' });
  await log.append([
    { type: 'user.message', text: 'source 保持原文' },
    { type: 'assistant.message', text: '历史回答' },
  ]);
  return { host, home, log };
}
it('真实导出、预览、独立导入与幂等重试，保留源日志', async () => {
  const { host, home, log } = await setup();
  let targetId = '';
  try {
    const before = await log.records();
    const raw = await exportTaskFile(host, [{ workspaceId: 'one', sessionId: 'source' }]);
    const preview = await previewTaskImport(host, raw, 'two');
    expect(await listSessionIds(await host.workspaceOf('two'))).toEqual([]);
    const keys = preview.tasks.map((task) => task.key);
    const job = await commitTaskImport(host, preview.previewId, 'two', keys, 'request');
    targetId = job.items[0]!.targetSessionId;
    expect(job.status).toBe('completed');
    expect(targetId).not.toBe('source');
    expect(await commitTaskImport(host, preview.previewId, 'two', keys, 'request')).toEqual(job);
    const interrupted = structuredClone(job);
    interrupted.status = 'running';
    interrupted.items[0]!.state = 'writing';
    await host.process.docs.write(
      path.join(
        host.process.layout.user(host.userId).dataDir('task-import'),
        'jobs',
        `${job.jobId}.json`,
      ),
      JSON.stringify(interrupted),
    );
    expect(
      (await recoverTaskImports(host)).find((item) => item.jobId === job.jobId)?.items[0],
    ).toMatchObject({ state: 'committed', targetSessionId: targetId });
    expect(await listSessionIds(await host.workspaceOf('two'))).toEqual([targetId]);
    expect(await log.records()).toEqual(before);
    const result = await dispatchControl(host, {
      jsonrpc: '2.0',
      id: 1,
      method: 'session.list',
      params: { workspaceId: 'two' },
    });
    expect(result).toMatchObject({ result: [expect.objectContaining({ sessionId: targetId })] });
    const imported = await openSessionLog({
      store: (await host.workspaceOf('two')).events,
      sessionId: targetId,
    }).records();
    expect(imported.map((record) => record.value.type)).toEqual([
      'user.message',
      'assistant.message',
    ]);
  } finally {
    await host.dispose();
  }
  const restarted = new ToposHost({ home, homedir: path.join(home, 'home') });
  try {
    expect(await listSessionIds(await restarted.workspaceOf('two'))).toEqual([targetId]);
  } finally {
    await restarted.dispose();
  }
});

it('发布前取消不留下可见半任务，再次发布可使用同一身份', async () => {
  const { host } = await setup();
  try {
    const seed = {
      workspaceId: 'two',
      sessionId: 'cancel-before-publish',
      importId: 'seed',
      events: [{ type: 'user.message' as const, text: '完整历史' }],
      evidence: [],
    };
    await expect(publishTaskSeed(host, seed, undefined, async () => true)).rejects.toMatchObject({
      code: 'IMPORT_CANCELLED',
    });
    expect(await listSessionIds(await host.workspaceOf('two'))).toEqual([]);
    await publishTaskSeed(host, seed);
    await publishTaskSeed(host, seed);
    expect(await listSessionIds(await host.workspaceOf('two'))).toEqual([seed.sessionId]);
  } finally {
    await host.dispose();
  }
});
it('确认目标不可偷换，取消不发布半任务', async () => {
  const { host } = await setup();
  try {
    const raw = await exportTaskFile(host, [{ workspaceId: 'one', sessionId: 'source' }]);
    const preview = await previewTaskImport(host, raw, 'two');
    const keys = preview.tasks.map((task) => task.key);
    await expect(
      commitTaskImport(host, preview.previewId, 'one', keys, 'wrong'),
    ).rejects.toMatchObject({ code: 'IMPORT_SCOPE' });
    await cancelTaskImport(host, 'cancelled');
    const job = await commitTaskImport(host, preview.previewId, 'two', keys, 'cancelled');
    expect(job.status).toBe('cancelled');
    expect(await listSessionIds(await host.workspaceOf('two'))).toEqual([]);
  } finally {
    await host.dispose();
  }
});

it('导入的静态记录可读取并再次导出，不恢复工具执行', async () => {
  const { host, log } = await setup();
  try {
    await log.append([
      { type: 'tool.result', callId: 'historical', name: 'local-tool', output: '原始工具结果' },
    ]);
    const raw = await exportTaskFile(host, [{ workspaceId: 'one', sessionId: 'source' }]);
    const preview = await previewTaskImport(host, raw, 'two');
    const job = await commitTaskImport(
      host,
      preview.previewId,
      'two',
      preview.tasks.map((item) => item.key),
      'evidence',
    );
    const ref = { workspaceId: 'two', sessionId: job.items[0]!.targetSessionId };
    const evidence = await readTaskEvidence(host, ref);
    expect(evidence).toHaveLength(1);
    expect(JSON.parse(await exportTaskFile(host, [ref])).tasks[0].evidence).toEqual(evidence);
    expect(
      (
        await openSessionLog({
          store: (await host.workspaceOf('two')).events,
          sessionId: ref.sessionId,
        }).records()
      ).map((item) => item.value.type),
    ).toEqual(['user.message', 'assistant.message']);
  } finally {
    await host.dispose();
  }
});

it('已封存扩展正文可导出为静态证据，私有载荷不进入文件', async () => {
  const { host, log } = await setup();
  try {
    await log.append([
      {
        type: 'extension',
        extType: 'fixture.snapshot',
        payload: { private: '不得导出私有载荷' },
        modelProjection: {
          version: 1,
          kind: 'operation',
          operation: {
            kind: 'message',
            role: 'assistant',
            content: [{ kind: 'text', text: '已封存正文' }],
          },
        },
        uiPresentation: { version: 1, kind: 'none' },
      },
    ]);
    const raw = await exportTaskFile(host, [{ workspaceId: 'one', sessionId: 'source' }]);
    const parsed = JSON.parse(raw);
    expect(parsed.tasks[0].evidence).toEqual([expect.objectContaining({ text: '已封存正文' })]);
    expect(raw.includes('不得导出私有载荷')).toBe(false);
  } finally {
    await host.dispose();
  }
});
