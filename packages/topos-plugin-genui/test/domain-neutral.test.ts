import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { GENUI_PROMPTS_DIR } from '@/prompts.js';

/** 逐项复制 wiki/test/domain-neutral.test.ts 的历史词表；只扫描本包资产。 */
const DOMAIN_WORDS = [
  'nslide',
  'ppt',
  'pptx',
  'ooxml',
  'slide',
  '幻灯',
  '演示文稿',
  '画布',
  'canvas',
  '母版',
  '版式',
  '形状',
  '图表',
  '动画',
  '编辑器',
  'workbuddy',
  'netdrive',
  '小程序',
  // 出自 CLI 的 layer-boundaries.test.ts，与 wiki 的补充项一致。
  'powerpoint',
];

async function markdownUnder(dir: string): Promise<{ name: string; text: string }[]> {
  const found: { name: string; text: string }[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await markdownUnder(target)));
    } else if (entry.name.endsWith('.md')) {
      found.push({ name: target, text: await readFile(target, 'utf8') });
    }
  }
  return found;
}

describe('本包内置提示词领域无关', () => {
  it('提示词不是空目录，且不包含宿主业务词汇', async () => {
    const sections = await markdownUnder(GENUI_PROMPTS_DIR);
    expect(sections.length).toBeGreaterThan(0);
    expect(sections.every((one) => one.text.trim().length > 0)).toBe(true);
    const hits = sections.flatMap((one) =>
      DOMAIN_WORDS.filter((word) => one.text.toLowerCase().includes(word)).map(
        (word) => `${one.name}: ${word}`,
      ),
    );
    expect(hits).toEqual([]);
  });
});
