/**
 * 专家自带技能的命名空间与作用域（`topos-expert-market` 第 5 步）。
 *
 * 两条判据，各自守着一个**不会报错**的失败形态：
 *
 *  1. **命名空间**：`third/` 内部就有 6 组重名（33 个文件只有 22 个唯一名），
 *     而多来源叠加走 `overlaySource` 的语义是「按名取第一个命中、后面的静默消失」。
 *     去掉命名空间，装两个专家就撞，且取到哪一份由叠加顺序决定。
 *  2. **跟着主人走**：没召唤时那些技能一条都不该进清单——那份清单整份进
 *     `system.prompt` 事件正文，5.4× 的膨胀每一步都发。
 */
import { describe, expect, it } from 'vitest';

import {
  dormantSkillNames,
  expertSkillLayer,
  namespacedSkillSource,
  skillsFollowingSummon,
} from '@/namespace';
import type { SkillSource } from '@/ports';

/** 一份内存来源。**刻意不给 `dirOf`**：不是每种来源都有目录。 */
function memorySkills(files: Readonly<Record<string, string>>): SkillSource {
  return {
    async load(name: string): Promise<string | null> {
      return files[name] ?? null;
    },
    async list(): Promise<readonly string[]> {
      return Object.keys(files);
    },
  };
}

const UI = { namespace: 'ui-designer', source: memorySkills({ 'frontend-dev': 'UI 那一份正文' }) };
const FE = {
  namespace: 'frontend-developer',
  source: memorySkills({ 'frontend-dev': '前端那一份正文', 'browser-use': '开浏览器' }),
};

describe('命名空间：两个包各带一份同名技能', () => {
  it('两份都在清单里，谁也没把谁顶掉', async () => {
    const layer = expertSkillLayer([UI, FE]);

    expect(await layer.list()).toEqual([
      'ui-designer/frontend-dev',
      'frontend-developer/frontend-dev',
      'frontend-developer/browser-use',
    ]);
  });

  it('按名取到的是自己那一份正文，不是叠加顺序在前的那一份', async () => {
    const layer = expertSkillLayer([UI, FE]);

    expect(await layer.load('ui-designer/frontend-dev')).toBe('UI 那一份正文');
    expect(await layer.load('frontend-developer/frontend-dev')).toBe('前端那一份正文');
  });

  it('裸名在这一层查无此人：不写命名空间就取不到别人的技能', async () => {
    const layer = expertSkillLayer([UI, FE]);

    expect(await layer.load('frontend-dev')).toBeNull();
  });

  it('套了命名空间的来源，内层收到的是不含分隔符的裸名', async () => {
    // 内层那道 `isSafePathSegment` 因此一个字都不用放宽。
    const seen: string[] = [];
    const source = namespacedSkillSource('ui-designer', {
      async load(name: string): Promise<string | null> {
        seen.push(name);
        return 'x';
      },
      async list(): Promise<readonly string[]> {
        return ['frontend-dev'];
      },
    });

    await source.load('ui-designer/frontend-dev');

    expect(seen).toEqual(['frontend-dev']);
    expect(await source.load('another-plugin/frontend-dev')).toBeNull();
    /*
     * **裸名在这一层也取不到**（变异检验补的一条）。
     *
     * 上面那条只钉了"别人的命名空间取不到"，而一个把裸名当成「随便哪个命名空间下
     * 的那一份」的实现照样能过它——那正是命名空间被悄悄放宽的形态：模型不写前缀
     * 也拿得到正文，于是「跟着主人走」在这一层就已经不成立了，而没有一处会报错。
     */
    expect(await source.load('frontend-dev')).toBeNull();
    expect(await source.dirOf?.('frontend-dev')).toBeNull();
  });
});

