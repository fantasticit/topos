/**
 * `topos daemon start` 到底去执行**哪一个文件**。
 *
 * 这一档存在的理由与壳那边 `Launcher::pick` 一字不差：查找顺序是一条**只在别人机器上
 * 才失败**的东西——开发机上 pnpm 把 workspace 的 bin 链进了 PATH，于是最后一档永远
 * 命中，前面几档错了也看不出来。收成纯函数就是为了让这四种处境都测得到。
 */
import { describe, expect, it } from 'vitest';

import {
  HOST_ENTRY_ENV,
  HOST_ON_PATH,
  hostEntryCandidates,
  pickHostEntry,
} from '@/commands/daemon-host';

const NONE = (): boolean => false;
const ALL = (): boolean => true;

describe('后台服务入口的查找顺序', () => {
  /**
   * **候选路径全都以宿主的入口脚本收尾**，而不是命令行自己的 `bin/topos.mjs`。
   *
   * 这一条是这次收编的判据本身：命令行不再有自己的运行时，`daemon start` 拉起的
   * 必须是宿主那个进程。指回自己那一刻，机器上又会有两套互不知情的后台服务。
   */
  it('每一条候选都指向宿主的入口脚本', () => {
    const candidates = hostEntryCandidates('/opt/app/node_modules/@topos/cli');

    expect(candidates.length).toBeGreaterThanOrEqual(3);
    for (const one of candidates) {
      expect(one.endsWith('/bin/topos-host.mjs'), one).toBe(true);
    }
  });

  it('仓库里的并排布局与装出来的并排布局都在候选里', () => {
    const candidates = hostEntryCandidates('/repo/packages/topos-cli');

    // 仓库：`packages/topos-cli` 旁边就是 `packages/topos-host`。
    expect(candidates).toContain('/repo/packages/topos-host/bin/topos-host.mjs');
    // 装出来的：`node_modules/@topos/cli` 旁边就是 `node_modules/@topos/host`。
    expect(hostEntryCandidates('/opt/node_modules/@topos/cli')).toContain(
      '/opt/node_modules/@topos/host/bin/topos-host.mjs',
    );
  });

  it('自带的入口脚本要交给本进程这个 node 去跑', () => {
    const picked = pickHostEntry(undefined, ['/opt/host/bin/topos-host.mjs'], ALL);

    expect(picked).toEqual({
      program: process.execPath,
      leading: ['/opt/host/bin/topos-host.mjs'],
    });
  });

  it('按顺序挑第一个真的在的那条', () => {
    const first = '/a/bin/topos-host.mjs';
    const second = '/b/bin/topos-host.mjs';

    expect(pickHostEntry(undefined, [first, second], (one) => one === second).leading).toEqual([
      second,
    ]);
  });

  /**
   * **最后一档是 PATH 上那个裸名字**，不是一条半拼出来的路径——拼出来的路径只会以
   * 「文件不存在」失败，而裸名字交给系统去找，开发机上它是真的在。
   */
  it('一条都不在就退到 PATH 上的裸名字', () => {
    const fallback = pickHostEntry(undefined, ['/a/bin/topos-host.mjs'], NONE);

    expect(fallback).toEqual({ program: HOST_ON_PATH, leading: [] });
  });

  /** 显式指定的那一条**压过所有候选**，且不问它在不在——用户说了算，起不来会说话。 */
  it('环境变量指定的入口压过查找顺序', () => {
    const picked = pickHostEntry('/custom/topos-host.mjs', ['/a/bin/topos-host.mjs'], ALL);

    expect(picked).toEqual({ program: process.execPath, leading: ['/custom/topos-host.mjs'] });
    expect(HOST_ENTRY_ENV).toBe('TOPOS_HOST_ENTRY');
  });

  it('环境变量给的是空白就当没给', () => {
    const picked = pickHostEntry('   ', ['/a/bin/topos-host.mjs'], ALL);

    expect(picked.leading).toEqual(['/a/bin/topos-host.mjs']);
  });
});
