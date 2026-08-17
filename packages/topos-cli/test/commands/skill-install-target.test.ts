/**
 * **装进来的技能跟着人走，不跟着某一个工作区走。**
 *
 * core 的裁决写得很清楚（`composition/workspace.ts` 与 `assets.ts` 各写一遍）：
 *
 * > 用户级这一层是安装的落点：技能跟着人走，装在工作区里的话换个工作区就得再装
 * > 一遍，而用户并不认为自己换了个人。
 *
 * 而三处安装点（`topos skill add`、命令行的 `skill_install` 工具、桌面宿主的同一个
 * 工具）落的都是 `<ws>/skills`。用户在工作区 A 装的技能，切到 B 就消失。
 *
 * 判据落在**盘上的落点**与**换工作区之后还看不看得见**上。
 */
import { mkdtemp, readdir, rm, writeFile, mkdir } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { skillCommand } from '@/commands/skill.js';
import { EXIT_CODES } from '@/exit-codes.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-skilltarget-'));
  dirs.push(made);
  return made;
}

function io(): {
  out: string[];
  err: string[];
  io: { out: (s: string) => void; err: (s: string) => void };
} {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: { out: (line) => out.push(line), err: (line) => err.push(line) },
  };
}

/** 造一份可装的技能源。 */
async function makeSource(root: string, name: string): Promise<string> {
  const dir = path.join(root, 'src', name);
  await mkdir(dir, { recursive: true });
  await writeFile(
    path.join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: 样例\n---\n\n正文\n`,
  );
  return dir;
}

describe('topos skill add', () => {
  it('落在用户级 `<home>/skills`，不落在某个工作区里', async () => {
    const home = await tempHome();
    const agentHome = path.join(home, '.topos');
    const source = await makeSource(home, 'alpha');
    const sink = io();

    const code = await skillCommand(
      { action: 'add', source, as: undefined, force: false },
      { env: { TOPOS_HOME: agentHome, HOME: home }, io: sink.io, homedir: home },
    );

    expect(code).toBe(EXIT_CODES.OK);
    expect(await readdir(path.join(agentHome, 'skills'))).toEqual(['alpha']);
  });

  it('换一个工作区仍然看得见它——这才是"跟着人走"的意思', async () => {
    const home = await tempHome();
    const agentHome = path.join(home, '.topos');
    const source = await makeSource(home, 'alpha');
    const sink = io();
    const deps = (workspace: string) => ({
      env: { TOPOS_HOME: agentHome, HOME: home, TOPOS_WORKSPACE: workspace },
      io: sink.io,
      homedir: home,
    });

    await skillCommand({ action: 'add', source, as: undefined, force: false }, deps('w1'));
    sink.out.length = 0;
    const code = await skillCommand({ action: 'list' }, deps('w2'));

    expect(code).toBe(EXIT_CODES.OK);
    expect(sink.out).toContain('alpha');
  });
});
