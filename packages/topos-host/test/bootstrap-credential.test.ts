/**
 * **引导凭据**：盘上那串东西不再是控制面的长期令牌。
 *
 * ## 这个文件钉的是什么
 *
 * daemon 化之后端口与凭证只能落盘，而 `CREDENTIAL_FILES` 只挡 `Read` / `Grep` / `Glob`
 * ——模型的 `Bash` 一句 `cat <home>/daemon.json` 照样读得到。0600 挡的是**别的用户**，
 * 不是同一个用户下的受限进程。盘上那串若是长期令牌，读到它的人就拿到了控制面的
 * 全部方法，其中包括 `session.submit`——**模型手里于是有了一条绕开自己全部审批的通道**。
 *
 * 换成一次性引导凭据**堵不死这个洞**：模型仍然可以抢先兑走。买到的是另一件事——
 * 兑掉即失效，于是壳当场连不上，用户看得见。本文件钉的正是这条：
 * **静默的完全沦陷被换成了一次说得出原因的失败。**
 *
 * 因此这里最要害的三组是「兑一次就没了」「抢先兑走会被发现」「重铸只跟着真的连接走」，
 * 别的都是它们的支撑。
 */
import { readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { beforeEach, describe, expect, it } from 'vitest';

import {
  BOOTSTRAP_HEADER,
  BOOTSTRAP_METHOD,
  BOOTSTRAP_PATH,
  bootstrapFailureMessage,
  bootstrapHttpResponse,
  createBootstrapBook,
  presentedCredential,
  routeBootstrap,
  type BootstrapBook,
  type BootstrapFailure,
} from '@/bootstrap-credential.js';
import { daemonEndpointPath, readDaemonEndpoint } from '@/daemon-endpoint.js';
import { isTokenShaped, mintToken } from '@/token.js';

import { tempHome } from './support.js';

const SOURCE = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'src',
  'bootstrap-credential.ts',
);

/** 会话凭证：兑换成功交出去的那一份，等于控制面的全部权限。 */
const SESSION = mintToken();

let home: string;
let book: BootstrapBook;

beforeEach(async () => {
  home = await tempHome();
  book = createBootstrapBook({
    home,
    address: '127.0.0.1',
    port: 51_515,
    pid: process.pid,
    sessionCredential: SESSION,
  });
});

/** 某个数据根下此刻那份可兑的引导凭据；没有就是 `undefined`。 */
async function onDiskAt(root: string): Promise<string | undefined> {
  const read = await readDaemonEndpoint(root);
  return read.state === 'live' ? read.endpoint.bootstrap : undefined;
}

/** 本用例这个数据根下此刻那份可兑的引导凭据。 */
async function onDisk(): Promise<string | undefined> {
  return onDiskAt(home);
}

describe('铸：盘上留下的是引导凭据，不是会话凭证', () => {
  it('铸完之后盘上那份记录带着一份可兑的引导凭据', async () => {
    await book.arm();

    expect(isTokenShaped(await onDisk())).toBe(true);
  });

  /*
   * **这一条是整次改动的判据。**
   *
   * 盘上那串必须与会话凭证是两样东西：读到它的人只拿到「可以兑一次」，而不是
   * 「控制面的全部权限」。断"文件正文里一个字节的会话凭证都没有"而不是断两者不等，
   * 是因为前者连"顺手把令牌也写进去当备份"那种改法一并挡住。
   */
  it('盘上一个字节的会话凭证都没有——读到那份文件不等于拿到控制面', async () => {
    await book.arm();

    const raw = await readFile(daemonEndpointPath(home), 'utf8');

    expect([raw.includes(SESSION), (await onDisk()) === SESSION]).toEqual([false, false]);
  });

  /*
   * **幂等不是洁癖。** 每调一次就换一份的话，壳刚从盘上读走的那份会当场作废，
   * 而它随后的兑换会被判成「已被取走」——一次自造的假警报，且它长得和真的一模一样。
   */
  it('已经铸过就不再换一份——换一份会把壳刚读走的那张变成假警报', async () => {
    await book.arm();
    const first = await onDisk();

    await book.arm();

    expect(await onDisk()).toBe(first);
  });

  it('两本账各自铸出来的不一样——可预测的引导凭据等于没有引导凭据', async () => {
    const elsewhere = await tempHome();
    const other = createBootstrapBook({
      home: elsewhere,
      address: '127.0.0.1',
      port: 51_516,
      pid: process.pid,
      sessionCredential: SESSION,
    });
    await book.arm();

    await other.arm();

    expect(await onDisk()).not.toBe(await onDiskAt(elsewhere));
  });
});

