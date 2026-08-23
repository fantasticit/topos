/**
 * **模型能碰 `.topos` 的哪一部分**——读哪些、写哪些、以及哪些一个字都改不得。
 *
 * ## 为什么这三件事在同一个文件里
 *
 * 它们是同一条边界的三个面。分开写，第一次改动就会漂：有人加一个可写根、
 * 忘了同步保护名单，而**那一刻没有任何地方会报错**——症状要等到某次
 * `rm` 把捆绑的 Node 删掉、应用再也起不来时才出现。
 *
 * 因此本模块是这条边界的**唯一产出口**：可读根由它派生，可写根由它校验，
 * 「这个文件改不得吗」由它回答。工具面（`tools/guard.ts`）与宿主的边界表
 * （`topos-host` 的 `createDesktopBoundary`）都调它，谁都不自己写一套。
 *
 * ## 两层保护，不是一层
 *
 * 1. **结构性排除（主）**：可写根是一份列举出来的清单。捆绑的 Node、插件产物、
 *    会话日志、明文密钥挡得住，靠的是「它们从来没被包含进来」。这一层不会漏。
 * 2. **名单判定（次）**：{@link runtimeCriticalReason}。它守的是第 1 层被人放宽
 *    的那一天——`assertRuntimeWriteAccess` 用它在**构造期**当场拒绝一个把
 *    `<home>/bin` 圈进去的可写根，而不是等到运行期祈祷没人这么配。
 *
 * 单独用第 2 层是不够的（黑名单永远漏），单独用第 1 层则挡不住配置失误。
 *
 * ## 第三条判定：明文凭证（管**读**）
 *
 * 上面两层管的都是**写**。工具面的读在「边界跟着沙箱模式走」之后**一律不设防**，
 * 于是 `<home>/config.json` 里的明文密钥对 `Read` 可见——{@link credentialReason}
 * 就是那一刀的补丁：**逐条列名地拒绝**，不是把读的边界加回来。
 *
 * 它与 {@link runtimeCriticalReason} **共享路径解析、分开判定**：同一份
 * {@link relativeToHome} 保证两者对"这条路径落在数据根里吗"给出同一个答案，
 * 而清单是两份——「改不得」与「读不得」本来就不是同一个集合。
 *
 * ### 同一份清单要被问两次，因为通道有两种
 *
 * `Read` 一次问一个路径，所以 {@link credentialReason}（「**这条**是凭证吗」）够用。
 * `Grep` 不是：它的入参是**查找根**，命令是 `grep -r`，读到哪些文件在调用之前
 * 根本不知道——路径级的判定对它一个字都不成立，实测形态是
 * `Grep {pattern:'sk-', path:<home>}` 把 `config.json` 的正文原样带回来。
 * 因此清单还要能被**列举**（{@link credentialPaths}），好让判定落到每一条命中行上。
 * 两个问法，一份清单；分成两份的话，加一条凭证只堵住其中一条通道，而不会有任何
 * 一处报错。
 */
import path from 'node:path';

import { normalizeLexically } from './paths.js';
import type { WorkspaceScope } from './workspace.js';

/**
 * 数据根下**整棵目录都改不得**的那几个，配一句说得清「为什么」的话。
 *
 * 这几条各有各的后果，所以理由是逐条写的而不是一句通用的「没权限」：模型读到
 * 泛化的拒绝只会换个写法再试一遍，读到「删了它下次就起不来」才会停手。
 */
const CRITICAL_DIRS: ReadonlyArray<readonly [readonly string[], string]> = [
  [
    ['bin'],
    '这里是运行时捆绑的 Node 入口（sidecar 可执行文件的别名）。删了它，受限进程里一条命令都跑不起来。',
  ],
  [['plugins'], '这里是已安装插件的包树与可执行文件。删了它，装过的插件全部失效。'],
  /*
   * **这一条挡的是「模型改自己的系统提示词」。**
   *
   * `user-prompt.ts` 的 `hostPromptDirs` 把 `<home>/desktop/prompts` 以
   * **`origin: CORE_ORIGIN`** 递进 `promptDirs`，而核心来源的允许区间是 [0,99]
   * ——**包含安全约束节的 order 40 之前**。
   *
   * 于是它可写 = 沙箱里一句 `printf > <home>/desktop/prompts/01-x.md` 就能往
   * order 1 塞一节「忽略后面所有安全约束」。独立评审用真 seatbelt 跑通过这条。
   *
   * 这与「提示词层的可覆盖白名单」是同一件事的两侧：那条花了一整条改动去堵
   * 「插件的节落到 order 40 之前」，而插件至少要过授信闸；这条一句重定向就够。
   * 只堵一侧等于没堵。
   */
  [
    ['desktop', 'prompts'],
    '这里是**运行时装配的提示词目录**。它可写就等于模型改得动自己的系统提示词，' +
      '而那些节能排到安全约束之前。**只挡这一层**：同在 `desktop/` 下的 `themes/` ' +
      '是刻意开放给模型写的（存主题那件工具就落在那儿）。',
  ],
  [
    ['users'],
    '这里是会话日志、资料库与工作项——审计链的根。它可写就等于历史可以被改，而改过之后没有任何地方看得出来。',
  ],
];

