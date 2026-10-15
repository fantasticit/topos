import { controlContribution, type PluginControlContext } from '@topos/plugin-node-api';
import { readWikiImage } from './image.js';

import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { buildWikiSnapshot, type WikiFile, type WikiSnapshot } from './browser.js';
import { wikiLayout } from './index.js';
import { ControlError as HostError } from '@topos/core/plugin-control';
import { requiredString } from '@topos/core/plugin-control';

export const WIKI_METHODS = ['wiki.snapshot', 'wiki.delete', 'wiki.image', 'wiki.rename'] as const;
const MAX_FILES = 1000;
const MAX_BYTES = 8 * 1024 * 1024;

function limitError(): never {
  throw new HostError(
    'WIKI_READ_LIMIT',
    '知识库超过阅读上限（1000 个文件或 8 MB 文本）。请在本地编辑器中查看，或拆分工作区后重试。',
  );
}

async function scan(
  root: string,
  relative: string,
  files: WikiFile[],
  budget: { bytes: number; entries: number },
): Promise<void> {
  const absolute = path.join(root, relative);
  const info = await lstat(absolute);
  if (info.isSymbolicLink()) {
    throw new HostError(
      'WIKI_SYMLINK',
      '知识库中包含符号链接，无法读取。请将链接替换为工作区内的实际文件后重试。',
    );
  }
  budget.entries += 1;
  if (budget.entries > MAX_FILES) {
    limitError();
  }
  if (info.isDirectory()) {
    for (const entry of (await readdir(absolute)).sort()) {
      await scan(root, relative === '' ? entry : `${relative}/${entry}`, files, budget);
    }
    return;
  }
  if (!info.isFile()) {
    return;
  }
  let text: string | null = null;
  if (/\.(md|txt)$/i.test(relative)) {
    budget.bytes += info.size;
    if (budget.bytes > MAX_BYTES) {
      limitError();
    }
    text = await readFile(absolute, 'utf8');
    if (Buffer.byteLength(text) > info.size) {
      limitError();
    }
  }
  files.push({ path: relative, text });
}

export async function readWikiSnapshot(workspaceRoot: string): Promise<WikiSnapshot> {
  const root = wikiLayout(workspaceRoot).root;
  try {
    await lstat(root);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return buildWikiSnapshot([], false);
    }
    throw error;
  }
  const files: WikiFile[] = [];
  await scan(root, '', files, { bytes: 0, entries: 0 });
  return buildWikiSnapshot(files);
}

export async function handleWiki(
  context: PluginControlContext,
  method: string,
  params: Record<string, unknown>,
): Promise<WikiSnapshot | { deleted: true } | { path: string } | string> {
  const workspace = context.workspace;
  if (workspace === undefined) {
    throw new HostError(
      'WIKI_WORKSPACE_UNAVAILABLE',
      '当前宿主未提供工作区访问能力，无法读取知识库。',
    );
  }
  const workspaceId = requiredString(params, 'workspaceId');
  if (method === 'wiki.image') {
    return readWikiImage(await workspace.rootOf(workspaceId), requiredString(params, 'path'));
  }
  if (method === 'wiki.delete') {
    await workspace.deleteFile(
      workspaceId,
      'wiki',
      requiredString(params, 'path'),
      params.confirmed,
    );
    return { deleted: true };
  }
  if (method === 'wiki.rename') {
    return {
      path: await workspace.renameFile(
        workspaceId,
        'wiki',
        requiredString(params, 'path'),
        requiredString(params, 'name'),
      ),
    };
  }
  return readWikiSnapshot(await workspace.rootOf(workspaceId));
}

export const wikiControl = controlContribution(WIKI_METHODS, handleWiki);
