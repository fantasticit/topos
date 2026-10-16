/**
 * **体量闸**：core 自带的提示词节每一轮都发，字节数直接是每一步的固定开销。
 *
 * 阈值来源：`topos-prompt-hygiene-and-web-access` 压完之后八节合计 5128 字节、最大的
 * 一节（`10-loop.md`）1030 字节，各留一成余量取整——合计 5700、单节 1150。压回去
 * 一段「理由」「变迁」或「对开发者的辩解」就会撞上来；真要加内容，先去删别的。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_PROMPTS_DIR } from '@/composition';

const TOTAL_BYTES_LIMIT = 5_700;
const SECTION_BYTES_LIMIT = 1_150;

async function sectionSizes(): Promise<ReadonlyArray<readonly [string, number]>> {
  const names = (await readdir(BUILTIN_PROMPTS_DIR)).filter((name) => name.endsWith('.md'));
  return Promise.all(
    names.sort().map(async (name) => {
      const contents = await readFile(path.join(BUILTIN_PROMPTS_DIR, name));
      return [name, contents.byteLength] as const;
    }),
  );
}

describe('core 提示词节的体量', () => {
  it(`八节合计不超过 ${String(TOTAL_BYTES_LIMIT)} 字节`, async () => {
    const sizes = await sectionSizes();
    const total = sizes.reduce((sum, [, bytes]) => sum + bytes, 0);

    expect(sizes.length).toBeGreaterThan(0);
    expect(total).toBeLessThanOrEqual(TOTAL_BYTES_LIMIT);
  });

  it(`单节不超过 ${String(SECTION_BYTES_LIMIT)} 字节`, async () => {
    const oversized = (await sectionSizes()).filter(([, bytes]) => bytes > SECTION_BYTES_LIMIT);

    expect(oversized).toEqual([]);
  });
});
