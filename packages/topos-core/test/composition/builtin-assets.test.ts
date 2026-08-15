/**
 * **包自带一批技能 / 专家 / 团队，装上就有。**
 *
 * 与 `prompts/` 同一条理由（design §9 末段的"包应自带一套领域无关的基础节"）：不自带，
 * 每个宿主都得从零攒一套，而攒出来的质量参差不齐；更常见的结局是根本没人攒——
 * 三套机制齐备，一个可用的资产都没有，模型面对的是一份空清单。
 *
 * ## 覆盖而不是合并
 *
 * 工作区里同名的那份**整个盖掉**内置的。合并（比如按字段拼）会造出一份两边都没写过的
 * 配置：用户以为自己改的是全部，实际上只改了一半，而另一半随包升级悄悄变了。
 *
 * ## 领域无关
 *
 * 内置资产与内置提示词受同一条约束。带上某个宿主的业务词，这些资产对别的宿主就是
 * 噪声，而 core 的定位当场作废。
 */
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  BUILTIN_ASSETS_DIR,
  createBuiltinExperts,
  createBuiltinSkills,
  createBuiltinTeams,
  overlaySource,
} from '@/composition';
import { parseExpertConfig } from '@/expert';
import { parseTeamConfig } from '@/team';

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

describe('包自带的资产', () => {
  it('三类都有内容——一个空清单等于没预制', async () => {
    const [skills, experts, teams] = await Promise.all([
      createBuiltinSkills().list(),
      createBuiltinExperts().list(),
      createBuiltinTeams().list(),
    ]);

    expect(skills.length).toBeGreaterThan(0);
    expect(experts.length).toBeGreaterThan(0);
    expect(teams.length).toBeGreaterThan(0);
  });

  it('每个专家都解析得过，且只引用无条件装配的工具', async () => {
    const experts = createBuiltinExperts();
    /*
     * **只准用默认工具表里那七个。**
     *
     * `resolveExpertConfig` 对未注册的工具名是**抛错**，不是过滤。内置专家若引用
     * `work_create` 这类可选工具，在 `TOPOS_WORK=0` 的装配下一调用就炸——
     * 那正是"开箱即用"的反面。
     */
    const alwaysThere = new Set(['Skill', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash']);

    for (const name of await experts.list()) {
      const text = await experts.load(name);
      expect(text).not.toBeNull();
      const config = parseExpertConfig(text as string, name);
      const outside = config.tools.filter((tool) => !alwaysThere.has(tool));
      expect({ name, outside }).toEqual({ name, outside: [] });
    }
  });

  it('每个团队都解析得过，且点到的专家都在内置里', async () => {
    const teams = createBuiltinTeams();
    const known = new Set(await createBuiltinExperts().list());

    for (const name of await teams.list()) {
      const text = await teams.load(name);
      expect(text).not.toBeNull();
      const config = parseTeamConfig(text as string, name);
      // 点了一个不存在的专家，召集时才炸——那时用户已经在等结果了。
      const missing = [config.leader, ...config.members.map((one) => one.expert)].filter(
        (expert) => !known.has(expert),
      );
      expect({ name, missing }).toEqual({ name, missing: [] });
    }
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
    await walk(BUILTIN_ASSETS_DIR);

    expect(offenders).toEqual([]);
  });
});

describe('工作区盖过内置', () => {
  const fake = (rows: Readonly<Record<string, string>>) => ({
    load: async (name: string) => rows[name] ?? null,
    list: async () => Object.keys(rows),
  });

  it('同名的取工作区那份——用户改了就该以他改的为准', async () => {
    const merged = overlaySource(fake({ a: '工作区的' }), fake({ a: '内置的', b: '内置的 b' }));

    expect(await merged.load('a')).toBe('工作区的');
  });

  it('工作区没有的落到内置——这才是"开箱即用"', async () => {
    const merged = overlaySource(fake({ a: '工作区的' }), fake({ b: '内置的 b' }));

    expect(await merged.load('b')).toBe('内置的 b');
  });

  it('清单是两边的并集且去重——同名只该出现一次', async () => {
    const merged = overlaySource(fake({ a: '1', c: '3' }), fake({ a: '9', b: '2' }));

    expect([...(await merged.list())].sort()).toEqual(['a', 'b', 'c']);
  });

  it('两边都没有就是没有——不许拿另一个名字顶上', async () => {
    const merged = overlaySource(fake({ a: '1' }), fake({ b: '2' }));

    expect(await merged.load('从来没有过')).toBeNull();
  });
});

/**
 * **进不进发布物是一条独立的判据。**
 *
 * 上面那些用例跑在源码树上，`assets/` 就在那儿，它们永远绿。而 npm 只发 `files`
 * 列出来的东西——漏了这一项，装了包的人拿到的是一个**空清单**，且不报错：
 * `list()` 返回 `[]` 是"这个工作区还没有技能"这个正常状态。
 */
describe('assets/ 随包发布', () => {
  it('在 package.json 的 files 里——不在就等于装了包却一个资产都没有', async () => {
    const manifest = JSON.parse(
      await readFile(path.join(BUILTIN_ASSETS_DIR, '..', 'package.json'), 'utf8'),
    ) as { files: string[] };

    expect(manifest.files).toContain('assets');
  });
});
