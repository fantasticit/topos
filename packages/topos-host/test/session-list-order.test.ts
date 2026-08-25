/**
 * **任务列表按「最近创建的在最前」排，归档一条之后也不许变样。**
 *
 * ## 这条是被实测逼出来的
 *
 * 用户报的原话：归档一个旧任务之后，新任务跑到了列表最下面。根因不在归档那一刀，
 * 而在这份列表本身**从来没有过时间**：内存里那些按创建顺序排在前面，盘上恢复的
 * 那些按 `listSessionIds` 的**字典序**跟在后面——而会话 id 是随机 uuid，
 * 字典序与时间毫无关系。界面那一侧只能做一次反转（`UiSession` 上没有时间字段），
 * 于是任何一次全量重列都会把顺序打乱，而归档正是最容易触发全量重列的那个动作。
 *
 * 所以判据钉在**宿主转出的顺序**上：它是侧栏唯一的来源，界面不再自己编排序键。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openSessionLog } from '@topos/core';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-list-order-'));
  dirs.push(made);
  return made;
}

/** 盘上落一条真的会话日志：只建目录不写事件的会话在盘上没有痕迹。 */
async function plant(host: ToposHost, sessionId: string): Promise<void> {
  const workspace = await host.workspaceOf('w1');
  await openSessionLog({ store: workspace.events, sessionId }).append([
    { type: 'user.message', text: `来自 ${sessionId}` },
  ] as never);
}

/**
 * 把两次落盘在时间上隔开。
 *
 * **这不是"睡一觉然后赌它写完了"**：文件系统的时间戳粒度在某些卷上是毫秒甚至更粗，
 * 两条日志写得太近会拿到同一个时刻，那时先后本来就分不出来——这里刻意制造的正是
 * 那个先后本身。
 */
async function spaceApart(): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, 20);
  });
}

async function openHost(home: string): Promise<ToposHost> {
  const host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w1', 'w1').catch(() => undefined);
  host.selectWorkspace('w1');
  return host;
}

describe('任务列表的顺序', () => {
  it('重开客户端之后，最近创建的那条排在最前——而不是 id 的字典序', async () => {
    const home = await tempHome();
    const first = await openHost(home);
    try {
      // 创建顺序 zzz → aaa → mmm。字典序会给出 aaa, mmm, zzz，与时间完全不同：
      // 两者对不上，这条用例才有区分力。
      for (const id of ['s-zzz', 's-aaa', 's-mmm']) {
        await plant(first, id);
        await spaceApart();
      }
    } finally {
      first.dispose();
    }

    // 新进程：内存表是空的，三条全走盘上恢复那一路。
    const second = await openHost(home);
    try {
      const listed = await second.listSessions('w1');

      expect(listed.map((one) => one.sessionId)).toEqual(['s-mmm', 's-aaa', 's-zzz']);
    } finally {
      second.dispose();
    }
  });

  it('刚建、还没说过话的会话排在所有历史会话前面', async () => {
    const home = await tempHome();
    const host = await openHost(home);
    try {
      await plant(host, 's-old');
      await spaceApart();
      // 盘上还没有它的任何字节，时刻只能来自内存表。
      await host.createSession('s-fresh', 'w1');

      const listed = await host.listSessions('w1');

      expect(listed.map((one) => one.sessionId)).toEqual(['s-fresh', 's-old']);
    } finally {
      host.dispose();
    }
  });

  /**
   * **点开一条旧会话不许让它跳到最前面。**
   *
   * 点开会走 `adoptIfOnDisk`，把它从盘上接回内存表。若时刻记的是"接管那一刻"，
   * 一条去年的对话会因为被看了一眼而排到今天新建的任务前面。
   */
  it('把历史会话接回内存之后，它仍按当初创建的时刻排', async () => {
    const home = await tempHome();
    const host = await openHost(home);
    try {
      await plant(host, 's-old');
      await spaceApart();
      await host.createSession('s-new', 'w1');
      await spaceApart();
      // 接管：与用户点开那条历史会话走的是同一条路。
      await host.takeoverSession('s-old');

      const listed = await host.listSessions('w1');

      expect(listed.map((one) => one.sessionId)).toEqual(['s-new', 's-old']);
    } finally {
      host.dispose();
    }
  });

  it('归档掉中间那条之后，剩下两条的先后不变', async () => {
    const home = await tempHome();
    const host = await openHost(home);
    try {
      for (const id of ['s-first', 's-second', 's-third']) {
        await plant(host, id);
        await spaceApart();
      }

      await host.archiveSession('s-second');
      const listed = await host.listSessions('w1');

      expect(listed.map((one) => one.sessionId)).toEqual(['s-third', 's-first']);
    } finally {
      host.dispose();
    }
  });
});
