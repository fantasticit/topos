/**
 * 受限进程的环境表（`topos-sandbox-consent` A7 / `topos-windows-runnable` D-W4）。
 *
 * **擦除式，不是白名单**：拿整份宿主环境表，**减去**说得清为什么要减的那两类，
 * 剩下的原样交给子进程；我们自己算得出来的那几个键再覆盖上去。
 *
 * ## 为什么从白名单翻过来
 *
 * 白名单**必然漏**，而漏掉的现象从来不是报错——是「命令莫名其妙跑不起来」。
 * 用户 Windows 实测里模型调 node **试了五次才成**，根因是 `PATHEXT` 不在白名单上：
 * PowerShell 按裸名找不到程序、把 `.exe` 当"文档"、于是走 `UseShellExecute`，
 * 而那条路上 **stdout 重定向不了**。补一个键、写一段探测，是症状治疗；下一个漏掉的
 * 键（`JAVA_HOME`、公司代理、cargo/pipx 的 shim、npm 的 cache 落点）还在排队。
 *
 * 擦除式没有这个失败模式。上游（DSH `packages/subprocess/src/index.ts:44,60-66`）
 * 的注释原话是：**PATH、HOME、locale、proxy 都留着，所以子 CLI 正常跑。**
 *
 * ## 减掉的只有两类，各自的理由都要经得起问
 *
 *  1. **名字像凭证的**（{@link CREDENTIAL_KEY_PATTERN}）——`topos-sandbox` D10 的底线。
 *     受限进程读到一个攻击者写的文件、再把 `TOPOS_MODEL_API_KEY` 发到任意位置，
 *     这条泄漏路径**不会有任何测试变红**，只能靠这道闸。默认从「不给」翻成「全给」，
 *     这一条是唯一不许跟着翻的地方。
 *  2. **我们自己的命名空间 `TOPOS_*`**（{@link OWN_NAMESPACE_PATTERN}）——与上游擦
 *     `DSH_*` 一字不差。逐个查过：全仓 `TOPOS_*` 的读取方**没有一个在子进程里**
 *     （命令行 dispatch、host main、core 装配点，读的都是宿主自己的 `process.env`；
 *     派生运行与插件同进程；沙箱后端的模式走 argv 与策略正文，不走环境变量）。
 *     擦掉整个前缀不会让任何东西变成到不了，而留着等于把端点、数据根、成员组名
 *     这些部署事实交给模型。
 *
 * 例外只有一个：{@link AGENT_RUNTIMES_ENV}（`TOPOS_RUNTIMES`）是**我们写进去的**
 * 事实广播，不是宿主配置。因此前缀擦除只作用于**继承来的那一半**，显式键覆盖在其后。
 *
 * ## 误伤是刻意认下的代价
 *
 * `/key/i` 会命中 `MONKEY_PATCH` 这类与凭证无关的名字。两侧后果不对称到不需要犹豫：
 * 误伤 = 子进程少一个变量；漏擦 = 密钥外发。上游认这个代价，这里也认。
 * **不许**把它"修好"成 `/^.*_KEY$/` 一类的精确形状——那一刀同时放走
 * `AWS_SECRET_ACCESS_KEY` 与 `npm_config__authToken`。
 *
 * 反方向也刻意没做：`auth` 没有进这条正则，因为它会连 `GIT_AUTHOR_NAME` /
 * `GIT_AUTHOR_EMAIL` 一起擦掉，而那两个是子进程里 `git commit` 真的要读的东西。
 *
 * ## 这不违反「运行器不合并 `process.env`」
 *
 * `topos-sandbox` D10 与运行器契约管的是**运行器**：传进去的 `env` 就是完整表，
 * `node/process-runner.ts` 一个键都不许自己加。**造这张表的是组合根**，它当然可以
 * 拿宿主环境当来源——分歧只在「拿多少」，而不在「谁说了算」。
 *
 * ## 显式覆盖的那几个键，逐条都有理由
 *
 *  - **`PATH`**：宿主那份原样保留（用户机器上 `python3` 解析到哪个 venv，受限进程里
 *    就该解析到同一个），另外**补**三段——系统目录（没有它们 `ls`/`grep` 一个都不在）、
 *    POSIX 上几个常见落点（**GUI 启动的应用拿不到你 shell 的 `PATH`**：launchd 交给
 *    `.app` 的是 `/usr/bin:/bin:/usr/sbin:/sbin`，homebrew / nvm / pyenv 一个都不在
 *    里头，这是「装了 python 却用不了」的绝大多数成因）、以及捆绑那份 Node 的别名段。
 *  - **临时区**（`TMPDIR` / `TEMP` / `TMP`）：必须是沙箱**授权过**的那个目录。退回宿主
 *    那一个的后果是每一次写临时文件都被内核拦下。
 *  - **语言环境**：Windows 的受限令牌启动器把自己的环境原样传给子进程，命令行上没有
 *    `--setenv`（D-W6），所以 `LC_ALL` / `LC_MESSAGES` 只能从这张表进去。它是承重的：
 *    `strerror()` 按语言环境返回本地化消息，中文系统上**拒绝方言与致命签名同时失效**
 *    （`exec/locale.ts`）。它管得住走 CRT 的工具，管不住 Win32 自己的错误文本。
 *  - **Windows 的 `SystemRoot` / `COMSPEC`**：由 `SystemRoot` **确定性构造**，不去
 *    `PATH` 里搜（`agent-shell.ts` D-W1 同一条纪律：能改 `PATH` 的人不该能改
 *    `npm.cmd` 起的是谁）。宿主没配 `SystemRoot` 时仍要给得出一个值，否则连
 *    `cmd.exe` 都找不到。
 *  - **`PSModulePath`**：宿主那份**留着**（抹掉等于用户装的模块在受限进程里全没了），
 *    另外保证系统那一条在场——宿主根本没配时，模块里的 cmdlet 自动加载不出来。
 *
 * ## 模型怎么知道自己手上有什么
 *
 * `TOPOS_RUNTIMES` 逐条如实写明每个运行时**解析到哪个文件、或者根本没有**。
 *
 * 这一条是承重的。我们打包的那份 Node 是光的：能 `node x.js`，**不能 `npx tsx`**
 * ——没有全局包、没有 npm。不说出来，模型会照着「有 node 就有 npm」的常识一路撞
 * （实测过：十四次调用、一路 `npx: command not found`，最后把插件资产装错了地方，
 * 全程没有任何一处报错）。Python 更直接：内置不了，这台机器上没有就是没有。
 *
 * **它只是把事实放进环境表，并不保证模型会去读。** 真正让它主动看一眼的那句话
 * 在提示词里（`prompts/20-tools.md` 一级），那半边不在本文件的职责内。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CONFINED_LOCALE_ENV } from '../exec/locale.js';

/**
 * 键名像凭证的一律不带过去。**这是 D10 唯一的落地点。**
 *
 * 白名单时代它是不可达的死代码（宿主表里的键本来就进不来），一份独立评审据此
 * 指出过这一点，那个观察是对的。**改成擦除式之后它成了承重结构**：宿主环境里
 * 真的躺着 `TOPOS_MODEL_API_KEY`、`AWS_SECRET_ACCESS_KEY`、`GITHUB_TOKEN`，
 * 而默认已经从「不给」翻成了「全给」。
 *
 * 它同时仍守着那个未来的编辑：有人往显式覆盖的键里加一个像凭证的名字，
 * 闸门在最后一道，照样拦得下来。
 *
 * 取值比上游（`/KEY|PASSWORD|SECRET|TOKEN/i`）多一个 `credential`，是严格收紧。
 * 误伤与不加 `auth` 的理由都写在文件头，那两条都不是随手定的。
 */