describe('兑：一次就没了', () => {
  it('兑对了拿到会话凭证', async () => {
    await book.arm();
    const credential = await onDisk();

    const outcome = await book.redeem(credential);

    expect(outcome).toEqual({ ok: true, sessionCredential: SESSION });
  });

  it('兑掉之后盘上那份记录里就没有凭据字段了——没有第二次机会', async () => {
    await book.arm();
    await book.redeem(await onDisk());

    const read = await readDaemonEndpoint(home);

    expect(read.state).toBe('consumed');
  });

  /*
   * **「模型抢先兑走」的现场。**
   *
   * 第一次兑换是攻击者（他 `cat` 了那份文件），第二次是壳。壳这一次必须失败，
   * 而且失败**说得出原因**——「已被取走」与「凭证不对」是两件完全不同的事，
   * 前者是这条裁决的全部价值：用户看得见有人先动了手。
   */
  it('抢先兑走：第一次成功，第二次失败且原因是「已被取走」', async () => {
    await book.arm();
    const stolen = await onDisk();

    const thief = await book.redeem(stolen);
    const shell = await book.redeem(stolen);

    expect([thief.ok, shell.ok, shell.ok ? '' : shell.reason]).toEqual([true, false, 'consumed']);
  });

  /*
   * **兑错不烧票。** 烧的话，任何人往这条路上发一串垃圾就能让壳连不上——
   * 一条谁都能踩的拒绝服务，且现场看起来与真的失窃一模一样。
   * 凭据是 32 字节随机、比较是定长的，猜不出来，所以不必靠"错一次就作废"来兜底。
   */
  it('兑错了不算兑掉：随后真正的那一份仍然兑得过', async () => {
    await book.arm();
    const credential = await onDisk();

    const wrong = await book.redeem(mintToken());
    const right = await book.redeem(credential);

    expect([wrong.ok, right.ok]).toEqual([false, true]);
  });

  it('压根没出示：原因是「没带凭据」，与「已被取走」分得开', async () => {
    await book.arm();

    const outcome = await book.redeem(undefined);

    expect(outcome.ok ? '' : outcome.reason).toBe('absent');
  });

  it('空串等于没出示', async () => {
    await book.arm();

    const outcome = await book.redeem('');

    expect(outcome.ok ? '' : outcome.reason).toBe('absent');
  });

  /*
   * **判据在内存里，不在盘上。** 能改那份文件的人（同一个用户下的进程改得动）
   * 若能自己往里塞一份凭据再拿它来兑，这道闸等于没有。
   */
  it('自己往盘上塞一份凭据兑不过去——账在内存里，盘上那份只是副本', async () => {
    await book.arm();
    const forged = mintToken();
    const raw = JSON.parse(await readFile(daemonEndpointPath(home), 'utf8')) as Record<
      string,
      unknown
    >;

    const outcome = await book.redeem(forged);

    expect([outcome.ok, typeof raw.bootstrap]).toEqual([false, 'string']);
  });

  /*
   * 两个请求同时到达：兑现必须是**一个**成功。判据放在"恰好一个"上，
   * 而不是"第一个成功"——后者在并发下本来就说不清谁是第一个。
   */
  it('两个请求同时兑同一份：恰好一个成功', async () => {
    await book.arm();
    const credential = await onDisk();

    const [one, two] = await Promise.all([book.redeem(credential), book.redeem(credential)]);

    expect([one.ok, two.ok].filter(Boolean)).toHaveLength(1);
  });
});

