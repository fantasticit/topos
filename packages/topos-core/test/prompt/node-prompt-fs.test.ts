import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { CORE_ORIGIN, createPromptSource } from '@/prompt';
import { createNodePromptFileSystem, createNodePromptWatcher } from '@/node/prompt-fs';

import { captureAsyncError, writeUntilObserved } from './support';

const IDENTITY = '---\nid: identity\norder: 0\n---\n你是一个通用 agent。\n';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-prompt-fs-'));
  await writeFile(path.join(root, '00-identity.md'), IDENTITY, 'utf8');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('Node 提示词文件端口', () => {
  it('列出的是完整路径，且只含文件——调用方不必自己拼路径', async () => {
    await mkdir(path.join(root, 'nested'));
    const fs = createNodePromptFileSystem();

    expect(await fs.list(root)).toEqual([path.join(root, '00-identity.md')]);
  });

  it('读回的正文与写进去的逐字一致', async () => {
    const fs = createNodePromptFileSystem();

    expect(await fs.read(path.join(root, '00-identity.md'))).toBe(IDENTITY);
  });

  it('文件读不出来时抛错，不退化成空正文', async () => {
    const fs = createNodePromptFileSystem();
    const error = await captureAsyncError(() => fs.read(path.join(root, 'nope.md')));

    expect((error as NodeJS.ErrnoException).code).toBe('ENOENT');
  });

  it('目录不存在时抛错，不返回空数组——静默少一节提示词比报错危险得多', async () => {
    const fs = createNodePromptFileSystem();
    const error = await captureAsyncError(() => fs.list(path.join(root, 'missing')));

    expect(error).toBeInstanceOf(Error);
    expect((error as NodeJS.ErrnoException).code).toBe('ENOENT');
  });

  it('接上真实目录即可装配出提示词', async () => {
    const source = createPromptSource({
      fs: createNodePromptFileSystem(),
      dirs: [{ dir: root, origin: CORE_ORIGIN }],
    });

    expect((await source.assemble()).text).toBe('你是一个通用 agent。');
  });
});

describe('Node 提示词监听端口', () => {
  it('监听武装后把目标文件的真实改动精确转发给调用方', async () => {
    const watcher = createNodePromptWatcher();
    const seen: string[] = [];
    const probeFile = path.join(root, '.watch-ready');
    const targetFile = path.join(root, '90-language.md');
    const dispose = watcher.watch(root, (changed) => seen.push(changed));

    try {
      let revision = 0;
      await writeUntilObserved(
        () => writeFile(probeFile, `ready-${revision++}\n`, 'utf8'),
        () => seen.includes(probeFile),
      );

      let targetRevision = 0;
      await writeUntilObserved(
        () => writeFile(targetFile, `${IDENTITY}revision-${targetRevision++}\n`, 'utf8'),
        () => seen.includes(targetFile),
      );

      expect(seen).toContain(targetFile);
    } finally {
      dispose();
    }
  });
});
