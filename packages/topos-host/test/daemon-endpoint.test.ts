/**
 * **后台服务把「连哪儿、拿什么连」落到盘上**，以及这件事新开的那个攻击面。
 *
 * 壳 spawn sidecar 的年代，端口与令牌走的是 child 的 stdout（`main.ts` 的
 * `sidecarHello`）——那条通道的前提就是"壳 spawn 了它"。壳不再 spawn 之后
 * （`topos-automation` §2），端口与凭证**只能落盘**。
 *
 * 盘上那串**已经不是长期令牌了**，换成了一次性引导凭据（`bootstrap-credential.ts`）：
 * 兑一次换成会话凭证，兑掉即失效。兑换的那一整套语义钉在 `bootstrap-credential.test.ts`；
 * 本文件只管**这份记录本身**——写得进、读得出、以及三件安全性质：
 *
 *  1. **落点必须是 core 那份保护清单上逐字列出的一条**（跨包断言，见下面那一组）；
 *  2. **权限 0600**——同机别的用户不得读到它；
 *  3. **陈旧记录不许把凭据交出去**：写它的进程已经死了，端口就可能被别的进程占去，
 *     照着那份记录连过去等于把凭据递给一个陌生进程。
 */
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { runtimeCriticalPaths } from '@topos/core/deploy';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  DAEMON_ENDPOINT_FILENAME,
  assertProtectedLanding,
  daemonEndpointPath,
  readDaemonEndpoint,
  removeDaemonEndpoint,
  writeDaemonEndpoint,
  type DaemonEndpoint,
} from '@/daemon-endpoint.js';
import { mintToken } from '@/token.js';

import { tempHome } from './support.js';

let home: string;

/** 一份长得像真的记录：回环地址、合法端口、本进程的 pid、一份真铸出来的引导凭据。 */
function sample(overrides: Partial<DaemonEndpoint> = {}): DaemonEndpoint {
  return {
    address: '127.0.0.1',
    pid: process.pid,
    port: 51_515,
    bootstrap: mintToken(),
    ...overrides,
  };
}

/** 盘上这份记录的版本号。**认不出的版本一律 malformed**，包括老的 v1。 */
const ENDPOINT_VERSION = 2;

/** 一个**确定不存在**的 pid：读那一侧的"陈旧"判定靠它，不靠等某个进程去死。 */
const DEAD_PID = 0x7f_ff_ff_ff;

beforeEach(async () => {
  home = await tempHome();
});

/**
 * **这一组是本文件的判据所在，别的都是它的支撑。**
 *
 * 断的是**覆盖关系**——落点逐字落在 core 那份受保护清单上——而不是"这次读不到"。
 * 后者会因为错误的理由通过：今天 `<home>` 恰好也不在任何可写根里，于是"改不动"
 * 靠的是别处的结构性排除；下一次有人把落点挪进 `users/` 之类的目录，那种断言会
 * 无声地继续绿，而令牌的读保护（`CREDENTIAL_FILES` 走的是**整段相等**）当场就没了。
 *
 * 跨包断言是刻意的：`daemonEndpointPath` 在本包，清单在 `@topos/core`。两边各写一个
 * 字面量的话，挪一次目录不会有任何一处报错。
 */
describe('落点落在 core 那份受保护清单上', () => {
  it('端点文件逐字出现在 runtimeCriticalPaths 里——挡写那一侧的覆盖关系', () => {
    expect(runtimeCriticalPaths(home)).toContain(daemonEndpointPath(home));
  });

  it('落点是数据根下的单个文件，不是某个目录之下的一条——那种条目挡写清单表达不了', () => {
    // `runtimeCriticalReason` 的文件分支只在 `segments.length === 1` 时才查，
    // 因此落点一旦挪深一层，上面那条覆盖关系就不成立了。这一条把"为什么必须在根上"钉住。
    expect(path.relative(home, daemonEndpointPath(home))).toBe(DAEMON_ENDPOINT_FILENAME);
  });

  it('不在清单上的落点当场拒写——「有人挪个目录」不许是无声的', () => {
    expect(() =>
      assertProtectedLanding(home, path.join(home, 'users', 'u1', 'daemon.json')),
    ).toThrow(/保护/u);
  });

  it('拒写的理由要点出是哪个落点，否则读到它的人不知道该把文件挪回哪儿', () => {
    const bogus = path.join(home, 'runtime', 'daemon.json');

    expect(() => assertProtectedLanding(home, bogus)).toThrow(
      new RegExp(bogus.replace(/\\/gu, '\\\\'), 'u'),
    );
  });

  it('清单上的那一条放行——闸不是"什么都拒"', () => {
    expect(() => assertProtectedLanding(home, daemonEndpointPath(home))).not.toThrow();
  });
});