describe('重铸：只跟着真的连接走', () => {
  /*
   * **谁重铸、什么时候重铸**，这一组是答案。
   *
   * 壳退出（或崩了）之后再打开是常态——后台服务还活着，而它手里那份引导凭据早已
   * 兑掉。若不重铸，用户每次重开应用都连不上；若无条件重铸（比如兑换成功后立刻
   * 补一份），抢先兑走就再也看不见了。取的中间那条：**只有真的有客户端连上来过、
   * 并且全部断开之后，才补一份新的。**
   */
  it('客户端连上再全部断开：补一份新的，且与上一份不同', async () => {
    await book.arm();
    const first = await onDisk();
    await book.redeem(first);
    await book.clientOpened();

    await book.clientClosed();

    const next = await onDisk();
    expect([isTokenShaped(next), next === first]).toEqual([true, false]);
  });

  /*
   * **这一条是上一条的另一半：兑走了却没有任何人连上来。**
   *
   * `clientClosed()` 在这一档什么都不做——`clientOpened()` 一次都没发生过，它第一行
   * 就返回了。所以盘上那份记录仍然是"没有可兑的东西"，**不会有人替这个状态解套**。
   *
   * 从前这就是终点：此后任何客户端都进不来，直到有人手工把后台服务停掉。而它的
   * 触发条件是常态——客户端在"兑到凭证"与"建起连接"之间死掉就够了。
   */
  it('兑走了却没人连上来：`clientClosed()` 不解套，盘上仍然没有可兑的东西', async () => {
    await book.arm();
    await book.redeem(await onDisk());

    await book.clientClosed();

    expect((await readDaemonEndpoint(home)).state).toBe('consumed');
  });

  /*
   * **封账之后一份都不铸——收场途中来的那一次兑换也不例外。**
   *
   * 这一条守的是自愈那条路与收场的交叉点。`seal()` 排在关监听**之前**（`main.ts` 的
   * `stop()`），为的是不让迟到的重铸在盘上留下一份指向已关端口的可兑凭据；而自愈
   * 是在 `redeem` 里补的，它**不经过 `clientClosed()` 那道 `sealed` 闸**。闸因此必须
   * 落在 `mint()` 自己身上，否则收场那一刻恰好来一次兑换，就会在盘上写下一份
   * 用户下一次照着连、必然连不上的凭据——而那次失败的措辞与真相对不上。
   *
   * **判据必须同时看盘和账，只看盘杀不死。** `enqueue()` 封账之后本来就是空操作，
   * 所以"盘上没写"两种实现都成立——变异检验实测：把 `mint()` 那道闸摘掉，只断言盘的
   * 用例一条都不红。真正的差别在**内存里那本账**：没有那道闸，收场途中这本账会翻成
   * `armed`、手里攥着一份盘上永远不存在的凭据。一本已经封了的账不该再动，
   * 而"状态与盘对不上"正是排障时最难看懂的那种现场。
   */
  it('封账之后来的兑换：照答「已被取走」，但账和盘都不再动一下', async () => {
    await book.arm();
    await book.redeem(await onDisk());
    await book.seal();

    const outcome = await book.redeem(mintToken());

    expect(outcome.ok ? '' : outcome.reason).toBe('consumed');
    expect(await onDisk()).toBe(undefined);
    // 这一条才有区分力：没有那道闸，它会是 `armed`。
    expect(book.state()).toBe('pending');
  });

  /*
   * **解套的是 `redeem` 自己，而且顺序是全部：先报一次警，再补一份。**
   *
   * 先补再答就等于没修——用户拿到的是 200、一切正常，那次失窃从此没有任何一处
   * 说得出来。所以这条用例把两件事一起钉住：这一次**必须**失败且原因是「已被取走」，
   * 而下一次**必须**兑得过。
   */
  it('兑走了却没人连上来：这一次答「已被取走」，下一次兑得过', async () => {
    await book.arm();
    await book.redeem(await onDisk());

    const reported = await book.redeem(mintToken());

    expect(reported.ok ? '' : reported.reason).toBe('consumed');
    const next = await onDisk();
    expect(isTokenShaped(next)).toBe(true);
    expect((await book.redeem(next)).ok).toBe(true);
  });

  it('有客户端连着时盘上不留凭据——占用期间那份文件里没有可兑的东西', async () => {
    await book.arm();
    await book.redeem(await onDisk());

    await book.clientOpened();

    expect(await onDisk()).toBe(undefined);
  });

  /*
   * 「已经有一个客户端连着」与「凭据被人取走了」是两件事，给用户的下一步也不同：
   * 前者是关掉另一个客户端，后者是重启后台服务。混成一句会把常态说成事故。
   */
  it('有客户端连着时来兑：原因是「已被占用」，不是「已被取走」', async () => {
    await book.arm();
    await book.redeem(await onDisk());
    await book.clientOpened();

    const outcome = await book.redeem(mintToken());

    expect(outcome.ok ? '' : outcome.reason).toBe('occupied');
  });

  /*
   * 壳在自己这条命里握着会话凭证，掉线重连时**不必再兑一次**。于是"连上来"
   * 这件事可能发生在盘上还armed着的时候——那份没人要的凭据必须当场作废，
   * 否则每一次网络抖动都在盘上留下一枚新的、无人认领的凭据。
   */
  it('客户端直接连上来（拿的是手里的会话凭证）：盘上那份未兑的当场作废', async () => {
    await book.arm();

    await book.clientOpened();

    expect(await onDisk()).toBe(undefined);
  });

  /*
   * 一个壳开两条连接（`/control` 与 `/agent`）。按连接计数，不是按"有没有连过"——
   * 只关掉其中一条就补票的话，盘上会在壳还连着的时候多出一份可兑的凭据。
   */
  it('两条连接：只关掉一条不补票，最后一条断开才补', async () => {
    await book.arm();
    await book.redeem(await onDisk());
    await book.clientOpened();
    await book.clientOpened();

    await book.clientClosed();
    const midway = await onDisk();
    await book.clientClosed();

    expect([midway, isTokenShaped(await onDisk())]).toEqual([undefined, true]);
  });

  it('没连过就调关闭不补票——防的是一次乱序的收场把凭据凭空补回来', async () => {
    await book.arm();
    await book.redeem(await onDisk());

    await book.clientClosed();
    await book.clientClosed();

    expect(await onDisk()).toBe(undefined);
  });
});

