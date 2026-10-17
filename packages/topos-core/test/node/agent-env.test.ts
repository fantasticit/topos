/**
 * 受限进程的环境表：**擦除式**（`topos-sandbox-consent` A7 / `topos-windows-runnable`
 * D-W4）。
 *
 * 两条判据方向相反，缺一条都会写出错的实现：
 *
 *  1. **凭证一个都不许进**（`topos-sandbox` D10）。默认已经从「不给」翻成「全给」，
 *     所以这一条从「白名单顺带保证」变成了**唯一的落地点**——宿主环境里真的躺着
 *     `TOPOS_MODEL_API_KEY`。
 *  2. **其余的一个都不许少**。白名单必然漏，而漏掉的现象不是报错，是「命令莫名
 *     其妙跑不起来」——用户实测里模型调 node 试了五次才成，根因是 `PATHEXT` 不在
 *     名单上。砍掉 `USERPROFILE` 这类同样不换来任何安全收益：这些后端**根本不限制
 *     读**，进程照样能去 `C:\Users\<me>\` 底下翻。那是安全剧场，代价却是真的。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  AGENT_RUNTIMES_ENV,
  buildAgentProcessEnv,
  CREDENTIAL_KEY_PATTERN,
  RUNTIME_ABSENT,
  RUNTIME_NAMES,
} from '@/node/agent-env';

const HOST = {
  SystemRoot: 'C:\\Windows',
  SystemDrive: 'C:',
  USERPROFILE: 'C:\\Users\\me',
  APPDATA: 'C:\\Users\\me\\AppData\\Roaming',
  LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local',
  HOMEDRIVE: 'C:',
  HOMEPATH: '\\Users\\me',
  PATH: 'C:\\Program Files\\Git\\cmd;C:\\nope;C:\\Program Files\\nodejs',
  API_TOKEN: 'super-secret',
  AWS_SECRET_ACCESS_KEY: 'super-secret',
  TOPOS_MODEL_API_KEY: 'super-secret',
  GITHUB_PASSWORD: 'super-secret',
  MY_KEYCHAIN: 'super-secret',
};

const PRESENT = new Set([
  'C:\\Program Files\\Git\\cmd\\git.exe',
  'C:\\Program Files\\nodejs\\node.exe',
]);

/**
 * **别名不真写盘**，与 `posixEnv` 同一条理由（用例不该去碰真实的 `~/.topos`），
 * 但这一侧此前漏了替身，代价是实测过的：`nodeExecPath` 不叫 `node` 的那条用例
 * 会走真的 `linkBundledNode`，而 `path.win32.join(os.homedir(), '.topos', 'bin')`
 * 在 macOS 上是一段**字面量含反斜杠的相对路径**，于是 `mkdirSync` 在包根下造出
 * 一个叫 `\Users\<me>\.topos\bin` 的目录，连同 `node.cmd` 一起进了 `git status`。
 *
 * 替身同样要自洽：造完别名之后那个路径就该是「查得到的可执行文件」。
 */
function windowsEnv(overrides: Partial<Parameters<typeof buildAgentProcessEnv>[0]> = {}) {
  const made = new Set<string>();
  return buildAgentProcessEnv({
    platform: 'win32',
    env: HOST,
    tempDir: 'C:\\Temp',
    nodeDir: 'C:\\Program Files\\Topos\\node',
    isExecutable: (file: string) => PRESENT.has(file) || made.has(file),
    linkNode: (binDir: string) => {
      made.add(path.win32.join(binDir, 'node.exe'));
      return binDir;
    },
    ...overrides,
  });
}

/**
 * POSIX 侧的宿主表。`junk` 那条目录里**什么都没装**——它现在盯的是相反的事：
 * 擦除式之下宿主 `PATH` 一段不筛，名单外的目录也照样到达子进程。
 */
const POSIX_HOST = {
  HOME: '/Users/me',
  PATH: '/Users/me/.nvm/versions/node/v22/bin:/Users/me/junk:/usr/bin:/bin',
  TOPOS_MODEL_API_KEY: 'super-secret',
  AWS_SECRET_ACCESS_KEY: 'super-secret',
  LANG: 'zh_CN.UTF-8',
};

const NVM_BIN = '/Users/me/.nvm/versions/node/v22/bin';

/** 这台机器上真正装着的东西。python 一个都没有——那正是要如实报出来的情形。 */
const POSIX_PRESENT = new Set([
  `${NVM_BIN}/node`,
  `${NVM_BIN}/npm`,
  `${NVM_BIN}/npx`,
  '/usr/bin/git',
]);

/** 桌面包里那份 Node：**是 node 本体，名字却不是 `node`**。 */
const BUNDLED_NODE = '/Applications/GoodJob.app/Contents/MacOS/topos-host';
const ALIAS_DIR = '/Users/me/.topos/bin';

/**
 * 别名不真写盘（用例不碰真实的 `~/.topos`），但**替身要自洽**：造完别名之后，
 * 那个路径就该是「查得到的可执行文件」——否则清单会说 `node=absent`，而实际
 * PATH 上明明有一个能跑的 `node`，替身自己制造出一份现实里不存在的矛盾。
 */
function posixEnv(
  overrides: Partial<Parameters<typeof buildAgentProcessEnv>[0]> = {},
  installed: ReadonlySet<string> = POSIX_PRESENT,
) {
  const made = new Set<string>();
  return buildAgentProcessEnv({
    platform: 'darwin',
    env: POSIX_HOST,
    tempDir: '/private/var/folders/tmp',
    homeDir: '/Users/me',
    nodeExecPath: BUNDLED_NODE,
    isExecutable: (file: string) => installed.has(file) || made.has(file),
    linkNode: (binDir: string) => {
      made.add(`${binDir}/node`);
      return binDir;
    },
    ...overrides,
  });
}

