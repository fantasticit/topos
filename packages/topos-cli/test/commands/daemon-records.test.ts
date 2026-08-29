/**
 * 后台服务落在盘上那两份记录的**客户端读法**。
 *
 * 两份记录的处境**不一样，这里也就分两组守**：
 *
 *  - **连接记录（`daemon.json`）刻意比宿主那份窄**：只回答"进程号是多少、端口是多少"，
 *    一个判定都不下。严的那一份（`@topos/host` 的 `daemon-endpoint.ts` 五档）之所以严，
 *    是因为它的下一步是把引导凭据发出去，而本包一个凭据都不读。于是这几条钉的是那条
 *    界线：**读得到就是读得到，读不到就是没有**，不许出现第三套"这份记录还作不作数"。
 *  - **心跳记录走的是共用判定**：格式与三档判定住在 `@topos/core/health`，命令行在
 *    `readDaemonHealth` 里装一次探针（`topos-plugin-automation` design §4）。那几条
 *    守的因此不是判得对不对（core 的用例守那件事），而是**这一路真的接上了它**。
 */
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { serializeHeartbeat, type HealthVerdict, type HeartbeatRecord } from '@topos/core/health';

import {
  daemonRecordPathsOf,
  processAlive,
  readDaemonHealth,
  readDaemonProcess,
  readLastHeartbeatAt,
} from '@/commands/daemon-records';

const temporary: string[] = [];

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

async function tempHome(): Promise<string> {
  const made = await mkdtemp(path.join(os.tmpdir(), 'topos-daemon-records-'));
  temporary.push(made);
  return made;
}

describe('后台服务留下的连接记录', () => {
  it('落点与宿主写的那两个文件名逐字相同', async () => {
    const home = await tempHome();
    const paths = daemonRecordPathsOf(home);

    expect([path.basename(paths.endpointFile), path.basename(paths.heartbeatFile)]).toEqual([
      'daemon.json',
      'daemon-health.json',
    ]);
    // 两份都在数据根的**根上**，不在子目录里——宿主写的就是这一层。
    expect([path.dirname(paths.endpointFile), path.dirname(paths.heartbeatFile)]).toEqual([
      home,
      home,
    ]);
  });

  it('取得到进程号与端口', async () => {
    const home = await tempHome();
    await writeFile(
      daemonRecordPathsOf(home).endpointFile,
      JSON.stringify({ v: 2, address: '127.0.0.1', pid: 4242, port: 51_234 }),
    );

    expect(await readDaemonProcess(daemonRecordPathsOf(home))).toEqual({
      pid: 4242,
      port: 51_234,
    });
  });

  it('没有记录、读不动、或者那两个字段不成形，一律是"没有"', async () => {
    const home = await tempHome();
    const paths = daemonRecordPathsOf(home);

    expect(await readDaemonProcess(paths)).toBeNull();

    for (const bad of [
      '{',
      '',
      '[]',
      JSON.stringify({ v: 2, pid: 0, port: 51_234 }),
      JSON.stringify({ v: 2, pid: 1, port: 0 }),
      JSON.stringify({ v: 2, pid: 1.5, port: 51_234 }),
      JSON.stringify({ v: 2, pid: 1, port: 70_000 }),
      JSON.stringify({ v: 2, port: 51_234 }),
    ]) {
      await writeFile(paths.endpointFile, bad);

      expect(await readDaemonProcess(paths), bad).toBeNull();
    }
  });

  /**
   * **凭据一个字节都不读回来。**
   *
   * 这条不是洁癖：命令行拿到那串东西唯一能做的事就是把它发出去，而它一旦被发出去，
   * 桌面端随后那次兑换就会被判成「已被取走」——一次自造的假警报，且它与真的被抢先
   * 兑走长得一模一样。不读，这条路在结构上就不存在。
   */
  it('引导凭据不进读回来的结构', async () => {
    const home = await tempHome();
    const credential = '0123456789abcdef'.repeat(4);
    await writeFile(
      daemonRecordPathsOf(home).endpointFile,
      JSON.stringify({ v: 2, address: '127.0.0.1', pid: 7, port: 51_234, bootstrap: credential }),
    );

    const read = await readDaemonProcess(daemonRecordPathsOf(home));

    expect(JSON.stringify(read)).not.toContain(credential);
    expect(read).toEqual({ pid: 7, port: 51_234 });
  });
});

