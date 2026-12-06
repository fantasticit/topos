import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { containsPath } from '@topos/core';
import { ControlError } from '@topos/core/plugin-control';
import type { SkillFile } from './library-types.js';
import { DEFAULT_MAX_ENTRIES } from './archive-common.js';

export const MAX_DOCUMENT_BYTES = 1024 * 1024;
export const MAX_RESOURCE_BYTES = 256 * 1024 * 1024;
const MAX_DEPTH = 16;
/** 插件自有的副本来源元数据，位于技能目录内，不是平台根目录标记。 */
export const COPY_MARKER = 'skill-copy.json';

export function safeRelative(raw: string): string {
  if (
    raw.includes('\\') ||
    raw.includes('\0') ||
    /^[a-z]:/iu.test(raw) ||
    raw.split('/').some((part) => part === '' || part === '.' || part === '..')
  ) {
    throw new ControlError(
      'SKILL_UNSAFE_PATH',
      '文件路径超出所选技能的范围。请从文件列表重新选择。',
    );
  }
  return raw;
}
export async function resourceFile(root: string, relative: string): Promise<string> {
  const segments = safeRelative(relative).split('/');
  const realRoot = await realpath(root);
  let current = realRoot;
  for (const segment of segments) {
    current = path.join(current, segment);
    if ((await lstat(current)).isSymbolicLink()) {
      throw new ControlError(
        'SKILL_UNSAFE_PATH',
        '技能文件包含符号链接，无法安全读取。请使用技能目录内的原文件。',
      );
    }
  }
  const resolved = await realpath(current);
  if (!containsPath(realRoot, resolved)) {
    throw new ControlError('SKILL_UNSAFE_PATH', '文件不在所选技能内。请刷新文件列表后重试。');
  }
  return resolved;
}
async function visit(
  root: string,
  relative: string,
  files: SkillFile[],
  state: { truncated: boolean; links: number; entries: number; maxEntries: number },
  depth: number,
): Promise<void> {
  const entries = await readdir(path.join(root, relative), { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
  for (const entry of entries) {
    if (entry.isSymbolicLink()) {
      state.links += 1;
      continue;
    }
    if (entry.name === COPY_MARKER) {
      continue;
    }
    state.entries += 1;
    if (state.entries > state.maxEntries || depth >= MAX_DEPTH) {
      state.truncated = true;
      return;
    }
    const name = relative === '' ? entry.name : `${relative}/${entry.name}`;
    const file = await resourceFile(root, name);
    if (entry.isDirectory()) {
      await visit(root, name, files, state, depth + 1);
    } else if (entry.isFile()) {
      files.push({ path: name, bytes: (await lstat(file)).size });
    }
  }
}
export async function listResourceFiles(root: string, maxEntries = DEFAULT_MAX_ENTRIES) {
  const files: SkillFile[] = [];
  const state = { truncated: false, links: 0, entries: 0, maxEntries };
  await visit(await realpath(root), '', files, state, 0);
  files.sort((a, b) => (a.path < b.path ? -1 : Number(a.path > b.path)));
  return { files, truncated: state.truncated, links: state.links };
}
/** 已打开的句柄限制读取，防止 stat 后增长造成无界内存分配。 */
export async function readResourceBytes(
  root: string,
  relative: string,
  maximum = MAX_DOCUMENT_BYTES,
): Promise<Buffer | null> {
  const file = await resourceFile(root, relative);
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = await handle.stat();
    const checked = await resourceFile(root, relative);
    const present = await lstat(checked);
    if (present.ino !== info.ino || present.dev !== info.dev) {
      throw new ControlError('SKILL_PREVIEW_CHANGED', '文件在打开期间已变更。请重新读取后重试。');
    }
    if (!info.isFile() || info.size > maximum) {
      return null;
    }
    const buffer = Buffer.alloc(info.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (bytesRead === 0) {
        break;
      }
      offset += bytesRead;
    }
    return offset > info.size ? null : buffer.subarray(0, offset);
  } finally {
    await handle.close();
  }
}
/** 摘要 v1：排序路径及长度的 JSON 头 + 原始字节；长度分帧消除拼接歧义。 */
export async function resourceDigest(root: string): Promise<string> {
  const { files, truncated, links } = await listResourceFiles(root);
  if (links > 0) {
    throw new ControlError(
      'SKILL_UNSAFE_PATH',
      '技能包包含符号链接。请替换为目录内的原文件后重试。',
    );
  }
  if (truncated) {
    throw new ControlError(
      'SKILL_RESOURCE_LIMIT',
      '技能文件数量或层级超过限制。请减少内容后重新导入。',
    );
  }
  const hash = createHash('sha256').update('skill-resource-v1\n');
  let total = 0;
  for (const file of files) {
    total += file.bytes;
    if (total > MAX_RESOURCE_BYTES) {
      throw new ControlError('SKILL_RESOURCE_LIMIT', '技能内容超过 256 MB。请减少内容后重新导入。');
    }
    const bytes = await readResourceBytes(root, file.path, MAX_RESOURCE_BYTES - total + file.bytes);
    if (bytes === null || bytes.length !== file.bytes) {
      throw new ControlError(
        'SKILL_PREVIEW_CHANGED',
        '技能文件在读取期间发生变化。请重新预览后重试。',
      );
    }
    hash.update(`${JSON.stringify([file.path, bytes.length])}\n`).update(bytes);
  }
  return hash.digest('hex');
}
