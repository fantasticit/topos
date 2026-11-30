/**
 * **壳与常驻后台服务之间那几条改不得的约定**。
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
function functionsCalling(source: string, needle: string): readonly string[] {
  return source
    .split(/\n(?:pub )?fn /u)
    .slice(1)
    .filter((block) => block.includes(needle))
    .map((block) => block.slice(0, block.indexOf('(')));
}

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

describe('壳退出时怎么带走后台服务', () => {
  /**
   * **三个退出入口都走 `quit_app`：先隐藏、后台收尾，UI 线程上不等后台服务。**
   * （`openspec/changes/topos-desktop-quit-and-startup-latency`）
   *
   * 从前关窗退出与托盘「退出」在 UI 线程上直接 `shutdown_from` 再 `exit`：窗口在后台服务收场的
   * 那几秒里一直显示断线状态。编排本身由 `quit.rs` 的用例守着；这里守**接线**——Tauri 回调在单测里
   * 造不出来，而「把同步等待放回回调里」是改回去之后现象看着差不多、没有任何一处会红的头号候选。
   *
   * Windows 自绘关闭钮走 `plugin:window|close`，触发的是同一个 `CloseRequested`。
   */
  it('关窗退出与托盘退出都走退出流程，不在回调里同步收场', () => {
    const run = functionBody(lib, 'pub fn run(');
    const exitBranch = run.slice(
      run.indexOf('CloseBehavior::Exit =>'),
      run.indexOf('.build(tauri::generate_context'),
    );
    // 托盘之后紧跟的是 `pub fn run`，`functionBody` 只认 `\nfn ` 为界，这里截到它为止。
    const trayAndRest = functionBody(lib, 'fn install_tray(');
    const tray = trayAndRest.slice(0, trayAndRest.indexOf('pub fn run('));

    expect(exitBranch).toContain('api.prevent_close()');
    expect(exitBranch).toContain('quit_app(window.app_handle())');
    expect(exitBranch).not.toContain('shutdown_from');
    expect(tray).toContain('quit_app(app)');
    expect(tray).not.toContain('shutdown_from');
    expect(lib).not.toContain('kill_sidecar');
  });

  /**
   * **同步等后台服务的那一处只剩进程级退出（`RunEvent::Exit`）**，其余一律经收尾线程
   * （`ShellQuit::shutdown_daemon`，写在 `shutdown_from` 之后、同一段里）。名字的集合，不是次数。
   */
  it('直接调 shutdown_from 的只有进程级退出与收尾线程', () => {
    expect([...functionsCalling(lib, 'shutdown_from(')].sort()).toEqual(['run', 'shutdown_from']);
    const run = functionBody(lib, 'pub fn run(');
    expect(run.indexOf('shutdown_from(app)')).toBeGreaterThan(run.indexOf('RunEvent::Exit'));
  });

  it('页面拿不到整应用退出命令', () => {
    expect(lib).not.toContain('fn quit_application(');
  });

  /**
   * **`kill` 在这个文件里只许出现在一个地方，而且只许是最后一手。**
   *
   * 上一轮这里写的是"整份文件里一次都不出现 `kill`"，配的是那一轮"壳不停它"的决定。
   * 现在壳要停它了，而一条"等不到就永远等下去"的关停路径会把用户的关窗动作挂死——
   * 于是超时那一刀必须有。判据因此从"有没有"换成"**在哪儿、在什么之后**"：
   *
   *  - 只有 `request_shutdown` 里有它（列名字，不数次数——同上一条的理由）；
   *  - 它排在**等待超时的判定之后**。排到前面去就是"先砍再说"，那样宿主的收场一步
   *    都走不到，而这正是本轮要修的那个故障的另一副面孔。
   *
   * 判据是整词 `kill` 而不是 `.kill()`：变异检验证明过后者没有区分力——把旧行为装回去
   * 的那次改动用的是 `Command::new("kill")`，一条用例都没红。
   */
  it('唯一那一刀在关停行等超时之后，别处一处都没有', () => {
    expect([...functionsCalling(lib, 'kill')].sort()).toEqual(['request_shutdown']);

    const body = functionBody(lib, 'fn request_shutdown(');
    const wrote = body.indexOf('write_all(b"shutdown');
    const deadline = body.indexOf('>= deadline');
    const killed = body.indexOf('.kill()');

    expect(wrote).toBeGreaterThan(0);
    expect(deadline).toBeGreaterThan(wrote);
    expect(killed).toBeGreaterThan(deadline);
  });

  /**
   * **唯一一次终止挂在用户明确按下的那个按钮后面，收场那两条路上一个都没有。**
   *
   * 这一条替掉了从前那句"整个文件里不许出现 terminate"。收编之后壳**必须**有能力停一次
   * 后台服务——宿主的入口没有 `stop` 子命令，而走到那一档时（`consumed`）壳手里没有
   * 会话凭证，控制面那条路不通，只剩 `daemon.json` 里那个进程号。于是判据从"有没有"
   * 换成了"**在哪儿**"：在 `stop_daemon` 里是对的，出现在收场回调里就是把
   * `kill_sidecar` 装了回来。
   *
   * **判据是名字的集合，不是次数。** 从前这里数的是"整份文件里出现几次"，而次数
   * 随着正当入口的增加必然要改——`replace_foreign_daemon`（跑着的是另一个版本时先
   * 请它收场）就是第二个。数字一改，这条用例守的东西就从"在哪儿"悄悄退回"有几次"，
   * 而收场那两条路是否干净反倒没人看了。列名字的写法把新增一个入口这件事变成一次
   * **要动这张表**的改动，改的人必须在这里写下它叫什么。
   *
   * 第三个是 `stop_hung_daemon_after`：记录里的进程还在、端口不应答、**身份核实确实是后台服务**、
   * 且宽限期内没有自己收场时结束它（它还握着单实例锁，不结束它新的起不来）。身份对不上的
   * 进程号被复用的无关进程不碰。
   */
  it('每一次终止都挂在列得出名字的入口上，收场那两条路上一个都没有', () => {
    expect(functionBody(lib, 'fn stop_daemon(')).toContain('terminate(pid)');
    expect([...functionsCalling(lib, 'terminate(')].sort()).toEqual([
      'replace_foreign_daemon',
      'stop_daemon',
      'stop_hung_daemon_after',
    ]);
    for (const one of ['fn shutdown(', 'fn shutdown_from(']) {
      const body = functionBody(lib, one);

      expect(body).not.toContain('terminate');
      expect(body.toLowerCase()).not.toContain('kill');
    }
  });

  /**
   * `daemon.rs` 里的 `kill` 有且只有三处，**各有其名**：
   *
   *  - `process_alive` 的 `kill -0`——不发信号，只问内核这个 pid 在不在；
   *  - `terminate` 的裸 `kill <pid>`——即 `SIGTERM`，而**宿主自己装着那个处理器**，
   *    在里面走的是完整的收场（停止收连接 → 还会话锁 → 停心跳 → 拆运行时 → 删记录）。
   *
   *  - `force_terminate` 的 `kill -KILL`——**唯一的硬杀，只给挂住的后台服务用**。
   *
   * **除此之外一处硬杀都不许有。** 硬杀会中断在途运行，并在只追加的运行记录里留下一条不完整
   * 的条目，而没有任何一处会说。（Windows 那一支是 `taskkill /F`，那里没有可捕获的
   * `SIGTERM`——那是一笔记在 `terminate` 注释里的欠账，不是这里放行的口子。）
   *
   * 那一处例外是用户 2026-10-29 的裁决：挂住的后台服务已经身份核实、端口关了超过宽限期，
   * 而宿主收场一开始就置上 `stopping`，此后的 `SIGTERM` 不再起作用；不硬杀，它一直握着
   * 单实例锁，新的起不来。所以硬杀只许出现在 `force_terminate` 里，且只许
   * `stop_hung_daemon_after` 调它——一般的停止、版本替换、收场那两条路上都不许有。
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
    expect(terminate).not.toContain('-KILL');
    // 硬杀只在 force_terminate 里出现一次，且只有挂住服务那条路调它。
    expect(daemon.split('"-KILL"').length - 1).toBe(1);
    expect(functionBody(daemon, 'pub fn force_terminate(')).toContain('"-KILL"');
    expect([...functionsCalling(lib, 'force_terminate(')].sort()).toEqual([
      'stop_hung_daemon_after',
    ]);
  });

  it('壳不再往后台服务里塞自己的进程号', () => {
    // `--parent-pid` 是 sidecar 时代的自杀开关：父没了子就收场。
    expect(lib).not.toContain('parent-pid');
    expect(daemon).not.toContain('parent-pid');
  });
});

/**
 * **「正在退出」门闩的登记表**（诊断第 5 条那条重拉链）。
 *
 * 判定由 Rust 用例守着（`ticket_without_session` / `reconnect_with` / `adopt` / `quit.rs`）；
 * 这些入口要 `AppHandle`，接线只能在这里守。新增一个可能拉起后台服务的入口，就得在这张表上写下它。
 */
