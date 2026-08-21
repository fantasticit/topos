/**
 * **每条中止路径给的原因必须不同。**
 *
 * 界面靠 `interruptedBy` 判一次中止该不该说出口：用户自己按的停止保持静默
 * （他知道自己停了什么），其余都要说。三条路径共用同一句话的话，归档与宿主收场
 * 就会被当成"用户按的停止"一起静默掉——而那正是用户实测报的「上一轮对话莫名结束」。
 *
 * 判据落在**每条路径实际传下去的那个字符串**上，不是"代码里有这个常量"：
 * 后者在两条路径都用同一个常量时照样绿，而那恰恰是要防的退化。
 */
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { ToposHost } from '@/host.js';
import { USER_STOP_REASON } from '@/session-table.js';

const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function withHost(run: (host: ToposHost) => Promise<void>): Promise<void> {
  const home = await mkdtemp(path.join(os.tmpdir(), 'topos-interrupt-'));
  dirs.push(home);
  const host = new ToposHost({ home, homedir: home, env: {} });
  try {
    await host.createWorkspace('w1', 'w1');
    host.selectWorkspace('w1');
    await run(host);
  } finally {
    host.dispose();
  }
}

/** 起一条会话并把它的中止原因记下来。 */
async function reasonFrom(
  host: ToposHost,
  sessionId: string,
  act: (host: ToposHost, sessionId: string) => void | Promise<void>,
): Promise<string | undefined> {
  await host.createSession(sessionId, 'w1');
  /*
   * **只记第一次**。`archiveSession` 会先 `interrupt` 再 `remove`，两次都掐，
   * 而 `AbortController.abort()` 对已经中止的控制器是空操作——**第一次给的原因才是
   * 真正生效的那个**。记最后一次的话，改坏第一次那处也测不出区别（实测：变异活了）。
   */
  let captured: string | undefined;
  host.sessions.bindAbort(sessionId, (reason) => {
    captured ??= reason;
  });
  await act(host, sessionId);
  return captured;
}

describe('三条中止路径各说各的', () => {
  it('用户按停给的是那句静默用的话，归档给的不是', async () => {
    await withHost(async (host) => {
      const stopped = await reasonFrom(host, 's1', (one, id) => {
        one.interruptSession(id);
      });
      const archived = await reasonFrom(host, 's2', async (one, id) => {
        await one.archiveSession(id);
      });

      expect(stopped).toBe(USER_STOP_REASON);
      // 共用同一句话的话，归档会被界面当成"用户按的停止"一起静默掉。
      expect(archived).not.toBe(USER_STOP_REASON);
      expect(archived).toBeTypeOf('string');
    });
  });

  it('归档那句话说得出是归档——不然用户仍然不知道发生了什么', async () => {
    await withHost(async (host) => {
      const archived = await reasonFrom(host, 's1', async (one, id) => {
        await one.archiveSession(id);
      });

      expect(archived).toContain('归档');
    });
  });
});
