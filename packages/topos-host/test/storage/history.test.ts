import { mkdtemp, rm, utimes } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { ToposHost } from '@/host';
import { startHistoryScan, historyScanStatus } from '@/storage/history-scan';
import { scheduleCleanup, cancelCleanup, readCleanupPlan } from '@/storage/history-plan';
import { markSessionArchived } from '@/archived-sessions';
import { runPendingStorageMaintenance } from '@/storage/history-startup';
import {
  registerStorageProtectionConnection,
  publishStorageProtection,
} from '@/storage/protection';

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});
async function fixture() {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-history-'));
  roots.push(home);
  const host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w');
  const key = path.relative(
    host.process.home,
    host.process.layout.session(host.userId, 'w', 's').dir,
  );
  const content = `${JSON.stringify({ seq: 1, value: { type: 'user.message', text: '原始内容', at: 1 } })}\n`;
  await host.process.docs.write(`${key}/events-00000.jsonl`, content);
  await utimes(path.join(home, key, 'events-00000.jsonl'), new Date(1), new Date(1));
  await markSessionArchived(await host.workspaceOf('w'), 's', 1);
  return { host, key, content };
}
it('扫描只读，选择和两项风险确认均由宿主校验，撤销持久化', async () => {
  const { host, key, content } = await fixture();
  try {
    const operation = startHistoryScan(host, { days: 7, includeUnarchived: false });
    await operation.finished;
    const scan = historyScanStatus(host, operation.id);
    expect(scan.phase).toBe('ready');
    expect(scan.candidates).toHaveLength(1);
    expect(await host.process.docs.read(`${key}/events-00000.jsonl`)).toBe(content);
    const selection = {
      scanId: operation.id,
      ids: [scan.candidates[0]!.id],
      requestId: 'request-a',
      backup: false,
    };
    await expect(scheduleCleanup(host, selection)).rejects.toMatchObject({
      code: 'STORAGE_CONFIRM',
    });
    const plan = await scheduleCleanup(host, { ...selection, acknowledgeNoBackup: true });
    expect(plan.phase).toBe('queued');
    expect((await scheduleCleanup(host, { ...selection, acknowledgeNoBackup: true })).id).toBe(
      plan.id,
    );
    await cancelCleanup(host, plan.id);
    expect((await readCleanupPlan(host))?.phase).toBe('cancelled');
    expect(await host.process.docs.read(`${key}/events-00000.jsonl`)).toBe(content);
  } finally {
    await host.dispose();
  }
});
it('未知窗口阻止清理，多窗口保留取并集，旧保护版本不能覆盖', async () => {
  const { host, key, content } = await fixture();
  const first = new AbortController();
  const second = new AbortController();
  try {
    registerStorageProtectionConnection(host, first.signal);
    const partial = startHistoryScan(host, { days: 7, includeUnarchived: false });
    await partial.finished;
    expect(partial.scan.phase).toBe('partial');
    await publishStorageProtection(host, first.signal, {
      source: 'first',
      revision: 1,
      complete: true,
      refs: [],
    });
    registerStorageProtectionConnection(host, second.signal);
    await publishStorageProtection(host, second.signal, {
      source: 'second',
      revision: 1,
      complete: true,
      refs: [{ workspaceId: 'w', sessionId: 's' }],
    });
    await expect(
      publishStorageProtection(host, second.signal, {
        source: 'second',
        revision: 1,
        complete: true,
        refs: [],
      }),
    ).rejects.toMatchObject({ code: 'STORAGE_PROTECTION' });
    const protectedScan = startHistoryScan(host, { days: 7, includeUnarchived: false });
    await protectedScan.finished;
    expect(protectedScan.scan.candidates).toHaveLength(0);
    second.abort();
    expect(await host.process.docs.read(`${key}/events-00000.jsonl`)).toBe(content);
    const afterClose = startHistoryScan(host, { days: 7, includeUnarchived: false });
    await afterClose.finished;
    expect(afterClose.scan.candidates).toHaveLength(0);
  } finally {
    first.abort();
    second.abort();
    await host.dispose();
  }
});
it('真实启动维护执行备份，回执幂等，旧写者被阻止', async () => {
  const { host, key, content } = await fixture();
  try {
    const operation = startHistoryScan(host, { days: 7, includeUnarchived: false });
    await operation.finished;
    const plan = await scheduleCleanup(host, {
      scanId: operation.id,
      ids: operation.scan.candidates.map((entry) => entry.id),
      requestId: 'with-backup',
      backup: true,
    });
    await runPendingStorageMaintenance(host);
    const receipt = await readCleanupPlan(host);
    expect(receipt?.phase).toBe('completed');
    expect(receipt?.id).toBe(plan.id);
    expect(await host.process.docs.read(`${key}/events-00000.jsonl`)).toBeNull();
    const backup = await host.process.docs.read(
      path.relative(
        host.process.home,
        path.join(plan.backupDirectory!, plan.id, '0', 'events-00000.jsonl'),
      ),
    );
    expect(backup).toBe(content);
    await runPendingStorageMaintenance(host);
    expect((await readCleanupPlan(host))?.reclaimedBytes).toBe(receipt?.reclaimedBytes);
    await expect(
      host.process.docs.write(`${key}/events-00000.jsonl`, content),
    ).rejects.toMatchObject({ code: 'WRITE_CONFLICT' });
  } finally {
    await host.dispose();
  }
});
it('不完整 JSONL 扫描不修复，安排后新增内容则安全保留', async () => {
  const { host, key, content } = await fixture();
  try {
    const operation = startHistoryScan(host, { days: 7, includeUnarchived: false });
    await operation.finished;
    await scheduleCleanup(host, {
      scanId: operation.id,
      ids: operation.scan.candidates.map((entry) => entry.id),
      requestId: 'changed',
      backup: false,
      acknowledgeNoBackup: true,
    });
    await host.process.docs.write(`${key}/events-00000.jsonl`, `${content}{"seq":2`);
    const invalid = startHistoryScan(host, { days: 7, includeUnarchived: false });
    await invalid.finished;
    expect(invalid.scan.phase).toBe('partial');
    expect(await host.process.docs.read(`${key}/events-00000.jsonl`)).toBe(`${content}{"seq":2`);
    await runPendingStorageMaintenance(host);
    expect((await readCleanupPlan(host))?.phase).toBe('partial');
    expect(await host.process.docs.read(`${key}/events-00000.jsonl`)).toBe(`${content}{"seq":2`);
  } finally {
    await host.dispose();
  }
});

it('已命名的历史仍可扫描，候选与备份使用同一任务元数据', async () => {
  const { host, key } = await fixture();
  try {
    await host.process.docs.write(
      `${key}/task-metadata.json`,
      JSON.stringify({
        schemaVersion: 1,
        title: 'stored-display-title',
        revision: 1,
        updatedAt: 1,
      }),
    );
    await utimes(path.join(host.process.home, key, 'task-metadata.json'), new Date(1), new Date(1));
    const operation = startHistoryScan(host, { days: 7, includeUnarchived: false });
    await operation.finished;
    expect(operation.scan.candidates).toHaveLength(1);
    const candidate = operation.scan.candidates[0]!;
    expect(candidate.title).toBe('stored-display-title');
    expect(candidate.snapshot.files.some((file) => file.name === 'task-metadata.json')).toBe(true);
  } finally {
    await host.dispose();
  }
});