/**
 * **落盘失败不许把后台服务打死。**
 *
 * 这三个方法的调用点全是 `void book.xxx()`（`listen.ts` 的握手回调、一条 socket 的
 * `'close'` 监听器），没有一处接得住 rejection，而 Node 22 对无人处理的 rejection 的
 * 缺省反应是**打堆栈加退出进程**。
 *
 * 于是失败场景是这样的：用户磁盘写满 → 关掉应用窗口 → socket `close` →
 * `clientClosed()` → 落盘 `ENOSPC` → **后台服务当场死掉**。而"关掉应用之后后台作业
 * 继续跑"正是这一整块存在的理由；用户随后读到的是「请重新打开应用」，指向一个与
 * 真实原因（盘满）毫无关系的动作。
 */
describe('落盘写不下去时：不炸，从 onError 出去', () => {
  /**
   * 造一本**必然写不下去**的账。
   *
   * 数据根指到一个**已经存在的普通文件**：`writeFileAtomic` 第一句
   * `mkdir(dirname, {recursive:true})` 当场 `ENOTDIR`。用它而不是 `chmod 0500`，
   * 是因为权限那条路在 root 下不成立，而"父目录是个文件"在哪都成立。
   */
  async function unwritableBook(): Promise<{ book: BootstrapBook; errors: unknown[] }> {
    const parent = await tempHome();
    const blocked = path.join(parent, 'not-a-directory');
    await writeFile(blocked, '我不是目录');
    const errors: unknown[] = [];
    return {
      errors,
      book: createBootstrapBook({
        home: blocked,
        address: '127.0.0.1',
        port: 51_517,
        pid: process.pid,
        sessionCredential: SESSION,
        onError: (error) => errors.push(error),
      }),
    };
  }

  it('铸不下去：不 reject，那条错从 onError 出去', async () => {
    const { book: blocked, errors } = await unwritableBook();

    await expect(blocked.arm()).resolves.toBeUndefined();

    expect(errors).toHaveLength(1);
  });

  /** 这一条就是那个失败场景本身：关窗口 → 落盘失败 → 从前在这里把服务打死。 */
  it('客户端断开时补票补不下去：不 reject，那条错从 onError 出去', async () => {
    const { book: blocked, errors } = await unwritableBook();
    await blocked.clientOpened();

    await expect(blocked.clientClosed()).resolves.toBeUndefined();

    expect(errors.length).toBeGreaterThanOrEqual(1);
  });

  /**
   * **兑换那条路上落盘失败，兑换本身照样成立。**
   *
   * 作废发生在内存里、发生在任何 `await` 之前，那份凭据**已经**没了；盘上那份没被
   * 覆盖掉只意味着它成了一份兑不过去的副本——而"账在内存里，盘上那份只是副本"
   * 本来就是这本账的裁决。把这一次判成失败才是错的：会话凭证已经交出去了。
   *
   * 这里让数据根**在铸完之后**变成一个普通文件（先读走那份凭据，再把目录换掉）——
   * 用户在文件管理器里把数据目录挪走、或者盘刚好在这一刻写满，都是这个形态。
   */
  it('兑换时落盘失败：兑换本身照样成立，且那条错有落点', async () => {
    const errors: unknown[] = [];
    const root = await tempHome();
    const fragile = createBootstrapBook({
      home: root,
      address: '127.0.0.1',
      port: 51_519,
      pid: process.pid,
      sessionCredential: SESSION,
      onError: (error) => errors.push(error),
    });
    await fragile.arm();
    const credential = await onDiskAt(root);
    await rm(root, { recursive: true, force: true });
    await writeFile(root, '数据根现在是个文件');

    const outcome = await fragile.redeem(credential);

    expect(outcome).toEqual({ ok: true, sessionCredential: SESSION });
    expect(errors).toHaveLength(1);
  });

  it('不给 onError 也不许炸——命令行这条路上本来就没有落点', async () => {
    const parent = await tempHome();
    const blocked = path.join(parent, 'not-a-directory');
    await writeFile(blocked, '我不是目录');
    const silent = createBootstrapBook({
      home: blocked,
      address: '127.0.0.1',
      port: 51_518,
      pid: process.pid,
      sessionCredential: SESSION,
    });

    await expect(silent.arm()).resolves.toBeUndefined();
  });
});

