import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createNodePromptWatcher } from '@/node/prompt-fs';

import { writeUntilObserved } from '../prompt/support';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-prompt-watcher-live-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('Node 提示词监听端口 · 真实操作系统', () => {
  it('监听武装后把目标文件的真实改动转发给调用方', async () => {
    const watcher = createNodePromptWatcher();
    const seen: string[] = [];
    const targetFile = path.join(root, '90-language.md');
    const dispose = watcher.watch(root, (changed) => seen.push(changed));

    try {
      let revision = 0;
      await writeUntilObserved(
        () => writeFile(targetFile, `revision-${revision++}\n`, 'utf8'),
        () => seen.includes(targetFile),
      );

      expect(seen).toContain(targetFile);
    } finally {
      dispose();
    }
  });
});