function pathDirs(env: Record<string, string>): readonly string[] {
  return (env['PATH'] ?? '').split(':');
}

/** 清单是给模型看的键值串，解析回来断言，而不是断言它长什么样。 */
function runtimesOf(env: Record<string, string>): ReadonlyMap<string, string> {
  const raw = env[AGENT_RUNTIMES_ENV] ?? '';
  return new Map(
    raw
      .split(';')
      .filter((entry) => entry !== '')
      .map((entry) => {
        const at = entry.indexOf('=');
        return [entry.slice(0, at), entry.slice(at + 1)] as const;
      }),
  );
}

describe('buildAgentProcessEnv（POSIX）', () => {
  it('系统目录在 PATH 里——整表为空时连 ls 都要靠壳自己兜底', () => {
    const dirs = pathDirs(posixEnv());

    expect(dirs).toContain('/usr/bin');
    expect(dirs).toContain('/bin');
  });

  /**
   * **宿主那份 PATH 原样保留、一段不筛。** 此前这条测的是反面（「目录里没装名单上的
   * 六个运行时就整段丢掉」），而那个筛子正是本轮删掉的白名单债：名单外的一切
   * ——cargo、go、pipx、用户自己的 `~/bin`——会整段消失，现象只是 `command not found`。
   */
  it('宿主 PATH 原样保留，且用户自己的次序不动', () => {
    const dirs = pathDirs(posixEnv());

    expect(dirs).toContain(NVM_BIN);
    expect(dirs).toContain('/Users/me/junk');
    expect(dirs.indexOf(NVM_BIN)).toBeLessThan(dirs.indexOf('/Users/me/junk'));
  });

  /**
   * **GUI 启动的应用拿不到你 shell 里的 PATH。** macOS 上 launchd 交给 `.app` 的是
   * `/usr/bin:/bin:/usr/sbin:/sbin`，homebrew 与 nvm 一个都不在里头——**继承补不上
   * 这个洞**，宿主进程自己拿到的就是那份最小表。所以另外去几个固定落点看一眼。
   *
   * 这是白名单债里**唯一答得上「删了它谁到不了」**的那条：从 Finder 双击起来、
   * 用 homebrew 装了 python 的桌面用户。所以它留着。
   */
  it('宿主 PATH 是 launchd 那份最小表时，常见落点也要探一遍', () => {
    const env = posixEnv(
      { env: { HOME: '/Users/me', PATH: '/usr/bin:/bin:/usr/sbin:/sbin' } },
      new Set(['/opt/homebrew/bin/python3']),
    );

    expect(pathDirs(env)).toContain('/opt/homebrew/bin');
    expect(runtimesOf(env).get('python3')).toBe('/opt/homebrew/bin/python3');
  });

  /**
   * 固定落点的判据仍是**那个可执行文件真的在那儿**，不是目录存不存在——这一条与
   * 上面那条是同一个筛子的两面，少了它，「探一遍」退化成「无条件加五个目录」。
   */
  it('固定落点里什么都没装就不加：PATH 上挂空目录只是让每次查找多走一遍', () => {
    const env = posixEnv(
      { env: { HOME: '/Users/me', PATH: '/usr/bin:/bin' } },
      new Set(['/opt/homebrew/bin/python3']),
    );

    expect(pathDirs(env)).not.toContain('/usr/local/bin');
    expect(pathDirs(env)).not.toContain('/snap/bin');
  });

  it('HOME 要拷：没有它 git 读不到全局配置、npm 找不到 prefix', () => {
    expect(posixEnv()['HOME']).toBe('/Users/me');
  });

  it('临时区取传入的那个——沙箱策略已经把它列为可写例外', () => {
    expect(posixEnv()['TMPDIR']).toBe('/private/var/folders/tmp');
  });

  it('固定语言环境也在表里：整套 stderr 归因建立在英文诊断上', () => {
    const env = posixEnv();

    expect(env['LC_ALL']).toBe('C');
    expect(env['LC_MESSAGES']).toBe('C');
  });

  it('凭证一个都不进：整张表里不许出现那个值', () => {
    const env = posixEnv();

    expect(Object.values(env)).not.toContain('super-secret');
    expect(env['TOPOS_MODEL_API_KEY']).toBeUndefined();
    expect(env['AWS_SECRET_ACCESS_KEY']).toBeUndefined();
  });

  /**
   * **`LANG` 现在跟着继承进来，而这不构成风险。** POSIX 的优先级是死的：`LC_ALL`
   * 压过 `LANG` 与其余所有 `LC_*`（`exec/locale.ts` 记着同一条），而 `LC_ALL=C`
   * 由显式键写死。上游同样让 locale 变量活下来。
   *
   * 有区分力的断言在后一半：宿主把 `LC_ALL` 配成中文时，显式键必须压回 `C`。
   */
  it('宿主的本地化变量留着，但 LC_ALL 仍被压成 C', () => {
    const env = posixEnv({ env: { ...POSIX_HOST, LC_ALL: 'zh_CN.UTF-8' } });

    expect(env['LANG']).toBe('zh_CN.UTF-8');
    expect(env['LC_ALL']).toBe('C');
  });

  /**
   * **打包进 sidecar 的那份 Node 叫 `topos-host`。**
   *
   * 它就是 node 本体（`build-sidecar.mjs` 把 `process.execPath` 拷成那个名字），
   * 可模型写的是 `node x.js`——名字对不上，没装过开发环境的用户就卡在这。
   */
  it('捆绑的 Node 名字不是 node 时，造一个别名并把别名目录挂上 PATH', () => {
    const asked: Array<readonly [string, string]> = [];
    const env = posixEnv({
      linkNode: (binDir: string, target: string) => {
        asked.push([binDir, target]);
        return binDir;
      },
    });

    expect(asked).toEqual([[ALIAS_DIR, BUNDLED_NODE]]);
    expect(pathDirs(env)).toContain(ALIAS_DIR);
  });

  it('别名建不成就不挂：PATH 上挂一个空目录只是让每次查找多走一遍', () => {
    const env = posixEnv({ linkNode: () => undefined });

    expect(pathDirs(env)).not.toContain(ALIAS_DIR);
  });

  it('本来就叫 node（命令行那份）时不造别名——它所在的目录已经在 PATH 上', () => {
    const asked: string[] = [];
    const env = posixEnv({
      nodeExecPath: '/Users/me/.nvm/versions/node/v22/bin/node',
      linkNode: (binDir: string) => {
        asked.push(binDir);
        return binDir;
      },
    });

    expect(asked).toEqual([]);
    expect(pathDirs(env)).toContain(NVM_BIN);
  });

  /**
   * **宿主自己装的那份 node 要排在我们这份前面。** 我们打包的那个没有全局 npm 包、
   * 没有 npx；宿主那份有。顺序反了，用户明明装了完整的 node 生态却用不上。
   */
  it('宿主装的 node 排在捆绑别名前面——那一份才带 npm / npx', () => {
    const dirs = pathDirs(posixEnv());

    expect(dirs.indexOf(NVM_BIN)).toBeLessThan(dirs.indexOf(ALIAS_DIR));
  });

  /**
   * **模型撞不撞墙全看这一条。** 它手上有 node、没有 npx，这个差别不说出来，
   * 它会一路 `npx: command not found`（实测过十四次调用那一回）。
   */
  it('清单逐条如实报告：装了的给绝对路径，没装的明说没有', () => {
    const runtimes = runtimesOf(posixEnv());

    expect([...runtimes.keys()]).toEqual([...RUNTIME_NAMES]);
    expect(runtimes.get('npm')).toBe(`${NVM_BIN}/npm`);
    expect(runtimes.get('git')).toBe('/usr/bin/git');
    expect(runtimes.get('python3')).toBe(RUNTIME_ABSENT);
    expect(runtimes.get('python')).toBe(RUNTIME_ABSENT);
  });

  it('捆绑的那份也算数：宿主一个 node 都没有时，清单指向别名', () => {
    const runtimes = runtimesOf(posixEnv({}, new Set()));

    expect(runtimes.get('node')).toBe(`${ALIAS_DIR}/node`);
    expect(runtimes.get('npx')).toBe(RUNTIME_ABSENT);
  });

  /**
   * **凭证闸门的覆盖面，逐条钉住。** 白名单时代这条正则是死代码（宿主表里的键本来
   * 就进不来），一份独立评审据此点过它；擦除式之下它成了 D10 唯一的落地点，
   * 而"改坏它"最可能的形态是有人嫌误伤太多，把它收成 `/^.*_KEY$/` 一类的精确形状
   * ——那一刀同时放走下面半数。
   */
  it('凭证正则认得出真实世界里那几种形状', () => {
    const shapes = [
      'AWS_SECRET_ACCESS_KEY',
      'GITHUB_TOKEN',
      'PGPASSWORD',
      'GCM_CREDENTIAL_STORE',
      'npm_config__authToken',
      'TOPOS_MODEL_API_KEY',
    ];

    expect(shapes.filter((name) => !CREDENTIAL_KEY_PATTERN.test(name))).toEqual([]);
  });

  /**
   * **`auth` 刻意没进这条正则。** 加上它确实能多网住 `NPM_AUTH` 一类，但同时会擦掉
   * `GIT_AUTHOR_NAME` / `GIT_COMMITTER_EMAIL`——那是子进程里 `git commit` 真的要读的
   * 东西，而失败形态是「模型提交时署了错的名字」，不会有任何一处报错。
   */
  it('git 的作者身份不算凭证，必须活着到达子进程', () => {
    const env = posixEnv({
      env: { ...POSIX_HOST, GIT_AUTHOR_NAME: '张三', GIT_COMMITTER_EMAIL: '***@***' },
    });

    expect(env['GIT_AUTHOR_NAME']).toBe('张三');
    expect(env['GIT_COMMITTER_EMAIL']).toBe('***@***');
  });
});