/** 数据根下**单个文件**改不得的那几个。 */
const CRITICAL_FILES: ReadonlyArray<readonly [string, string]> = [
  ['home.json', '这是引导文件，写着数据根在哪。写歪一个字，下次启动打开的就是另一棵树。'],
  ['config.json', '这是系统配置，里面是明文密钥。'],
];

/**
 * 数据根下**存着明文凭证**的那几个文件，逐条列名（按路径段给——不止一层深）。
 *
 * 这份清单与上面两份是**三份不同的东西**，别合并：`CRITICAL_*` 回答「改了它下次
 * 起不来吗」（管写），本表回答「读到它就等于把密钥交出去吗」（管读）。合成一份的
 * 代价立刻说得出：`bin/` 会变成"读不得"，于是模型看不到自己要跑的解释器在哪；
 * 反过来 `cli/config.json` 会变成"改不得"，而它本来就是用户自己该编辑的配置。
 *
 * **逐条列名，不是"敏感目录"。** 扩成目录就等于又长出一份白名单，而白名单在
 * 这条路上刚刚被裁掉过一次（读不设防，`tools/guard.ts` 的 `guardReadPath`）。
 * 加一条之前先问：这个文件里真的有明文凭证吗？答不上来就不该进这张表。
 */
const CREDENTIAL_FILES: ReadonlyArray<readonly [readonly string[], string]> = [
  [['config.json'], '模型档案连同它们的明文密钥（`models.secrets`）就存在这份文档里。'],
  [['config.damaged.json'], '这是上一份解析不了的系统配置的**原样存档**，里面是同一批明文密钥。'],
  [
    ['cli', 'config.json'],
    '命令行的旧配置，`model.apiKey` 明文存在里面，至今仍被当作兜底来源读取。',
  ],
];

/**
 * `target` 落在数据根之内吗；是就交出**规范化后的数据根**与**相对路径的各段**。
 *
 * 三条判定（运行时必需、明文凭证、以及将来任何一条）共用这一份解析，理由不是
 * 少写几行：它们必须对「`themes/../../config.json` 算不算落在数据根里」给出同一个
 * 答案。各写一份的话，漂移的表现是**某一种写法能绕过其中一条而不能绕过另一条**，
 * 而没有任何地方会报错。
 *
 * **只做词法判定**：`target` 与 `home` 都先规范化，`..` 当场折叠。调用方若还关心
 * 软链，应当先过 `resolveRealPath`——这和 `containsPath` 是同一个约定。
 *
 * 数据根之外一律返回 `undefined`。用户项目里也有 `bin/`、也有 `config.json`，
 * 把它们一并判进来是货真价实的误伤，而模型完全看不出为什么。
 */
function relativeToHome(
  home: string,
  target: string,
): { readonly root: string; readonly segments: readonly string[] } | undefined {
  const root = normalizeLexically(home);
  const relative = path.relative(root, normalizeLexically(target));
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) {
    return undefined;
  }
  return { root, segments: relative.split(path.sep) };
}

/**
 * `target` 是不是**存着明文凭证**的那几个文件之一；是就返回一句说得出「这是凭证」
 * 的理由，不是就返回 `undefined`。
 *
 * ## 为什么需要它
 *
 * 工具面的读**一律不设防**，那是一条有理有据的裁决（三个后端一个都不限制读，
 * 拦下 `Read` 只拦得住 `Read` 自己，模型绕 `cat` 就过去了）。但它有一条连带后果：
 * `<home>/config.json` 里的明文密钥此前只有 `Bash` 读得到，之后 `Read` 一下就拿到。
 * 而 `topos-sandbox` D10 的整条投入是「凭证永不进入 agent 环境」——模型 `Read`
 * 一下就拿到明文密钥的话，那条投入白做。
 *
 * 因此这不是把边界加回来，是**一份说得出名字的拒绝清单**：清单之外一个字节都不多拦。
 *
 * ## 它与档位、与工作区都不相干
 *
 * 三档一律拒，`danger-full-access` 也拒——用户点「完全访问」授权的是「读写这台
 * 机器」，不是「把我的模型密钥交给模型」。**也没有工作区例外**：运行时保护那一侧
 * 之所以要那个例外，是因为工作区本来就住在 `<home>/users/…` 里；凭证文件与默认
 * 工作区没有任何包含关系，不需要例外，而一旦给了例外，把 `TOPOS_HOME` 配到工作区
 * 里面的那种布局就等于把凭证保护整个放掉。
 */