describe('正在退出时不许把后台服务重新拉起来', () => {
  it.each([
    ['fn mint_ticket(', 'ticket_without_session('],
    ['fn reconnect(', 'reconnect_with('],
    ['fn connect_and_report(', 'quit.is_closed()'],
    ['fn show_main_window(', 'quit.request_open()'],
  ])('%s 经过门闩', (signature, gate) => {
    expect(functionBody(lib, signature)).toContain(gate);
  });

  it('连接时门闩排在按需拉起之前', () => {
    const body = functionBody(lib, 'fn connect_once(');
    const gate = body.indexOf('quit.is_closed()');

    expect(gate).toBeGreaterThan(0);
    expect(body.indexOf('launch_daemon(app, &root)')).toBeGreaterThan(gate);
  });

  it('收养排在门闩之后：退出途中拉起来的那个不进状态', () => {
    const body = functionBody(lib, 'fn adopt(');

    expect(body.indexOf('slot.replace(child)')).toBeGreaterThan(body.indexOf('quit.is_closed()'));
  });

  it('单实例回调、托盘「打开」与 Dock 图标都经 show_main_window', () => {
    const run = functionBody(lib, 'pub fn run(');
    const singleInstance = run.slice(
      run.indexOf('tauri_plugin_single_instance::init('),
      run.indexOf('.plugin(tauri_plugin_dialog'),
    );

    expect(singleInstance).toContain('show_main_window(app.clone())');
    expect(singleInstance).not.toContain('.show()');
    expect(functionBody(lib, 'fn install_tray(')).toContain('"open" => show_main_window(');
    expect(run).toContain('RunEvent::Reopen { .. } => show_main_window(');
  });
});