describe('buildAgentProcessEnv', () => {
  it('给得出系统目录：没有 SystemRoot，Windows 上连 cmd.exe 都找不到', () => {
    const env = windowsEnv();

    expect(env['SystemRoot']).toBe('C:\\Windows');
    expect(env['SystemDrive']).toBe('C:');
    expect(env['PATH']).toContain('C:\\Windows\\System32');
  });

  it('宿主没有 SystemRoot 时也不留空', () => {
    const env = windowsEnv({ env: {} });

    expect(env['SystemRoot']).toBe('C:\\Windows');
    expect(env['PATH']).toContain('C:\\Windows\\System32');
  });

  it('临时区取传入的那个——沙箱策略已经把它列为可写例外', () => {
    const env = windowsEnv();

    expect(env['TEMP']).toBe('C:\\Temp');
    expect(env['TMP']).toBe('C:\\Temp');
  });

  it('系统自带的 PowerShell 落点与当前 Node 都在 PATH 里', () => {
    const env = windowsEnv();

    // 兜底那个壳就住这儿（D-W1）；载荷里再调一次 `powershell` 也要找得到。
    expect(env['PATH']).toContain('C:\\Windows\\System32\\WindowsPowerShell\\v1.0');
    expect(env['PATH']).toContain('C:\\Program Files\\Topos\\node');
  });

  it('宿主 PATH 原样保留，一段不筛', () => {
    const env = windowsEnv();

    expect(env['PATH']).toContain('C:\\Program Files\\Git\\cmd');
    expect(env['PATH']).toContain('C:\\Program Files\\nodejs');
    // 名单外的目录此前会被整段丢掉——Windows 上那正是 `%LOCALAPPDATA%\Microsoft\
    // WindowsApps`、Chocolatey 的 shim 目录、以及用户自己装的一切消失的地方。
    expect(env['PATH']).toContain('C:\\nope');
  });

  it('路径类的用户目录键要拷：砍掉它们只是让 git / npm 坏掉', () => {
    const env = windowsEnv();

    expect(env['USERPROFILE']).toBe('C:\\Users\\me');
    expect(env['APPDATA']).toBe('C:\\Users\\me\\AppData\\Roaming');
    expect(env['LOCALAPPDATA']).toBe('C:\\Users\\me\\AppData\\Local');
    expect(env['HOMEDRIVE']).toBe('C:');
    expect(env['HOMEPATH']).toBe('\\Users\\me');
  });

  /**
   * **语言环境从 argv 挪到了这张表**（`topos-windows-runnable` D-W6）：被消费的那个
   * 受限令牌 runner 没有 `--setenv`，它把自己的环境原样传给子进程。
   *
   * 这一条是承重的（`topos-sandbox` D6.1）：整套 stderr 归因建立在匹配英文诊断上，
   * 而 `strerror()` 按语言环境返回本地化消息——中文系统上拒绝方言与致命签名会
   * **同时**失效，这台机器上的归因能力整体归零。
   */
  it('固定语言环境在表里——沙箱那边发不了 --setenv 了', () => {
    const env = windowsEnv();

    expect(env['LC_ALL']).toBe('C');
    expect(env['LC_MESSAGES']).toBe('C');
  });

  it('凭证一个都不进：整张表里不许出现那个值', () => {
    const env = windowsEnv();

    expect(Object.values(env)).not.toContain('super-secret');
    for (const name of [
      'API_TOKEN',
      'AWS_SECRET_ACCESS_KEY',
      'TOPOS_MODEL_API_KEY',
      'GITHUB_PASSWORD',
      'MY_KEYCHAIN',
    ]) {
      expect(env[name]).toBeUndefined();
    }
  });

  it('宿主表里多出来的东西一律原样带过去——Windows 侧同一条纪律', () => {
    const env = windowsEnv({ env: { ...HOST, RANDOM_HOST_THING: 'x' } });

    expect(env['RANDOM_HOST_THING']).toBe('x');
  });

  /**
   * Python 内置不了（几十 MB 起、且平台差异大），所以只能**探宿主装没装**。
   * 探的口子与 git / node 完全同一个，不另开一条。
   */
  it('python 也在探测名单里：内置不了就只能用宿主那份', () => {
    const env = windowsEnv({
      env: { ...HOST, PATH: `${HOST.PATH};C:\\Python312` },
      isExecutable: (file: string) => PRESENT.has(file) || file === 'C:\\Python312\\python.exe',
    });

    expect(env['PATH']).toContain('C:\\Python312');
  });

  it('清单在 Windows 上也给：模型撞墙与否，靠的是这条', () => {
    const env = windowsEnv();

    const runtimes = new Map(
      (env[AGENT_RUNTIMES_ENV] ?? '').split(';').map((entry) => {
        const at = entry.indexOf('=');
        return [entry.slice(0, at), entry.slice(at + 1)] as const;
      }),
    );
    expect(runtimes.get('git')).toBe('C:\\Program Files\\Git\\cmd\\git.exe');
    expect(runtimes.get('python3')).toBe(RUNTIME_ABSENT);
  });

  /**
   * **`nodeDir` 的缺省一直只写在注释里。** 入参文档说「缺省取 `process.execPath`」，
   * 而实现直接用了 `input.nodeDir`——两个真实调用方（命令行的 `runtime.ts`、桌面的
   * `run-driver.ts`）都不传它，于是**捆绑的那份 Node 从来没进过 PATH**，在哪个平台
   * 上都没有。这条盯住那个缺省真的存在。
   */
  it('不传 nodeDir 时取 Node 本体所在目录，而不是悄悄少一段 PATH', () => {
    const env = windowsEnv({
      nodeDir: undefined,
      nodeExecPath: 'C:\\Program Files\\Topos\\topos-host.exe',
    });

    expect(env['PATH']).toContain('C:\\Program Files\\Topos');
  });
});