export const CREDENTIAL_KEY_PATTERN = /key|token|secret|password|credential/i;

/**
 * 我们自己的命名空间，与上游擦 `DSH_*` 同一条。**大小写不敏感**：Windows 的
 * 环境变量名不区分大小写，只擦大写形态等于留了一道后门。
 *
 * 它只作用于**继承来的那一半**——`TOPOS_RUNTIMES` 是我们写进去的事实广播，
 * 覆盖发生在擦除之后（见 {@link finish}）。
 */
export const OWN_NAMESPACE_PATTERN = /^topos_/i;

/**
 * 关心的运行时。**这一份名单同时是两件事**：
 *
 *  1. {@link POSIX_RUNTIME_DIRS} 那几个固定落点里**真的装着**其中之一，它才进 `PATH`；
 *  2. 装没装成，逐条如实写进 {@link AGENT_RUNTIMES_ENV} 交给模型。
 *
 * 两处分开写必然漂移：探测放行了某个目录，而告诉模型的清单里没有它，模型于是
 * 不去用一个它其实有的东西——反过来更糟，清单说有而 PATH 上没有，它会一路撞。
 *
 * **它已经不再筛宿主自己的 `PATH`。** 那是白名单时代的做法，代价是名单外的一切
 * （cargo、go、pipx、用户自己的 `~/bin`）整段消失，而现象只是 `command not found`。
 */
