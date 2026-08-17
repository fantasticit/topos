/**
 * 启动时**落在哪个数据根、哪个用户目录**。
 *
 * ## 这条是被实测逼出来的
 *
 * 桌面壳起 sidecar 时一个参数都不传（`src-tauri/src/lib.rs` 的 `spawn_host`），
 * 于是 host 落到 `~/.topos`、用户名硬用 `local`；而用户在向导里把数据根设成了
 * 别处、用户名设成了自己的名字。**两端连目录都不是同一个**——桌面端打开是空的
 * 资料库、空的会话列表，尽管字节全在盘上。他看到的是"数据没了"。
 *
 * ## 判据
 *
 * 优先级与命令行那边逐条同义（`--home` / `TOPOS_HOME` 压过引导文件，
 * 引导文件压过内置默认），因为**同一台机器上两个宿主对同一句话的理解必须一致**。
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { writeBootstrap } from '@topos/core';

import { writeDesktopConfig } from '@/desktop-config.js';
import { afterEach, describe, expect, it } from 'vitest';

import { resolveStartup } from '@/main.js';

const dirs: string[] = [];

async function fakeHome(): Promise<string> {
  const made = await mkdtemp(path.join(tmpdir(), 'topos-start-'));
  dirs.push(made);
  return made;
}

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('数据根：命令行 > 环境变量 > 引导文件 > 内置默认', () => {
  it('引导文件说了数据根在哪，就用它——桌面壳不传参数，这是唯一的线索', async () => {
    const home = await fakeHome();
    const dataRoot = path.join(home, 'runtime');
    writeBootstrap({ home: dataRoot }, { homedir: home });

    expect(resolveStartup([], {}, { homedir: home }).home).toBe(dataRoot);
  });

  it('`--home` 压过引导文件', async () => {
    const home = await fakeHome();
    writeBootstrap({ home: path.join(home, 'runtime') }, { homedir: home });

    expect(resolveStartup(['--home', '/tmp/explicit'], {}, { homedir: home }).home).toBe(
      '/tmp/explicit',
    );
  });

  it('`TOPOS_HOME` 压过引导文件', async () => {
    const home = await fakeHome();
    writeBootstrap({ home: path.join(home, 'runtime') }, { homedir: home });

    expect(resolveStartup([], { TOPOS_HOME: '/tmp/env' }, { homedir: home }).home).toBe('/tmp/env');
  });

  it('什么都没有时落到 `<homedir>/.topos`', async () => {
    const home = await fakeHome();

    expect(resolveStartup([], {}, { homedir: home })).toMatchObject({
      home: path.join(home, '.topos'),
    });
  });
});

describe('用户目录：不再硬用 local', () => {
  it('`--user` 与 `TOPOS_USER` 都认，命令行优先', async () => {
    const home = await fakeHome();

    expect(resolveStartup(['--user', '甲'], { TOPOS_USER: '乙' }, { homedir: home }).userId).toBe(
      '甲',
    );
    expect(resolveStartup([], { TOPOS_USER: '乙' }, { homedir: home }).userId).toBe('乙');
  });

  /**
   * **读引导文件的用户名。**
   *
   * 这一条从前断的是反面（"引导文件里的用户名不影响桌面端"），理由是解耦。那个理由
   * 用错了地方：工作区都在 `<home>/users/<userId>/workspaces/` 底下，`userId` 一分叉，
   * 同一台机器上就出现两个用户目录，**命令行里建的工作区在桌面端一个都看不见**，
   * 而界面上没有任何东西说得出这件事。
   *
   * 要解耦的是**当前选中哪个工作区**——那个仍记在 `desktop/config.json` 里，各记各的。
   * "我是谁"不是可以解耦的东西：同一个人在两个客户端里当然是同一个人。
   */
  it('引导文件里的用户名就是桌面端的用户名——工作区据此才共享', async () => {
    const home = await fakeHome();
    writeBootstrap({ home: path.join(home, 'runtime'), user: '命令行填的' }, { homedir: home });

    expect(resolveStartup([], {}, { homedir: home }).userId).toBe('命令行填的');
  });

  it('自己的配置文档说了算，压过内置默认', async () => {
    const home = await fakeHome();
    const dataRoot = path.join(home, 'runtime');
    writeBootstrap({ home: dataRoot }, { homedir: home });
    writeDesktopConfig(dataRoot, { user: '桌面自己的' });

    expect(resolveStartup([], {}, { homedir: home }).userId).toBe('桌面自己的');
  });

  it('`TOPOS_USER` 压过自己的配置文档', async () => {
    const home = await fakeHome();
    const dataRoot = path.join(home, 'runtime');
    writeBootstrap({ home: dataRoot }, { homedir: home });
    writeDesktopConfig(dataRoot, { user: '桌面自己的' });

    expect(resolveStartup([], { TOPOS_USER: '环境变量' }, { homedir: home }).userId).toBe(
      '环境变量',
    );
  });

  it('都没给才落到内置默认——它是缺省，不是唯一选项', async () => {
    const home = await fakeHome();

    expect(resolveStartup([], {}, { homedir: home }).userId).toBe('local');
  });

  it('配置文档坏了当作没配——一个打不开的客户端没法用来修好它自己的配置', async () => {
    const home = await fakeHome();
    const dataRoot = path.join(home, 'runtime');
    writeBootstrap({ home: dataRoot }, { homedir: home });
    mkdirSync(path.join(dataRoot, 'desktop'), { recursive: true });
    writeFileSync(path.join(dataRoot, 'desktop', 'config.json'), '{ 半截', 'utf8');

    expect(resolveStartup([], {}, { homedir: home }).userId).toBe('local');
  });
});