/**
 * **子进程要能起得来，光有 `PATH` 不够。**
 *
 * 用户实测（Windows 真机）里有一整串失败，根子都在这张表少了几个键，而不是在沙箱：
 *
 *  - `'jest' is not recognized`、`npm` 解析不到 —— Windows 上 `npm` / `npx` /
 *    `node_modules\.bin\*` **全是批处理**（`.cmd`），按裸名解析要靠 `PATHEXT`。
 *    这张表里没有它，于是壳只认带后缀的全名，模型只能退回
 *    `node node_modules/jest/bin/jest.js`。
 *  - `npm.cmd` 自己第一件事就是起 `cmd.exe`，靠的是 `COMSPEC`；Node 的
 *    `spawn(..., { shell: true })` 读的也是它。
 *  - `Get-NetTCPConnection` 一类 cmdlet 住在**模块**里，模块自动加载走
 *    `PSModulePath`。
 *
 * 判据仍是 D-W4 那条：**键要逐个列名**。下面这些要么由 `SystemRoot` 确定性构造
 * （不猜、不搜），要么从宿主表按名拷——没有一个是"整表带过去"。
 */
describe('Windows 环境表：批处理与模块解析所需的那几个键', () => {
  it('PATHEXT 在表里——没有它 npm / npx / .bin 下的批处理按裸名一个都解析不到', () => {
    const env = windowsEnv();

    const extensions = (env['PATHEXT'] ?? '').toUpperCase().split(';');
    expect(extensions).toContain('.CMD');
    expect(extensions).toContain('.BAT');
    expect(extensions).toContain('.EXE');
  });

  it('宿主自己配过 PATHEXT 时以宿主的为准——那台机器上装了什么后缀我们不比它清楚', () => {
    const env = windowsEnv({ env: { ...HOST, PATHEXT: '.COM;.EXE;.CMD;.PY' } });

    expect(env['PATHEXT']).toBe('.COM;.EXE;.CMD;.PY');
  });

  it('COMSPEC 由 SystemRoot 确定性构造——npm.cmd 起的第一个进程就是它', () => {
    const env = windowsEnv();

    expect(env['COMSPEC']).toBe('C:\\Windows\\System32\\cmd.exe');
  });

  it('PSModulePath 指向系统模块目录——不然模块里的 cmdlet 自动加载不出来', () => {
    const env = windowsEnv();

    expect(env['PSModulePath']).toBe('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules');
  });

  /**
   * 这三个是**拷**不是造：只有宿主知道这台机器是 x64 还是 arm64、有几个核、
   * `Program Files` 被搬到了哪个盘。造一个缺省等于替部署方猜。
   */
  it('架构 / 核数 / Program Files 从宿主按名拷，宿主没有就没有', () => {
    const env = windowsEnv({
      env: {
        ...HOST,
        PROCESSOR_ARCHITECTURE: 'AMD64',
        NUMBER_OF_PROCESSORS: '16',
        ProgramFiles: 'C:\\Program Files',
        ProgramData: 'C:\\ProgramData',
      },
    });

    expect(env['PROCESSOR_ARCHITECTURE']).toBe('AMD64');
    expect(env['NUMBER_OF_PROCESSORS']).toBe('16');
    expect(env['ProgramFiles']).toBe('C:\\Program Files');
    expect(env['ProgramData']).toBe('C:\\ProgramData');
  });

  it('POSIX 侧一个都不许多——这几个键是 Windows 的方言', () => {
    const env = posixEnv();

    for (const name of ['PATHEXT', 'COMSPEC', 'PSModulePath']) {
      expect(env[name]).toBeUndefined();
    }
  });
});