export const RUNTIME_NAMES = ['node', 'npm', 'npx', 'python3', 'python', 'git'] as const;

/** 清单里「这张 `PATH` 上没有」的写法。**必须说出来**，否则模型只能靠撞墙发现。 */
export const RUNTIME_ABSENT = 'absent';

/** 同一件事在给模型读的清单里的说法；结语引用的也是这一个，两处不会漂开。 */
export const RUNTIME_ABSENT_TEXT = '未找到';

/** 运行时清单落在这个键上。 */
export const AGENT_RUNTIMES_ENV = 'TOPOS_RUNTIMES';

/**
 * 没人给环境表时，提示词里那一格说什么。**不编事实**：说不知道。
 *
 * 措辞里刻意不出现「清单」——这一格缺席时，前后文没有任何一处在讲一份清单，
 * 说「清单不可用」等于指着一个不存在的东西。
 */
export const RUNTIME_INVENTORY_UNKNOWN =
  '尚未探测本机可用的命令。使用某个命令前，先用 `command -v` 等方式确认它存在，' +
  '不按「有 node 就有 npm」这类常识推断。';

/**
 * 清单前后那两句话。**随清单一起出现或消失**：它们讲的是「这份清单怎么读」，
 * 清单不在场时这两句就是在描述一个不存在的东西，因此不能写死在提示词节里。
 */
const INVENTORY_PREFACE = '以下为运行开始时的探测结果：';
const INVENTORY_RULES =
  `标为「${RUNTIME_ABSENT_TEXT}」的命令不在当前运行环境的 PATH 中，可能装在别处。` +
  '带绝对路径的直接使用，无需再次验证。未列出的命令先探测再使用。' +
  '所需命令缺失时，告诉用户缺少什么，或请用户提供路径，不自行安装。';

/**
 * 把 {@link AGENT_RUNTIMES_ENV} 那串键值**摊成给模型读的清单**。
 *
 * ## 为什么必须有这个函数
 *
 * 探测结果此前只写进子进程的环境表，而提示词里那句话是「这台机器上有什么，看
 * `TOPOS_RUNTIMES`」——**模型看不了环境变量**。它要么先花一次 `Bash` 去 `echo`
 * （而它常常在还没跑任何命令时就要决定"能不能做这件事"），要么把那串大写字母
 * 当成一个文件去读。实测到的正是后者：模型报「`TOPOS_RUNTIMES` 缺失，无法确认
 * node / npm / python / git 是否可用」，然后停在那里等用户，而这台机器上
 * node 与 npm 都装着。
 *
 * 事实早就探到了，缺的只是把它**摆进模型第一眼就能看见的地方**。
 *
 * 解析刻意宽松（认不出的段落原样跳过）：这串是我们自己写的，但老会话、老 sidecar
 * 写下的格式可能与今天不同，为一段没解析出来的清单让整份系统提示词装不出来，
 * 代价与收益完全不成比例。
 */
export function describeRuntimeInventory(raw: string | undefined): string {
  const entries = (raw ?? '')
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '')
    .map((part) => {
      const at = part.indexOf('=');
      return at < 0 ? undefined : { name: part.slice(0, at), where: part.slice(at + 1) };
    })
    .filter((entry): entry is { name: string; where: string } => entry !== undefined);
  if (entries.length === 0) {
    return RUNTIME_INVENTORY_UNKNOWN;
  }
  const lines = entries.map((entry) =>
    entry.where === RUNTIME_ABSENT
      ? `- ${entry.name}：${RUNTIME_ABSENT_TEXT}`
      : `- ${entry.name}：${entry.where}`,
  );
  return [INVENTORY_PREFACE, ...lines, INVENTORY_RULES].join('\n');
}

