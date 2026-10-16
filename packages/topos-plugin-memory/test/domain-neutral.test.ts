import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { MEMORY_ORGANIZER_ASSETS_DIR, MEMORY_PROMPTS_DIR } from '@/index';

/** 从既有五份领域无关用例逐条复制；本用例只扫描本包自己的内置资产。 */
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

const { INTERNAL_JARGON_WORDS } = createRequire(import.meta.url)(
  'eslint-plugin-topos/internal-jargon-patterns.cjs',
) as { readonly INTERNAL_JARGON_WORDS: readonly string[] };

/**
 * 内部词与反驳句式，与 `openspec/changes/topos-prompt-hygiene-and-web-access/design.md`
 * §1.5 的内部词闸同源。只扫提示词节；整理器资产（`memory-organizer.md`）是发给辅助模型
 * 的独立提示词，「模型」在那里是它自己的角色名，另有用例守它。
 *
 * 事实源 + 本包追加的显式并集；事实源见 `tools/eslint-plugin-topos/internal-jargon-patterns.cjs`。
 */
const INTERNAL_JARGON: readonly string[] = [
  ...INTERNAL_JARGON_WORDS,
  // 本包追加
  '模型',
  '运行时',
  '这不是',
  '没有任何东西会',
  '没有任何一处',
];

async function markdownUnder(dir: string): Promise<readonly { name: string; text: string }[]> {
  const found: { name: string; text: string }[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const target = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await markdownUnder(target)));
    } else if (entry.name.endsWith('.md')) {
      found.push({ name: entry.name, text: await readFile(target, 'utf8') });
    }
  }
  return found;
}

describe('记忆包内置提示词资产领域无关', () => {
  it('提示词节与整理器资产都有内容', async () => {
    expect((await markdownUnder(MEMORY_PROMPTS_DIR)).length).toBeGreaterThan(0);
    expect((await markdownUnder(MEMORY_ORGANIZER_ASSETS_DIR)).length).toBeGreaterThan(0);
  });

  it('不出现任何宿主业务词汇', async () => {
    const files = [
      ...(await markdownUnder(MEMORY_PROMPTS_DIR)),
      ...(await markdownUnder(MEMORY_ORGANIZER_ASSETS_DIR)),
    ];
    const offenders = files.flatMap((file) => {
      const text = file.text.toLowerCase();
      return DOMAIN_WORDS.filter((word) => text.includes(word)).map(
        (word) => `${file.name}: ${word}`,
      );
    });
    expect(offenders).toEqual([]);
  });

  it('发布物包含 prompts 与 assets 两个目录', async () => {
    const manifest = JSON.parse(
      await readFile(path.join(MEMORY_PROMPTS_DIR, '..', 'package.json'), 'utf8'),
    ) as { files: readonly string[] };
    expect(manifest.files).toContain('prompts');
    expect(manifest.files).toContain('assets');
  });
});

describe('记忆提示词节不写内部词与反驳句式', () => {
  it('理由留在注释与 change 里，不写给模型', async () => {
    const sections = await markdownUnder(MEMORY_PROMPTS_DIR);

    expect(sections.length).toBeGreaterThan(0);
    expect(
      sections.flatMap((one) =>
        INTERNAL_JARGON.filter((word) => one.text.includes(word)).map(
          (word) => `${one.name}: ${word}`,
        ),
      ),
    ).toEqual([]);
  });
});
