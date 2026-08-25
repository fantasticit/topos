/**
 * **壳与常驻后台服务之间那几条改不得的约定**（`topos-automation` §2）。
 *
 * 这一档扫的是源码。源码断言的区分力有限，本仓也明令不要拿它当主要判据——所以这里
 * 只放**Rust 单测够不着的那几条**，每一条都对应一种"改回去之后没有任何东西会报错"
 * 的改法：
 *
 *  1. **只读那三档的失败文案在两种语言里逐字节相同。** 壳必须把那三句摆给用户，
 *     而它没有对面可问（那三档的处置恰恰是"不发请求"），于是只能留一份副本。
 *     副本的唯一风险是漂移，而漂移之后两边各说各的、没有任何一处会红。
 *  2. **壳的两个收场回调里没有任何东西去动后台服务的进程。** 这两个回调在单测里
 *     造不出来（要 `AppHandle`），而它们恰恰是"壳退出把后台服务带走"最自然的落点
 *     ——被拆掉的 `kill_sidecar` 就挂在那儿。
 *  3. 拉起后台服务那条命令里没有 `--parent-pid`，凭据不进 URL。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hostRoot = path.resolve(root, '../topos-host');

const libSource = readFileSync(path.join(root, 'src-tauri/src/lib.rs'), 'utf8');
const daemonSource = readFileSync(path.join(root, 'src-tauri/src/daemon.rs'), 'utf8');
const bootstrapSource = readFileSync(path.join(hostRoot, 'src/bootstrap-credential.ts'), 'utf8');

/**
 * **只看产线那一半。** 两个 Rust 文件的 `#[cfg(test)]` 里正有用例在断言
 * "拉起来的命令不带 parent-pid"、"凭据不进 query"——把它们一起扫进来，
 * 下面这几条守卫就会被自己的同伴绊倒。
 */
function production(source: string): string {
  return source.split('#[cfg(test)]')[0] as string;
}

/** 只看**可执行的那部分**：注释里讲"从前是怎么做的"是必要的，不该被扫成违规。 */
function code(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => {
      const trimmed = line.trimStart();
      return !trimmed.startsWith('//') && !trimmed.startsWith('*');
    })
    .join('\n');
}

const lib = code(production(libSource));
const daemon = code(production(daemonSource));

/**
 * 一个函数的函数体（到下一个顶层 `fn` 为止）。
 *
 * 判据落在**函数体**而不是整份文件上，是因为这一轮之后"壳里有没有终止进程的动作"
 * 已经不是一个是非题：用户在对话框上按下「重新启动后台服务」时它**必须**终止一次。
 * 拿整份文件当判据，要么放过收场那条路，要么把那个按钮判成违规。
 */
function functionBody(source: string, signature: string): string {
  const at = source.indexOf(signature);
  expect(at, `找不到 ${signature}`).toBeGreaterThan(0);
  const next = source.indexOf('\nfn ', at + signature.length);
  return source.slice(at, next === -1 ? undefined : next);
}

/**
 * 把 Node 那边 `FAILURE_MESSAGES` 那张表抠出来求值。
 *
 * 抠对象字面量再求值，而不是逐条写正则去匹配某一句：正则那种写法在文案改了一个字
 * 的时候会**静默匹配不到**，于是这条守卫从"两边一致"退化成"一条也没比"。
 */
function hostMessages(): Record<string, string> {
  const at = bootstrapSource.indexOf('const FAILURE_MESSAGES');
  const open = bootstrapSource.indexOf('{', at);
  const close = bootstrapSource.indexOf('\n};', open);
  expect([at, open, close].every((one) => one > 0)).toBe(true);
  const literal = bootstrapSource.slice(open, close + 2);
  /*
   * **把那份字面量引到的常量喂进去。**
   *
   * 那几句话里有一处要插产品名（`${BRAND_NAME}`）——品牌名在宿主包里只有一处出处，
   * 而这条用例是把源码抠出来当代码跑，作用域里自然没有它。不喂的话它会炸在
   * `BRAND_NAME is not defined` 上，而那与"两边文案一致不一致"毫无关系。
   *
   * 值从**那个包自己的常量**读，不写死：写死的话改名那天这条会红在一个假理由上。
   */
  const brand = /BRAND_NAME = '([^']+)'/.exec(
    readFileSync(path.join(hostRoot, 'src/brand.ts'), 'utf8'),
  )?.[1];
  expect(brand).toBeTypeOf('string');
  return Function('BRAND_NAME', `return ${literal}`)(brand) as Record<string, string>;
}

/** Rust 里那三条单行字面量常量。 */
function shellMessages(): Record<string, string> {
  const found: Record<string, string> = {};
  for (const [key, name] of [
    ['missing', 'MESSAGE_MISSING'],
    ['malformed', 'MESSAGE_MALFORMED'],
    ['stale', 'MESSAGE_STALE'],
  ] as const) {
    const match = new RegExp(`const ${name}: &str = "([^"]*)";`, 'u').exec(daemonSource);
    expect(match, `${name} 不是一条单行字面量`).not.toBeNull();
    found[key] = match?.[1] ?? '';
  }
  return found;
}

describe('只读那三档的失败文案两边逐字节相同', () => {
  const host = hostMessages();
  const shell = shellMessages();

  it.each(['missing', 'malformed', 'stale'])('%s', (key) => {
    // 防空头支票：抠错了会得到空串，而空串等于空串是恒真的。
    expect(shell[key]?.length).toBeGreaterThan(20);
    expect(shell[key]).toBe(host[key]);
  });

  it('兑换失败那四档一个字都不在壳里——它们的正文由后台服务在应答里给', () => {
    for (const key of ['absent', 'consumed', 'mismatch', 'occupied'] as const) {
      const sentence = host[key] ?? '';
      expect(sentence.length).toBeGreaterThan(20);
      expect(daemonSource.includes(sentence)).toBe(false);
      expect(libSource.includes(sentence)).toBe(false);
    }
  });
});

