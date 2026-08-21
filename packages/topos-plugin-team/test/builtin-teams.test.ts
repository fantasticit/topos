/**
 * **包自带的团队**：随包发布、随包升级，且开箱就用得上。
 *
 * 这两条此前住在 core 的 `test/composition/builtin-assets.test.ts` 与
 * `workspace-builtin-assets.test.ts`。`assets/teams/` 随 `createBuiltinTeams()`
 * 一起搬过来——资产要与**唯一的加载器**同包，否则"内置的从哪来"就有两个答案。
 * 判据一个字没改。
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

import { createBuiltinExperts } from '@core/composition';
import { expertDisplayOf, parseExpertConfig, type ExpertDisplay } from '@topos/core';

import { teamDisplayOf } from '@/display';
import { assertTeamExpertsExist, parseTeamConfig } from '@/parse';
import { BUILTIN_TEAMS_DIR, createBuiltinTeams } from '@/node/index';

/** 内置专家的展示面。主理人那一行的人名与职业**只能**从这里来。 */
async function expertDisplaysOf(): Promise<ReadonlyMap<string, ExpertDisplay>> {
  const experts = createBuiltinExperts();
  const entries = await Promise.all(
    (await experts.list()).map(
      async (name) =>
        [
          name,
          expertDisplayOf(parseExpertConfig((await experts.load(name)) as string, name)),
        ] as const,
    ),
  );
  return new Map(entries);
}

describe('包自带的团队', () => {
  it('清单不是空的——一个空清单等于没预制', async () => {
    expect((await createBuiltinTeams().list()).length).toBeGreaterThan(0);
  });

  /**
   * **走真的 `assertTeamExpertsExist`，不在这里另写一遍那条判定。**
   *
   * 此前这里手写了一个 `filter(expert => !known.has(expert))`。那份手写件与产线
   * 那条判定同形而不同源——它挑不出「`leader` 填成了成员名」这类产线已经会点破的
   * 情形，也不会跟着产线一起演进。而这条用例守的正是**移植团队时最容易犯的那个
   * 错**：成员表里点了一个不存在的专家名。判定只该有一处。
   */
  it('每个团队都解析得过，且点到的专家都在内置里', async () => {
    const teams = createBuiltinTeams();
    const known = await createBuiltinExperts().list();

    for (const name of await teams.list()) {
      const text = await teams.load(name);
      expect(text).not.toBeNull();
      const config = parseTeamConfig(text as string, name);

      // 点了一个不存在的专家，召集时才炸——那时用户已经在等结果了。
      expect(() => assertTeamExpertsExist(config, known), `团队 ${name}`).not.toThrow();
    }
  });

  /**
   * **每一位（含主理人）都要有人名与职业**（第 7 步的判据）。
   *
   * 成员那两栏各有回退（人名 → 职业 → 成员名），所以漏写不报错，只是名单上那一位
   * 少一行字；主理人更隐蔽——他那两栏**只能来自专家资产**，专家漏写 `profession`
   * 时团队详情最上面那一行会写着 `chief-editor` 这样的英文标识。
   *
   * 判据落在 `teamDisplayOf` 上而不是配置字段上：回退链是它的事，这里问的是
   * "最终摆到名单上的那一行是不是空的"。
   */
  it('名单上每一位都有人名与职业，主理人排在第一位', async () => {
    const teams = createBuiltinTeams();
    const experts = await expertDisplaysOf();

    for (const name of await teams.list()) {
      const config = parseTeamConfig((await teams.load(name)) as string, name);
      const display = teamDisplayOf(config, experts);
      const blank = display.members.filter(
        (one) => one.displayName.trim() === '' || one.profession.trim() === '',
      );

      expect({ name, blank, leader: display.members[0]?.role }).toEqual({
        blank: [],
        leader: 'leader',
        name,
      });
    }
  });

  /**
   * **每一位成员都要显式写出人名与职业，不许靠回退凑出名单。**
   *
   * 这一条是**变异检验逼出来的**，过程值得记下来：原本这里写的是「同一位专家带出来
   * 的多位成员，人名各不相同」，判据落在 `teamDisplayOf` 的输出上。把
   * `[人名: 严过关]` 整个删掉之后，**那条断言一条都没红**——因为人名会回退到职业
   * （`QA工程师`），而同团另一位的职业是 `工程师`，两者仍然不同。也就是说，那条
   * 断言守的其实是"两行完全撞车"，而移植时真正会犯的错（**写了职业忘了人名**）它
   * 一条都拦不住。
   *
   * 正确的反应不是把断言放宽，是**把它挪到有区分力的那一层**：回退是
   * `display.ts` 的性质（它自己那份用例已经守着），这里问的是**这份资产声明了什么**。
   * 于是判据从"渲染出来的名字"下沉到"配置里那两栏在不在"。
   *
   * 失败形态如实说：名单上那一位会顶着职业当人名——`- 测试: engineer` 渲染出来是
   * 「QA工程师 · QA工程师」，看起来完全正常，没有任何一处会报错。
   */
  it('每一位成员都显式写了人名与职业——回退出来的名单不算数', async () => {
    const teams = createBuiltinTeams();

    for (const name of await teams.list()) {
      const config = parseTeamConfig((await teams.load(name)) as string, name);
      const thin = config.members
        .filter((one) => one.displayName === undefined || one.profession === undefined)
        .map((one) => one.name);

      expect({ name, thin }).toEqual({ name, thin: [] });
    }
  });

  /**
   * **同一份名单上不许有两行一模一样。**
   *
   * 与上一条分开：上一条问"声明写全了没有"，这一条问"写全了之后彼此分得开吗"。
   * 移植过来的团队里好几位共用同一个专家（三位撰稿都走 `writer`），那是对的——
   * 专家是能力、成员是位置；但两位真的取了同一个人名时，"指派给谁"在屏幕上就
   * 再也分不出来了。
   */
  it('名单上每一位的人名彼此不同', async () => {
    const teams = createBuiltinTeams();
    const experts = await expertDisplaysOf();

    for (const name of await teams.list()) {
      const config = parseTeamConfig((await teams.load(name)) as string, name);
      const names = teamDisplayOf(config, experts).members.map((one) => one.displayName);

      expect({ name, unique: new Set(names).size }).toEqual({ name, unique: names.length });
    }
  });

  /**
   * **进不进发布物是一条独立的判据。**
   *
   * 上面那两条跑在源码树上，`assets/` 就在那儿，它们永远绿。而 npm 只发 `files`
   * 列出来的东西——漏了这一项，装了包的人拿到的是一个**空清单**，且不报错：
   * `list()` 返回 `[]` 是"这个工作区还没有团队"这个正常状态。
   */
  it('assets/ 在 package.json 的 files 里', async () => {
    const manifest = JSON.parse(
      await readFile(path.join(BUILTIN_TEAMS_DIR, '..', '..', 'package.json'), 'utf8'),
    ) as { files: string[] };

    expect(manifest.files).toContain('assets');
  });
});
