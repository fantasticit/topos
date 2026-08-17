/**
 * **注入了主目录，就一个字节都不许落到真实的 `~` 下。**
 *
 * `openProcess` 收 `home` 但**不收 `homedir`**，而 `createProcessContext` 是收的。
 * 于是 `resolveHome()` 返回 `undefined` 时（没有 `TOPOS_HOME`、没有引导文件），
 * 数据根落到 `os.homedir()/.topos`——开发者真实的家目录。
 *
 * 这不是纸面推演：一次独立审查在跑探针时，真的在审查者机器的
 * `~/.topos/users/local/workspaces/` 下建出了工作区，并往真实的 `~/.topos/config.json`
 * 追加了一条登记。`ws.ts` 自己的注释写着「这事踩过两次，第二次留下二十个空目录」，
 * 那是第三次。
 *
 * 判据落在**真实主目录有没有被碰过**上：只断言"返回的路径看着对"证明不了这件事，
 * 那正是前两次漏掉的角度。
 */
import { mkdtemp, readdir, realpath, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { openProcess } from '@/commands/runtime.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-homeiso-'));
  dirs.push(made);
  return made;
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

describe('注入主目录之后', () => {
  it('数据根落在注入的那个下面，不落在 os.homedir()', async () => {
    const home = await tempHome();
    // macOS 的 `/var/folders` 是指向 `/private/var` 的符号链接，而 core 解析真实路径。
    const real = await realpath(home);

    const runtime = openProcess({ home: undefined, homedir: home, env: {} });
    try {
      // `home` 没给，缺省要从**注入的** homedir 推，而不是从真实的 `~`。
      expect(runtime.home.startsWith(real)).toBe(true);
      expect(runtime.home.startsWith(await realpath(os.homedir()))).toBe(false);
    } finally {
      runtime.dispose();
    }
  });

  it('真实主目录下什么都没多出来', async () => {
    const home = await tempHome();
    const real = path.join(os.homedir(), '.topos');
    const before = (await exists(real)) ? (await readdir(real)).sort() : null;

    const runtime = openProcess({ home: undefined, homedir: home, env: {} });
    try {
      // 用一个真实主目录里不可能已经有的键：写一个**已存在**的键不会改变
      // 目录列表，那样的断言在没修之前也是绿的。
      await runtime.docs.write('注入隔离探针.json', '{}');
    } finally {
      runtime.dispose();
    }

    const after = (await exists(real)) ? (await readdir(real)).sort() : null;
    expect(after).toEqual(before);
  });
});
