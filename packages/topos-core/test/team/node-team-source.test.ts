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
 * 外加一条审计：这个来源**只读**，没有任何写入口——团队不由运行时新建。
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TEAM_FILE_NAME, createNodeTeamSource } from '@/node/team-source';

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

  it('审计：来源只有读，没有任何新建 / 写入团队的入口', async () => {
    const source = createNodeTeamSource({ dir: teamsDir });

    expect(Object.keys(source).sort()).toEqual(['list', 'load']);
    expect(Object.isFrozen(source)).toBe(true);
  });
});