/**
 * **S2：自己拉起的那一个不在关键路径上起外部进程查询。** 判定由 Rust 用例
 * `自己拉起的那个用句柄判活_不起外部进程查询` 守着；这里守接线：拉起走 `await_endpoint`，
 * 连接那条路拉起之后不再读第二次（Windows 上每读一次就是一次 `tasklist`）。
 */
describe('启动关键路径上的存活判定', () => {
  it('拉起之后的轮询走句柄判活，连接时不再重读一次', () => {
    const launch = functionBody(lib, 'fn launch_daemon(');
    const connect = functionBody(lib, 'fn connect_once(');

    expect(launch).toContain('await_endpoint(root, &mut child, &process_alive');
    expect(launch).not.toContain('read_endpoint(');
    expect(connect.split('read_endpoint(&root)').length - 1).toBe(1);
    expect(functionBody(lib, 'fn await_endpoint_with_clock(')).toContain('child.try_wait()');
  });

  /**
   * 拉起时的轮询只换「怎么判活」这一个参数，端点判定（读原文 → 分档 → 端口应答降级）与平时
   * 读记录是**同一条管线**：日后在那里加一道判据，拉起路径必须跟着生效，不许各写一份。
   */
  it('拉起时的轮询与平时读记录共用同一条端点判定', () => {
    const awaiting = functionBody(lib, 'fn await_endpoint_with_clock(');

    expect(functionBody(lib, 'fn read_endpoint(')).toContain(
      'read_endpoint_with(root, &process_alive)',
    );
    expect(functionBody(lib, 'fn await_endpoint(')).toContain('&read_endpoint_with');
    expect(awaiting).toContain('read(root, &alive_now)');
    expect(awaiting).not.toContain('classify_endpoint(');
    expect(lib.split('classify_endpoint(').length - 1).toBe(1);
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
    const stopped = lib.indexOf('stop_daemon(&root, Some(state.inner()))');

    expect(asked).toBeGreaterThan(0);
    // 停在问之后：先斩后奏地重启一个正在跑的后台服务不是这个入口该做的事。
    expect(stopped).toBeGreaterThan(asked);
  });
});

