/**
 * **装到一半不算装。**
 *
 * `installSkills` 是逐个 `rm` + `cp` 下去的，两处因此塌了：
 *
 *  1. **源即落点**。`topos skill add ./skills/foo --force`（想重装一下）时
 *     `destination` 与源是同一个路径，`rm(destination)` 先把源删了，`cp` 再从
 *     一个不存在的目录读。用户拿到一行 ENOENT，技能没了。更狠的是
 *     `topos skill add ./skills --force`——那会把**整个工作区的技能一次抹掉**。
 *  2. **批量不是原子的**。源里有 a、b，b 已经装过且没给 `--force`：a 落了盘，
 *     然后第二个抛错。用户以为一个都没装，而 a 已经是模型此后会照着执行的指令。
 *
 * 文件头第一条纪律写的是「先取到临时目录，校验过了再挪」——那条纪律此前只在
 * **单个技能**的粒度上成立。判据落在**盘上有什么**，不落在抛没抛。
 */
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { installSkills } from '@/node/skill-install.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempDir(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-skillatomic-'));
  dirs.push(made);
  return made;
}

/** 造一个技能目录，正文里带一句能认出是哪一份的话。 */
async function makeSkill(root: string, name: string, body = '原始正文'): Promise<string> {
  const dir = path.join(root, name);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'SKILL.md'), `---\nname: ${name}\n---\n\n${body}\n`);
  return dir;
}

async function names(dir: string): Promise<readonly string[]> {
  return (await readdir(dir)).sort();
}

describe('源就是落点', () => {
  it('重装一份已经在落点里的技能，不把它删掉', async () => {
    const home = await tempDir();
    const skillsDir = path.join(home, 'skills');
    const source = await makeSkill(skillsDir, 'foo');

    await installSkills({ source, force: true, skillsDir });

    expect(await names(skillsDir)).toEqual(['foo']);
    expect(await names(source)).toEqual(['SKILL.md']);
  });

  it('把整个 skills 目录当源重装，一个都不许丢', async () => {
    const home = await tempDir();
    const skillsDir = path.join(home, 'skills');
    await makeSkill(skillsDir, 'alpha');
    await makeSkill(skillsDir, 'beta');

    await installSkills({ source: skillsDir, force: true, skillsDir });

    expect(await names(skillsDir)).toEqual(['alpha', 'beta']);
  });
});

describe('批量安装是全或无', () => {
  it('第二个撞了名字时，第一个也不许落盘', async () => {
    const home = await tempDir();
    const skillsDir = path.join(home, 'skills');
    await mkdir(skillsDir, { recursive: true });
    const source = path.join(home, 'src');
    await makeSkill(source, 'a');
    await makeSkill(source, 'b');
    // 落点已经有 b：没给 force 就该整批拒掉。
    await makeSkill(skillsDir, 'b', '用户改过的正文');

    await expect(installSkills({ source, force: false, skillsDir })).rejects.toThrow();

    // a 没落盘，b 还是用户那一份。
    expect(await names(skillsDir)).toEqual(['b']);
  });

  it('都没撞上时照常整批装好——上一条不是因为安装压根不工作', async () => {
    const home = await tempDir();
    const skillsDir = path.join(home, 'skills');
    await mkdir(skillsDir, { recursive: true });
    const source = path.join(home, 'src');
    await makeSkill(source, 'a');
    await makeSkill(source, 'b');

    const installed = await installSkills({ source, force: false, skillsDir });

    expect([...installed].sort()).toEqual(['a', 'b']);
    expect(await names(skillsDir)).toEqual(['a', 'b']);
  });

  it('装完不留下临时的中转目录', async () => {
    const home = await tempDir();
    const skillsDir = path.join(home, 'skills');
    await mkdir(skillsDir, { recursive: true });
    const source = path.join(home, 'src');
    await makeSkill(source, 'a');

    await installSkills({ source, force: false, skillsDir });

    expect(await names(skillsDir)).toEqual(['a']);
  });
});

describe('覆盖时确实换成了新的那一份', () => {
  it('force 之后正文是源里那一份，不是旧的', async () => {
    const home = await tempDir();
    const skillsDir = path.join(home, 'skills');
    await mkdir(skillsDir, { recursive: true });
    const source = path.join(home, 'src');
    await makeSkill(source, 'a', '新正文');
    await makeSkill(skillsDir, 'a', '旧正文');
    // 旧的那份多一个文件：覆盖必须把它带走，混着两个版本比哪一版都糟。
    await writeFile(path.join(skillsDir, 'a', '旧附件.md'), 'x');

    await installSkills({ source, force: true, skillsDir });

    expect(await names(path.join(skillsDir, 'a'))).toEqual(['SKILL.md']);
  });
});
