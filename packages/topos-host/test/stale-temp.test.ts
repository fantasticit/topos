/**
 * **上一次没写完的原子写，中间文件不许留在数据根上。**
 *
 * ## 现场
 *
 * 用户机器上 `~/.topos/` 里散着十四个 `daemon.json.<uuid>.tmp`：十二个 0 字节，
 * 两个内容完整、**里面躺着一份完整的一次性引导凭据**。
 *
 * ## 根因
 *
 * `writeFileAtomic`（core，全仓唯一那一份）是「建 `<目标>.<uuid>.tmp` → 写 → fsync →
 * rename」。它自己那道 `catch` 里有 `unlink`，但那道 `catch` 只在**写失败**时跑得到；
 * 进程在这四步之间被杀（`SIGKILL`、崩溃、掉电）一行都跑不到。两种残留形状对应两个
 * 死亡窗口：死在建文件与写入之间 → 0 字节，死在 fsync 与 rename 之间 → 内容完整。
 *
 * 写它的那个进程已经不在了，**只有下一次启动扫得掉**。
 *
 * ## 这份用例守的是什么
 *
 * 不是"目录干净"这种洁癖判据，是**那份带着凭据的字节没有留在盘上**：core 的两份
 * 保护清单（`CREDENTIAL_FILES` / `CRITICAL_FILES`）判的是路径段逐字相等，
 * `daemon.json` 在册而 `daemon.json.<uuid>.tmp` 不在——残留因此是 `Read` / `Grep`
 * 读得到的，而读正主是被拒的。
 */
import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { DAEMON_ENDPOINT_FILENAME } from '@/daemon-endpoint.js';
import { startDaemon, type DaemonHandle } from '@/main.js';
import { sweepStaleTemporaries } from '@/stale-temp.js';

import { tempHome } from './support.js';

const dirs: string[] = [];
const running: DaemonHandle[] = [];

afterEach(async () => {
  for (const one of running.splice(0)) {
    await one.stop();
  }
  await Promise.all(dirs.splice(0).map((one) => rm(one, { recursive: true, force: true })));
});

/** 逐字照抄一个残留：形状取自用户机器上那十四个之一。 */
function temporaryOf(target: string): string {
  return `${target}.0f9b7994-e65a-4f38-8962-7a207419e8a3.tmp`;
}

/** 那份带着引导凭据的残留（134 字节那一种）。 */
const LEAKED_CREDENTIAL = 'a'.repeat(64);

async function seedResidue(home: string): Promise<void> {
  await writeFile(
    path.join(home, temporaryOf(DAEMON_ENDPOINT_FILENAME)),
    `${JSON.stringify({
      v: 2,
      address: '127.0.0.1',
      pid: 41_638,
      port: 57_463,
      bootstrap: LEAKED_CREDENTIAL,
    })}\n`,
  );
  // 0 字节那一种（死在建文件与写入之间），十四个里占了十二个。
  await writeFile(
    path.join(home, `${DAEMON_ENDPOINT_FILENAME}.07cf853f-cb54-4b57-875b-b54d6a004706.tmp`),
    '',
  );
}

describe('扫掉原子写留下的中间文件', () => {
  it('带着引导凭据的那一份不再留在盘上', async () => {
    const home = await tempHome();
    dirs.push(home);
    await seedResidue(home);

    await sweepStaleTemporaries(home);

    const left = await readdir(home);
    expect(left.filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('0 字节那一种也扫，两种形状都是同一次未完成的写留下的', async () => {
    const home = await tempHome();
    dirs.push(home);
    await seedResidue(home);

    const removed = await sweepStaleTemporaries(home);

    expect(removed).toHaveLength(2);
  });

  /**
   * **正主一个字节都不许碰。** 判据要是写成"删掉所有 `.tmp` 结尾的"，这一条不会红；
   * 写成"删掉 `daemon.json` 开头的"，这一条会当场红。
   */
  it('端点记录本身与用户自己放的东西都留着', async () => {
    const home = await tempHome();
    dirs.push(home);
    await writeFile(path.join(home, DAEMON_ENDPOINT_FILENAME), '{}\n');
    // 用户自己放的、名字里没有 uuid 的东西：删它比留几个中间文件危险得多。
    await writeFile(path.join(home, 'notes.tmp'), '我的草稿');
    await seedResidue(home);

    await sweepStaleTemporaries(home);

    const left = await readdir(home);
    expect(left).toContain(DAEMON_ENDPOINT_FILENAME);
    expect(left).toContain('notes.tmp');
  });

  /**
   * **只扫这一层。** 递归下去会把一次启动变成一次全盘扫描，而 `blobs/` 底下那些
   * 半截 `.tmp` 本来就有自己的处置（`blob-store.ts` 按"文件名不是合法定位符就跳过"），
   * 且里面没有凭据。
   */
  it('不往子目录里递归', async () => {
    const home = await tempHome();
    dirs.push(home);
    const nested = path.join(home, 'blobs');
    await mkdir(nested, { recursive: true });
    await writeFile(path.join(nested, temporaryOf('abcd')), '');

    await sweepStaleTemporaries(home);

    expect(await readdir(nested)).toHaveLength(1);
  });

  /** **一次清理不该让后台服务起不来**：目录不存在就当没什么可扫的。 */
  it('数据根不存在时安安静静地返回空表', async () => {
    await expect(
      sweepStaleTemporaries(path.join(await tempHome(), '没有这个目录')),
    ).resolves.toEqual([]);
  });
});

/**
 * **接线**：上面几条只证明 `sweepStaleTemporaries` 自己是对的。它得真的被启动那条路
 * 调到，否则就是一个"有实现、有用例、零调用者"的函数——本仓库出过这种事。
 */
describe('后台服务起来的时候', () => {
  /** 起一个真的后台服务，收着它写到 stderr 上的东西。 */
  async function startWith(home: string): Promise<readonly string[]> {
    const lines: string[] = [];
    const daemon = await startDaemon({
      target: { home, userId: 'local' },
      argv: [],
      stderr: {
        write: (chunk: string | Uint8Array) => {
          lines.push(typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8'));
          return true;
        },
      },
    });
    running.push(daemon);
    return lines;
  }

  it('顺手把残留扫掉——这才是用户开机时真正走的那条路', async () => {
    const home = await tempHome();
    dirs.push(home);
    await seedResidue(home);

    await startWith(home);

    const left = await readdir(home);
    expect(left.filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  /**
   * **扫到了才留痕，没扫到一个字都不写。**
   *
   * 两边一起断，才挡得住"每次启动都写一行"和"永远不写"这两种改法：前者会让这行
   * 噪音出现在每一次正常启动上，而它存在的全部意义是"上一次不是正常退出"。
   *
   * 断的是**多写了一条**，不是那一条写了什么：干净启动本来就有一条就绪行，
   * 两次相减剩下的正好是这一行。
   */
  it('扫到了才在 stderr 上留一行', async () => {
    const dirty = await tempHome();
    const clean = await tempHome();
    dirs.push(dirty, clean);
    await seedResidue(dirty);

    const noisy = await startWith(dirty);
    const quiet = await startWith(clean);

    expect(noisy).toHaveLength(quiet.length + 1);
  });
});
