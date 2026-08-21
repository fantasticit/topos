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
 * 外加一条审计：写入口**写的是文本**，来源仍然不解析、不校验内容。这一条是
 * `topos-team-runtime` 换掉的——原来那条是「只读，没有任何写入口」，而 `team_create`
 * 让模型也能写一份阵容。被换掉的不是裁决本身：团队仍然是落盘的、可 diff 的文本，
 * 产出 `TeamConfig` 的入口仍然只有 `parseTeamConfig`。
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TEAM_FILE_NAME, createNodeTeamSource } from '@/node/source';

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
    await writeTeam('review-team', '# 评审团');
    await writeTeam('ship-team', '# 发布团');
    const source = createNodeTeamSource({ dir: teamsDir });

    expect(await source.load('review-team')).toBe('# 评审团');
    // 排序过：列表进提示词与错误信息，顺序随文件系统变会让两次运行看起来不一样。
    expect(await source.list()).toEqual(['review-team', 'ship-team']);
  });

  it('没有这个团队时返回 null——「没有」是正常状态，不是异常', async () => {
    await writeTeam('review-team', '# 评审团');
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
    await writeTeam('review-team', '# 评审团');
    const source = createNodeTeamSource({ dir: teamsDir });

    expect(await source.list()).toEqual(['review-team']);
    expect(await source.load('empty')).toBeNull();
  });

  it('危险的名字一律取不到东西，绝不落成一次任意文件读取', async () => {
    await writeTeam('review-team', '# 评审团');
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
  it('审计：写入口写的是文本，来源仍然不解析、不校验内容', async () => {
    const source = createNodeTeamSource({ dir: teamsDir });

    expect(Object.keys(source).sort()).toEqual(['list', 'load', 'save']);
    expect(Object.isFrozen(source)).toBe(true);
    // 薄转接：一段读不出团队的文本照样写得进去，校验是 `team/parse.ts` 的事。
    await source.save?.('nonsense', '这不是一份合法的 TEAM.md');
    expect(await source.load('nonsense')).toBe('这不是一份合法的 TEAM.md');
  });

  it('写进去的马上读得出来，目录不存在时自己建', async () => {
    const source = createNodeTeamSource({ dir: teamsDir });

    await source.save?.('brand-new', '# 新团队');

    expect(await source.load('brand-new')).toBe('# 新团队');
    expect(await source.list()).toEqual(['brand-new']);
  });

  it('危险的名字一律写不进去，绝不落成一次任意文件覆盖', async () => {
    await writeFile(path.join(root, 'secret.md'), '不该被覆盖', 'utf8');
    const source = createNodeTeamSource({ dir: teamsDir });

    for (const name of ['..', '.', '../secret', 'a/b', 'a\\b', '', ' review-team']) {
      await expect(source.save?.(name, '坏东西')).rejects.toThrow();
    }
    expect(await readFile(path.join(root, 'secret.md'), 'utf8')).toBe('不该被覆盖');
  });

  it('覆盖同名团队是整份换掉，不留上一份的尾巴', async () => {
    const source = createNodeTeamSource({ dir: teamsDir });
    await source.save?.('t', '很长很长的第一版内容');

    await source.save?.('t', '短');

    expect(await source.load('t')).toBe('短');
  });
});
