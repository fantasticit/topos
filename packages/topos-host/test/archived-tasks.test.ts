/**
 * **归档页要的那四件事：列出、恢复、永久删除、清空。**
 *
 * 归档本身只打标记（`archived-sessions.ts`），所以这四件事共用同一个判据：盘上那份
 * 标记在不在。`listSessions` 用它把归档掉的挡在任务列表外，这里用它把同一批捞出来——
 * **两处必须是同一个判据**，各写一份的漂移形态是"任务列表里没有、归档页里也没有"，
 * 而那条会话的字节一直好好躺在盘上。
 *
 * 永久删除是这个 change 里唯一真正拿走字节的动作，因此它有一条独立的守卫：
 * **没归过档的会话删不动**。少了这条，一个传错的会话标识就能把用户正开着的对话删掉。
 */
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openSessionLog } from '@topos/core';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { markSessionArchived } from '@/archived-sessions.js';
import { acquireLock } from '@/session-lock.js';
import {
  deleteArchivedTask,
  listArchivedTasks,
  purgeArchivedTasks,
  unarchiveTask,
} from '@/archived-tasks.js';
import { ToposHost } from '@/host.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function openHost(): Promise<ToposHost> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-archived-tasks-'));
  dirs.push(home);
  const host = new ToposHost({ home, homedir: home, env: {} });
  await host.createWorkspace('w1', 'w1');
  host.selectWorkspace('w1');
  return host;
}

/** 落一份真日志：没有日志的会话本来就不该出现在任何清单里。 */
async function plant(
  host: ToposHost,
  sessionId: string,
  text: string,
  workspaceId = 'w1',
): Promise<void> {
  await host.createSession(sessionId, workspaceId);
  const workspace = await host.workspaceOf(workspaceId);
  await openSessionLog({ store: workspace.events, sessionId }).append([
    { type: 'session.started', sessionId },
    { type: 'user.message', text },
  ] as never);
}

describe('列出已归档任务', () => {
  it('归档过的列得出来，带标题；没归档的不列', async () => {
    const host = await openHost();
    try {
      await plant(host, 's1', '重做插件卡片');
      await plant(host, 's2', '还开着的这条');
      await host.archiveSession('s1');

      const page = await listArchivedTasks(host, 'w1');

      expect(page.tasks.map((one) => one.sessionId)).toEqual(['s1']);
      expect(page.tasks[0]?.title).toBe('重做插件卡片');
      expect(page.tasks[0]?.archivedAt).toBeTypeOf('number');
    } finally {
      await host.dispose();
    }
  });

  it('按归档时刻倒序：这一页回答的是「我刚收起来的那条在哪」', async () => {
    const host = await openHost();
    try {
      await plant(host, 'older', '先归的');
      await plant(host, 'newer', '后归的');
      /*
       * **时刻显式给，不靠两次调用落在不同毫秒上。** 靠墙钟的话，两条落进同一毫秒时
       * `byArchivedAt` 返回 0、稳定排序退回插入序，这条用例会随机翻绿翻红——而它要验的
       * 顺序与机器有多快毫无关系。
       */
      const workspace = await host.workspaceOf('w1');
      await markSessionArchived(workspace, 'older', 1_757_000_000_000);
      await markSessionArchived(workspace, 'newer', 1_757_000_060_000);

      const page = await listArchivedTasks(host, 'w1');

      expect(page.tasks.map((one) => one.sessionId)).toEqual(['newer', 'older']);
    } finally {
      await host.dispose();
    }
  });

  it('答不出归档时刻的排在最后：那是盘上的旧标记，不是刚归的档', async () => {
    const host = await openHost();
    try {
      await plant(host, 'old-mark', '旧标记那条');
      await plant(host, 'dated', '有时刻那条');
      const workspace = await host.workspaceOf('w1');
      await workspace.process.docs.write(
        `${workspace.scope.paths.sessions}/old-mark/archived`,
        '1',
      );
      await markSessionArchived(workspace, 'dated', 1_757_000_000_000);

      const page = await listArchivedTasks(host, 'w1');

      expect(page.tasks.map((one) => one.sessionId)).toEqual(['dated', 'old-mark']);
      expect(page.tasks[1]?.archivedAt).toBeUndefined();
    } finally {
      await host.dispose();
    }
  });

  it('工作区打不开时单独报出来，不把它算成"里面一条都没有"', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w2', 'w2');
      await plant(host, 's1', '读得出来的那条');
      await host.archiveSession('s1');
      const real = host.workspaceOf.bind(host);
      vi.spyOn(host, 'workspaceOf').mockImplementation(async (workspaceId: string) => {
        if (workspaceId === 'w2') {
          throw new Error('卷没挂上');
        }
        return real(workspaceId);
      });

      const page = await listArchivedTasks(host);

      // 读不出来 ≠ 里面是空的：漏掉这一位，界面只能把前者画成后者。
      expect(page.unreadable).toEqual(['w2']);
      expect(page.tasks.map((one) => one.sessionId)).toEqual(['s1']);
    } finally {
      vi.restoreAllMocks();
      await host.dispose();
    }
  });

  it('派生会话一条都不列', async () => {
    const host = await openHost();
    try {
      await plant(host, 's1--fix-1', '派生执行跑的');
      await host.archiveSession('s1--fix-1');

      expect((await listArchivedTasks(host, 'w1')).tasks).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  it('不点名工作区时报全部工作区，每条带着自己的工作区', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w2', 'w2');
      await plant(host, 's1', '一号空间的');
      await plant(host, 's2', '二号空间的', 'w2');
      await host.archiveSession('s1');
      await host.archiveSession('s2');

      const page = await listArchivedTasks(host);

      expect(page.tasks.map((one) => one.workspaceId).sort()).toEqual(['w1', 'w2']);
    } finally {
      await host.dispose();
    }
  });
});

