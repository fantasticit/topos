/**
 * **部署方缺省的可写集合**：两个宿主共用的那一份判断。
 *
 * 各写一份的下场不报错，只是命令行与桌面在同一台机器上对"能写哪儿"给出不同答案，
 * 而那种分叉只在用户抱怨"命令行里装得上依赖、客户端里装不上"时才现形。
 *
 * 本模块同时管**按档位分的额外可写根**（{@link ensureWritableRootsByMode} /
 * {@link writableRootsByModeFor}）——主运行与派生运行共用，同样两个宿主共用一份。
 */
import { mkdir, realpath, rmdir, stat } from 'node:fs/promises';
import path from 'node:path';

import type { WritableRootsByMode } from '../exec/policy.js';

export interface DefaultWritableRootsInput {
  readonly platform: NodeJS.Platform | string;
  /** 用户主目录。**已解析的绝对路径**（`ProcessContext.homedir`）。 */
  readonly homedir: string;
}

/**
 * 缺省额外可写根：**整个用户主目录，Windows 上除外**。**只进工作区可写档**——
 * 只读档不带它（`topos-readonly-write-boundary`）。
 *
 * ## 为什么可写档要放开它
 *
 * 只给工作区与临时区的话，最普通的开发任务整个跑不起来：`npm install` 要写
 * `~/.npm`、pip 要写 `~/.cache`、cargo 要写 `~/.cargo`。一个都写不了，而失败形态是
 * 一句 `EPERM` 加一条 `chown` 建议——模型于是去试 `sudo`（沙箱里没有），试不成
 * 就停在那里报"沙箱不允许"。用户实测记下的原话是「沙箱的机制导致正常的任务都
 * 无法执行」。
 *
 * ## 为什么只读档不带它
 *
 * 上面的理由只对可写档成立（`f5045552d` 的论证也只论证了可写档）。它曾被当成一份与
 * 模式无关的清单带进只读档，结果是交互只读运行的 shell 能写整个主目录、连同其中的
 * 工作区——界面上的「只读」对 shell 不成立。只读档的额外可写根只有运行时声明的私有落点。
 *
 * ## 放开它**没有**顺手放掉什么
 *
 * `.topos` 那几个落点（捆绑 Node、插件树、会话日志这条审计链、引导文件、含明文
 * 密钥的系统配置）由 `createToolSuite` 无条件挖成禁区，`Bash` 与 `Write` 两条路
 * 都拦得住。主目录**之外**（`/usr`、`/etc`、别人的家目录）仍在边界外。
 *
 * ## 为什么 Windows 上是空的
 *
 * Windows ACL 后端现在能表达多个根，但把整个用户主目录加成常驻 ACL 授权仍然过宽，
 * 且会在大目录树上触发昂贵的 eager 传播。因此这里继续返回空；运行只获得工作区
 * 内明确列出的交付目录，不能顺带写整个用户目录。
 */
export function defaultWritableRootsFor(input: DefaultWritableRootsInput): readonly string[] {
  return input.platform === 'win32' ? [] : [input.homedir];
}

export interface WritableRootsByModeInput extends DefaultWritableRootsInput {
  /** 工作区根的绝对路径（`SandboxPolicy.workspaceRoot`）。 */
  readonly workspaceRoot: string;
  /**
   * 运行要能写进去的那几个**工作区内**目录名（运行时声明的私有落点），相对工作区根。
   *
   * **名字由调用方给、不在这里写死**：core 不认识任一插件的目录约定。写死会让运行
   * 拿到错误授权，同时把一个没有消费者的目录开成可写根。
   */
  readonly landingDirnames: readonly string[];
}

/**
 * **没有落点时**按档位分的额外可写根：只读档为空，可写档为平台缺省。
 *
 * 组合根在不建落点的那些轮里交这一份，与建了落点时的 {@link ensureWritableRootsByMode}
 * 同一个形状——选档由 `resolveSandboxPolicy` 在解析出最终模式之后做，组合根不猜模式。
 */