describe('跟着主人走', () => {
  const base = memorySkills({ research: '本仓自己的技能' });

  it('没召唤时，专家自带的技能一条都不进清单', async () => {
    const skills = skillsFollowingSummon(base, [UI, FE], null);

    expect(await skills.list()).toEqual(['research']);
    expect(await skills.load('ui-designer/frontend-dev')).toBeNull();
  });

  it('召唤了谁，就只有谁的技能进清单', async () => {
    const skills = skillsFollowingSummon(base, [UI, FE], 'ui-designer');

    expect(await skills.list()).toEqual(['research', 'ui-designer/frontend-dev']);
    expect(await skills.load('ui-designer/frontend-dev')).toBe('UI 那一份正文');
    expect(await skills.load('frontend-developer/browser-use')).toBeNull();
  });

  it('一个专家包都没装时原样返回入参那份来源', () => {
    // 叠一层空的会把 `dirOf` 这类只在具体实现上的能力挡在包装后面。
    expect(skillsFollowingSummon(base, [], 'ui-designer')).toBe(base);
  });

  it('技能页那句话的数字：没召唤时是全部，召唤之后减掉他自己那些', async () => {
    expect(await dormantSkillNames([UI, FE], null)).toEqual([
      'ui-designer/frontend-dev',
      'frontend-developer/frontend-dev',
      'frontend-developer/browser-use',
    ]);
    expect(await dormantSkillNames([UI, FE], 'ui-designer')).toEqual([
      'frontend-developer/frontend-dev',
      'frontend-developer/browser-use',
    ]);
  });
});

/**
 * **裸名在 `expertSkillLayer` 这一层必须查无此人。**
 *
 * ## 更正：这三条**并没有**堵住那个变异，因为那是个等价变异
 *
 * 这段注释此前声称：独立评审把 `find` 的 `null` 分支改成「裸名落到第一个命名空间
 * 那一份」时 plugin-skill 126 条 + topos-host 525 条一条都不红，而这三条补上了它。
 * **那句话是虚报的战果。** 把同一个变异原样打上再跑一遍：**plugin-skill 21 个文件
 * 129 条全绿，这三条新的也没红。**
 *
 * 原因是那个变异**杀不死**，不是断言放在了错的层：`find` 的返回值只被以**全名**
 * 调用（`find(name)?.load(name)`），而 `namespacedSkillSource` 内部的 `bare()`
 * （`namespace.ts:61-64`）会拿同一个名字再判一次命名空间——裸名在那里第二次被拒。
 * 换句话说，`find` 在裸名上返回 `undefined` 还是返回任意一份被包过的来源，
 * **外部可观察行为完全相同**。这是一个**等价变异，任何测试都杀不死它**。
 *
 * ## 那这三条还留着干什么
 *
 * 它们守的**不是**那个洞，别再声称是。它们守的是两件自己立得住的事：
 *
 *  - `list()` 摆出来的名字**本身就是带前缀的形态**——裸名从来没被交出去过。
 *    这条与 `find` 无关，是 `namespacedSkillSource.list()` 的行为，改坏它会红。
 *  - **正向对照**：带上命名空间取得到。没有它，上面两条"取不到"可以由
 *    「这一份压根没装进来」满足，那才是真正的零区分力。
 *
 * 「裸名一旦能落到随便哪个命名空间下的那一份，跟着主人走当场失效」这个**风险**
 * 依然成立，只是今天它由 `bare()` 这道二次判定兜着，而不是由这三条兜着。要让它
 * 成为可被单点破坏的行为，得先把那道二次判定去掉——那是产线改动，不是测试改动。
 */
describe('裸名在专家技能层查无此人', () => {
  const only = expertSkillLayer([
    { namespace: 'pixel-team', source: memorySkills({ 'frontend-dev': '# 前端' }) },
  ]);

  it('load 裸名返回 null——即便全场只有这一个贡献者', async () => {
    await expect(only.load('frontend-dev')).resolves.toBeNull();
  });

  it('清单里摆出来的那个名字本身就是带前缀的——裸名从来没被交出去过', async () => {
    await expect(only.list()).resolves.toEqual(['pixel-team/frontend-dev']);
  });

  it('带上命名空间才取得到——证明上面两条不是因为这一份压根没装进来', async () => {
    await expect(only.load('pixel-team/frontend-dev')).resolves.toBe('# 前端');
  });
});