/** Windows 上这几个运行时的可执行文件名。`npm` / `npx` 是批处理，不是 `.exe`。 */
const WINDOWS_EXECUTABLES: Readonly<Record<string, string>> = Object.freeze({
  node: 'node.exe',
  npm: 'npm.cmd',
  npx: 'npx.cmd',
  python3: 'python3.exe',
  python: 'python.exe',
  git: 'git.exe',
});

const DEFAULT_SYSTEM_ROOT = 'C:\\Windows';

/**
 * 按裸名解析可执行文件时试的后缀。**Windows 的缺省值，逐字照抄**（`.MSC` 之后
 * 系统还会追加 `.PY` 之类，那些随安装走，不该由我们替它猜）。
 *
 * ## 少了它是什么后果——用户实测过
 *
 * Windows 上 `npm` / `npx` / `node_modules\.bin\` 下的每一个入口**都是批处理**
 * （`npm.cmd`、`jest.cmd`），不是 `.exe`。壳按裸名找程序时试哪些后缀，唯一的
 * 依据就是 `PATHEXT`；这张表里没有它，于是 `jest` 找不到、`npm install` 找不到，
 * 模型只能退回 `node node_modules/jest/bin/jest.js` 一路手动拆。更难查的是另一头：
 * PowerShell 找不到程序时会把 `.exe` 当"文档"走 `UseShellExecute`，而那条路上
 * **stdout 重定向不了**——「调 node 试了五次才成」就是这么来的。
 *
 * **宿主配过就用宿主的**：那台机器上装了什么（`.PY`、`.PS1`）我们不比它清楚。
 * 擦除式之下这条缺省只在宿主**真的一个都没有**时才用得上。
 */
const DEFAULT_PATHEXT = '.COM;.EXE;.BAT;.CMD;.VBS;.VBE;.JS;.JSE;.WSF;.WSH;.MSC';

/**
 * POSIX 的系统目录。**无条件加**，与 Windows 那边无条件加 `System32` 同一个理由：
 * 没有它们，`ls` / `grep` / `sed` 一个都不在。
 *
 * （空 `PATH` 时 bash 会退回 `confstr(_CS_PATH)`，所以此前那张空表下基础命令居然
 * 还能跑——这掩盖了问题，让它看起来只是「没有 node/python」。）
 */
const POSIX_SYSTEM_DIRS = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'] as const;

/**
 * 运行时的常见落点。**逐个探，装着才收**——目录存在不算数。
 *
 * 这份名单存在的唯一理由是 GUI 启动拿不到用户 shell 的 `PATH`（见 {@link posixEnv}）。
 * 它不求全：nvm / pyenv / conda 那种带版本号的目录不在这里，靠的是宿主 `PATH`
 * 那一条（命令行宿主从终端继承，桌面宿主就绪后回填）。
 */
const POSIX_RUNTIME_DIRS = [
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/opt/local/bin',
  '/snap/bin',
  '/Library/Frameworks/Python.framework/Versions/Current/bin',
] as const;

export interface AgentProcessEnvInput {
  readonly platform: string;
  /** 宿主自己的环境表。**只作为来源被挑拣，不整表带过去。** */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /**
   * 受限进程的临时区，**必须是已解析的真实路径**：沙箱策略按真实路径放行，
   * 一条 junction 会让「写得进去的目录」与「授权的目录」不是同一个
   * （Seatbelt 那边的 realpath 纪律，Windows 上同理）。缺省取 `os.tmpdir()`。
   */
  readonly tempDir?: string | undefined;
  /** 当前 Node 所在目录，供载荷里的 `node` 自己用。缺省取 {@link nodeExecPath} 的目录。 */
  readonly nodeDir?: string | undefined;
  /**
   * 正在跑的这份 Node 本体的绝对路径。缺省 `process.execPath`。
   *
   * 桌面包里它叫 `topos-host`（`build-sidecar.mjs` 把 `process.execPath` 拷成了 Tauri
   * 要的那个名字），命令行里它就叫 `node`。别名要不要造，看的正是这个名字。
   */
  readonly nodeExecPath?: string | undefined;
  /** 用户主目录。缺省 `os.homedir()`。 */
  readonly homeDir?: string | undefined;
  /** 该绝对路径是否存在且可执行。缺省查真实文件系统。 */
  readonly isExecutable?: ((file: string) => boolean) | undefined;
  /**
   * 在 `binDir` 里把 `target` 这份 Node 摆成一个叫 `node` 的入口，返回可挂上 `PATH`
   * 的目录；做不成返回 `undefined`。缺省真的写盘（见 {@link linkBundledNode}）。
   *
   * 做成入参是因为**它是这张表里唯一有副作用的一步**，而用例不该去碰真实的
   * `~/.topos`，也不该依赖本机有没有建符号链接的权限。
   */
  readonly linkNode?:
    ((binDir: string, target: string, platform: string) => string | undefined) | undefined;
}