export function writableRootsByModeFor(input: DefaultWritableRootsInput): WritableRootsByMode {
  return Object.freeze({
    readOnly: Object.freeze([]),
    workspaceWrite: Object.freeze([...defaultWritableRootsFor(input)]),
  });
}

/** 只用于把目录创建边界上的状态变化变成可确定复现的测试事件。 */
export interface WritableRootsByModeHooks {
  readonly beforeCreate?: (candidate: string) => Promise<void>;
}

/**
 * **按沙箱权限档位区分的额外可写根**，绝对路径；返回的工作区落点均已建好。主运行与
 * 派生运行（组内成员 / 派生运行）共用这一份。
 *
 * 两部分，缺一不可：
 *
 *  1. **工作区里运行时声明的落点**——只读运行也要写得出自己的结果。`read-only` 那一档的
 *     缺省可写集合是空表，除了显式列名的额外根它一个地方都写不了；而"只读"的本意是
 *     **不许改别人的东西**，不是**不许产出**。这是只读档的**全部**。
 *  2. **这台机器上的缺省**（{@link defaultWritableRootsFor}，非 Windows 上是 `$HOME`），
 *     **只进可写档**。少了它，一个 `workspace-write` 的运行跑构建会当场 `EPERM`——
 *     `npm install` 要写 `~/.npm`、pip 要写 `~/.cache`，正是上面那段记着的故障。
 *
 * **派生运行不靠继承拿第 2 部分。** 派生运行的配置把额外可写根整个换掉、不继承父
 * 运行那一份，按自身模式从这里显式选档，于是"派生运行能写哪儿"永远只有这一个答案。
 *
 * ## 为什么在这里、而不是各宿主写一遍
 *
 * 两个组合根都要它。各写一份的分叉形态与本文件开头那条一字不差：同一台机器上
 * "命令行里交得出产出、客户端里交不出"，而两边的代码都看不出哪儿错了。
 *
 * ## 为什么必须先把目录建出来
 *
 * 这几个目录本来是**首次写入时才被建出来的**。而 `resolveSandboxPolicy` 对不存在的
 * 尾段保留词法形式、不报错，于是问题一路顺到后端：`exec/backends/bwrap.ts` 对每个可写
 * 根无条件 `--bind <root> <root>`、**不做存在性过滤**，而 bwrap 对不存在的 source 直接
 * `die()` ——载荷根本没被 exec，走 `never-ran` 终止整轮。也就是说：Linux 宿主上一个
 * **全新工作区**里第一次派成员或派生运行，它的每一条命令都起不来。Landlock 那条同样只按
 * 包含关系过滤。macOS 的 seatbelt 对不存在的 `(subpath …)` 无所谓，所以这条在本机跑
 * 不出来——这也是它值得单独一份用例的理由。
 *
 * ## 工作区根不在盘上时一个都不建、一个都不发布
 *
 * `recursive: true` 会把根一路建回来，而"根不在盘上"是一件该如实报出来的事——用户在
 * 文件管理器里把工作空间的文件夹挪走了，他的文件并不会因为我们重建了一个空目录而回来。
 * 悄悄建回去只会让这一轮看着正常地跑起来，然后在别处以一种说不清的方式失败。那种情况
 * 下整轮会被既有的工作区有效性路径终止。这里若仍发布不存在的路径，Linux bwrap 会把
 * 它当作 `--bind` source，再用一次 `never-ran` 掩盖真正的工作区错误。因此返回空落点；
 * 平台缺省根仍按原策略保留。
 */
export async function ensureWritableRootsByMode(
  input: WritableRootsByModeInput,
  hooks: WritableRootsByModeHooks = {},
): Promise<WritableRootsByMode> {
  const landing = input.landingDirnames.map((name) => path.join(input.workspaceRoot, name));
  const rootPresent = await stat(input.workspaceRoot).then(
    () => true,
    () => false,
  );
  if (!rootPresent) {
    return writableRootsByModeFor(input);
  }
  const workspaceReal = await realpath(input.workspaceRoot).catch(() => null);
  if (workspaceReal === null) {
    return writableRootsByModeFor(input);
  }
  const made = await Promise.all(
    landing.map(async (root) => {
      if (!(await madeDir(root, input.workspaceRoot, workspaceReal, hooks))) {
        return null;
      }
      return path.join(workspaceReal, path.relative(input.workspaceRoot, root));
    }),
  );
  const safeLanding = made.filter((root): root is string => root !== null);
  return Object.freeze({
    readOnly: Object.freeze(safeLanding),
    workspaceWrite: Object.freeze([...safeLanding, ...defaultWritableRootsFor(input)]),
    workspaceRootIdentity: workspaceReal,
  });
}

