/**
 * 后台服务落在盘上那两份记录的**客户端读法**。
 *
 * 这一档守的不是"读得出来"，而是**它刻意比宿主那份窄**：它只回答"进程号是多少、
 * 端口是多少、最近一次心跳是什么时候"，一个判定都不下。判定的主人是
 * `@topos/host`（`daemon-endpoint.ts` 的五档、`health/verdict.ts` 的三档），
 * 理由写在被测文件的文件头上。
 *
 * 因此这里的每一条都在钉那条界线：**读得到就是读得到，读不到就是没有**，
 * 不许出现第三套"这份记录还作不作数"的说法。
 */
import { mkdtemp, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  daemonRecordPathsOf,
  processAlive,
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
   * 心跳记录的格式归 `@topos/host` 的 `health/record.ts`，而写方每一拍都整份原子
   * 替换一次——于是"最近一次心跳"这个事实在文件的 mtime 上，一个字段名都不必知道。
   * 抄一份字段名过来，等于让本包跟着那份格式一起漂移，而漂移的那天没有一处会报错。
   */
  it('心跳文件在，就取它的修改时间', async () => {
    const home = await tempHome();
    const paths = daemonRecordPathsOf(home);
    await writeFile(paths.heartbeatFile, '{}');
    const when = new Date('2026-08-23T05:00:00.000Z');
    await utimes(paths.heartbeatFile, when, when);

    expect(await readLastHeartbeatAt(paths)).toBe(when.getTime());
  });

  it('心跳文件不在就是"暂无"——正常收场会把它删掉', async () => {
    const home = await tempHome();

    expect(await readLastHeartbeatAt(daemonRecordPathsOf(home))).toBeNull();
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