/** 这个名字是不是已经就叫 `node`（大小写、`.exe` 后缀都算）。 */
function alreadyNamedNode(execPath: string): boolean {
  const base = path.win32.basename(path.posix.basename(execPath)).toLowerCase();
  return base === 'node' || base === 'node.exe';
}

/**
 * 把捆绑的那份 Node 摆成一个叫 `node` 的入口。**落点固定在 `<home>/.topos/bin`**
 * ——与 `bootstrap.ts` 那份 `<homedir>/.topos/home.json` 同一个理由：它必须在
 * 「数据根还没解析出来」的时候就说得清位置。
 *
 * 这个目录**不在沙箱的可写边界内**（可写的只有工作区与临时区），因此受限进程
 * 自己毒不了它；能写它的人本来就能写 `~/.topos` 底下的会话与锁。
 *
 * POSIX 用符号链接（零字节）。Windows 上建符号链接要开发者模式或管理员权限，
 * 所以退一步写 `node.cmd`：PowerShell 按 `PATHEXT` 解析得到它，而 Windows 上的
 * 壳缺省就是 PowerShell（`agent-shell.ts` D-W1）。**代价要说清**：有人把
 * `TOPOS_SHELL` 指到 `bash.exe` 时，bash 不认 `.cmd`，那台机器上这条别名等于没有。
 */
function linkBundledNode(binDir: string, target: string, platform: string): string | undefined {
  try {
    fs.mkdirSync(binDir, { recursive: true });
    if (platform === 'win32') {
      const shim = path.win32.join(binDir, 'node.cmd');
      // 逐次比对内容而不是无脑重写：升级换了 Node 的落点时它要跟着变，
      // 没变时则一个字节都不动（`~/.topos` 的 mtime 是排障看得见的东西）。
      const wanted = `@"${target}" %*\r\n`;
      if (readTextOrUndefined(shim) !== wanted) {
        fs.writeFileSync(shim, wanted);
      }
      return binDir;
    }
    const alias = path.posix.join(binDir, 'node');
    if (readLinkOrUndefined(alias) !== target) {
      fs.rmSync(alias, { force: true });
      fs.symlinkSync(target, alias);
    }
    return binDir;
  } catch {
    /*
     * **建不成就当没有**，不抛。只读的家目录、被策略禁掉的符号链接、磁盘满——
     * 每一种都不该让整个 agent 装配不起来；后果只是 PATH 上少一段，而
     * {@link AGENT_RUNTIMES_ENV} 会如实报 `node=absent`。
     */
    return undefined;
  }
}

function readTextOrUndefined(file: string): string | undefined {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
}

function readLinkOrUndefined(file: string): string | undefined {
  try {
    return fs.readlinkSync(file);
  } catch {
    return undefined;
  }
}

/**
 * 逐条解析：这台机器上每个运行时到底在哪。**按最终 PATH 的顺序**找第一个命中的，
 * 也就是受限进程真正会执行的那一个——照着候选目录另算一遍必然与实际不符。
 */
function runtimeInventory(
  dirs: readonly string[],
  platform: string,
  isExecutable: (file: string) => boolean,
): string {
  const semantics = platform === 'win32' ? path.win32 : path.posix;
  return RUNTIME_NAMES.map((name) => {
    const file = platform === 'win32' ? (WINDOWS_EXECUTABLES[name] ?? name) : name;
    const found = dirs.map((dir) => semantics.join(dir, file)).find((at) => isExecutable(at));
    return `${name}=${found ?? RUNTIME_ABSENT}`;
  }).join(';');
}