export interface RunWritableRootsInput extends WritableRootsByModeInput {
  /** 启用的插件里有派生运行 owner 声明要落点（`platformNeeds.required`）。 */
  readonly delegated: boolean;
  /**
   * 本轮可能是只读：交互取提交时的模式，无人值守取预先批准的模式。
   *
   * 它只决定**建不建**落点，不决定**选哪一档**——选档由 `resolveSandboxPolicy` 在解析出
   * 最终模式之后做。两者万一不一致，结果是只读档拿到空表、写入工具 fail-closed，不会放宽。
   */
  readonly readOnly: boolean;
}

export interface RunWritableRoots {
  /** 交给主运行（`AgentConfig.extraWritableRootsByMode`）。 */
  readonly main: WritableRootsByMode;
  /** 交给派生运行；没有派生运行 owner 时为 `undefined`。 */
  readonly delegated: WritableRootsByMode | undefined;
}

/**
 * **一轮运行的额外可写根**：主运行一份、派生运行一份，同一次物化。两个组合根共用。
 *
 * 落点只在**本轮可能是只读、或有派生运行 owner** 时才建（`topos-readonly-write-boundary`
 * §3.4 做法 B）：可写档里工作区本身可写、写入工具自己建目录，不必预建；而声明落点的插件
 * 若缺省开启，每轮都建会在几乎每个工作区留下空目录。
 */
export async function ensureRunWritableRoots(
  input: RunWritableRootsInput,
  hooks: WritableRootsByModeHooks = {},
): Promise<RunWritableRoots> {
  const materialize = input.delegated || (input.readOnly && input.landingDirnames.length > 0);
  if (!materialize) {
    return Object.freeze({ main: writableRootsByModeFor(input), delegated: undefined });
  }
  const roots = await ensureWritableRootsByMode(input, hooks);
  return Object.freeze({ main: roots, delegated: input.delegated ? roots : undefined });
}