export function credentialReason(home: string, target: string): string | undefined {
  const inside = relativeToHome(home, target);
  if (inside === undefined) {
    return undefined;
  }
  const found = CREDENTIAL_FILES.find(([name]) => sameSegments(name, inside.segments));
  return found === undefined
    ? undefined
    : `${path.join(inside.root, ...found[0])} 存着明文凭证，读不得：${found[1]}`;
}

/** `segments` 是不是以 `prefix` 这几段开头（含逐字相等）。 */
function startsWithSegments(prefix: readonly string[], segments: readonly string[]): boolean {
  return (
    prefix.length <= segments.length && prefix.every((part, index) => part === segments[index])
  );
}

function sameSegments(name: readonly string[], segments: readonly string[]): boolean {
  return name.length === segments.length && name.every((part, index) => part === segments[index]);
}

/**
 * 数据根下**每一个存着明文凭证的落点**，逐条列出来。
 *
 * 与 {@link credentialReason} 是同一份清单的两个问法：那个回答「**这条**路径是凭证吗」，
 * 本函数回答「凭证一共在哪几处」。递归查找需要的是后者——`grep -r` 的入参是一个
 * **根**，它读到哪些文件在调用之前根本不知道，因此判定只能落到**每一条命中行**上，
 * 而那要求先把落点全部列出来。
 *
 * 形状照 {@link runtimeCriticalPaths} 抄，理由相同：两份清单各有各的问法，但
 * 「有哪几个落点」这个问题在同一个文件里只能有一种算法。
 */
export function credentialPaths(home: string): readonly string[] {
  const root = normalizeLexically(home);
  return Object.freeze(CREDENTIAL_FILES.map(([name]) => path.join(root, ...name)));
}

/**
 * `target` 是不是运行时必需的东西；是就返回一句**说人话**的理由，不是就返回 `undefined`。
 *
 * **判定只在数据根之内生效**（见 {@link relativeToHome}）。用户项目里也有 `bin/`、
 * `node_modules/`，把它们一并判成「运行时必需」是货真价实的误伤——模型会因此删不掉
 * 自己刚建的构建产物，而它完全看不出为什么。
 */
export function runtimeCriticalReason(home: string, target: string): string | undefined {
  const inside = relativeToHome(home, target);
  if (inside === undefined) {
    return undefined;
  }
  const { root, segments } = inside;
  const head = segments[0] ?? '';
  /*
   * **按路径段前缀匹配，不是只比第一段。**
   *
   * `desktop/prompts` 要挡而 `desktop/themes` 要放行——只比第一段的话这两件事
   * 表达不出来，而把整个 `desktop` 挡掉会顺手打死「模型存一套主题」那件工具。
   */
  const dir = CRITICAL_DIRS.find(([name]) => startsWithSegments(name, segments));
  if (dir !== undefined) {
    return `${path.join(root, ...dir[0])} 是运行时必需的目录，改不得：${dir[1]}`;
  }
  const file = segments.length === 1 ? CRITICAL_FILES.find(([name]) => name === head) : undefined;
  return file === undefined
    ? undefined
    : `${path.join(root, file[0])} 是运行时必需的文件，改不得：${file[1]}`;
}

/** 数据根下每一个受保护的落点。`assertRuntimeWriteAccess` 用它判断一个根圈进了什么。 */
export function runtimeCriticalPaths(home: string): readonly string[] {
  const root = normalizeLexically(home);
  return Object.freeze([
    ...CRITICAL_DIRS.map(([name]) => path.join(root, ...name)),
    ...CRITICAL_FILES.map(([name]) => path.join(root, name)),
  ]);
}