describe('壳退出不许把后台服务带走', () => {
  /**
   * **两个收场回调里不许有任何终止进程的动作。**
   *
   * 被拆掉的 `kill_sidecar` 就挂在这两处；把它加回来是"改回去之后没有任何东西会报错"
   * 的头号候选。跨进程那条真用例（`壳退出之后后台服务还活着`）证明的是机制
   * （摘出进程组、不留句柄），这一条守的是**接线**。
   */
  it('关窗与退出两条路都只调 shutdown，不调任何终止', () => {
    expect(lib).toContain('shutdown_from(window.app_handle())');
    expect(lib).toContain('shutdown_from(app)');
    expect(lib).not.toContain('kill_sidecar');
  });

  /**
   * **判据是"这个文件里一次都没出现过 kill"，不是"没出现 `.kill()`"。**
   *
   * 第一版写的是后者，而变异检验当场证明它没有区分力：把旧行为装回去的那次改动用的是
   * `Command::new("kill")`，一条用例都没红。放宽的写法在这里恰好放过了唯一真正
   * 危险的那种改法，所以判据换成了整词。
   *
   * 壳自己一句 `kill` 都不写：真正发信号那一步在 `daemon.rs` 的 `terminate` 里，
   * 而它只由下面那条用例守着的那个按钮走到。
   */
  it('壳这个文件里一次都不出现终止进程的动作', () => {
    expect(lib.toLowerCase()).not.toContain('kill');
  });

  /**
   * **唯一一次终止挂在用户明确按下的那个按钮后面，收场那两条路上一个都没有。**
   *
   * 这一条替掉了从前那句"整个文件里不许出现 terminate"。收编之后壳**必须**有能力停一次
   * 后台服务——宿主的入口没有 `stop` 子命令，而走到那一档时（`consumed`）壳手里没有
   * 会话凭证，控制面那条路不通，只剩 `daemon.json` 里那个进程号。于是判据从"有没有"
   * 换成了"**在哪儿**"：在 `stop_daemon` 里是对的，出现在收场回调里就是把
   * `kill_sidecar` 装了回来。
   */
  it('唯一一次终止在停止那个函数里，收场那两条路上一个都没有', () => {
    expect(functionBody(lib, 'fn stop_daemon(')).toContain('terminate(pid)');
    expect([...lib.matchAll(/\bterminate\(/gu)]).toHaveLength(1);
    for (const one of ['fn shutdown(', 'fn shutdown_from(']) {
      const body = functionBody(lib, one);

      expect(body).not.toContain('terminate');
      expect(body.toLowerCase()).not.toContain('kill');
    }
  });

  /**
   * `daemon.rs` 里的 `kill` 有且只有两处，**各有其名**：
   *
   *  - `process_alive` 的 `kill -0`——不发信号，只问内核这个 pid 在不在；
   *  - `terminate` 的裸 `kill <pid>`——即 `SIGTERM`，而**宿主自己装着那个处理器**，
   *    在里面走的是完整的收场（停止收连接 → 还会话锁 → 停心跳 → 拆运行时 → 删记录）。
   *
   * **一处硬杀都不许有。** 硬杀会中断在途运行，并在只追加的运行记录里留下一条不完整
   * 的条目，而没有任何一处会说。（Windows 那一支是 `taskkill /F`，那里没有可捕获的
   * `SIGTERM`——那是一笔记在 `terminate` 注释里的欠账，不是这里放行的口子。）
   */
  it('端点那一侧的终止是可捕获的那一种，不是硬杀', () => {
    const terminate = daemon.slice(
      daemon.indexOf('pub fn terminate('),
      daemon.indexOf('pub fn poll_until_gone('),
    );

    expect(daemon).toContain('.arg("-0")');
    expect(terminate).toContain('Command::new("kill")');
    expect(terminate).not.toContain('-9');
    expect(terminate).not.toContain('SIGKILL');
  });

  it('壳不再往后台服务里塞自己的进程号', () => {
    // `--parent-pid` 是 sidecar 时代的自杀开关：父没了子就收场。
    expect(lib).not.toContain('parent-pid');
    expect(daemon).not.toContain('parent-pid');
  });
});

describe('引导凭据的走法', () => {
  it('凭据进请求头，URL 里一个字都没有', () => {
    expect(daemon).toContain('x-topos-bootstrap');
    expect(daemon).not.toMatch(/\?bootstrap=/u);
    expect(daemon).not.toMatch(/credential=\{/u);
  });

  it('壳退出后不再有长期令牌可言：注入语句里只剩端口', () => {
    expect(lib).toContain('window.__TOPOS_PORT=');
    expect(lib).not.toContain('__TOPOS_TOKEN');
  });
});

describe('已被取走那一档给得出的那个动作', () => {
  /**
   * 那一档的按钮由 Rust 单测守着（`已被取走那一档摆得出重新启动这个动作`）。
   * 这里守的是**按下去之后真的有事发生**：接线上停一次再连一次，而不是一个只
   * 关掉对话框的按钮。
   */
  it('用户选了重新启动，壳真的去停一次再连一次', () => {
    const asked = lib.indexOf('present(&app, &denial)');
    const stopped = lib.indexOf('stop_daemon(&root)');

    expect(asked).toBeGreaterThan(0);
    // 停在问之后：先斩后奏地重启一个正在跑的后台服务不是这个入口该做的事。
    expect(stopped).toBeGreaterThan(asked);
  });
});