describe('写：原子替换 + 0600', () => {
  it('写完之后读得回同一份端口、地址与引导凭据', async () => {
    const endpoint = sample();

    await writeDaemonEndpoint(home, endpoint);
    const read = await readDaemonEndpoint(home);

    expect(read).toEqual({ state: 'live', file: daemonEndpointPath(home), endpoint });
  });

  /*
   * **凭据字段缺席是合法的一档，不是"记录坏了"。**
   *
   * 兑掉之后盘上就该没有它（`bootstrap-credential.ts` 兑现时重写整份记录）。这一档要
   * 与 `live` 分得开：客户端据此知道"这里没有可兑的东西"，而不是照着一份不存在的凭据
   * 去发一次注定失败的请求。
   */
  it('没有凭据字段的记录仍然是一份有效记录，只是没得兑', async () => {
    await writeDaemonEndpoint(home, sample({ bootstrap: undefined }));

    const read = await readDaemonEndpoint(home);

    expect([read.state, JSON.stringify(read).includes('bootstrap')]).toEqual(['consumed', false]);
  });

  /*
   * **0600 不是装饰**：同机别的用户读到这份文件就拿到了整个控制面。
   *
   * 断两件事而不是一件：`& 0o077 === 0` 是那条安全性质本身（组与其他人一位权限都没有），
   * `& 0o777 === 0o600` 钉住它没有被"顺手放宽到 0640"。只断前者的话 0400 也过，
   * 而那会让写入自己失败；只断后者的话，语义读不出来。
   */
  it('文件权限是 0600——组与其他人一位都没有', async () => {
    await writeDaemonEndpoint(home, sample());

    const mode = (await stat(daemonEndpointPath(home))).mode;

    expect([mode & 0o077, mode & 0o777]).toEqual([0, 0o600]);
  });

  it('第二次写覆盖第一次——换了一份凭据，盘上不许还留着上一份', async () => {
    const first = sample();
    const second = sample();
    await writeDaemonEndpoint(home, first);

    await writeDaemonEndpoint(home, second);

    const raw = await readFile(daemonEndpointPath(home), 'utf8');
    expect([raw.includes(`${second.bootstrap}`), raw.includes(`${first.bootstrap}`)]).toEqual([
      true,
      false,
    ]);
  });

  it('数据根还不存在时也写得进去——daemon 可能是这台机器上第一个动它的进程', async () => {
    const fresh = path.join(home, 'never-created');

    await writeDaemonEndpoint(fresh, sample());

    expect((await readDaemonEndpoint(fresh)).state).toBe('live');
  });
});

/**
 * **轮换语义：每次进程起来换一把新的，且不许中途换。**
 *
 * `mintToken()` 每次都新铸，本组钉的是"新铸"这件事本身成立——轮换的全部实现就是它，
 * 加上写那一侧的覆盖。把凭证持久化下来复用的那种设计会得到一把**永不过期的盘上凭证**，
 * 泄漏一次就永久有效，而本仓没有任何吊销通道。
 */
describe('轮换：一把令牌的寿命就是一个进程', () => {
  it('两次铸出来的令牌不相等——重启即换', () => {
    expect(mintToken()).not.toBe(mintToken());
  });
});

describe('读：陈旧记录不许把凭据交出去', () => {
  /*
   * **这一条是本组的要害。**
   *
   * 写它的进程死了之后，那个端口会被内核收回，随后可能被这台机器上**任何**一个
   * 进程占去。照着陈旧记录连过去，第一件事就是把手里那份凭据发给对方——于是它落到
   * 一个陌生进程手里，而那个进程拿它去兑，兑到的是**真正那个后台服务**的会话凭证。
   * 因此"陈旧"这一档返回的结构里**根本没有凭据这个字段**，不是"有但请调用方别用"。
   */
  it('写它的进程已经不在了：判为陈旧，且结果里一个字节的凭据都没有', async () => {
    const endpoint = sample({ pid: DEAD_PID });
    await writeDaemonEndpoint(home, endpoint);

    const read = await readDaemonEndpoint(home);

    expect(read.state).toBe('stale');
    expect(JSON.stringify(read)).not.toContain(endpoint.bootstrap);
  });

  it('陈旧那一档仍然说得出端口与 pid——排障要的是这两个数', async () => {
    await writeDaemonEndpoint(home, sample({ pid: DEAD_PID, port: 51_616 }));

    const read = await readDaemonEndpoint(home);

    expect(read).toMatchObject({ state: 'stale', pid: DEAD_PID, port: 51_616 });
  });

  it('存活判定可以注入——不然这条用例得靠去杀一个真进程', async () => {
    await writeDaemonEndpoint(home, sample({ pid: DEAD_PID }));

    const read = await readDaemonEndpoint(home, { alive: () => true });

    expect(read.state).toBe('live');
  });

  it('本进程的 pid 判为活着——存活判定不是永远说死', async () => {
    await writeDaemonEndpoint(home, sample({ pid: process.pid }));

    expect((await readDaemonEndpoint(home)).state).toBe('live');
  });
});