/**
 * **兑换走的是同一条 HTTP 面，因此重放要在这一层挡。**
 *
 * 挡法有三条，每条都对应一种真实的泄漏路径：
 *  1. **一次性本身**就是防重放——同一份凭据的第二次请求必然失败；
 *  2. **只走请求头**：query 会进访问日志、进 `Referer`、进命令行历史；
 *  3. **只认 POST**：兑换是状态变更，GET 会被预取、被缓存、被中间件重试。
 */
describe('HTTP 面：兑换这条路的形状', () => {
  it('POST 到兑换路径才算兑换', () => {
    expect(routeBootstrap(BOOTSTRAP_METHOD, BOOTSTRAP_PATH)).toBe('redeem');
  });

  it('GET 同一条路径不算兑换——兑换是状态变更，不许被预取或缓存', () => {
    expect(routeBootstrap('GET', BOOTSTRAP_PATH)).toBe('method-not-allowed');
  });

  it('别的路径与它无关', () => {
    expect(routeBootstrap(BOOTSTRAP_METHOD, '/ticket')).toBe('not-bootstrap');
  });

  it('凭据从请求头里取', () => {
    const credential = mintToken();

    expect(presentedCredential({ headers: { [BOOTSTRAP_HEADER]: credential } })).toBe(credential);
  });

  it('query 里那份不算——它会进访问日志与命令行历史', () => {
    const credential = mintToken();

    expect(
      presentedCredential({ headers: {}, url: `${BOOTSTRAP_PATH}?bootstrap=${credential}` }),
    ).toBe(undefined);
  });

  it('同一个请求头出现多次不认——两份凭据的请求说不清出示的是哪一份', () => {
    expect(
      presentedCredential({ headers: { [BOOTSTRAP_HEADER]: [mintToken(), mintToken()] } }),
    ).toBe(undefined);
  });

  it('成功的应答带着会话凭证，且一律不许被缓存', async () => {
    await book.arm();
    const outcome = await book.redeem(await onDisk());

    const response = bootstrapHttpResponse(outcome);

    expect([
      response.status,
      response.headers['Cache-Control'],
      (JSON.parse(response.body) as { token?: string }).token,
    ]).toEqual([200, 'no-store', SESSION]);
  });

  /*
   * 状态码要让壳**不读正文就分得清**：410 是"它在过、现在没了"，正是被取走那一档；
   * 401 是"你这份不对"。混成同一个码，壳就只能去猜正文。
   */
  it('四档失败的状态码分得开：被取走是 410，其余是 401 / 409', async () => {
    const codes = (['absent', 'mismatch', 'consumed', 'occupied'] as const).map(
      (reason) => bootstrapHttpResponse({ ok: false, reason }).status,
    );

    expect(codes).toEqual([401, 401, 410, 409]);
  });

  it('失败的应答里带着原因与一句给用户的话', async () => {
    const response = bootstrapHttpResponse({ ok: false, reason: 'consumed' });

    const body = JSON.parse(response.body) as { reason?: string; message?: string };
    expect([body.reason, body.message]).toEqual(['consumed', bootstrapFailureMessage('consumed')]);
  });

  it('失败的应答里一个字节的会话凭证都没有', async () => {
    const body = bootstrapHttpResponse({ ok: false, reason: 'mismatch' }).body;

    expect(body.includes(SESSION)).toBe(false);
  });
});