/**
 * **别名这一步真的写盘了吗。**
 *
 * 上面每一条都注入了 `linkNode` 替身——那是对的（用例不该碰真实的 `~/.topos`），
 * 但代价是缺省实现 `linkBundledNode` 一条断言都没有。变异检验确认过这个洞：
 * 把它整个换成 `return binDir`（**一个字节都不写**），全仓 3388 条用例**一条都不红**。
 * 而它是这张表里唯一有副作用的一步，且失败被自己的 `catch` 全咽了——写不成时
 * 上层看到的与写成了一模一样。
 *
 * 因此这一组**不注入替身**，把 `homeDir` 指到一个临时目录上，断言盘上真的多了
 * 什么、内容是什么。别名的落点由 `path.win32` / `path.posix` 算，两条分支各测一条。
 */
describe('捆绑的 Node 别名：缺省实现真的在盘上留下东西', () => {
  const made: string[] = [];

  function tempHome(): string {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'topos-agent-env-'));
    made.push(home);
    return home;
  }

  afterEach(() => {
    for (const dir of made.splice(0)) {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  });

  /**
   * **别名的落点由 `path.win32.join` 算，而用例跑在 macOS 上**：算出来的
   * `C:\Users\me\.topos\bin` 在 POSIX 眼里是**一段文件名里含反斜杠的相对路径**，
   * `mkdirSync` 会把它原样造在 `process.cwd()` 底下。这正是本文件此前污染包根的
   * 那条路（`\Users\<me>\.topos\bin\node.cmd` 进了 `git status`）。
   *
   * 因此把 cwd 挪进一个临时目录再跑：**行为一个字节都没改**（仍然是缺省实现在真的
   * 写盘），落点却回到了临时区。换成"再注入一个替身"就等于把这条分支重新变回
   * 零断言，那是这一组存在的理由本身。
   */
  function inDir<T>(dir: string, body: () => T): T {
    const before = process.cwd();
    process.chdir(dir);
    try {
      return body();
    } finally {
      process.chdir(before);
    }
  }

  it('Windows 上落一份 node.cmd，内容是转发到那份 Node 本体的批处理', () => {
    const sandbox = tempHome();
    const target = 'C:\\Program Files\\Topos\\topos-host.exe';
    const home = 'C:\\Users\\me';

    const env = inDir(sandbox, () =>
      buildAgentProcessEnv({
        platform: 'win32',
        env: HOST,
        tempDir: 'C:\\Temp',
        homeDir: home,
        nodeExecPath: target,
        isExecutable: (file: string) => PRESENT.has(file),
      }),
    );

    const binDir = path.win32.join(home, '.topos', 'bin');
    // 内容不是"随便写点什么"：`%*` 缺了它，别名转发不了参数，`node -e ...` 当场哑掉。
    expect(fs.readFileSync(path.join(sandbox, `${binDir}\\node.cmd`), 'utf8')).toBe(
      `@"${target}" %*\r\n`,
    );
    // 写成了还得挂上 PATH——写在盘上而没人找得到它，与没写是同一件事。
    expect(env['PATH']).toContain(binDir);
  });

  it('POSIX 上落一条指向那份 Node 本体的符号链接', () => {
    const home = tempHome();

    const env = buildAgentProcessEnv({
      platform: 'darwin',
      env: POSIX_HOST,
      tempDir: '/private/var/folders/tmp',
      homeDir: home,
      nodeExecPath: BUNDLED_NODE,
      isExecutable: (file: string) => POSIX_PRESENT.has(file),
    });

    const binDir = path.posix.join(home, '.topos', 'bin');
    expect(fs.readlinkSync(path.posix.join(binDir, 'node'))).toBe(BUNDLED_NODE);
    expect(pathDirs(env)).toContain(binDir);
  });

  /**
   * **写不成不许把装配带走。** `catch` 咽掉异常是对的（只读的家目录、被策略禁掉的
   * 符号链接、磁盘满，哪一种都不该让 agent 起不来），但"咽掉之后会怎样"此前没人测：
   * 少一段 PATH，而不是抛。把落点做成一个**文件**，`mkdirSync` 必然失败。
   */
  it('别名建不成时只是少一段 PATH，不抛', () => {
    const home = tempHome();
    fs.writeFileSync(path.join(home, '.topos'), '我是个文件，不是目录\n');

    const env = buildAgentProcessEnv({
      platform: 'darwin',
      env: POSIX_HOST,
      tempDir: '/private/var/folders/tmp',
      homeDir: home,
      nodeExecPath: BUNDLED_NODE,
      isExecutable: (file: string) => POSIX_PRESENT.has(file),
    });

    expect(pathDirs(env)).not.toContain(path.posix.join(home, '.topos', 'bin'));
    // 对照：其余的 PATH 一段不少——降级降的是别名这一段，不是整张表。
    expect(pathDirs(env)).toContain('/usr/bin');
  });
});

