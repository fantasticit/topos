/**
 * **一个只贡献专家的包，它的专家真的进得了模型看见的那份清单。**
 *
 * 判据落在 `expertCatalogOf` 的输出上（那正是喂给模型的那份字符串）。把组合根那层
 * 叠加（`expertsWithPlugins`）拆掉，或让撞车判定失声，这里要当场红。
 */
import { describe, expect, it } from 'vitest';

import { expertCatalogOf } from '@/composition/catalog';
import type { PackagedExpertContribution } from '@/composition/expert-packages';
import { expertsWithPlugins } from '@/composition/plugin-experts';
import { CompositionError } from '@/composition/errors';
import type { ExpertSource } from '@/expert/types';

/**
 * 一个**只贡献专家**的包交出来的那一份贡献，记在它的包名下。
 *
 * 旧内核轨（真目录 + `activate(registry)`）已按 design §23.1 删除；专家包现在由组合根
 * 交给 `collectExpertPackages`，它产出的正是这种形状，这里直接就地构造。
 */
function expertPackage(
  pluginId: string,
  expert: string,
  description: string,
): PackagedExpertContribution {
  const body = JSON.stringify({ name: expert, description, tools: [] });
  return {
    pluginId,
    source: {
      load: async (name) => (name === expert ? body : null),
      list: async () => [expert],
    },
  };
}

/** 一份就地写死的专家来源，替工作区/用户级那两层出场。 */
function memoryExperts(entries: Record<string, string>): ExpertSource {
  return {
    load: async (name) => entries[name] ?? null,
    list: async () => Object.keys(entries),
  };
}

describe('专家包贡献的专家：从一份贡献到模型看见的那份清单', () => {
  it('一个只贡献专家的插件装得进，而且它的专家出现在 expertCatalogOf 的输出里', async () => {
    const contributed = [
      expertPackage('acme-experts', 'pixel', '像素君：只读地看图，不改任何文件'),
    ];
    const catalog = await expertCatalogOf(expertsWithPlugins(memoryExperts({}), contributed));

    expect(catalog).toContain('pixel');
    expect(catalog).toContain('像素君：只读地看图，不改任何文件');
  });
});

describe('叠加顺序：用户自己写的压过插件带来的，插件压不过内置', () => {
  it('工作区里同名的那份赢——插件顶得掉用户自己写的专家，等于改配置改不动', async () => {
    const contributed = [expertPackage('acme-experts', 'pixel', '插件带来的那一份')];

    const mine = memoryExperts({
      pixel: JSON.stringify({ name: 'pixel', description: '我自己改过的那一份', tools: [] }),
    });
    const catalog = await expertCatalogOf(expertsWithPlugins(mine, contributed));

    expect(catalog).toContain('我自己改过的那一份');
    expect(catalog).not.toContain('插件带来的那一份');
  });

  it('一个插件都没装时拿到的就是原来那个来源：叠加不许改变"没有插件"这件事', async () => {
    const base = memoryExperts({ a: '{}' });

    expect(expertsWithPlugins(base, [])).toBe(base);
  });
});

describe('两个插件带来同名专家：报出来，不静默盖掉', () => {
  it('列清单时当场抛，且两个插件的 id 都在错里', async () => {
    const contributed = [
      expertPackage('acme-experts', 'researcher', 'A 家的调研员'),
      expertPackage('other-experts', 'researcher', 'B 家的调研员'),
    ];
    const experts = expertsWithPlugins(memoryExperts({}), contributed);

    await expect(experts.list()).rejects.toThrow(CompositionError);
    await expect(experts.list()).rejects.toThrow(/acme-experts/);
    await expect(experts.list()).rejects.toThrow(/other-experts/);
  });

  it('按名取的那条路也抛：只挡住列清单等于换个入口就悄悄拿到了其中一个', async () => {
    const contributed = [
      expertPackage('acme-experts', 'researcher', 'A 家的调研员'),
      expertPackage('other-experts', 'researcher', 'B 家的调研员'),
    ];

    await expect(
      expertsWithPlugins(memoryExperts({}), contributed).load('researcher'),
    ).rejects.toThrow(CompositionError);
  });

  /**
   * **撞车只在插件之间是错**。工作区/用户级那一层同名是**功能**（越靠近具体场景的
   * 越说了算，`overlaySource` 的既有语义），因此它不能被这条判定顺手拖下水。
   */
  it('自己写的那份与插件同名不算撞车：那是覆盖，是这条叠加链本来的意思', async () => {
    const contributed = [expertPackage('acme-experts', 'researcher', '插件带来的')];

    const mine = memoryExperts({
      researcher: JSON.stringify({ name: 'researcher', description: '我的', tools: [] }),
    });

    await expect(expertsWithPlugins(mine, contributed).list()).resolves.toContain('researcher');
  });
});