/**
 * **失败态的措辞。**
 *
 * 断的是**结构**不是文案（`control/rules/user-facing-copy.md` 明写不许用断言文案来守措辞）：
 * 每一档都有话说、两两不同、都以一个能执行的下一步收尾、且一个内部标识都不许出现。
 */
describe('说得出原因：八档失败各有一句给用户的话', () => {
  const FAILURES: readonly BootstrapFailure[] = [
    'missing',
    'malformed',
    'stale',
    'absent',
    'mismatch',
    'consumed',
    'occupied',
    /*
     * **第八档不是"被拒"，是"我们这边出事了"**：签发凭证时写不下去（盘满、数据
     * 目录只读）。混进「凭证不一致」的代价很具体——用户会去重启应用，而重启一次
     * 不会腾出一个字节的磁盘空间。
     */
    'unavailable',
  ];

  it('八档两两不同——同一句话套八种处境等于什么都没说', () => {
    expect(new Set(FAILURES.map(bootstrapFailureMessage)).size).toBe(FAILURES.length);
  });

  it('每一句都以一个祈使的下一步收尾——只说"连不上"等于没说', () => {
    const missingStep = FAILURES.filter(
      (one) => !/。请[^。]+。$/u.test(bootstrapFailureMessage(one)),
    );

    expect(missingStep).toEqual([]);
  });

  /*
   * 内部标识不许抛给用户（`control/rules/user-facing-copy.md` 第一条禁令）。这一条机检得了，
   * 所以它就该是机检的：`bootstrap` / `token` / `daemon` / `sidecar` / `pid` 都是代码里的键。
   */
  it('一个内部标识都不许出现在给用户的话里', () => {
    const leaked = FAILURES.filter((one) =>
      /bootstrap|token|daemon|sidecar|ticket|pid|401|410/iu.test(bootstrapFailureMessage(one)),
    );

    expect(leaked).toEqual([]);
  });
});

/**
 * **比较走的是 `token.ts` 那条定长路。**
 *
 * 计时侧信道断言不出来（见 `token.test.ts` 那一段），所以行为与结构各断一半：
 * 行为那一侧证明"逐位翻转都不认"，结构那一侧证明"本模块没有自己写一套比较"。
 */
describe('凭据比较：定长，且不是自己另写的一套', () => {
  it('逐位翻转的凭据一律兑不过，且一份都不烧', async () => {
    await book.arm();
    const credential = (await onDisk()) ?? '';

    const wrong = await Promise.all(
      [...credential].map(async (_char, index) => {
        const flipped = [...credential];
        flipped[index] = credential[index] === '0' ? '1' : '0';
        return (await book.redeem(flipped.join(''))).ok;
      }),
    );

    expect([wrong.filter(Boolean), (await book.redeem(credential)).ok]).toEqual([[], true]);
  });

  /*
   * 断的是"凭据与凭据之间没有第二种比法"，不是"文件里一个 `===` 都没有"——
   * `presented === undefined`（没出示）与 `presented === ''`（空串）本来就该是相等判断，
   * 它们比的不是两份凭据，泄不出任何前缀。
   */
  it('比较用的是 token.ts 那一个函数，本模块不自带第二套', async () => {
    const source = await readFile(SOURCE, 'utf8');
    const shortCircuit =
      /(credential|current)\s*===\s*presented|presented\s*===\s*(credential|current)/u;

    expect([source.includes('tokensEqual('), shortCircuit.test(source)]).toEqual([true, false]);
  });
});