/**
 * **擦除式**（`topos-sandbox-consent` A7）：整份宿主环境表**减去**说得清为什么要减的
 * 那些，而不是从中挑几个键出来。
 *
 * ## 为什么这一刀值得单开一节
 *
 * 白名单**必然漏**，而漏掉的现象从来不是报错——是「命令莫名其妙跑不起来」。
 * 用户 Windows 实测里模型调 node 试了五次才成，根因就是 `PATHEXT` 不在白名单上：
 * PowerShell 把 `.exe` 当"文档"、走 `UseShellExecute`、于是 stdout 重定向不了。
 * 漏一个键补一段探测代码，是这个失败模式的**症状治疗**，不是解药。
 *
 * 擦除式没有这个失败模式：默认全给，只减去说得清为什么要减的那些。
 * 上游（DSH `packages/subprocess/src/index.ts:44,60-66`）的注释原话是
 * 「PATH、HOME、locale、proxy 都留着，**所以子 CLI 正常跑**」。
 *
 * ## 减掉的只有两类，各自的理由都要经得起问
 *
 *  1. **名字像凭证的**（{@link CREDENTIAL_KEY_PATTERN}）——`topos-sandbox` D10 的底线。
 *     受限进程读到一个攻击者写的文件、再把 `TOPOS_MODEL_API_KEY` 发出去，
 *     这条泄漏路径不会有任何测试变红，只能靠这道闸。
 *  2. **我们自己的命名空间 `TOPOS_*`**——与上游擦 `DSH_*` 一字不差。宿主配置不是
 *     子进程的事，且它里头躺着端点、数据根、团队名这些不该外泄的部署事实。
 */