function executableOnDisk(file: string): boolean {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * 把一条 `PATH` 形态的串拆成目录，**一段都不筛**，保持宿主自己的次序。
 *
 * ## 这里曾经有一道筛子，删掉它是本次改动的重点之一
 *
 * 白名单时代这个函数叫 `probedPathDirs`：只留下**真的装着** {@link RUNTIME_NAMES}
 * 之一的目录。判据看起来严谨，实际后果是名单外的一切整段消失——cargo、go、pipx、
 * rustup 的 shim、用户自己的 `~/bin`，模型看到的只有 `command not found`。
 *
 * 「删了它，谁会变成永远到不了？」——**没有人**。继承是筛选的超集，筛子只会减。
 */
function splitPathDirs(raw: string | undefined, separator: string): readonly string[] {
  if (raw === undefined || raw === '') {
    return [];
  }
  return raw
    .split(separator)
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

/**
 * 这个目录里**真的装着**名单上的某一个运行时。装着别的东西不算数。
 *
 * **只剩 {@link POSIX_RUNTIME_DIRS} 一个用处**，所以路径语义写死 POSIX。它守的是
 * 一件继承拿不到的事实：GUI 启动的 `.app` 只有 launchd 那份最小 `PATH`。
 */
function keptDir(dir: string, isExecutable: (file: string) => boolean): boolean {
  return RUNTIME_NAMES.some((name) => isExecutable(path.posix.join(dir, name)));
}

/** 去重且保序：`PATH` 里重复的目录只是让每一次查找都多走几遍。 */
function keepOrdered(dirs: readonly (string | undefined)[]): readonly string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const dir of dirs) {
    if (dir === undefined || dir === '' || seen.has(dir)) {
      continue;
    }
    seen.add(dir);
    kept.push(dir);
  }
  return kept;
}

/** Node 本体的落点与它所在的目录。两个入参各有缺省，且缺省必须一致。 */
function nodeLocationOf(input: AgentProcessEnvInput): { exec: string; dir: string } {
  const exec = input.nodeExecPath ?? process.execPath;
  const semantics = input.platform === 'win32' ? path.win32 : path.posix;
  return { exec, dir: input.nodeDir ?? semantics.dirname(exec) };
}

/**
 * 捆绑的那份 Node 摆得出 `node` 这个名字时的目录，摆不出（或本来就叫 `node`）
 * 返回 `undefined`。
 */
function nodeAliasDir(input: AgentProcessEnvInput, exec: string, home: string): string | undefined {
  if (alreadyNamedNode(exec)) {
    return undefined;
  }
  const semantics = input.platform === 'win32' ? path.win32 : path.posix;
  const binDir = semantics.join(home, '.topos', 'bin');
  return (input.linkNode ?? linkBundledNode)(binDir, exec, input.platform);
}

/**
 * POSIX 侧显式覆盖的那几个键。
 *
 * ## `PATH` 的顺序：宿主自己的 → 系统目录 → 常见落点 → 我们这份
 *
 * 宿主那份**原样保留、保持用户自己的次序**：他机器上 `python3` 解析到哪一个，
 * 受限进程里就该解析到同一个——venv 与 site-packages 的差别足以让「在我这儿跑得通」
 * 变成一句空话。我们捆绑的那份排最后：它没有全局 npm 包、没有 npx，宿主真装了
 * 完整的 node 时不该被它盖住。
 *
 * ## 为什么继承了宿主 `PATH` 还要探几个固定落点
 *
 * **GUI 启动的应用拿不到你 shell 里的 `PATH`。** macOS 上 launchd 交给 `.app` 的是
 * `/usr/bin:/bin:/usr/sbin:/sbin`，homebrew、nvm、pyenv 一个都不在里头；用户装了
 * python 却「用不了」，绝大多数就是这一条。桌面宿主就绪后会跑一次用户 shell 把 `PATH`
 * 回填到环境表（`topos-host` 的 `user-shell-path.ts`），这里探的固定落点是回填完成之前
 * 与回填失败时的兜底，判据仍是**那个可执行文件真的在那儿**，不是目录存不存在。
 *
 * 「删了它，谁会变成永远到不了？」——从 Finder 双击起来、用 homebrew 装了 node /
 * python 的桌面用户。答得上来，所以留着。
 */
