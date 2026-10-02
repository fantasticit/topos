/**
 * 引导文件：**数据根在哪**，这是跨宿主的一句话。
 *
 * 它此前只长在命令行那一侧（`@topos/cli` 的 `settings.ts`），于是桌面宿主
 * 完全不知道它的存在——Tauri 起 `topos-host` 时一个参数都不传，host 落到
 * `~/.topos`，而用户在向导里把数据根设成了别处。两端**连目录都不是同一个**：
 * 桌面端打开是空的资料库、空的会话列表，尽管字节全在盘上。
 *
 * 下沉到这一层是因为它是**布局契约**，与 `AGENT_HOME_DIRNAME` 同源；
 * 留在任一个宿主里，另一个宿主要么抄一份（必然漂移），要么就是现在这样：不知道。
 */
import fs from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { bootstrapFile, readBootstrap, writeBootstrap } from '@/node/bootstrap';

const dirs: string[] = [];

async function homedir(): Promise<string> {
  const made = await mkdtemp(path.join(tmpdir(), 'topos-boot-'));
  dirs.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('引导文件', () => {
  it('写下的数据根读得回来', async () => {
    const home = await homedir();
    const target = path.join(home, 'data-root');

    writeBootstrap({ home: target }, { homedir: home });

    expect(readBootstrap({ homedir: home }).home).toBe(target);
  });

  it('没有引导文件时返回 undefined——"没配过"是正常状态，不是异常', async () => {
    expect(readBootstrap({ homedir: await homedir() }).home).toBeUndefined();
  });

  it('文件坏了当作没有：一个打不开的宿主没法用来修好它自己的配置', async () => {
    const home = await homedir();
    fs.mkdirSync(path.dirname(bootstrapFile(home)), { recursive: true });
    fs.writeFileSync(bootstrapFile(home), '{ 半截', 'utf8');

    expect(readBootstrap({ homedir: home }).home).toBeUndefined();
  });

  it('只给属主读写：它指向的那棵树里全是私有数据', async () => {
    const home = await homedir();

    writeBootstrap({ home: path.join(home, 'data-root') }, { homedir: home });

    if (process.platform !== 'win32') {
      expect((fs.statSync(bootstrapFile(home)).mode & 0o777).toString(8)).toBe('600');
    }
  });

  it('落点是固定的 `<homedir>/.topos/home.json`——否则又要一个引导的引导', async () => {
    const home = await homedir();

    expect(bootstrapFile(home)).toBe(path.join(home, '.topos', 'home.json'));
  });
});

/**
 * 引导文件（`<homedir>/.topos/home.json`）**是用户会手工改的那一份**——它就是
 * "把数据根挪到别的盘"的正路。Windows 上改它的默认方式（记事本、`Out-File`）
 * 会加 BOM，而读不出来的后果是数据根静默退回缺省：会话、配置、后台作业全在
 * 另一个目录里，客户端看起来像被重置过。理由与范围写在 `src/store/text.ts` 上。
 */
describe('引导文件带 BOM', () => {
  it('Windows 上另存一次仍读得出数据根，不静默退回缺省', async () => {
    const home = await mkdtemp(path.join(tmpdir(), 'topos-bootstrap-bom-'));
    const dir = path.join(home, '.topos');
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, 'home.json'),
      `\uFEFF${JSON.stringify({ home: 'D:\\topos-data', user: 'zhao' })}`,
      'utf8',
    );

    expect(readBootstrap({ homedir: home })).toEqual({
      home: 'D:\\topos-data',
      user: 'zhao',
    });
  });
});
