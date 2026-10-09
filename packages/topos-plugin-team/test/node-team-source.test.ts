/**
 * 团队配置来源的 Node 实现：`<workspace>/teams/<name>/TEAM.md`。
 *
 * 与技能 / 专家两个来源同规矩，只做最薄的转接；两条性质值得单独测，因为它们与
 * "读个文件"的直觉相反：
 *
 *  1. **团队名必须过安全片段校验。** 一个没被拦住的 `../` 会让「按名取团队」
 *     变成「按路径读任意文件」——团队名来自模型的一次召集。
 *  2. **目录不存在返回空表 / null，而不是抛错。** 「这个工作区还没有团队」是正常状态。
 *
 * 外加两条审计：写入口**收的是配置、由本模块序列化**（「这份文本长什么样」只该有
 * 一个答案），以及**读出来的是配置、写坏的当场抛**——来源现在吐 `TeamConfig` 而不是
 * 原文（理由见 `types.ts` 的 `TeamSource`），于是「没有这个团队」与「这份配置写坏了」
 * 第一次分得开了：前者给 `null`，后者抛。揉成一个的现象是「我明明写了它，它说没有」。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createAgentHomeLayout } from '@topos/core';

import { TEAM_FILE_NAME, createNodeTeamSource, teamsDirOf } from '@/node/source';
import { TeamError, type TeamConfig } from '@/types';

const TEAM = [
  '---',
  'name: NAME',
  'description: 一句话',
  'leader: reviewer',
  '---',
  '',
  '## 团章',
  '',
  '把关，不代改。',
  '',
  '## 成员',
  '',
  '- 核查: fact-checker',
  '',
].join('\n');

/** 一份合法的 `TEAM.md`，团名替换进去。 */
function teamText(name: string): string {
  return TEAM.replace('NAME', name);
}

function teamConfig(name: string): TeamConfig {
  return {
    name,
    description: '一句话',
    charter: '把关，不代改。',
    leader: 'reviewer',
    members: [{ name: '核查', expert: 'fact-checker' }],
  };
}

let root = '';
let teamsDir = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-teams-'));
  teamsDir = path.join(root, 'teams');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writeTeam(name: string, body: string): Promise<void> {
  await mkdir(path.join(teamsDir, name), { recursive: true });
  await writeFile(path.join(teamsDir, name, TEAM_FILE_NAME), body, 'utf8');
}

