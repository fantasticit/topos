import { createHash } from 'node:crypto';
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { ControlError } from '@topos/core/plugin-control';
export interface ProposalFile {
  path: string;
  body: string;
}
export const proposalDigest = (files: readonly ProposalFile[]) =>
  createHash('sha256').update(JSON.stringify(files)).digest('hex');
export function proposalFiles(value: unknown): ProposalFile[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 100) {
    throw new ControlError('INVALID_PARAMS', '提案文件数量无效，请重新生成。');
  }
  let size = 0;
  const names = new Set<string>();
  const files = value
    .map((raw) => {
      const file = raw as Partial<ProposalFile>;
      if (
        typeof file.path !== 'string' ||
        typeof file.body !== 'string' ||
        /[\\:]/u.test(file.path) ||
        [...file.path].some((char) => char.charCodeAt(0) < 32) ||
        file.path.startsWith('/') ||
        file.path.includes('\0') ||
        file.path
          .split('/')
          .some(
            (p) => !p || p.startsWith('.env') || ['.', '..', '.git', 'node_modules'].includes(p),
          )
      ) {
        throw new ControlError('UNSAFE_PROPOSAL', '提案包含不允许的文件路径，请移除后重新审阅。');
      }
      const normalized = file.path.normalize('NFC').toLocaleLowerCase('en-US');
      if (names.has(normalized)) {
        throw new ControlError('UNSAFE_PROPOSAL', '提案包含重复文件，请重新生成。');
      }
      names.add(normalized);
      size += Buffer.byteLength(file.body);
      if (Buffer.byteLength(file.body) > 1024 * 1024 || size > 5 * 1024 * 1024) {
        throw new ControlError('LIMIT_EXCEEDED', '提案超过保存上限，请减少内容。');
      }
      return { path: file.path, body: file.body };
    })
    .sort((a, b) => a.path.localeCompare(b.path));
  if (!files.some((f) => f.path === 'SKILL.md')) {
    throw new ControlError('INVALID_PARAMS', '提案缺少技能正文，请补全后重新审阅。');
  }
  return files;
}
export async function readProposalTarget(
  root: string,
): Promise<{ files: ProposalFile[]; revision: string }> {
  const info = await lstat(root).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  });
  if (info === null) {
    return { files: [], revision: 'missing' };
  }
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new ControlError('UNSAFE_TARGET', '目标不是可编辑的本机技能目录，请重新选择。');
  }
  const files: ProposalFile[] = [];
  let bytes = 0;
  let visited = 0;
  const visit = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (++visited > 200 || path.relative(root, dir).split(path.sep).length > 16) {
        throw new ControlError('LIMIT_EXCEEDED', '目标技能超过审阅上限，请先整理目录。');
      }
      const target = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        throw new ControlError('UNSAFE_TARGET', '目标含符号链接，无法安全应用提案。');
      }
      if (entry.isDirectory()) {
        await visit(target);
        continue;
      }
      const stat = await lstat(target);
      bytes += stat.size;
      if (
        !stat.isFile() ||
        files.length >= 100 ||
        bytes > 5 * 1024 * 1024 ||
        stat.size > 1024 * 1024
      ) {
        throw new ControlError('LIMIT_EXCEEDED', '目标技能超过审阅上限，请先整理目录。');
      }
      files.push({
        path: path.relative(root, target).split(path.sep).join('/'),
        body: new TextDecoder('utf-8', { fatal: true }).decode(await readFile(target)),
      });
    }
  };
  await visit(root);
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, revision: proposalDigest(files) };
}
