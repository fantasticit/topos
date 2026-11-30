import { mkdtemp, readFile, rm, symlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createProcessContext } from '@/composition/process';
import { createLocalHistoryMaintenance } from '@/store/local/history-maintenance';

const roots: string[] = [];
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-maintenance-'));
  roots.push(root);
  const runtime = createProcessContext({ home: root });
  await runtime.docs.write('sample/events-00000.jsonl', '{"seq":1,"value":{}}\n');
  await runtime.docs.write('sample/original.txt', '保留');
  return { root, runtime, port: createLocalHistoryMaintenance(root) };
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((r) => rm(r, { recursive: true, force: true })));
});
it('只清理所选文件、备份一致、旧写者不能复活历史', async () => {
  const { root, runtime, port } = await fixture();
  try {
    const snapshot = await port.snapshot('sample', ['events-00000.jsonl']);
    const result = await port.execute('plan-a', [snapshot], path.join(root, 'backup'));
    expect(result.status).toBe('completed');
    expect(await runtime.docs.read('sample/events-00000.jsonl')).toBeNull();
    expect(await runtime.docs.read('sample/original.txt')).toBe('保留');
    expect(
      await readFile(path.join(root, 'backup', 'plan-a', '0', 'events-00000.jsonl'), 'utf8'),
    ).toBe('{"seq":1,"value":{}}\n');
    await expect(runtime.docs.write('sample/events-00000.jsonl', '复活')).rejects.toMatchObject({
      code: 'WRITE_CONFLICT',
    });
  } finally {
    runtime.dispose();
  }
});
it('指纹已变则跳过，不删除新内容', async () => {
  const { runtime, port } = await fixture();
  try {
    const snapshot = await port.snapshot('sample', ['events-00000.jsonl']);
    await runtime.docs.write('sample/events-00000.jsonl', '更新');
    const result = await port.execute('plan-b', [snapshot]);
    expect(result.items).toEqual([{ directory: 'sample', status: 'skipped', reason: 'changed' }]);
    expect(await runtime.docs.read('sample/events-00000.jsonl')).toBe('更新');
  } finally {
    runtime.dispose();
  }
});
it('commit 前中断恢复全部原件且重复恢复幂等', async () => {
  const { root, runtime, port } = await fixture();
  try {
    const snapshot = await port.snapshot('sample', ['events-00000.jsonl']);
    const broken = createLocalHistoryMaintenance(root, (stage) => {
      if (stage === 'moved') {
        throw new Error('模拟中断');
      }
    });
    await expect(broken.execute('plan-c', [snapshot])).rejects.toThrow('模拟中断');
    await port.recover();
    await port.recover();
    expect(await runtime.docs.read('sample/events-00000.jsonl')).toBe('{"seq":1,"value":{}}\n');
  } finally {
    runtime.dispose();
  }
});
it('commit 后中断只续清尾，并重建同 id 回执', async () => {
  const { root, runtime, port } = await fixture();
  try {
    const snapshot = await port.snapshot('sample', ['events-00000.jsonl']);
    const interrupted = createLocalHistoryMaintenance(root, (stage) => {
      if (stage === 'committed') {
        throw new Error('模拟中断');
      }
    });
    await expect(interrupted.execute('committed', [snapshot])).rejects.toThrow();
    await port.recover();
    await port.recover();
    expect(await runtime.docs.read('sample/events-00000.jsonl')).toBeNull();
    expect((await port.receipt('committed'))?.reclaimedBytes).toBe(snapshot.files[0]!.bytes);
    expect((await port.execute('committed', [snapshot])).status).toBe('completed');
  } finally {
    runtime.dispose();
  }
});
it('备份位置在候选树内或候选替换为符号链接时不删除原件', async () => {
  const { root, runtime, port } = await fixture();
  try {
    const snapshot = await port.snapshot('sample', ['events-00000.jsonl']);
    await expect(
      port.execute('nested', [snapshot], path.join(root, 'sample', 'backups')),
    ).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
    expect(await runtime.docs.read('sample/events-00000.jsonl')).not.toBeNull();
    await symlink(path.join(root, 'sample', 'original.txt'), path.join(root, 'sample', 'link'));
    await expect(port.snapshot('sample', ['link'])).rejects.toMatchObject({
      code: 'INVALID_DOC_KEY',
    });
    expect(await runtime.docs.read('sample/original.txt')).toBe('保留');
  } finally {
    runtime.dispose();
  }
});
it('恢复时原件和回滚材料同时缺失则保留 journal 并阻止继续写入', async () => {
  const { root, runtime, port } = await fixture();
  try {
    const snapshot = await port.snapshot('sample', ['events-00000.jsonl']);
    const interrupted = createLocalHistoryMaintenance(root, (stage) => {
      if (stage === 'prepared') {
        throw new Error('模拟中断');
      }
    });
    await expect(interrupted.execute('missing-source', [snapshot])).rejects.toThrow();
    await rm(path.join(root, 'sample', 'events-00000.jsonl'));
    await expect(port.recover()).rejects.toThrow();
    await expect(runtime.docs.write('unrelated.json', '{}')).rejects.toMatchObject({
      code: 'WRITE_CONFLICT',
    });
  } finally {
    runtime.dispose();
  }
});
it('另一活跃运行时仍在使用数据时拒绝提交并保留原件', async () => {
  const { runtime, port } = await fixture();
  try {
    const snapshot = await port.snapshot('sample', ['events-00000.jsonl']);
    await runtime.docs.write(
      'storage-maintenance/participants/other.json',
      JSON.stringify({ schemaVersion: 1, pid: process.ppid }),
    );
    await expect(port.execute('other-active', [snapshot])).rejects.toMatchObject({
      code: 'WRITE_CONFLICT',
    });
    expect(await runtime.docs.read('sample/events-00000.jsonl')).not.toBeNull();
    await runtime.docs.delete('storage-maintenance/participants/other.json');
    expect((await port.execute('other-closed', [snapshot])).status).toBe('completed');
  } finally {
    runtime.dispose();
  }
});

it('恢复与锁观测有分段计时和持有 pid/mtime，不参与锁裁决', async () => {
  const { vi } = await import('vitest');
  const { root, runtime, port } = await fixture();
  const logs: Record<string, unknown>[] = [];
  const write = vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    try {
      logs.push(JSON.parse(String(chunk)));
    } catch {
      // 非结构化 stderr 不属于本次观测。
    }
    return true;
  });
  try {
    await port.recover();
    const acquired = logs.find((one) => one.phase === 'lock.acquire.end');
    expect(acquired).toMatchObject({
      holderPid: process.pid,
      mtimeMs: expect.any(Number),
      elapsedMs: expect.any(Number),
    });
    expect(logs.map((one) => one.phase)).toEqual(
      expect.arrayContaining([
        'recover.start',
        'recover.journal.start',
        'recover.journal.end',
        'recover.end',
        'lock.acquire.start',
        'lock.acquire.end',
        'lock.release.start',
        'lock.release.end',
      ]),
    );
    // 旁路元数据不是锁；残留文件不妨碍下一次恢复。
    await createLocalHistoryMaintenance(root).recover();
  } finally {
    write.mockRestore();
    runtime.dispose();
  }
});
