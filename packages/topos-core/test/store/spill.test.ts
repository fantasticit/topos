import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TRUNCATION_MARKER, createLocalBlobStore, spillText } from '@/store';

let root = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-spill-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('store/spill 截断标记', () => {
  it('缺省在预览尾部贴截断标记', async () => {
    const blobs = createLocalBlobStore({ root });
    const spilled = await spillText(blobs, 'y'.repeat(300), { limit: 10 });

    expect(spilled.preview.endsWith(TRUNCATION_MARKER)).toBe(true);
  });

  /**
   * 自带附注的调用方（上下文插件的 `spillNoteOf`）要的是不贴标记的那一刀，
   * 否则同一件事先后说两遍。
   */
  it('marker: false 时预览只是截下的那一段', async () => {
    const blobs = createLocalBlobStore({ root });
    const spilled = await spillText(blobs, 'y'.repeat(300), { limit: 10, marker: false });

    expect(spilled.truncated).toBe(true);
    expect(spilled.preview).toBe('y'.repeat(10));
  });

  /** core 没有回读工具：它的标记不点任何一件工具的名字（不装上下文插件时也成立）。 */
  it('core 的标记不含工具名形态的标识符', () => {
    expect(TRUNCATION_MARKER).not.toMatch(/[a-z]+_[a-z]+/u);
    expect(TRUNCATION_MARKER).not.toContain('locator');
  });
});