describe('跑着的是另一个版本时', () => {
  /**
   * **判定接在连接那条路上了。**
   *
   * `same_launcher` 那九条 Rust 单测证明的是判得对，证明不了有人去问它——而
   * `connect_once` 要 `AppHandle`，Rust 单测里造不出来。少了这一句，整条改动会变成
   * 「函数有、用例有、导出有，全仓零调用者」，而那正是用户报的问题原样保留的样子。
   */
  it('连接那条路上真的问过一次「这是不是我这一版」', () => {
    const body = functionBody(lib, 'fn connect_once');

    expect(body).toContain('replace_foreign_daemon(app, &root, read)');
  });

  /**
   * **停在拉起之后、连接之前。**
   *
   * 反过来的话，"没在跑就先拉一个"那一步会拉起本版本、随后这一步又把它当成
   * 另一个版本停掉——一次自己停自己的循环。
   */
  it('换版本这一步排在按需拉起之后、发请求之前', () => {
    const body = functionBody(lib, 'fn connect_once');
    const launched = body.indexOf('launch_daemon(app, &root)');
    const replaced = body.indexOf('replace_foreign_daemon');
    const matched = body.indexOf('match read {');

    expect(launched).toBeGreaterThan(0);
    expect(replaced).toBeGreaterThan(launched);
    expect(matched).toBeGreaterThan(replaced);
  });

  /**
   * **这一步只在本进程的第一次连接上做。**
   *
   * 它的处置是 `SIGTERM`，而 `connect_once` 不只在启动时走：页面掉线后要票走不到
   * 会话凭证，壳会 `reconnect()` 再连一圈。少了这道闸，那一圈会在用户跑到一半时
   * 重新判一次——而判定读的是入口文件**此刻**的 stat，它在应用运行期间被就地覆盖过
   * （免安装包原地解压）mtime 就变了，于是壳会把一个本版本的、正跑着活的后台服务
   * 停掉，而宿主的收场**不排空在途运行**。
   *
   * 这道闸要 `AppHandle`，Rust 单测里造不出来（与 `launcher_of` 同一条），
   * 判据只能落在这里。
   */
  it('闸排在终止之前：一个进程只问一次', () => {
    const body = functionBody(lib, 'fn replace_foreign_daemon(');
    const gate = body.indexOf('version_checked.swap(true');
    const killed = body.indexOf('terminate(pid)');

    expect(gate).toBeGreaterThan(0);
    expect(killed).toBeGreaterThan(gate);
  });

  /**
   * **两侧读写的是同一组字段名。**
   *
   * 后台服务写 `launcher: { entry, mtimeMs, size }`，壳照着读。这是文件头点名的那种
   * 「两份实现迟早漂移」，而漂移之后的现象是**判定悄悄失效**：壳永远读不出那一栏，
   * 于是永远判"同一份"，用户换了新包照旧连旧服务——与改动之前一模一样，且没有
   * 任何一处会红。
   */
  it('入口身份的三个字段名，两侧逐字相同', () => {
    const identity = readFileSync(path.join(hostRoot, 'src/launcher-identity.ts'), 'utf8');
    const declared = [...identity.matchAll(/^\s{2}readonly (\w+):/gmu)].map((one) => one[1]);

    // 防空头支票：抠不到字段名的话下面那圈循环一次都不跑。
    expect(declared).toEqual(['entry', 'mtimeMs', 'size']);
    for (const field of declared) {
      expect(daemon, `壳这边没有读 ${String(field)}`).toContain(field as string);
    }
  });
});