describe('受限进程的环境表是擦除式，不是白名单', () => {
  /** 白名单永远补不齐的那一类：代理、JDK、语言工具链，一个都不在任何名单上。 */
  const EXTRA_HOST = {
    JAVA_HOME: '/opt/java/current',
    HTTPS_PROXY: 'http://ip:port',
    NO_PROXY: 'localhost,127.0.0.1',
    CARGO_HOME: '/Users/me/.cargo',
  };

  it('说不清为什么要减的键一律留着——子 CLI 才跑得正常', () => {
    const env = posixEnv({ env: { ...POSIX_HOST, ...EXTRA_HOST } });

    expect(env['JAVA_HOME']).toBe('/opt/java/current');
    expect(env['HTTPS_PROXY']).toBe('http://ip:port');
    expect(env['NO_PROXY']).toBe('localhost,127.0.0.1');
    expect(env['CARGO_HOME']).toBe('/Users/me/.cargo');
  });

  /**
   * **探测过的六个运行时不是全世界。** 白名单时代宿主 `PATH` 要先被
   * `keptDir` 筛一遍——目录里没装 node/npm/npx/python/python3/git 就整段丢掉，
   * 于是 cargo、go、rustup、pipx、用户自己的 `~/bin` 全部人间蒸发，
   * 而模型看到的只是 `command not found`。
   */
  it('宿主 PATH 上的目录一段不少——名单外的工具链正是这么消失的', () => {
    const env = posixEnv({
      env: { ...POSIX_HOST, PATH: `${NVM_BIN}:/Users/me/.cargo/bin:/usr/bin` },
    });

    expect(pathDirs(env)).toContain('/Users/me/.cargo/bin');
  });

  /**
   * **D10 的底线，放开白名单不等于放开它。**
   *
   * 宿主环境里真的躺着 `TOPOS_MODEL_API_KEY`（命令行的唯一配置入口就是它，
   * 见 `topos-cli/src/commands/config.ts`）。擦除式把「默认不给」翻成了
   * 「默认全给」，这一条就是那个翻转唯一不许波及的地方。
   */
  it('凭证形状的键名一个都不许到达子进程', () => {
    const env = posixEnv({
      env: {
        ...POSIX_HOST,
        GITHUB_TOKEN: 'super-secret',
        PGPASSWORD: 'super-secret',
        MY_CLIENT_SECRET: 'super-secret',
        npm_config__authToken: 'super-secret',
        GCM_CREDENTIAL_STORE: 'super-secret',
      },
    });

    expect(Object.values(env)).not.toContain('super-secret');
    expect(env['TOPOS_MODEL_API_KEY']).toBeUndefined();
    expect(env['GITHUB_TOKEN']).toBeUndefined();
    expect(env['PGPASSWORD']).toBeUndefined();
    expect(env['MY_CLIENT_SECRET']).toBeUndefined();
    expect(env['npm_config__authToken']).toBeUndefined();
    expect(env['GCM_CREDENTIAL_STORE']).toBeUndefined();
  });

  /**
   * **误伤是刻意认下的代价。** `/key/i` 会命中 `MONKEY_PATCH` 这种与凭证无关的名字。
   * 两侧的后果不对称到不需要犹豫：误伤 = 子进程少一个变量；漏擦 = 密钥外发。
   * 上游认这个代价，我们也认——但要**说出来并钉住**，否则它会在某天被当成 bug"修好"，
   * 而修法多半是把正则改成 `/^.*_KEY$/` 一类，那一刀同时放走 `AWS_SECRET_ACCESS_KEY`。
   */
  it('宁可误伤：名字里含 key 的普通变量也一并擦掉', () => {
    const env = posixEnv({ env: { ...POSIX_HOST, MONKEY_PATCH: 'on' } });

    expect(env['MONKEY_PATCH']).toBeUndefined();
  });

  /**
   * 逐个查过：全仓 `TOPOS_*` 的读取方**没有一个在子进程里**——命令行 dispatch、
   * host main、core 装配点，全部读宿主自己的 `process.env`。派生运行是同进程的，
   * 沙箱后端的模式由 argv 传（`--ro` / `--rw` / 策略正文），不走环境变量。
   * 所以整个前缀擦掉，没有任何东西会因此到不了。
   */
  it('自家 TOPOS_* 前缀整个不下发——宿主配置不是子进程的事', () => {
    const env = posixEnv({
      env: {
        ...POSIX_HOST,
        TOPOS_HOME: '/Users/me/.topos',
        TOPOS_FIXTURE_GATE: '发布组',
        TOPOS_SANDBOX_MODE: 'workspace-write',
        topos_model_base_url: 'http://ip:port',
      },
    });

    expect(env['TOPOS_HOME']).toBeUndefined();
    expect(env['TOPOS_FIXTURE_GATE']).toBeUndefined();
    expect(env['TOPOS_SANDBOX_MODE']).toBeUndefined();
    // 大小写不敏感：Windows 的环境变量名不区分大小写，正则也不许区分。
    expect(env['topos_model_base_url']).toBeUndefined();
  });

  /**
   * **`TOPOS_RUNTIMES` 是我们写进去的事实广播，不是宿主配置。** 前缀擦除若发生在
   * 显式键之后，它会连自己一起擦掉——而那个后果无声：模型看到的是一格空的，
   * 于是回到「有 node 就有 npm」的常识去撞（实测过十四次调用那一回）。
   */
  it('TOPOS_RUNTIMES 留着，且宿主伪造的那一份盖不过我们算出来的', () => {
    const env = posixEnv({
      env: { ...POSIX_HOST, [AGENT_RUNTIMES_ENV]: 'node=/tmp/impostor' },
    });

    expect(runtimesOf(env).get('node')).toBe(`${NVM_BIN}/node`);
  });

  /**
   * **显式键必须压过继承**。合并方向写反了不会报错：临时区退回宿主那一个
   * （沙箱没把它列为可写例外，于是每一次写临时文件都被内核拦下），语言环境退回
   * 宿主的中文（`strerror()` 返回本地化消息 → 拒绝方言与致命签名同时失效，
   * 这台机器上的归因能力整体归零，见 `exec/locale.ts`）。
   */
  it('显式键压过继承：宿主的 TEMP 与 LC_ALL 盖不掉我们算出来的那一份', () => {
    const env = windowsEnv({
      env: { ...HOST, TEMP: 'C:\\host-temp', TMP: 'C:\\host-temp', LC_ALL: 'zh_CN.UTF-8' },
    });

    expect(env['TEMP']).toBe('C:\\Temp');
    expect(env['TMP']).toBe('C:\\Temp');
    expect(env['LC_ALL']).toBe('C');
  });

  it('POSIX 侧同理：宿主的 TMPDIR 与 PATH 都盖不掉算出来的那一份', () => {
    const env = posixEnv({ env: { ...POSIX_HOST, TMPDIR: '/Users/me/tmp' } });

    expect(env['TMPDIR']).toBe('/private/var/folders/tmp');
    // 算出来的 PATH 里有系统目录与别名段，宿主原样那份两者都没有。
    expect(pathDirs(env)).toContain('/usr/bin');
    expect(pathDirs(env)).toContain(ALIAS_DIR);
  });
});