describe('恢复已归档任务', () => {
  it('恢复之后回到任务列表，日志照旧在', async () => {
    const host = await openHost();
    try {
      await plant(host, 's1', '被归档的');
      await host.archiveSession('s1');
      expect((await host.listSessions('w1')).map((one) => one.sessionId)).not.toContain('s1');

      await unarchiveTask(host, { sessionId: 's1', workspaceId: 'w1' });

      expect((await host.listSessions('w1')).map((one) => one.sessionId)).toContain('s1');
      expect((await listArchivedTasks(host, 'w1')).tasks).toEqual([]);
    } finally {
      await host.dispose();
    }
  });
});

describe('永久删除已归档任务', () => {
  it('把会话目录从盘上拿走，并且不再出现在归档页', async () => {
    const host = await openHost();
    try {
      await plant(host, 's1', '要删掉的');
      const dir = path.join((await host.workspaceOf('w1')).scope.paths.sessions, 's1');
      await host.archiveSession('s1');

      await deleteArchivedTask(host, { sessionId: 's1', workspaceId: 'w1' });

      await expect(readdir(dir)).rejects.toMatchObject({ code: 'ENOENT' });
      expect((await listArchivedTasks(host, 'w1')).tasks).toEqual([]);
      expect((await host.listSessions('w1')).map((one) => one.sessionId)).not.toContain('s1');
    } finally {
      await host.dispose();
    }
  });

  it('没归过档的会话删不动——一个传错的标识不该删掉用户正开着的对话', async () => {
    const host = await openHost();
    try {
      await plant(host, 's1', '还开着的');
      const dir = path.join((await host.workspaceOf('w1')).scope.paths.sessions, 's1');

      await expect(
        deleteArchivedTask(host, { sessionId: 's1', workspaceId: 'w1' }),
      ).rejects.toThrow();

      expect(await readdir(dir)).not.toEqual([]);
    } finally {
      await host.dispose();
    }
  });
});

