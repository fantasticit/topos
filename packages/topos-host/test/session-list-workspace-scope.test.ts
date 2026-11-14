/**
 * **换了工作区，别处正开着的对话不许跟过来。**
 *
 * 实测形态：用户切到一个空工作区，侧栏"任务 (1)"里摆着一条，点进去是上一个工作区的
 * 对话正文。界面那一侧其实做对了——`enterWorkspace` 换到不同工作区时会清掉
 * `currentSessionId` 并回落地页，切换时那次 `session.list` 也**带了** `{ workspaceId }`。
 * 漏在宿主：`listSessions` 把内存里活着的那一批**原样**并进结果，只有盘上恢复的那半边
 * 按目标工作区取。于是同一条 live 会话出现在每一个工作区的列表里。
 *
 * 判据落在宿主转出的列表上：那是侧栏唯一的来源（与 `session-archive-list` 同一处）。
 *
 * **不筛的那一档要留着**：不给 `workspaceId` 时仍然报全部 live。那不是遗漏——
 * `host-commands.ts` 开场那次刻意不带 scope，理由写在它旁边：工作区列表读失败、
 * 或这台机器还没建过工作区却已经有会话在跑时，让它们因为一个空列表从界面上消失，
 * 用户看到的是"任务不见了"，而它明明还在跑。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { ToposHost } from '@/host.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-session-scope-'));
  dirs.push(made);
  return made;
}

function idsOf(sessions: readonly { readonly sessionId: string }[]): readonly string[] {
  return sessions.map((one) => one.sessionId).sort();
}

describe('任务列表按工作区收口', () => {
  it('甲空间开着的对话，不出现在乙空间的任务列表里', async () => {
    const host = new ToposHost({ home: await tempHome() });
    host.sessions.create('in-a', 'a');
    host.sessions.create('in-b', 'b');

    expect(idsOf(await host.listSessions('a'))).toEqual(['in-a']);
    expect(idsOf(await host.listSessions('b'))).toEqual(['in-b']);

    host.dispose();
  });

  it('读取工作区期间结束的运行在会话列表中以最新相位返回', async () => {
    const host = new ToposHost({ home: await tempHome() });
    try {
      await host.createWorkspace('a', '甲');
      await host.createSession('in-a', 'a');
      host.emitStatus('in-a', 'running');
      const workspaceOf = host.workspaceOf.bind(host);
      vi.spyOn(host, 'workspaceOf').mockImplementationOnce(async (id) => {
        host.emitStatus('in-a', 'idle', '运行失败');
        return workspaceOf(id);
      });

      expect(await host.listSessions('a')).toContainEqual(
        expect.objectContaining({ sessionId: 'in-a', phase: 'idle' }),
      );
    } finally {
      await host.dispose();
    }
  });

  /**
   * 反向那一条：**不点名工作区时一个都不许少**。
   *
   * 只有正向断言的话，「干脆全筛掉」这种实现照样过——而它的现象是开场那一屏
   * 任务列表空白，比串台更难查。
   */
  it('不点名工作区时，两个空间的都报出来', async () => {
    const host = new ToposHost({ home: await tempHome() });
    host.sessions.create('in-a', 'a');
    host.sessions.create('in-b', 'b');

    expect(idsOf(await host.listSessions())).toEqual(['in-a', 'in-b']);

    host.dispose();
  });
});