/**
 * **Windows 视角：那张表少一个键，用户看到的是「调 node 试了五次才成」。**
 *
 * 这不是假想。实测链条是：`PATHEXT` 不在白名单 → PowerShell 按裸名找不到程序、
 * 把 `.exe` 当"文档" → 走 `UseShellExecute` → **stdout 重定向不了**，于是我们既
 * 读不到输出也判不出失败原因，模型只能换写法重试。
 */
describe('Windows：宿主那份 PATHEXT 确实到达了子进程', () => {
  it('宿主配的每一个后缀都原样到达——批处理按裸名解析的唯一依据就是它', () => {
    const env = windowsEnv({
      env: { ...HOST, PATHEXT: '.COM;.EXE;.BAT;.CMD;.VBS;.JS;.MSC;.PY;.PS1' },
    });

    const extensions = (env['PATHEXT'] ?? '').split(';');
    // `.CMD` 是承重的那一个：npm / npx / node_modules\.bin\* 全是批处理。
    expect(extensions).toContain('.CMD');
    // 宿主装了什么（`.PY` / `.PS1`）我们不比它清楚，一个都不许丢。
    expect(extensions).toContain('.PY');
    expect(extensions).toContain('.PS1');
  });

  /**
   * **宿主自己的 PowerShell 模块目录不许被我们抹掉。** 白名单时代 `PSModulePath`
   * 被整个改写成「只给系统那一条」，理由是"整表继承与不合并 `process.env` 打架"
   * ——那个理由随白名单一起作废了，而抹掉的后果是用户装的模块在受限进程里全没了。
   * 系统那一条仍要保证在场：宿主根本没配这个变量时，模块里的 cmdlet 自动加载不出来。
   */
  it('宿主的 PSModulePath 留着，系统模块目录另外保证在场', () => {
    const userModules = 'C:\\Users\\me\\Documents\\PowerShell\\Modules';
    const env = windowsEnv({ env: { ...HOST, PSModulePath: userModules } });

    const entries = (env['PSModulePath'] ?? '').split(';');
    expect(entries).toContain(userModules);
    expect(entries).toContain('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules');
  });
});

/**
 * **Python 在 Windows 上的默认编码。**
 *
 * 整条链路按 UTF-8 解（`node/process-runner.ts` 的 `StringDecoder('utf8')`），
 * PowerShell 那一端已经由前奏钉住（`tools/bash.ts`）。剩下的缺口是**模型起的那些
 * native 进程**，其中最常见、也最会说中文的是 Python：它在 Windows 上
 *
 *  - `print()` 到管道时用 `locale.getpreferredencoding()`（中文系统 = CP936），
 *  - `open()` 不给 `encoding=` 时同样用它。
 *
 * 于是模型跑一段脚本、打印一行中文，回到这一侧就是替换字符；它写出去的文件也是
 * GBK，下一次 `Read` 再解一次同样的损失。两个变量各堵一头，且都是 Python 官方
 * 提供的开关，不是我们发明的旁门：`PYTHONUTF8=1` 是 PEP 540 的 UTF-8 模式
 * （管 `open()` 与标准流），`PYTHONIOENCODING` 只管标准流——**两个都给**是因为
 * 前者在 3.7 以下不存在，而那样的解释器在企业 Windows 上真的还在跑。
 *
 * ## 为什么不顺手给 POSIX 也加上
 *
 * 那一侧没有这个失败：locale 本来就是 UTF-8，而受限进程的 `LC_ALL=C` 会触发
 * PEP 538 的 locale 强制（`C` → `C.UTF-8`）。加一条无病呻吟的环境变量，换来的是
 * 一个"两个平台行为为什么不一样"的问题；真出了事再加，那时有现场。
 */
describe('Windows：native 进程的默认编码也钉成 UTF-8', () => {
  it('Python 的两个编码开关都在，且都是 UTF-8', () => {
    const env = windowsEnv();

    expect({ utf8: env['PYTHONUTF8'], io: env['PYTHONIOENCODING'] }).toEqual({
      utf8: '1',
      io: 'utf-8',
    });
  });

  it('宿主自己配过就以宿主的为准——这是缺省，不是强制', () => {
    // 一个真的要读 GBK 的用户必须有办法说出口。他在宿主环境里设的那份原样带过去。
    const env = windowsEnv({ env: { PYTHONUTF8: '0', PYTHONIOENCODING: 'gbk' } });

    expect({ utf8: env['PYTHONUTF8'], io: env['PYTHONIOENCODING'] }).toEqual({
      utf8: '0',
      io: 'gbk',
    });
  });

  it('POSIX 那一侧一个都不加', () => {
    const env = posixEnv();

    expect({ utf8: env['PYTHONUTF8'], io: env['PYTHONIOENCODING'] }).toEqual({
      utf8: undefined,
      io: undefined,
    });
  });
});
