/**
 * **包自带一批技能，装上就有。**
 *
 * 这三条判据从 core 的 `test/composition/builtin-assets.test.ts` 逐条搬来，一个字没改
 * ——搬的原因是 `assets/skills/` 随 `createBuiltinSkills()` 进了本包：**内置的从哪来
 * 只许有一个答案**，资产与它唯一的加载器必须同包。
 *
 * 与 `prompts/` 同一条理由（design §9 末段）：不自带，每个宿主都得从零攒一套，
 * 而更常见的结局是根本没人攒——机制齐备，一个可用的资产都没有，模型面对的是一份
 * 空清单，于是它只会说"我做不到"。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { BUILTIN_ASSETS_DIR, BUILTIN_SKILLS_DIR, createBuiltinSkills } from '@/assets';

/** 与内置提示词那条跳闸用例同一张表：命中即说明资产已经不再领域无关。 */
const DOMAIN_WORDS = [
  'nslide',
  'ppt',
  'pptx',
  'ooxml',
  'slide',
  '幻灯',
  '演示文稿',
  '母版',
  '版式',
];

describe('包自带的技能', () => {
  it('有内容——一个空清单等于没预制', async () => {
    expect((await createBuiltinSkills().list()).length).toBeGreaterThan(0);
  });

  it('每个技能都有 name 与 description——没有描述的技能模型不会用', async () => {
    const skills = createBuiltinSkills();

    for (const name of await skills.list()) {
      const body = (await skills.load(name)) as string;
      expect(body).toMatch(/^---\r?\n/);
      expect(body).toContain(`name: ${name}`);
      expect(body).toMatch(/\ndescription: \S/);
    }
  });

  it('领域无关：不出现任何宿主业务的词汇', async () => {
    const offenders: string[] = [];
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const target = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(target);
          continue;
        }
        const text = (await readFile(target, 'utf8')).toLowerCase();
        for (const word of DOMAIN_WORDS) {
          if (text.includes(word)) {
            offenders.push(`${entry.name}: ${word}`);
          }
        }
      }
    };
    await walk(BUILTIN_SKILLS_DIR);

    expect(offenders).toEqual([]);
  });
});

/**
 * **进不进发布物是一条独立的判据。**
 *
 * 上面那些用例跑在源码树上，`assets/` 就在那儿，它们永远绿。而 npm 只发 `files`
 * 列出来的东西——漏了这一项，装了包的人拿到的是一个**空清单**，且不报错：
 * `list()` 返回 `[]` 是"这个工作区还没有技能"这个正常状态。
 *
 * `prompts/` 同理，且它漏了更坏：那一节整个不在，而模型手里有 `Skill`。
 */
describe('assets/ 与 prompts/ 随包发布', () => {
  it('两个目录都在 package.json 的 files 里', async () => {
    const manifest = JSON.parse(
      await readFile(path.join(BUILTIN_ASSETS_DIR, '..', 'package.json'), 'utf8'),
    ) as { files: string[] };

    expect(manifest.files).toContain('assets');
    expect(manifest.files).toContain('prompts');
  });
});