/**
 * 把一个落点建出来，**建不成就说建不成，一次都不抛**。
 *
 * ## 为什么必须建
 *
 * `mkdir(recursive: true)` 对已存在的目录静默返回，对路径上有普通文件的情形抛 `EEXIST`
 * （落点自己是文件）或 `ENOTDIR`（父段是文件）。而这个函数每一轮运行都跑一次，工作区
 * 又常常就是用户自己的项目目录——那里有一个 `gcc -o out` 留下的、名叫 `out` 的可执行
 * 文件是再普通不过的事。
 *
 * ## 为什么一个错都不许抛出去
 *
 * 这个函数的调用链上**一路没有 `catch`**：`ensureWritableRootsByMode` →
 * `wiringFactsOf` → `runWiringOf` → `startRun`，一直抛到 `run-driver.ts` 的
 * `reportUnstarted`，最后以 `emitStatus(…, 'idle', error.message)` 摆到用户屏幕上。
 * 用户读到的是 `EROFS: read-only file system, mkdir '/Volumes/ro/ws/out'` 这样一句**裸
 * errno**（`control/rules/user-facing-copy.md` 的三段式一段都没有），而**这一轮本来跑得动**——
 * 它可能压根没打算写入 owner 声明的落点。
 *
 * 抛得出来的远不止"被文件占着"那两种：只读挂载卷是 `EROFS`，macOS 上工作区落在
 * `~/Documents` 而客户端没拿到系统授权是 `EPERM`，盘满是 `ENOSPC`，还有 `ELOOP` /
 * `ENAMETOOLONG`。**逐个枚举"哪些该抛"是一条走不通的路**——枚举漏一个，代价就是
 * 一整类环境下这个产品起跑即死。
 *
 * 正确的降级只有一种：**把这个根从表里丢掉，这一轮其余的事照常**。用户那个文件一个
 * 字节都没动，而真要交付时才会撞上一句失败——那时至少运行还活着。
 *
 * ## 创建竞态的边界
 *
 * Node 没有跨平台的 `mkdirat` / `openat(O_NOFOLLOW)`，因此不能把「校验父目录」与
 * 「在该目录下创建子目录」合成一个原子动作。本实现逐段、非递归创建，每段创建前后都
 * 重新看 canonical 位置；越界的根绝不发布。若越界目录是本次刚建且仍为空，会按它的
 * canonical 路径尽力 `rmdir` 回滚。若竞态方同时往里写了内容，空目录回滚会失败；这里
 * 刻意不递归删除别人的数据。也就是说：授权严格 fail-closed，但纯 Node API 无法证明
 * 工作区外绝无短暂或残留的目录副作用。
 *
 * ## 降级之后模型收到的话不理想，如实记着
 *
 * 丢掉某个落点之后，只读运行里的 owner 写入工具会撞上 `guardWritePath`，回话是
 * 「路径 … 不在本次运行的可写范围内（沙箱模式 read-only）」——**它把原因指向沙箱档位，
 * 而真正的原因是该落点建不出来**；`workspace-write` 下则可能是一句裸的 `ENOTDIR`。
 * 两种都不算说得清。要治得让那道闸认识"这个落点没能建出来"，那是另一次改动；
 * 这里先保证**整轮不被打死**，那是两害相权轻的那一头。
 *
 * （这一段曾被收窄成"只对 `EEXIST` / `ENOTDIR` 降级、其余照抛"，理由是"权限配错该报
 * 出来"。那个理由本身成立，但它选错了报出来的**位置**：装配阶段抛，等于用一次起跑即死
 * 去换一句诊断，而那句诊断还是裸 errno。）
 */
async function madeDir(
  root: string,
  workspaceRoot: string,
  workspaceReal: string,
  hooks: WritableRootsByModeHooks,
): Promise<boolean> {
  if (!isStrictDescendant(workspaceRoot, root)) {
    return false;
  }
  const relative = path.relative(workspaceRoot, root);
  const expectedRoot = path.join(workspaceReal, relative);
  let current = workspaceRoot;
  try {
    for (const segment of relative.split(path.sep)) {
      const candidate = path.join(current, segment);
      const expectedCandidate = path.join(workspaceReal, path.relative(workspaceRoot, candidate));
      const existing = await realpath(candidate).catch(() => null);
      if (existing !== null) {
        const directory = await stat(candidate).then(
          (entry) => entry.isDirectory(),
          () => false,
        );
        if (!directory || existing !== expectedCandidate) {
          return false;
        }
        current = candidate;
        continue;
      }

      const parentBefore = await realpath(current);
      if (!isDescendantOrSelf(workspaceReal, parentBefore)) {
        return false;
      }
      await hooks.beforeCreate?.(candidate);
      let created = false;
      try {
        await mkdir(candidate);
        created = true;
      } catch {
        // 并发创建可以继续校验；其他错误会在下一行 realpath 失败后安全降级。
      }
      const resolved = await realpath(candidate).catch(() => null);
      const directory = await stat(candidate).then(
        (entry) => entry.isDirectory(),
        () => false,
      );
      if (!directory || resolved === null || resolved !== expectedCandidate) {
        if (created && resolved !== null) {
          // 只回滚本次新建且仍为空的单段；不递归删除，避免吞掉并发写入者的数据。
          await rmdir(resolved).catch(() => undefined);
        }
        return false;
      }
      current = candidate;
    }
    const resolved = await realpath(root);
    return resolved === expectedRoot;
  } catch {
    return false;
  }
}

function isDescendantOrSelf(parent: string, candidate: string): boolean {
  const relative = path.relative(parent, candidate);
  return (
    relative === '' ||
    (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith(`..${path.sep}`))
  );
}

function isStrictDescendant(parent: string, candidate: string): boolean {
  return candidate !== parent && isDescendantOrSelf(parent, candidate);
}
