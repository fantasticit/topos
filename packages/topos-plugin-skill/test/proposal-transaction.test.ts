import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { proposalDigest } from '@/proposal-files.js';
import { proposalLocations, publishProposal, recoverProposal } from '@/proposal-transaction.js';
const homes: string[] = [];
afterEach(async () => {
  await Promise.all(homes.splice(0).map((p) => rm(p, { recursive: true, force: true })));
});
async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), 'topos-proposal-recover-'));
  homes.push(root);
  const files = [{ path: 'SKILL.md', body: '新正文' }];
  const journal = {
    token: 'review',
    name: 'local-note',
    before: 'missing',
    after: proposalDigest(files),
    state: 'prepared' as const,
  };
  const area = path.join(root, 'transactions');
  return {
    root,
    area,
    files,
    journal,
    locations: proposalLocations(root, journal.token, journal.name, area),
  };
}
it('准备日志写入失败不发布文件，临时目录被回收', async () => {
  const f = await fixture();
  await expect(
    publishProposal({
      ...f,
      active() {},
      prepare: async () => {
        throw new Error('storage unavailable');
      },
    }),
  ).rejects.toThrow();
  await expect(readFile(path.join(f.locations.target, 'SKILL.md'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
  await expect(readFile(path.join(f.locations.stage, 'SKILL.md'))).rejects.toMatchObject({
    code: 'ENOENT',
  });
});
it('崩溃后从备份恢复，未知外部修改保留原文并拒绝猜测结果', async () => {
  const f = await fixture();
  await mkdir(f.locations.backup, { recursive: true });
  await writeFile(path.join(f.locations.backup, 'SKILL.md'), '旧正文');
  expect(await recoverProposal(f.root, f.journal, f.area)).toBe('rolled-back');
  expect(await readFile(path.join(f.locations.target, 'SKILL.md'), 'utf8')).toBe('旧正文');
  await expect(recoverProposal(f.root, f.journal, f.area)).rejects.toMatchObject({
    code: 'RECOVERY_REQUIRED',
  });
  expect(await readFile(path.join(f.locations.target, 'SKILL.md'), 'utf8')).toBe('旧正文');
});
