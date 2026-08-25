/**
 * **那把锁真的被接到 `startDaemon()` 上了。**（`topos-automation` §1.2 的 Wire 阶段）
 *
 * 原语本身在 `single-instance.test.ts`、两个真进程在 `single-instance-race.test.ts`。
 * 本文件守的是三件只有在组装处才成立的事，而它们各自都出现过"有实现、有用例、
 * 零调用者"那种形态：
 *
 *  1. 同一个数据根起第二个后台服务时**当场失败**，不是静默退出、也不是悄悄接管；
 *  2. **取锁排在写端点记录之前**——输的那个不许在盘上留下任何痕迹。这一条是整块的
 *     要害：写记录本身是「后写胜」（`atomic-write.ts` 的 rename 无条件覆盖），
 *     顺序写反的话，输家在失败之前**已经把赢家的那份记录覆盖掉了**；
 *  3. 收场之后锁还得回去，下一个起得来。
 */
import { rm } from 'node:fs/promises';

import { afterEach, describe, expect, it } from 'vitest';

import { readDaemonEndpoint } from '@/daemon-endpoint.js';
import { startDaemon, type DaemonHandle } from '@/main.js';
import { singleInstancePort } from '@/single-instance.js';

import { tempHome } from './support.js';

const running: DaemonHandle[] = [];
const dirs: string[] = [];

afterEach(async () => {
  for (const one of running.splice(0)) {
    await one.stop();
  }
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

/** 一条收得到 stderr 的假流。**不许让用例去劫持进程真正的 stderr。** */
function sink() {
  const lines: string[] = [];
  return {
    lines,
    stream: {
      write: (chunk: string | Uint8Array) => {
        lines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
        return true;
      },
    },
  };
}

async function start(home: string, err = sink()): Promise<DaemonHandle> {
  const daemon = await startDaemon({
    target: { home, userId: 'local' },
    argv: [],
    stderr: err.stream,
  });
  running.push(daemon);
  return daemon;
}

async function newHome(): Promise<string> {
  const home = await tempHome();
  dirs.push(home);
  return home;
}

describe('同一个数据根起第二个后台服务', () => {
  it('当场失败，而不是悄悄接管——失败那句话里说得出已经在跑的那个进程号', async () => {
    const home = await newHome();
    await start(home);

    await expect(start(home)).rejects.toThrow(String(process.pid));
  });

  it('输的那个一个字节都没往端点记录里写——取锁排在写记录之前', async () => {
    const home = await newHome();
    const first = await start(home);
    const before = await readDaemonEndpoint(home);

    await expect(start(home)).rejects.toThrow();

    /*
     * 逐字节没变：端口、进程号、**以及那份还没兑的引导凭据**。
     *
     * 顺序写反（先 `arm()` 后取锁）时这条必红：输家会先铸一份新凭据、连同自己那个
     * 服务端口一起盖上去，然后才发现自己没拿到锁——而壳此后照着那份记录去连，
     * 连上的是一个已经死掉的端口，兑的是一份没有主人的凭据。
     */
    expect(await readDaemonEndpoint(home)).toEqual(before);
    expect(before.state).toBe('live');
    expect(first.listening.port).not.toBe(singleInstancePort(home));
  });

  it('失败留痕落进 stderr——它同时是排障日志唯一的入口', async () => {
    const home = await newHome();
    await start(home);
    const err = sink();

    await expect(start(home, err)).rejects.toThrow();

    expect(err.lines.some((line) => line.includes(String(process.pid)))).toBe(true);
  });
});

describe('收场之后', () => {
  it('锁还回去了，同一个数据根起得来下一个', async () => {
    const home = await newHome();
    const first = await start(home);

    await running.splice(running.indexOf(first), 1)[0]?.stop();
    const second = await start(home);

    expect(second.listening.port > 0).toBe(true);
  });
});