describe('最近一次心跳', () => {
  /**
   * **判据取心跳文件的修改时间，不解析它的字段。**
   *
   * 心跳记录的格式归 `@topos/core/health` 的 `record.ts`，而写方每一拍都整份原子
   * 替换一次——于是"最近一次心跳"这个事实在文件的 mtime 上，一个字段名都不必知道。
   * 这一行因此在格式下沉前后一个字都没改。
   */
  it('心跳文件在，就取它的修改时间', async () => {
    const home = await tempHome();
    const paths = daemonRecordPathsOf(home);
    await writeFile(paths.heartbeatFile, '{}');
    const when = new Date('2026-08-23T05:00:00.000Z');
    await utimes(paths.heartbeatFile, when, when);

    expect(await readLastHeartbeatAt(paths)).toBe(when.getTime());
  });

  // 正常收场不再删这份文件（它留下一条终局记录），所以"不在"只剩第一次运行与数据根被清过。
  it('心跳文件不在就是"暂无"，不冒充一个时刻', async () => {
    const home = await tempHome();

    expect(await readLastHeartbeatAt(daemonRecordPathsOf(home))).toBeNull();
  });
});

/**
 * **命令行这一侧的健康探针。**
 *
 * 判据全在 `@topos/core/health`，与桌面宿主用的是同一份；这里装的只是本进程自己的
 * 两样输入——墙钟与 pid 探测。因此这一组守的不是那三档判得对不对（那由 core 的用例
 * 守），而是**这一路真的接上了那份判定**：同一份记录在两个宿主里得出同一个结论，
 * 而不是命令行另有一套说法。
 */
describe('后台服务此刻的处境', () => {
  const NOW = 1_700_000_000_000;
  const TICK_MS = 30_000;
  const PID = 4242;

  const heartbeat = (overrides: Partial<HeartbeatRecord> = {}): string =>
    serializeHeartbeat({
      version: 1,
      pid: PID,
      startedEpochMs: NOW - TICK_MS,
      beatEpochMs: NOW,
      lastScheduledEpochMs: NOW,
      supervision: 'platform',
      beatIntervalMs: 5_000,
      scheduleIntervalMs: TICK_MS,
      lifecycle: 'running',
      ...overrides,
    });

  const readFor = async (text: string | null): Promise<HealthVerdict> => {
    const home = await tempHome();
    const paths = daemonRecordPathsOf(home);
    if (text !== null) {
      await writeFile(paths.heartbeatFile, text);
    }
    return readDaemonHealth(paths, { nowEpochMs: NOW, alive: (pid) => pid === PID });
  };

  it('后台服务真跑着时答「在跑」——而不是「本进程没有这东西」', async () => {
    const verdict = await readFor(heartbeat());

    expect([verdict.state, verdict.reason, verdict.pid]).toStrictEqual(['running', 'healthy', PID]);
  });

  it('正常收场留下的终局记录判成「没在跑」，不是「异常退出」', async () => {
    const verdict = await readFor(heartbeat({ lifecycle: 'closed' }));

    expect([verdict.state, verdict.reason]).toStrictEqual(['stopped', 'absent']);
  });

  it('心跳照拍、调度不推进 = 在跑但不健康，两档不许并成一档', async () => {
    const verdict = await readFor(
      heartbeat({ lastScheduledEpochMs: NOW - TICK_MS * 10, startedEpochMs: NOW - TICK_MS * 10 }),
    );

    expect([verdict.state, verdict.reason]).toStrictEqual(['unhealthy', 'schedule-stale']);
  });

  /**
   * **读不懂不许冒充「没在跑」。** 前者的意思是不知道，后者是一句关于这台机器的断言；
   * 把前者说成后者，用户会去启动一个可能正跑着的东西。
   */
  it('读不回来的记录落在「不健康」，文件不在才是「没在跑」', async () => {
    const [garbled, missing] = await Promise.all([readFor('这不是 JSON'), readFor(null)]);

    expect([garbled.state, garbled.reason]).toStrictEqual(['unhealthy', 'unreadable']);
    expect([missing.state, missing.reason]).toStrictEqual(['stopped', 'absent']);
  });
});

describe('进程存活探测', () => {
  it('本进程一定在，一个不可能存在的号一定不在', () => {
    expect(processAlive(process.pid)).toBe(true);
    // 2^22 之上的 pid 在本仓支持的三个平台上都分配不出来。
    expect(processAlive(0x40_00_00)).toBe(false);
  });

  /** `EPERM` 说明那个号已经归了别人的进程——**我们那个后台服务早就没了**。 */
  it('探不动的（不是自己的进程）判为不在', () => {
    const denied = (): never => {
      const error: NodeJS.ErrnoException = new Error('operation not permitted');
      error.code = 'EPERM';
      throw error;
    };

    expect(processAlive(1, denied)).toBe(false);
  });
});
