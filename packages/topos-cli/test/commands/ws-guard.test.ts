/**
 * **`ws new` 拒掉一个标识之前，不许先把目录建出来。**
 *
 * `newCommand` 的顺序是 `defaultWorkspaceRoot(homedir, id)` → `mkdir(root, {recursive})`
 * → `openWorkspace(...)`，而校验在最后那一步里面。`parseWs` 只拒 `undefined` 和
 * `-` 开头，于是 `topos ws new ../../../../tmp/pwn` 会**先真的把整棵目录树建出来**，
 * 再报「workspaceId 不是合法的路径段」退 2。`defaultWorkspaceRoot` 自己的注释写着
 * 「`id` 已经过安全片段校验」——它假定调用方验过，而调用方没验。
 *
 * 另一条：`ws` 是唯一只认 `TOPOS_HOME`、不认引导文件数据根的命令。用户在
 * `topos init` 里把数据根填成别处之后，`topos run` 用新的，`topos ws list` 去
 * `~/.topos` 找报零个——选择看着成功了，而 `run` 永远看不到。
 *
 * 判据落在**盘上**：报错退出码只说明它拒了，说明不了它拒之前干了什么。
 */
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { wsCommand } from '@/commands/ws.js';
import { EXIT_CODES } from '@/exit-codes.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

/**
 * 主目录**再套一层**：`../../x` 的逃逸落点因此落在这个受清理的临时根里面。
 * 直接用 `mkdtemp` 的结果当主目录时，逃出去那一下会落在系统临时目录下，
 * 清不掉——而它一旦留下，下一次运行这条用例就会因为上一次的残留而红，
 * 那时红的原因已经不是被测行为了。
 */
async function tempHome(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'topos-wsguard-'));
  dirs.push(root);
  const home = path.join(root, 'home');
  await mkdir(home, { recursive: true });
  return home;
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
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
    io: {
      out: (line: string) => out.push(line),
      err: (line: string) => err.push(line),
    },
  };
}

describe('ws new 撞上一个不合法的标识', () => {
  it('拒掉，且盘上一个目录都没多出来', async () => {
    const home = await tempHome();
    const sink = io();

    const code = await wsCommand(
      { action: 'new', workspaceId: '../../逃出去' },
      { env: { TOPOS_HOME: path.join(home, '.topos'), HOME: home }, io: sink.io, homedir: home },
    );

    expect(code).not.toBe(EXIT_CODES.OK);
    // `../../逃出去` 相对 `<home>/topos/` 会落在 `<home>` 的上一级。
    expect(await exists(path.join(path.dirname(home), '逃出去'))).toBe(false);
    expect(await exists(path.join(home, 'topos'))).toBe(false);
  });

  it('合法的标识照常建得出来——上一条不是因为 new 压根不工作', async () => {
    const home = await tempHome();
    const sink = io();

    const code = await wsCommand(
      { action: 'new', workspaceId: '正常空间' },
      { env: { TOPOS_HOME: path.join(home, '.topos'), HOME: home }, io: sink.io, homedir: home },
    );

    expect(code).toBe(EXIT_CODES.OK);
    expect(await exists(path.join(home, 'topos', '正常空间'))).toBe(true);
  });
});
