import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { SKILL_FILE_NAME, createNodeSkillSource, findSkillFile } from '@/source';

/**
 * 技能来源的 Node 实现。
 *
 * 两条性质值得单独测，因为它们与"读个文件"的直觉相反：
 *
 *  1. **技能名必须过安全片段校验。** 一个没被拦住的 `../` 会让「按名取技能」
 *     变成「按路径读任意文件」——而技能名来自模型，模型的输入来自任何地方。
 *  2. **目录不存在返回空表而不是抛错。** 这与提示词端口刻意相反：提示词读不到
 *     是安全约束节整节消失（必须抛），而「这个工作区还没有技能」是正常状态。
 */
let root = '';
let skillsDir = '';

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'topos-skills-'));
  skillsDir = path.join(root, 'skills');
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function writeSkill(name: string, body: string, file = SKILL_FILE_NAME): Promise<void> {
  await mkdir(path.join(skillsDir, name), { recursive: true });
  await writeFile(path.join(skillsDir, name, file), body, 'utf8');
}

describe('Node 技能来源', () => {
  it('按名取正文，并按名列出所有登记过的技能', async () => {
    await writeSkill('review', '# 评审');
    await writeSkill('deploy', '# 发布');
    const source = createNodeSkillSource({ dir: skillsDir });

    expect(await source.load('review')).toBe('# 评审');
    // 排序过：列表进提示词与错误信息，顺序随文件系统变会让两次运行看起来不一样。
    expect(await source.list()).toEqual(['deploy', 'review']);
  });

  it('没有这个技能时返回 null——「没有」是正常状态，不是异常', async () => {
    await writeSkill('review', '# 评审');
    const source = createNodeSkillSource({ dir: skillsDir });

    expect(await source.load('nope')).toBeNull();
  });

  it('技能目录整个不存在时列表为空、加载为 null，而不是抛错', async () => {
    const source = createNodeSkillSource({ dir: path.join(root, 'never-created') });

    expect(await source.list()).toEqual([]);
    expect(await source.load('anything')).toBeNull();
  });

  it('穿越路径的技能名一律拒绝：按名取技能不得变成按路径读文件', async () => {
    await writeFile(path.join(root, 'secret.md'), '不该被读到', 'utf8');
    const source = createNodeSkillSource({ dir: skillsDir });

    for (const name of ['..', '../..', 'a/b', 'a\\b', '.']) {
      expect(await source.load(name)).toBeNull();
    }
  });

  it('只有真的放了正文文件的目录才算技能——空目录不该出现在清单里', async () => {
    await writeSkill('real', '# 有正文');
    await mkdir(path.join(skillsDir, 'empty'), { recursive: true });
    const source = createNodeSkillSource({ dir: skillsDir });

    expect(await source.list()).toEqual(['real']);
  });

  it('正文文件名可换：宿主用别的约定时不必换掉整个来源实现', async () => {
    await writeSkill('review', '# 评审', 'INSTRUCTIONS.md');
    const source = createNodeSkillSource({ dir: skillsDir, fileName: 'INSTRUCTIONS.md' });

    expect(await source.list()).toEqual(['review']);
    expect(await source.load('review')).toBe('# 评审');
  });
});

/**
 * **正文文件名大小写两种拼法都认。**
 *
 * 断言落在 `findSkillFile` **返回的那个路径**上，而不是"能不能 load 出来"——
 * 后者在 macOS / Windows 上没有区分力：那里的文件系统本身不分大小写，
 * 一次 `stat('SKILL.md')` 就命中了 `skill.md`，于是把大小写兼容整段删掉，
 * 用例照样全绿。返回的是**盘上真实的那个名字**才是这条逻辑真正做过事的证据。
 */
describe('正文文件名的大小写', () => {
  it('目录里是小写 skill.md 时，找出来的就是盘上那一个名字', async () => {
    await writeSkill('lower', '# 小写那份', 'skill.md');

    const found = await findSkillFile(path.join(skillsDir, 'lower'), SKILL_FILE_NAME);

    expect(found).toBe(path.join(skillsDir, 'lower', 'skill.md'));
  });

  it('两种拼法都能被 load 与 list 认出来', async () => {
    await writeSkill('lower', '# 小写那份', 'skill.md');
    await writeSkill('upper', '# 大写那份');
    const source = createNodeSkillSource({ dir: skillsDir });

    expect(await source.load('lower')).toBe('# 小写那份');
    expect(await source.list()).toEqual(['lower', 'upper']);
  });

  it('名字对不上的文件不算正文——不是"目录里有点东西就当技能"', async () => {
    await writeSkill('nope', '# 这不是正文', 'README.md');

    expect(await findSkillFile(path.join(skillsDir, 'nope'), SKILL_FILE_NAME)).toBeNull();
  });

  it('同名的是个目录而不是文件时不算数', async () => {
    await mkdir(path.join(skillsDir, 'weird', SKILL_FILE_NAME), { recursive: true });

    expect(await findSkillFile(path.join(skillsDir, 'weird'), SKILL_FILE_NAME)).toBeNull();
  });
});
