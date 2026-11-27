import { mkdir, rename, rm, writeFile, lstat } from 'node:fs/promises';
import path from 'node:path';
import { ControlError } from '@topos/core/plugin-control';
import type { ProposalFile } from './proposal-files.js';
import { readProposalTarget } from './proposal-files.js';
export interface ProposalJournal {
  name: string;
  token: string;
  before: string;
  after: string;
  state: 'prepared' | 'committed' | 'rolled-back';
}
export async function assertProposalDirectory(root: string): Promise<void> {
  const info = await lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  });
  if (info !== null && (!info.isDirectory() || info.isSymbolicLink())) {
    throw new ControlError('UNSAFE_TARGET', '技能存储目录不可安全写入，请检查本机目录。');
  }
}
const exists = async (file: string) => (await lstat(file).catch(() => null)) !== null;
export function proposalLocations(root: string, token: string, name: string, area: string) {
  return {
    target: path.join(root, name),
    stage: path.join(area, `stage-${token}`),
    backup: path.join(area, `backup-${token}`),
  };
}
export async function recoverProposal(
  root: string,
  journal: ProposalJournal,
  area: string,
): Promise<ProposalJournal['state']> {
  if (journal.state !== 'prepared') {
    return journal.state;
  }
  const p = proposalLocations(root, journal.token, journal.name, area);
  const current = await readProposalTarget(p.target);
  if (current.revision === journal.after) {
    return 'committed';
  }
  if (current.revision === 'missing' && (await exists(p.backup))) {
    await rename(p.backup, p.target);
    return 'rolled-back';
  }
  if (current.revision === journal.before) {
    return 'rolled-back';
  }
  throw new ControlError(
    'RECOVERY_REQUIRED',
    '技能目录在恢复期间发生变化，已保留备份。请先检查本机文件后重试。',
  );
}
export async function publishProposal(input: {
  area: string;
  root: string;
  journal: ProposalJournal;
  files: readonly ProposalFile[];
  active(): void;
  prepare(): Promise<void>;
}) {
  const { root, journal, files, area } = input;
  const p = proposalLocations(root, journal.token, journal.name, area);
  await assertProposalDirectory(root);
  await assertProposalDirectory(area);
  await mkdir(root, { recursive: true });
  await mkdir(area, { recursive: true });
  await mkdir(p.stage, { recursive: false });
  try {
    for (const file of files) {
      const target = path.join(p.stage, file.path);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, file.body, { flag: 'wx', mode: 0o600 });
    }
    if ((await readProposalTarget(p.target)).revision !== journal.before) {
      throw new ControlError('REVISION_CONFLICT', '目标技能已变化，请重新审阅。');
    }
    input.active();
    await input.prepare();
    input.active();
    if (journal.before !== 'missing') {
      await rename(p.target, p.backup);
    }
    try {
      await rename(p.stage, p.target);
    } catch (error) {
      if (!(await exists(p.target)) && (await exists(p.backup))) {
        await rename(p.backup, p.target);
      }
      throw error;
    }
  } finally {
    await rm(p.stage, { recursive: true, force: true });
  }
}