function posixEnv(input: AgentProcessEnvInput): Record<string, string> {
  const host = input.env ?? {};
  const isExecutable = input.isExecutable ?? executableOnDisk;
  const home = input.homeDir ?? os.homedir();
  const node = nodeLocationOf(input);
  const wellKnown = [...POSIX_RUNTIME_DIRS, path.posix.join(home, '.local', 'bin')];
  const dirs = keepOrdered([
    ...splitPathDirs(host['PATH'], ':'),
    ...POSIX_SYSTEM_DIRS,
    ...wellKnown.filter((dir) => keptDir(dir, isExecutable)),
    node.dir,
    nodeAliasDir(input, node.exec, home),
  ]);

  return finish(host, {
    PATH: dirs.join(':'),
    TMPDIR: input.tempDir ?? os.tmpdir(),
    [AGENT_RUNTIMES_ENV]: runtimeInventory(dirs, input.platform, isExecutable),
  });
}

/**
 * 收尾：继承 → 显式覆盖 → 语言环境 → 凭证闸门。**四步的顺序都不能换。**
 *
 *  - **前缀擦除只作用于继承来的那一半**。放到最后会把 `TOPOS_RUNTIMES` 连自己一起
 *    擦掉，而那个后果无声：模型看到一格空的，于是回到「有 node 就有 npm」的常识去撞。
 *  - **显式键压过继承**。方向写反同样不报错：临时区退回宿主那一个（沙箱没授权它，
 *    每一次写临时文件都被内核拦下）、语言环境退回宿主的中文（`strerror()` 本地化，
 *    拒绝方言与致命签名同时失效，这台机器上的归因能力整体归零）。
 *  - **凭证闸门是最后一道**，覆盖继承与显式两半。它今天的主职是拦宿主环境里真的
 *    躺着的那些密钥；顺带仍守着「有人往显式键里加一个像凭证的名字」。
 */
function finish(
  host: Readonly<Record<string, string | undefined>>,
  explicit: Readonly<Record<string, string>>,
): Record<string, string> {
  const table: Record<string, string> = {};
  for (const [name, value] of Object.entries(host)) {
    if (value !== undefined && !OWN_NAMESPACE_PATTERN.test(name)) {
      table[name] = value;
    }
  }
  Object.assign(table, explicit);
  // 沙箱那边（Windows）发不了 `--setenv`，语言环境只能从这张表进去（见文件头）。
  // POSIX 的两个后端各自也在 argv 上设同一对值，两处同值，不构成方言分叉。
  for (const [name, value] of CONFINED_LOCALE_ENV) {
    table[name] = value;
  }
  for (const name of Object.keys(table)) {
    if (CREDENTIAL_KEY_PATTERN.test(name)) {
      delete table[name];
    }
  }
  return table;
}