describe('读：文件不对劲时不许猜', () => {
  async function put(contents: string): Promise<void> {
    await mkdir(home, { recursive: true });
    await writeFile(daemonEndpointPath(home), contents, { mode: 0o600 });
  }

  it('文件不存在就是 missing——那是最常见的一档（daemon 没在跑）', async () => {
    expect(await readDaemonEndpoint(home)).toEqual({ state: 'missing' });
  });

  it('不是 JSON：判为 malformed，不抛', async () => {
    await put('{ 半截');

    expect((await readDaemonEndpoint(home)).state).toBe('malformed');
  });

  it('缺字段：判为 malformed', async () => {
    await put(JSON.stringify({ v: ENDPOINT_VERSION, address: '127.0.0.1', port: 1 }));

    expect((await readDaemonEndpoint(home)).state).toBe('malformed');
  });

  /*
   * **非回环地址一律拒。** 能改这份文件的人未必读得到里面的凭据（0600），但他能把
   * 地址改到别处、凭据换成自己的——壳照着连过去，此后用户以为在和自己的运行时说话，
   * 实际上对面是别人的进程。判定与 `listen.ts` 绑定时那条 `isLoopback` 同义。
   */
  it('地址不是回环：判为 malformed——照着它连过去就是连到别人的进程上', async () => {
    await put(JSON.stringify({ ...sample(), address: '10.0.0.7', v: ENDPOINT_VERSION }));

    expect((await readDaemonEndpoint(home)).state).toBe('malformed');
  });

  it('凭据形状不对：判为 malformed——盘上那串不是本运行时铸得出来的东西', async () => {
    await put(JSON.stringify({ ...sample(), bootstrap: 'let-me-in', v: ENDPOINT_VERSION }));

    expect((await readDaemonEndpoint(home)).state).toBe('malformed');
  });

  /*
   * **v1 一律不认，且理由与"版本号认不出来"不是同一条。**
   *
   * v1 里那个 `token` 字段装的是控制面的**长期令牌**。认下去等于继续接受一把躺在盘上、
   * 读到即全权的凭证——那正是这次要换掉的东西。旧记录读回 `malformed`，代价是一次重启；
   * 认下去的代价是这次改动等于没做。
   */
  it('上一版那份带长期令牌的记录不认——认它等于把换掉的东西又收回来', async () => {
    await put(
      JSON.stringify({ address: '127.0.0.1', pid: process.pid, port: 1, token: mintToken(), v: 1 }),
    );

    expect((await readDaemonEndpoint(home)).state).toBe('malformed');
  });

  it('端口不是合法端口号：判为 malformed', async () => {
    await put(JSON.stringify({ ...sample(), port: 0, v: ENDPOINT_VERSION }));

    expect((await readDaemonEndpoint(home)).state).toBe('malformed');
  });

  it('版本号不认识：判为 malformed，不去猜里面的字段', async () => {
    await put(JSON.stringify({ ...sample(), v: 99 }));

    expect((await readDaemonEndpoint(home)).state).toBe('malformed');
  });

  it('读不动（权限被改成 0000）也是 malformed，不是崩', async () => {
    await writeDaemonEndpoint(home, sample());
    await chmod(daemonEndpointPath(home), 0o000);

    const read = await readDaemonEndpoint(home);

    await chmod(daemonEndpointPath(home), 0o600);
    expect(read.state).toBe('malformed');
  });
});

describe('删：收场时把它带走，且幂等', () => {
  it('删掉之后读回 missing', async () => {
    await writeDaemonEndpoint(home, sample());

    await removeDaemonEndpoint(home);

    expect(await readDaemonEndpoint(home)).toEqual({ state: 'missing' });
  });

  /*
   * 收场有三条路会触发（壳没了、信号、关停行），且 `SIGKILL` 那条一步都走不到。
   * 删除因此必须**幂等**——第二次删不许抛，否则收场路径上多一个无人处理的 rejection，
   * 而 Node 22 对此的反应是打堆栈加非零退出，日志看起来像一次崩溃。
   */
  it('文件本来就不在时删第二次不抛', async () => {
    await expect(removeDaemonEndpoint(home)).resolves.toBeUndefined();
    await expect(removeDaemonEndpoint(home)).resolves.toBeUndefined();
  });
});
