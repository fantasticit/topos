/**
 * **从压缩包装技能。**
 *
 * 界面上的"安装技能"要让用户上传 zip / tar.gz，后台解开再装。此前 `installSkills`
 * 只认本地目录与 git 地址（文件头那段"不做 tarball"的取舍写的就是这件事），
 * 于是上传这条路根本走不通。
 *
 * 三处判据：
 *
 *  1. 解出来的**整棵子树**都要落到技能目录里——只搬 `SKILL.md` 等于装了个半成品；
 *  2. `SKILL.md` 与 `skill.md` 都认，且装完之后 `Skill` **真的加载得到**；
 *  3. 恶意包一个字节都不许落盘，落点内外都不许。
 */
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { installSkills } from '@/install';
import { createNodeSkillSource } from '@/source';
import { createSkillTool } from '@/tool';

import { makeToolContext } from '@topos/core/testing';

import { makeTarGz, makeZip } from './support/archive';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-skillpkg-'));
  dirs.push(made);
  return made;
}

async function archiveOf(name: string, bytes: Buffer): Promise<string> {
  const target = path.join(await tempDir(), name);
  await writeFile(target, bytes);
  return target;
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

const NESTED = [
  { name: 'demo/SKILL.md', contents: '# demo\n细则见 references/guide.md。\n' },
  { name: 'demo/references/guide.md', contents: '细则正文\n' },
];

describe('压缩包作为安装源', () => {
  it('tar.gz：技能名取自包里那一层目录，子文件一并落地', async () => {
    const archive = await archiveOf('whatever.tar.gz', makeTarGz(NESTED));
    const skillsDir = path.join(await tempDir(), 'skills');

    const installed = await installSkills({ source: archive, force: false, skillsDir });

    expect(installed).toEqual(['demo']);
    expect(await readFile(path.join(skillsDir, 'demo', 'references', 'guide.md'), 'utf8')).toBe(
      '细则正文\n',
    );
  });

  it('zip：正文放在包的顶层时，技能名取自**压缩包的文件名**', async () => {
    const archive = await archiveOf(
      'charts.zip',
      makeZip(
        [
          { name: 'SKILL.md', contents: '# 画图\n' },
          { name: 'scripts/render.sh', contents: 'echo hi\n' },
        ],
        { deflate: true },
      ),
    );
    const skillsDir = path.join(await tempDir(), 'skills');

    const installed = await installSkills({ source: archive, force: false, skillsDir });

    expect(installed).toEqual(['charts']);
    expect(await readFile(path.join(skillsDir, 'charts', 'scripts', 'render.sh'), 'utf8')).toBe(
      'echo hi\n',
    );
  });

  it('一个包里带多份技能时全都装上', async () => {
    const archive = await archiveOf(
      'pack.tar.gz',
      makeTarGz([
        { name: 'skills/a/SKILL.md', contents: '# a\n' },
        { name: 'skills/b/SKILL.md', contents: '# b\n' },
      ]),
    );
    const skillsDir = path.join(await tempDir(), 'skills');

    const installed = await installSkills({ source: archive, force: false, skillsDir });

    expect([...installed].sort()).toEqual(['a', 'b']);
  });

  it('`as` 仍然改得了名字', async () => {
    const archive = await archiveOf('whatever.tar.gz', makeTarGz(NESTED));
    const skillsDir = path.join(await tempDir(), 'skills');

    const installed = await installSkills({
      source: archive,
      as: '我的技能',
      force: false,
      skillsDir,
    });

    expect(installed).toEqual(['我的技能']);
    expect(await exists(path.join(skillsDir, '我的技能', 'SKILL.md'))).toBe(true);
  });
});

describe('正文文件名大小写都认', () => {
  it('小写 skill.md 装得进去，并且 Skill 加载得到', async () => {
    const archive = await archiveOf(
      'lower.tar.gz',
      makeTarGz([
        { name: 'lower/skill.md', contents: '# 小写那份\n' },
        { name: 'lower/references/guide.md', contents: '子文件正文\n' },
      ]),
    );
    const skillsDir = path.join(await tempDir(), 'skills');

    const installed = await installSkills({ source: archive, force: false, skillsDir });

    expect(installed).toEqual(['lower']);
    const source = createNodeSkillSource({ dir: skillsDir });
    expect(await source.load('lower')).toContain('# 小写那份');
    expect(await source.list()).toEqual(['lower']);
  });

  it('两种大小写都没有就拒绝，且盘上不留东西', async () => {
    const archive = await archiveOf(
      'none.tar.gz',
      makeTarGz([{ name: 'none/README.md', contents: '这不是技能\n' }]),
    );
    const skillsDir = path.join(await tempDir(), 'skills');

    await expect(installSkills({ source: archive, force: false, skillsDir })).rejects.toThrow();

    expect(await exists(skillsDir)).toBe(false);
  });
});

describe('恶意包', () => {
  /*
   * "包外面有没有多写东西"由 `skill-archive.test.ts` 用私有目标目录判——那里的
   * "目录之外"是本用例自己造的，判得准。这里判的是**安装这一侧**：拒绝之后
   * 落点连建都不该建出来，否则界面上会出现一个空技能目录，看着像装了一半。
   */
  it('带路径穿越的包整个拒掉，落点一个字节都不留', async () => {
    const home = await tempDir();
    const skillsDir = path.join(home, 'skills');
    const archive = await archiveOf(
      'evil.tar.gz',
      makeTarGz([...NESTED, { name: '../../evil.txt', contents: '被写出去了\n' }]),
    );

    await expect(installSkills({ source: archive, force: false, skillsDir })).rejects.toThrow();

    expect(await exists(skillsDir)).toBe(false);
  });
});

describe('装完之后模型真的用得上', () => {
  it('Skill 读得到正文，也读得到 references/ 下的子文件', async () => {
    const fixture = makeToolContext('skill-install-archive');
    const archive = await archiveOf('whatever.tar.gz', makeTarGz(NESTED));
    // 落点刻意在沙箱根之外——那正是真实布局（`<home>/skills`）。
    const skillsDir = path.join(fixture.base, 'skills');

    await installSkills({ source: archive, force: false, skillsDir });
    const tool = createSkillTool({ skills: createNodeSkillSource({ dir: skillsDir }) });

    const body = await tool.execute({ name: 'demo' }, fixture.ctx);
    const sub = await tool.execute({ name: 'demo', file: 'references/guide.md' }, fixture.ctx);

    expect(body.ok).toBe(true);
    expect(body.output).toContain('细则见 references/guide.md。');
    expect(sub.ok).toBe(true);
    expect(sub.output).toBe('细则正文\n');
    fixture.cleanup();
  });

  it('装完不留中转目录，落点里只有技能本身', async () => {
    const archive = await archiveOf('whatever.tar.gz', makeTarGz(NESTED));
    const skillsDir = path.join(await tempDir(), 'skills');

    await installSkills({ source: archive, force: false, skillsDir });

    expect(await readdir(skillsDir)).toEqual(['demo']);
  });
});
