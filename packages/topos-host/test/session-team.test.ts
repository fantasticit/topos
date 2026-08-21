/**
 * **带哪个团队是会话级的事，不是进程级的**（`topos-team-runtime` tasks 3）。
 *
 * 此前唯一的入口是 `TOPOS_TEAM` 这个环境变量：一个宿主进程只能有一个团队，
 * 且只能在启动时定。桌面端因此没有任何界面能碰它——用户的原话是「我让派专家团队，
 * llm 说没有 team 这个专家，导致我无法测试 team、team board」。
 *
 * 三条性质，每一条都对应一种"安静地带错团队"的方式：
 *
 *  1. **没选过就跟环境变量**——不然升级之后所有既有部署的团队一起消失，且不报错。
 *  2. **选了不存在的团队当场拒**，理由里列出可选项。静默退回单人会话会让用户以为
 *     自己在带队，而黑板上一个字都不会有（`run-driver.ts` 那条注释已经预言过）。
 *  3. **显式选"不带团队"要压过环境变量**。两者都落在同一个字段上，若"清空"被实现成
 *     "删掉记录"，下一次读又会退回环境变量——用户关掉的东西自己回来了。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { readSessionTeam, writeSessionTeam } from '@/session-team.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-session-team-'));
  dirs.push(made);
  return made;
}

async function withHost(
  env: Record<string, string>,
  run: (host: ToposHost) => Promise<void>,
): Promise<void> {
  const home = await tempHome();
  const host = new ToposHost({ home, homedir: home, env });
  try {
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    await host.createSession('s1', 'w1');
    await run(host);
  } finally {
    host.dispose();
  }
}

describe('会话级团队选择', () => {
  it('没选过时跟着 TOPOS_TEAM 走——既有部署升级之后团队不会凭空消失', async () => {
    await withHost({ TOPOS_TEAM: 'research-brief' }, async (host) => {
      const workspace = await host.workspaceOf('w1');

      expect(await readSessionTeam(workspace, 's1', host.env)).toBe('research-brief');
    });
  });

  it('环境变量也没有时就是不带团队', async () => {
    await withHost({}, async (host) => {
      const workspace = await host.workspaceOf('w1');

      expect(await readSessionTeam(workspace, 's1', host.env)).toBeUndefined();
    });
  });

  it('选过之后读到的是选的那个，压过环境变量', async () => {
    await withHost({ TOPOS_TEAM: 'research-brief' }, async (host) => {
      const workspace = await host.workspaceOf('w1');

      await writeSessionTeam(workspace, 's1', 'bug-hunt');

      expect(await readSessionTeam(workspace, 's1', host.env)).toBe('bug-hunt');
    });
  });

  it('显式选"不带团队"压过环境变量，而不是退回它', async () => {
    await withHost({ TOPOS_TEAM: 'research-brief' }, async (host) => {
      const workspace = await host.workspaceOf('w1');

      await writeSessionTeam(workspace, 's1', undefined);

      // 「没选过」与「选了不带」必须是两种状态：合成一种的话，用户关掉的团队会自己回来。
      expect(await readSessionTeam(workspace, 's1', host.env)).toBeUndefined();
    });
  });

  it('两条会话各带各的，互不影响', async () => {
    await withHost({}, async (host) => {
      await host.createSession('s2', 'w1');
      const workspace = await host.workspaceOf('w1');

      await writeSessionTeam(workspace, 's1', 'bug-hunt');

      expect([
        await readSessionTeam(workspace, 's1', host.env),
        await readSessionTeam(workspace, 's2', host.env),
      ]).toEqual(['bug-hunt', undefined]);
    });
  });
});