describe('归档之后又被用起来', () => {
  it('接回内存表的那一刻就退出归档页，不许同时躺在两个列表里', async () => {
    const host = await openHost();
    try {
      await plant(host, 's1', '归了又被用起来的');
      await host.archiveSession('s1');
      expect((await listArchivedTasks(host, 'w1')).tasks.map((one) => one.sessionId)).toEqual([
        's1',
      ]);

      // 提交、接管、连接器绑定的助理来了新消息——都走这一条把会话接回内存表。
      await host.takeoverSession('s1');

      expect((await listArchivedTasks(host, 'w1')).tasks).toEqual([]);
      expect((await host.listSessions('w1')).map((one) => one.sessionId)).toContain('s1');
    } finally {
      await host.dispose();
    }
  });

  it('接不回来时一个字节都不碰：锁被别的活进程握着，它仍留在归档页', async () => {
    const host = await openHost();
    try {
      await plant(host, 's1', '被别人握着的');
      await host.archiveSession('s1');
      /*
       * 造一次**真冲突**：锁归另一个活着的 pid（父进程），本进程接不回来。
       * `process.pid` 造不出冲突——同 pid 不同 holder 走的是"接管旧格式锁"那一路。
       */
      await acquireLock(host.process.docs, 's1', process.ppid, { holder: 'other-host' });

      await expect(host.submit('s1', '再说一句', 'workspace-write')).rejects.toMatchObject({
        code: 'SESSION_LOCKED',
      });

      /*
       * **这一条钉的是顺序**：清归档标记必须在拿到锁之后。写在之前的话，用户什么都
       * 没做成，这条会话却离开了归档页、回到了任务列表，而且从此删不掉——永久删除
       * 只认归档过的。
       */
      expect((await listArchivedTasks(host, 'w1')).tasks.map((one) => one.sessionId)).toEqual([
        's1',
      ]);
      expect((await host.listSessions('w1')).map((one) => one.sessionId)).not.toContain('s1');
    } finally {
      await host.dispose();
    }
  });

  it('因此它也删不动了：永久删除只认归档过的', async () => {
    const host = await openHost();
    try {
      await plant(host, 's1', '归了又被用起来的');
      await host.archiveSession('s1');
      await host.takeoverSession('s1');

      await expect(
        deleteArchivedTask(host, { sessionId: 's1', workspaceId: 'w1' }),
      ).rejects.toThrow();

      expect(
        await readdir(path.join((await host.workspaceOf('w1')).scope.paths.sessions, 's1')),
      ).not.toEqual([]);
    } finally {
      await host.dispose();
    }
  });
});

describe('清空已归档任务', () => {
  it('只清点名的那个工作区，别的工作区一条不动', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w2', 'w2');
      await plant(host, 's1', '一号空间的');
      await plant(host, 's2', '一号空间的另一条');
      await plant(host, 's3', '二号空间的', 'w2');
      await host.archiveSession('s1');
      await host.archiveSession('s2');
      await host.archiveSession('s3');

      expect(await purgeArchivedTasks(host, 'w1')).toEqual({ deleted: 2, failed: 0 });

      expect((await listArchivedTasks(host, 'w1')).tasks).toEqual([]);
      expect((await listArchivedTasks(host, 'w2')).tasks.map((one) => one.sessionId)).toEqual([
        's3',
      ]);
    } finally {
      await host.dispose();
    }
  });

  it('删不掉的那些要计数——静默跳过等于告诉用户"都删干净了"', async () => {
    const host = await openHost();
    try {
      await plant(host, 's1', '删得掉的');
      await plant(host, 's2', '删不掉的');
      await host.archiveSession('s1');
      await host.archiveSession('s2');
      /*
       * **直接换掉这份存储的 `drop`**，不套 Proxy：`WorkspaceContext.events` 是不可配置的
       * 只读属性，代理的 `get` 返回另一个对象会被 JS 的不变量检查当场拒掉
       * （'get' on proxy: property 'events' is a read-only and non-configurable data property）。
       */
      const workspace = await host.workspaceOf('w1');
      const original = workspace.events.drop?.bind(workspace.events);
      (workspace.events as { drop?: (stream: string) => Promise<void> }).drop = async (
        stream: string,
      ) => {
        if (stream === 's2') {
          throw new Error('盘满');
        }
        await original?.(stream);
      };

      expect(await purgeArchivedTasks(host, 'w1')).toEqual({ deleted: 1, failed: 1 });

      expect((await listArchivedTasks(host, 'w1')).tasks.map((one) => one.sessionId)).toEqual([
        's2',
      ]);
    } finally {
      await host.dispose();
    }
  });

  it('不点名工作区时清全部工作区', async () => {
    const host = await openHost();
    try {
      await host.createWorkspace('w2', 'w2');
      await plant(host, 's1', '一号空间的');
      await plant(host, 's3', '二号空间的', 'w2');
      await host.archiveSession('s1');
      await host.archiveSession('s3');

      expect(await purgeArchivedTasks(host)).toEqual({ deleted: 2, failed: 0 });

      expect((await listArchivedTasks(host)).tasks).toEqual([]);
    } finally {
      await host.dispose();
    }
  });
});
