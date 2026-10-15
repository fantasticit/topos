import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, it } from 'vitest';
import { externalPromptDir } from '@/runtime.js';
import { conversationContextInstruction } from '@/conversation-context.js';

// 逐条沿用 plugin-team 的历史业务词表；本测试只扫描本包资产。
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
  'powerpoint',
];
it('本包内置提示词存在且领域无关', async () => {
  const dir = externalPromptDir().dir;
  const files = (await readdir(dir)).filter((file) => file.endsWith('.md'));
  expect(files.length).toBeGreaterThan(0);
  const hits: string[] = [];
  for (const file of files) {
    const text = (await readFile(path.join(dir, file), 'utf8')).toLowerCase();
    hits.push(
      ...DOMAIN_WORDS.filter((word) => text.includes(word)).map((word) => `${file}: ${word}`),
    );
  }
  expect(hits).toEqual([]);
  for (const mode of ['incremental', 'rebuild'] as const) {
    const instruction = conversationContextInstruction(mode).toLowerCase();
    expect(DOMAIN_WORDS.filter((word) => instruction.includes(word))).toEqual([]);
  }
});