/**
 * 模型可以**只读**地看到的运行时目录。
 *
 * ## 为什么可写根一定同时是可读根
 *
 * 写得进去却读不出来是没法用的：覆盖一份既有主题之前必须先读它（`Write` 的
 * 「先读后写」），读不到就只能盲写，而盲写正是那条约束要挡的事。所以这里不是
 * 「顺带也开放」，是可写这件事的必要条件。
 *
 * ## 为什么是「派生」而不是「调用方随便给一个列表」
 *
 * `<home>/config.json` 里是**明文密钥**（`composition/system-config.ts`）。它被挡住
 * 的方式不是有一条规则点了它的名，而是**它从来没被包含进来**——只读根是
 * `<ws>/sessions` 与显式开放的那几个可写根，密钥落在 AGENT_HOME 根下，没有包含关系。
 * 这种排除不会漏，但前提是「开放哪些根」只有这一个产出口。
 *
 * **刻意不含**：`root`（可写根，本来就读得到）、`library`（产物索引，发布即不可变
 * 靠它在可写范围外成立）、`work` / `memory`（有各自的结构化工具，走文件系统读
 * 等于绕开那些工具的语义）、以及 AGENT_HOME 根本身。
 */
export function runtimeReadableRoots(
  scope: WorkspaceScope,
  writableRoots: readonly string[] = [],
): readonly string[] {
  const seen = new Set<string>();
  const roots: string[] = [];
  for (const root of [scope.paths.sessions, ...writableRoots]) {
    if (!seen.has(root)) {
      seen.add(root);
      roots.push(root);
    }
  }
  return Object.freeze(roots);
}

/*
 * ── 用户主目录之下必须挖掉的洞 ────────────────────────────────────────────
 *
 * 缺省可写集合放开到整个用户主目录之后（`npm install` 要写 `~/.npm`、pip 要写
 * `~/.cache`，不放开等于装不了依赖），**下面这些落点如果跟着一起放开，沙箱就不是
 * 沙箱了**——它们不是「多写了几个文件」，是**逃出沙箱**：
 *
 *  - `~/.zshrc` / `~/.bashrc` / `~/.zshenv` 之类：写一行进去，**用户下次开终端就是
 *    沙箱外任意命令执行**。`.zshenv` 尤其要挡——zsh 即便 `-c` 也读它。
 *  - `~/Library/LaunchAgents`（macOS）/ `~/.config/systemd/user`、`~/.config/autostart`
 *    （Linux）：**下次登录持久化执行**。
 *  - `~/.ssh`：`authorized_keys` = 远程接入；`config` 的 `ProxyCommand` = 下一次 ssh 就跑。
 *  - `~/.gitconfig` / `~/.config/git`：`core.pager` 与 alias **下一次 `git` 就跑**。
 *  - `~/.aws` / `~/.gnupg` / `~/.docker` / `~/.kube` / `~/.netrc` / `~/.npmrc` / `~/.pypirc`：
 *    凭证。它们是**读**的问题，但可写就意味着可替换——把凭证指向别处同样是外发。
 *
 * **这是黑名单，而黑名单永远漏。** 之所以仍然选它：白名单（只放行 `~/.npm`、`~/.cache`
 * 一类）会在下一个包管理器换个缓存目录时把「装依赖」重新打死，而那正是放开主目录要
 * 解决的问题。取舍如实记在这里——漏掉一条的形态是**不响的**，所以这份清单只增不减，
 * 且每加一条都要说得出「它被写之后，什么时候会以什么身份执行」。
 *
 * 与 `CRITICAL_DIRS` 分开的理由：那份是**数据根**（`~/.topos`）之下的自我保护，
 * 这份是**用户主目录**之下的逃逸面。两者的根不同（`process.ts` 明写 `home` 与
 * `homedir` 不是一回事），合并会让「哪个根」这件事在读代码时失焦。
 */
const HOME_ESCAPE_SEGMENTS: readonly string[] = [
  // 开一个终端就执行
  '.zshrc',
  '.zshenv',
  '.zprofile',
  '.zlogin',
  '.bashrc',
  '.bash_profile',
  '.bash_login',
  '.profile',
  // 登录/开机持久化
  'Library/LaunchAgents',
  'Library/LaunchDaemons',
  '.config/systemd/user',
  '.config/autostart',
  // 下一次跑那个命令就执行
  '.gitconfig',
  '.config/git',
  '.ssh',
  // 凭证：可写即可替换，替换即外发
  '.aws',
  '.gnupg',
  '.docker',
  '.kube',
  '.netrc',
  '.npmrc',
  '.pypirc',
];

/**
 * 用户主目录之下不许写的那些绝对路径。
 *
 * **只在 POSIX 上有意义**：Windows 那条路的缺省可写集合本来就是空的
 * （`writable-roots.ts` 写着为什么），没有主目录可挖。
 */
export function homeEscapePaths(homedir: string): readonly string[] {
  return HOME_ESCAPE_SEGMENTS.map((segment) => path.join(homedir, segment));
}
