/**
 * **文档渲染插件的模型可见文本也得领域无关**（CLAUDE.md 那张跳闸表上新立的一份）。
 *
 * 为什么新立而不是「进现有用例」：那几份各自硬绑在自己包的目录常量上，vitest 按包跑、
 * 测试 import 走 `@/` 别名，跨包读别人的目录常量本身违反包边界。
 *
 * ## 扫的是哪一块
 *
 * 本包没有提示词节；模型看得到的是工具描述、入参说明与回执。这里扫两样：
 * 1. 运行时真正交给模型的那几段（描述 + 入参 schema）；
 * 2. **整棵 `src/`**（含注释与字符串）——回执是在 `src/` 里拼出来的，逐条枚举它们不如
 *    把整棵树一起扫。
 *
 * **本包刻意不说任何具体的文件格式名**：格式表住在 `@topos/document-render`，这里只问
 * `supports(name)`。因此这份用例**没有任何豁免文件**——design §七 预留过「格式表所在文件
 * 豁免」，但格式表不在本包，豁免也就不需要。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createRenderDocumentTool } from '@/tool.js';

import { fakeRenderer } from './support/context.js';

/**
 * **与 `@topos/plugin-team` 的 `test/domain-neutral.test.ts` 逐字同源**（那一份又与
 * automation / wiki / core 的几份逐字同源）。不要往这张表上加自己想出来的词。
 */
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

function hitsIn(label: string, text: string): readonly string[] {
  const lowered = text.toLowerCase();
  return DOMAIN_WORDS.filter((word) => lowered.includes(word)).map((word) => `${label}: ${word}`);
}

async function sourcesUnder(dir: string): Promise<readonly { name: string; text: string }[]> {
  const out: { name: string; text: string }[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await sourcesUnder(target)));
    } else if (entry.name.endsWith('.ts')) {
      out.push({ name: entry.name, text: await readFile(target, 'utf8') });
    }
  }
  return out;
}

describe('领域无关', () => {
  it('交给模型的工具描述与入参说明不含宿主业务词', () => {
    const tool = createRenderDocumentTool(fakeRenderer());
    expect(hitsIn('description', tool.description)).toEqual([]);
    expect(hitsIn('inputSchema', JSON.stringify(tool.inputSchema))).toEqual([]);
  });

  it('src/ 整棵（含回执、注释与字符串）不含宿主业务词', async () => {
    const files = await sourcesUnder(path.join(process.cwd(), 'src'));
    expect(files.length).toBeGreaterThan(0);
    expect(files.flatMap((file) => hitsIn(file.name, file.text))).toEqual([]);
  });
});