describe('Node 团队来源', () => {
  it('按名取正文，并按名列出所有登记过的团队', async () => {
    await writeTeam('review-team', teamText('review-team'));
    await writeTeam('ship-team', teamText('ship-team'));
    const source = createNodeTeamSource({ dir: teamsDir });

    expect(await source.load('review-team')).toMatchObject({
      name: 'review-team',
      leader: 'reviewer',
      charter: '把关，不代改。',
    });
    // 排序过：列表进提示词与错误信息，顺序随文件系统变会让两次运行看起来不一样。
    expect(await source.list()).toEqual(['review-team', 'ship-team']);
  });

  it('没有这个团队时返回 null——「没有」是正常状态，不是异常', async () => {
    await writeTeam('review-team', teamText('review-team'));
    const source = createNodeTeamSource({ dir: teamsDir });

    expect(await source.load('nope')).toBeNull();
  });

  it('团队目录整个不存在时列表为空、加载为 null，而不是抛错', async () => {
    const source = createNodeTeamSource({ dir: path.join(root, 'never-created') });

    expect(await source.list()).toEqual([]);
    expect(await source.load('anything')).toBeNull();
  });

  it('只有目录没有 TEAM.md 的不算一个团队', async () => {
    await mkdir(path.join(teamsDir, 'empty'), { recursive: true });
    await writeTeam('review-team', teamText('review-team'));
    const source = createNodeTeamSource({ dir: teamsDir });

    expect(await source.list()).toEqual(['review-team']);
    expect(await source.load('empty')).toBeNull();
  });

  it('危险的名字一律取不到东西，绝不落成一次任意文件读取', async () => {
    await writeTeam('review-team', teamText('review-team'));
    await writeFile(path.join(root, 'secret.md'), '不该被读到', 'utf8');
    const source = createNodeTeamSource({ dir: teamsDir });

    for (const name of ['..', '.', '../secret', 'a/b', 'a\\b', '', ' review-team']) {
      expect(await source.load(name)).toBeNull();
    }
  });

  /**
   * 这里曾经是「审计：来源只有读，没有任何新建 / 写入团队的入口」。
   *
   * `topos-team-runtime` 把它换掉了：`team_create` 让模型也能写一份阵容。**被换掉的
   * 不是那条裁决**（团队仍然是一份落盘的、可版本化可 diff 的文本，产出 `TeamConfig`
   * 的入口仍然只有 `parseTeamConfig`），换掉的是"这份文本只能由人写"。
   *
   * 于是审计点跟着挪：不再是"没有写入口"，而是**写入口写的是文本、且名字照样过校验**。
   * 写路径比读路径更危险——读错顶多泄漏，写错是覆盖。
   */
  it('审计：来源只有 list / load / save 三样，且是冻的', async () => {
    const source = createNodeTeamSource({ dir: teamsDir });

    expect(Object.keys(source).sort()).toEqual(['list', 'load', 'save']);
    expect(Object.isFrozen(source)).toBe(true);
  });

  it('写坏的 TEAM.md 抛，而不是当成「没有这个团队」', async () => {
    /*
     * 两者的下一步完全不同：抛出来的那句话写着哪一行不认识，用户据它去改文件；
     * 给 `null` 则会让模型去建一个同名的新团队，而盘上那份坏的没人会去收。
     */
    await writeTeam('nonsense', '这不是一份合法的 TEAM.md');
    const source = createNodeTeamSource({ dir: teamsDir });

    await expect(source.load('nonsense')).rejects.toThrow(TeamError);
    // 它仍然列得出来：看不见就修不动。
    expect(await source.list()).toContain('nonsense');
  });

  it('写进去的马上读得出来，目录不存在时自己建', async () => {
    const source = createNodeTeamSource({ dir: teamsDir });

    await source.save?.('brand-new', teamConfig('brand-new'));

    expect(await source.load('brand-new')).toMatchObject({ name: 'brand-new', leader: 'reviewer' });
    expect(await source.list()).toEqual(['brand-new']);
  });

  it('危险的名字一律写不进去，绝不落成一次任意文件覆盖', async () => {
    await writeFile(path.join(root, 'secret.md'), '不该被覆盖', 'utf8');
    const source = createNodeTeamSource({ dir: teamsDir });

    for (const name of ['..', '.', '../secret', 'a/b', 'a\\b', '', ' review-team']) {
      await expect(source.save?.(name, teamConfig('brand-new'))).rejects.toThrow();
    }
    expect(await readFile(path.join(root, 'secret.md'), 'utf8')).toBe('不该被覆盖');
  });

  it('覆盖同名团队是整份换掉，不留上一份的尾巴', async () => {
    const source = createNodeTeamSource({ dir: teamsDir });
    await source.save?.('t', {
      ...teamConfig('t'),
      charter: '很长很长的第一版团章，长到足以在截断式覆写下留一截尾巴。',
    });

    await source.save?.('t', { ...teamConfig('t'), charter: '短' });

    expect((await source.load('t'))?.charter).toBe('短');
  });
});

describe('团队目录由本插件经工作区数据目录自己算', () => {
  it('物理位置仍是 <ws>/teams（迁出 core 布局前后逐字节相同，零数据迁移）', () => {
    const paths = createAgentHomeLayout(path.join(tmpdir(), 'h')).workspace('u1', 'w1');

    expect(teamsDirOf(paths)).toBe(path.join(paths.dir, 'teams'));
  });
});