function windowsEnv(input: AgentProcessEnvInput): Record<string, string> {
  const host = input.env ?? {};
  const isExecutable = input.isExecutable ?? executableOnDisk;
  const systemRoot =
    nonEmpty(host['SystemRoot']) ?? nonEmpty(host['WINDIR']) ?? DEFAULT_SYSTEM_ROOT;
  const systemDrive = nonEmpty(host['SystemDrive']) ?? path.win32.parse(systemRoot).root;
  const tempDir = input.tempDir ?? os.tmpdir();
  const home = input.homeDir ?? os.homedir();
  const node = nodeLocationOf(input);
  // 系统自带的 Windows PowerShell 5.1 就住这儿——它是命令工具的兜底壳
  // （`topos-windows-runnable` D-W1），它自带的模块也在它下面。
  const powerShellDir = path.win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0');
  const dirs = keepOrdered([
    path.win32.join(systemRoot, 'System32'),
    // 载荷里再调一次 `powershell` 也要找得到。
    powerShellDir,
    node.dir,
    ...splitPathDirs(host['PATH'], ';'),
    nodeAliasDir(input, node.exec, home),
  ]);

  return finish(host, {
    SystemRoot: systemRoot,
    WINDIR: systemRoot,
    // `parse().root` 带尾分隔符（`C:\`），而 `SystemDrive` 的约定形态是 `C:`。
    SystemDrive: systemDrive.replace(/\\$/, ''),
    TEMP: tempDir,
    TMP: tempDir,
    PATH: dirs.join(';'),
    /*
     * 按裸名解析批处理的唯一依据。宿主配过就用宿主的（见 {@link DEFAULT_PATHEXT}）。
     *
     * 继承已经把它带进来了，这里再写一次只为那条缺省：宿主**一个都没配**时仍要给
     * 得出一张表，否则 `npm` / `npx` / `node_modules\\.bin\\*` 按裸名一个都解析不到。
     */
    PATHEXT: nonEmpty(host['PATHEXT']) ?? DEFAULT_PATHEXT,
    /*
     * `cmd.exe` 的落点。**确定性构造，不去 PATH 里搜**——与「不猜壳的位置」同一条
     * 纪律（`agent-shell.ts` D-W1）：能改 `PATH` 的人不该能改 `npm.cmd` 起的是谁。
     * 少了它，`npm.cmd` 的第一行就断，Node 的 `spawn(..., { shell: true })` 同断。
     */
    COMSPEC: path.win32.join(systemRoot, 'System32', 'cmd.exe'),
    /*
     * 模块自动加载的搜索路径。**宿主那份留着，系统那一条另外保证在场。**
     *
     * 这里原来是「只给系统那一条」，理由写的是「整表继承与不合并 `process.env`
     * 打架」——那个理由随白名单一起作废了，而抹掉的代价是真的：用户 `Install-Module`
     * 装的东西在受限进程里全不见了。反过来，系统那一条必须保证在场，否则宿主
     * 没配这个变量时，住在模块里的 cmdlet（`Get-NetTCPConnection` 一类）加载不出来。
     */
    PSModulePath: keepOrdered([
      ...splitPathDirs(host['PSModulePath'], ';'),
      path.win32.join(powerShellDir, 'Modules'),
    ]).join(';'),
    /*
     * **Python 的默认编码**。整条链路按 UTF-8 解（`process-runner.ts` 的
     * `StringDecoder('utf8')`），PowerShell 那一端由前奏钉住（`tools/bash.ts`）；
     * 缺口是模型起的 native 进程，而其中最常见、也最会说中文的是 Python——它在
     * Windows 上 `print()` 到管道与 `open()` 不给 `encoding=` 时用的都是
     * `locale.getpreferredencoding()`，中文系统上就是 CP936。
     *
     * 两个都给：`PYTHONUTF8`（PEP 540，管标准流与 `open()`）在 3.7 以下不存在，
     * 而那样的解释器在企业 Windows 上真的还在跑；`PYTHONIOENCODING` 只管标准流，
     * 但它一路支持到很老的版本。
     *
     * **是缺省不是强制**：宿主自己配过就以宿主的为准——一个真的要读 GBK 的用户
     * 必须有办法说出口，而 `finish` 里显式键压过继承，不这么写他就没有。
     */
    PYTHONUTF8: nonEmpty(host['PYTHONUTF8']) ?? '1',
    PYTHONIOENCODING: nonEmpty(host['PYTHONIOENCODING']) ?? 'utf-8',
    [AGENT_RUNTIMES_ENV]: runtimeInventory(dirs, input.platform, isExecutable),
  });
}

/** 去掉首尾空白之后还剩东西才算配过。空串与没配是同一件事。 */
function nonEmpty(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  return trimmed === undefined || trimmed === '' ? undefined : trimmed;
}

/**
 * 构造受限进程的完整环境表。
 *
 * 两个平台分支同一套纪律：**宿主表全给，减去像凭证的键名与 `TOPOS_*`**，再把算得
 * 出来的那几个键覆盖上去。`input.env` 是唯一的来源——本函数不读 `process.env`，
 * 这让「宿主环境长什么样」在用例里是可构造的，也让组合根仍然是那个说了算的地方。
 */
export function buildAgentProcessEnv(input: AgentProcessEnvInput): Record<string, string> {
  return input.platform === 'win32' ? windowsEnv(input) : posixEnv(input);
}
