import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { createLocalBlobStore } from '@/store/local/blob-store.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('本机对象库范围读取', () => {
  it('只返回请求范围并带总长度，结束块允许不足请求长度', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'topos-blob-range-'));
    roots.push(root);
    const blobs = createLocalBlobStore({ root });
    const ref = await blobs.put(new TextEncoder().encode('abcdefg'));

    const parts = await Promise.all(
      [0, 3, 6].map((offset) => blobs.getRange!(ref.locator, offset, 3)),
    );
    expect(parts.map((part) => [new TextDecoder().decode(part.bytes), part.totalBytes])).toEqual([
      ['abc', 7],
      ['def', 7],
      ['g', 7],
    ]);
    await expect(blobs.getRange!(ref.locator, 8, 3)).rejects.toThrow();
  });
});
