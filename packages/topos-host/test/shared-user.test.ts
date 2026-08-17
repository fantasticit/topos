/**
 * **同一个用户的工作区，命令行与桌面端都看得到。**
 *
 * 工作区其实一直是"共享"的——它们都在 `<home>/users/<userId>/workspaces/` 底下。
 * 共享失效只因为一个坐标分叉：**`userId`**。
 *
 * 命令行读 `cli/config.json` 的 `userId`，桌面端读 `desktop/config.json` 的 `user`，
 * 两边各存一份、各设各的，于是同一台机器上出现两个用户目录，用户在命令行里建的
 * 工作区在桌面端一个都看不见——而界面上没有任何东西说得出这件事。
 *
 * 统一到引导文件（`~/.topos/home.json`）：它本来就是**跨宿主**的声明，`home` 已经走它。
 *
 * ## 与"app 配置和 cli 解耦"不矛盾
 *
 * 解耦的是**当前选中哪个工作区**（那个仍各记各的，见 `desktop/config.json`），
 * 不是"我是谁"。同一个人在两个客户端里当然是同一个人。
 */
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { resolveStartup } from '@/main.js';

const homes: string[] = [];

afterEach(async () => {
  await Promise.all(homes.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function fakeHomedir(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-shared-user-'));
  homes.push(made);
  return made;
}

/** 写一份引导文件——这正是命令行 `topos setup` 之后 `~/.topos/home.json` 的样子。 */
async function writeBootstrap(homedir: string, record: unknown): Promise<void> {
  await mkdir(path.join(homedir, '.topos'), { recursive: true });
  await writeFile(path.join(homedir, '.topos', 'home.json'), JSON.stringify(record), 'utf8');
}

describe('桌面端解析用户名', () => {
  it('取引导文件里的那个——命令行建的工作区据此才看得见', async () => {
    const homedir = await fakeHomedir();
    await writeBootstrap(homedir, { user: '小明' });

    const target = resolveStartup([], {}, { homedir });

    expect(target.userId).toBe('小明');
  });

  it('命令行参数与环境变量仍然盖过它——单次运行要能换个身份', async () => {
    const homedir = await fakeHomedir();
    await writeBootstrap(homedir, { user: '小明' });

    expect(resolveStartup(['--user', '小红'], {}, { homedir }).userId).toBe('小红');
    expect(resolveStartup([], { TOPOS_USER: '小刚' }, { homedir }).userId).toBe('小刚');
  });

  it('引导文件里没写就退回缺省，不是报错——第一次开机是正常状态', async () => {
    const homedir = await fakeHomedir();

    expect(resolveStartup([], {}, { homedir }).userId).toBe('local');
  });
});
