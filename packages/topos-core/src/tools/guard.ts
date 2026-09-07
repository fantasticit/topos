/**
 * 工具面的三道守卫：**沙箱模式**、**空间边界**与**执行完整性**。
 *
 * 放在一起，是因为它们回答的是同一个问题的三个面——「这次操作真的被限制住了吗」。
 * 一个管这次运行允不允许写，一个管路径，一个管沙箱报告的事实。
 */
import path from 'node:path';

import type {
  ConfinedArgv,
  SandboxEnforcement,
  SandboxExecutionPolicy,
  SandboxMode,
} from '../exec/sandbox.js';
import {
  SANDBOX_ENFORCEMENTS,
  UNRESTRICTED_SANDBOX_MODE,
  isConfinedPolicy,
  writableRootsFor,
} from '../exec/sandbox.js';
import {
  containsPath,
  normalizeLexically,
  resolveFromWorkspace,
  resolveRealPath,
  type PathResolver,
} from '../scope/paths.js';
import {
  credentialPaths,
  credentialReason,
  runtimeCriticalPaths,
  runtimeCriticalReason,
} from '../scope/runtime-access.js';

import { ToolConfigError, toolFailure, type ToolContext, type ToolResult } from './types.js';

export type PathGuardOutcome =
  | { readonly kind: 'ok'; readonly path: string }
  | { readonly kind: 'rejected'; readonly result: ToolResult };

/**
 * **允许写文件的模式**，正面列举。
 *
 * 写成 `mode !== 'read-only'` 会让将来任何一个新模式**默认可写**，而那是一次
 * 谁都没批准过的放宽；正面列举则相反——新模式在被显式写进这张表之前一律不许写。
 * 边界的缺省方向只有一个是安全的。
 */
const WRITE_ALLOWING_MODES: readonly SandboxMode[] = ['workspace-write', UNRESTRICTED_SANDBOX_MODE];

/**
 * **这次运行允不允许写文件**——唯一判据。
 *
 * 单独转出来不是为了少写一次 `includes`：它今天有三个消费者，而三处必须永远同一个答案：
 *
 *  1. `guardWriteMode`（本文件）——真正把 `Write` / `Edit` 拒掉的那道闸；
 *  2. `tools/bash.ts`——沙箱报告拒绝时，判断这是不是"因为只读"；
 *  3. `composition/prompt-flags.ts`——系统提示词里那句「本次运行是只读的」的开关。
 *
 * 第 3 条是关键：**提示词说的与闸真正做的必须是同一个判据**。各写一份的话，
 * 将来往 `WRITE_ALLOWING_MODES` 里加一个模式，会得到一段说"你写不了"却其实写得了的
 * 提示词（或者反过来）——两种都是明明白白地骗模型，而且都不响。
 */
export function allowsWrite(mode: SandboxMode): boolean {
  return WRITE_ALLOWING_MODES.includes(mode);
}

/**
 * 只读运行里，写入被拒时对模型说的那段话。**措辞只此一份。**
 *
 * `Write` / `Edit` 那条路与 shell 那条路必须说同一句话：分开写的话，模型在一条路上
 * 读到"别再试了"、在另一条路上读到一句可以理解成"路径不对"的话，于是它换一条路
 * 继续试——那正是实测事故的形状（只读子代理换了十几种写法去写同一个文件）。
 */
const READ_ONLY_ADVICE = [
  '只读是这次运行的固定属性，不是这条路径、也不是这个工具的毛病：',
  '换一个路径、换成 scope=runtime、换一个写入类工具、换一门语言的文件 API，',
  '结果完全一样，别再重试。',
  /*
   * **这一句是必须的，而且它此前是假话。**
   *
   * 只读的运行仍然可能有交付落点（`extraWritableRoots`，见 `writableRootsFor`）——
   * 团队成员与子代理就是这么装的：改不了工作区里已有的东西，但交得出自己的产出。
   * 上面那句"换一个写入类工具结果完全一样"对**改文件**成立、对**交付**不成立，
   * 而少了这一句，模型读完只会得出"这一轮什么都产出不了"，把长报告塞进回答里——
   * 那正是这段话本该防住的那种浪费。
   *
   * 判据交给模型自己看得到的工具表，不在这里断言它有没有：这个函数拿不到工具面，
   * 而"猜一个然后说得斩钉截铁"正是 `allowsWrite` 上面那段警告的形状。
   */
  '要交付的是你自己的产出（报告、文档、表格）而不是改某个已有文件时，',
  '看一眼工具表里有没有交付类的工具——那类工具有自己的落点，不受这一条限制。',
  '确实需要改文件的话，请让用户把本次运行的沙箱模式放到 workspace-write。',
].join('');

/**
 * 命令类工具那条路的只读拒绝理由（`tools/bash.ts` 用）。
 *
 * **本函数不看命令文本一个字**——它只在调用方已经拿到两个结构化事实
 * （沙箱自己报的 `denied` 判决 + 这次运行不允许写）之后，负责把话说清楚。
 * 命令意图的风险分类必然被绕过，本包没有、将来也不该有（`topos-sandbox` D1）。
 */
export function readOnlyDenialMessage(mode: SandboxMode, backend: string): string {
  return `沙箱（后端 ${backend}）拦下了这条命令的某个动作，而本次运行的模式是 ${mode}（只读）。${READ_ONLY_ADVICE}`;
}

/**
 * **这次运行允许写文件吗**——写入类工具的第一道闸。
 *
 * ## 它补的是什么
 *
 * 在它之前，`policy.mode` 在整个工具面**只有一个消费者**（`bash.ts` 里那句
 * `assertConfinedPolicy`，且它管的是「不受限模式不得进沙箱」这个反方向）。
 * 于是沙箱模式实际上只约束 `Bash`：`Write` / `Edit` 只问路径在不在工作区边界内、
 * 这次运行读过这个文件没有，**一个字不问模式**。实测形态是
 * `policy.mode = 'read-only'` 下 `Write` 返回 `ok: true` 且盘上真的落了字节——
 * 用户在界面上选了「只读」，模型照样能改他的文件。
 *
 * ## 三条分工，别把它们揉成一条
 *
 *  - **模式闸（本函数）**回答「这次运行允不允许写」。它是**运行的属性**，
 *    与路径无关，因此排在所有路径判定之前：先答它，模型才不会以为换个路径就成。
 *  - **空间边界**（`guardWritePath` / `guardRuntimeWritePath`）回答「写哪儿」。
 *    两者仍是两个函数，但**答案来自同一个模式**：`guardWritePath` 按
 *    `writableRootsFor(policy)` 判，`danger-full-access` 下不设边界。
 *
 *    此前这里写的是相反的话——「合并之后 `danger-full-access` 会顺手把工具面的
 *    工作区边界也解开，而那是另一件事」。那句话是错的，而且错得很贵：用户在界面上
 *    选了「完全访问」，`Write` 与 `Read` 照样以 `path-outside-workspace` 收场，
 *    于是**那一档选了等于没选**。档位就是边界，工具面不该有第二套。
 *  - **专家白名单**回答「这个角色该不该有写工具」。收窄工具表与收窄模式是两把刀，
 *    第一个「既只读又需要 `Bash`」的专家就是它们不能合并的证据。
 *
 * ## `read-only` 拒的是所有写，包括 `scope: 'runtime'`
 *
 * `read-only` 的字面语义就是「什么都不许写」，工作区内外一视同仁。主题目录
 * （`scope: 'runtime'` 那条路，`runtimeWritableRoots` 派生）同样是盘上的文件——
 * 用户选只读时把「改主题」留一个口子，等于让「只读」变成一句要看情况的话。
 * 改主题仍然随时可用，只要这次运行不是只读的。
 *
 * `extraWritableRoots` 与**本闸**仍不相干（它是模式之外逐条列名的可写根，回答的是
 * 「写哪儿」）。但它已经不再只喂给 `Bash`：`guardWritePath` 现在与沙箱那条路共用
 * `writableRootsFor`，因此 `Write` / `Edit` 也认它——两条路认同一份可写根，正是
 * 这次要的东西。
 *
 * ## 措辞要说得出「这是运行的属性」
 *
 * 与 `guardRuntimeWritePath` 同一条纪律：模型读到一句泛化的 permission denied
 * 只会换个写法再试一遍；读到「这次运行是只读的，换什么路径都一样」才会停手。
 *
 * 返回 `undefined` 即放行——与 `checkEnforcement` 同形，调用方一律
 * 「非 `undefined` 就当场返回」。
 */
export function guardWriteMode(
  policy: SandboxExecutionPolicy,
  toolName: string,
  callApproval?: ToolContext['callApproval'],
): ToolResult | undefined {
  if (
    allowsWrite(policy.mode) ||
    (callApproval?.kind === 'path' && callApproval.access === 'write')
  ) {
    return undefined;
  }
  return toolFailure(
    'read-only-mode',
    `本次运行的沙箱模式是 ${policy.mode}（只读），${toolName} 已拒绝，盘上一个字节都没动。${READ_ONLY_ADVICE}`,
  );
}

/**
 * 以工作区根为基准解析一个路径，**不判边界**。
 *
 * **判定逻辑一行都不在这里重写**，直接用 `scope/paths.ts` 的 `resolveFromWorkspace`
 * （先 realpath 再词法规范化）——沙箱策略用的是同一份解析。工具面另写一套，
 * 两套必然漂移，而漂移的表现是「某种写法能穿出去」。
 */
function resolvePath(context: ToolContext, requested: unknown): PathGuardOutcome {
  if (typeof requested !== 'string' || requested.trim() === '') {
    return {
      kind: 'rejected',
      result: toolFailure('invalid-input', 'path 必须是非空字符串。'),
    };
  }
  try {
    return {
      kind: 'ok',
      path: resolveFromWorkspace(context.policy.workspaceRoot, requested, context.resolver),
    };
  } catch (error) {
    return {
      kind: 'rejected',
      result: toolFailure('invalid-input', `路径无法解析：${messageOf(error)}`),
    };
  }
}

/**
 * **读一个文件的路径闸：解析，然后放行。**
 *
 * ## 为什么读不设防
 *
 * 三条，各自独立成立：
 *
 *  1. **命令那条路本来就读得到全盘，而且是本仓自己裁决的**（`topos-sandbox` D9，
 *     原话写在 `exec/backends/bwrap.ts` 文件头：「**没有读限制**。`--ro-bind / /`
 *     是只读地暴露全盘——agent 要跑构建、读依赖、读系统库，读白名单会无穷无尽」）。
 *     Seatbelt 的策略同样是 `(allow default)` + `(deny file-write*)`。也就是说三档
 *     模式下 `cat` 都读得到，而工具面拦下 `Read`——拦住的只有 `Read` 自己。
 *  2. 于是它不是「多一层保险」，是一条**纯粹的不对称**：同一个文件，`Bash` 读得到、
 *     `Read` 读不到，模型只会绕道去 `cat`，而绕过去的那条路没有登记册、没有二进制
 *     检测、没有溢出策略。
 *  3. 凭证不靠读限制守（D10：凭证永不进入 agent 环境）。用读限制去守它，守住的
 *     是一个早就从旁边走过去的东西。
 *
 * ## 唯一的例外：**说得出名字的凭证**
 *
 * 上面第 3 条只成立到"读限制守不住凭证"为止，它不等于"凭证可以随便读"。
 * `<home>/config.json` 里躺着模型档案的明文密钥，而 D10 的整条投入是「凭证永不
 * 进入 agent 环境」——模型 `Read` 一下就拿到明文密钥的话，那条投入白做。装配点
 * 没装 `Bash` 的那类部署（`bashTool: false`）此前**根本没有**读到它的路。
 *
 * 因此这里逐条列名地拒（{@link credentialReason}），**清单之外一个字节都不多拦**：
 * 它不是边界，是一份点名的黑名单，扩成"敏感目录"就变回被裁掉的那个白名单了。
 * 判定与 `.topos` 的运行时保护**共享路径解析、分开清单**，理由写在
 * `scope/runtime-access.ts` 的文件头。
 *
 * **也没有工作区例外**（写那一侧的 {@link runtimeCriticalOutside} 有）：凭证文件与
 * 默认工作区没有包含关系，不需要例外；给了例外，把 `TOPOS_HOME` 配到工作区里面的
 * 那种布局就等于把凭证保护整个放掉。
 *
 * **路径级判定只对具名单文件成立**。`Grep` 的入参是**查找根**、命令是 `grep -r`，
 * 判一次根挡不住一整棵树的内容——那条通道的判定在**结果**那一层，见
 * {@link credentialPathsOf}。两处问的是同一份清单。
 *
 * **拦不住的那条要说清**：`bash` 那条路 `cat <home>/config.json` 照样读得到，
 * 而工具面拦不住它——那正是被推翻的那个错误形态（拦 `Read` 只拦得住 `Read`）。
 * 真正的解法是密钥根本不该以明文落在那个文件里，记在已知口子里，不假装它不存在。
 */
export function guardReadPath(context: ToolContext, requested: unknown): PathGuardOutcome {
  const resolved = resolvePath(context, requested);
  if (resolved.kind === 'rejected') {
    return resolved;
  }
  const home = resolvedAgentHome(context);
  const credential = home === undefined ? undefined : credentialReason(home, resolved.path);
  if (credential === undefined) {
    return resolved;
  }
  return {
    kind: 'rejected',
    result: toolFailure(
      'invalid-input',
      /*
       * **只说这道闸真的管得住的那些路。** 此前这里写的是「换个写法、换个工具都
       * 一样」——那句话是错的，而且错得能被直接利用：`Grep` 的入参是查找根、命令是
       * `grep -r`，换个工具当场就不一样了（实测把 `config.json` 的正文原样带了回来）。
       * 那条通道已经补上（`credentialPathsOf` + 逐行剔除），但 `Bash` 那条路仍然
       * `cat` 得到，**工具面拦不住它**，所以话不能再说成全称。
       *
       * 不在这句话里点出 `Bash` 那条路：如实是"只说真的"，不是"把绕过去的门牌号
       * 念给它听"。那条口子记在 `topos-sandbox-consent` 的已知口子里，给人看。
       */
      `${credential}沙箱档位放开的是这台机器的读写，不是运行时自己的凭证——` +
        '完全访问档下同样拒，换个路径写法、换成 Glob / Grep 也一样，' +
        '这几条路共用同一份清单。需要那把密钥的话，' +
        '请让用户自己把它配到相应的地方去，别让模型经手。',
    ),
  };
}

/**
 * 这次调用的数据根，**经文件系统解析过**；没配就 `undefined`。
 *
 * 为什么要解析：`credentialReason` 拿到的 `target` 已经过 `resolveRealPath`，而
 * `home` 此前是原样传进去的。数据根的路径上但凡有一段软链（macOS 的 `/var`、
 * 用户把 `~/.topos` 指到别处），两边就落在不同的字符串上，`path.relative` 给出
 * `../..`，于是**整条凭证保护静默失效**。一边解析一边不解析，是这类判定最典型的
 * 失效形态。
 *
 * 解析不了（相对路径、软链成环）时退回原值：那种情形下判定"宁可按词法比一次"，
 * 也不该把整条保护丢掉。
 */
function resolvedAgentHome(context: ToolContext): string | undefined {
  if (context.agentHome === undefined) {
    return undefined;
  }
  try {
    return resolveRealPath(context.agentHome, context.resolver);
  } catch {
    return context.agentHome;
  }
}

/**
 * 这次调用里**存着明文凭证的那几个落点**，绝对路径，逐条列出；没配数据根就是空表。
 *
 * 给的是**列表**而不是一个判定函数，因为消费它的是**结果**那一层：`Grep` 的入参
 * 是查找根，它读到哪些文件在调用之前没人知道，只有拿到命中行之后才判得出"这一行
 * 落在哪个文件上"。判定挪到结果层是这条通道唯一堵得住的地方——挪到**根**那一层
 * （"根之下含凭证文件就拒"）看着更简单，但那是一条会误伤到瘫痪的规则：
 * `TOPOS_HOME` 配在工作区里面的布局下，缺省的那次 `Grep`（根就是工作区根）会被
 * 整条拒掉，而模型完全看不出为什么。**范围不是罪名**。
 */
export function credentialPathsOf(context: ToolContext): readonly string[] {
  const home = resolvedAgentHome(context);
  return home === undefined ? [] : credentialPaths(home);
}

/**
 * **读一个路径，但边界跟着这次运行的模式走**：完全访问档不设边界，受限两档只到
 * 工作区为止。
 *
 * ## 它与 {@link guardReadPath} 的分界，不是随手划的
 *
 * `guardReadPath` 那条「读一律不设防」讲的是**具名单文件**的读：模型得先知道路径
 * 才问得出口，而同一个文件 `bash` 里 `cat` 一下照样拿得到，拦下它只拦得住 `Read`
 * 自己。本函数守的是另外两种通道，它们各自都不满足那个前提：
 *
 *  1. `Glob` / `Grep` 是**递归发现**：一次调用把一整棵树的内容取回来，模型一个
 *     路径都不必先知道。而它们走 `exec.searchRunner`——按 `composition/seams.ts`
 *     **刻意不穿沙箱**，宿主的 `createDesktopBoundary` 也不看它们。也就是说
 *     「沙箱那条路本来就读得到」这条论据对它一个字都不成立：它压根没进沙箱，
 *     工具面就是这条路上唯一的闸。更要命的是 `tools/registry.ts` 里这两个工具
 *     **无条件装**，只有 `Bash` 受 `bashTool` 开关管——`bashTool: false` 的部署里
 *     它们是模型读到全盘的唯一通道，而那类部署正是凭证清单存在的理由。
 *  2. `image_describe` 是**外发**：字节离开这台机器交给一个外部端点。
 *     「`cat` 本来就读得到」讲的是模型看不看得到这些字节，一个字都不覆盖
 *     "这些字节会不会被送到别处去"。
 *
 * ## 判据取模式，不取"装没装 `Bash`"
 *
 * 「有 `Bash` 兜底时就不必拦」是成立的推理，但把它写成代码意味着同一台机器上
 * 两次部署给出不同的读边界，而界面上没有任何一处说得出为什么，模型收到的拒绝
 * 理由也解释不了。档位就是边界（`topos-sandbox` D2），这条路照它走：
 * `danger-full-access` 下不设边界——用户点那一下授权的就是"读写这台机器"，
 * 而"完全访问档下也搜不了工作区外"正是刚修好的那个毛病，不许带回来。
 *
 * 凭证那一条**在三档下都还在**（先过 {@link guardReadPath}）：它不是边界。
 */
export function guardConfinedReadPath(context: ToolContext, requested: unknown): PathGuardOutcome {
  const guarded = guardReadPath(context, requested);
  if (guarded.kind === 'rejected' || !isConfinedPolicy(context.policy)) {
    return guarded;
  }
  if (containsPath(context.policy.workspaceRoot, guarded.path)) {
    return guarded;
  }
  /*
   * 与 `guardWritePath` 同一条纪律：**不回解析后的真实路径**（那是边界之外的信息，
   * 回给模型等于用错误消息做了一次目录探测），但把边界与出路说清楚——模型读到
   * 一句泛化的拒绝只会换个写法再试一遍。
   */
  return {
    kind: 'rejected',
    result: toolFailure(
      'path-outside-workspace',
      `路径 ${String(requested)} 解析后不在工作区 ${context.policy.workspaceRoot} 之内` +
        `（沙箱模式 ${context.policy.mode}），已拒绝，进程一次都没起。` +
        '这条路不穿沙箱，工具面就是它唯一的边界，换个写法绕不过去。' +
        '确实要够到工作区之外的话，请让用户把本次运行的沙箱模式放到完全访问。',
    ),
  };
}

/**
 * 这个落点是不是**工作区之外**的、运行时必需的东西；是就给一句说得清后果的话。
 *
 * ## 「工作区之外」这个限定不是修饰，是必需的
 *
 * 默认布局下工作区**本来就住在数据根里面**：`<home>/users/<uid>/workspaces/<wid>/files`。
 * 而 `users` 整个是受保护的目录（会话日志、资料库与工作项都在它下面，那是审计链的根）。
 * 不加这个限定就意味着 `Write a.txt` 这种最普通的调用当场被拒——**实测过**，
 * `test/composition/runtime-write-wiring.test.ts` 那条「工作区里照常写」当场变红。
 *
 * 工作区根之内由**模式**说了算（`read-only` 下照样一个字节都写不进去），
 * 工作区根之外才轮到这条名单。两者管的不是同一片地方，因此不冲突。
 *
 * ## 它守不住的那一种布局
 *
 * 有人把 `AGENT_HOME` 配到工作区**里面**（`TOPOS_HOME=<ws>/.topos`）时，这条名单
 * 够不着它。那是既有行为——那种布局下数据根本来就在可写边界之内，本次改动既没有
 * 让它更糟，也没有顺手修好它。如实记着。
 */
function runtimeCriticalOutside(context: ToolContext, target: string): string | undefined {
  if (context.agentHome === undefined || containsPath(context.policy.workspaceRoot, target)) {
    return undefined;
  }
  return runtimeCriticalReason(context.agentHome, target);
}

/**
 * **写一个文件的路径闸：边界跟着这次运行的模式走。**
 *
 * ## 一条链，不是两套
 *
 * > 模式 → 可写根（`writableRootsFor`）→ 包含判定。
 *
 * 可写根与 `Bash` 那条路是**同一个函数**算出来的。此前不是：工具面有一套与模式
 * 无关的工作区边界，沙箱那边另有一份 `writableRootsFor`，于是长出两种说得出口的
 * 不对称——**`Write` 写不进临时区而 `bash` 能**，以及**用户选了「完全访问」而工具面
 * 什么都没变**。后者是用户报的那个 bug：那一档的语义就是「不设边界」
 * （`topos-sandbox` D2 的显式分支），它却被另一层原样拦住。
 *
 * ## 唯一不跟着放开的东西
 *
 * `.topos` 里**运行时必需的那几个落点**（`runtimeCriticalReason`：捆绑的 Node、
 * 插件产物、会话日志、引导文件与明文配置）**三档都拒**。放开的是「能不能写工作区
 * 之外」，不是「能不能改运行时自己的骨头」——这两件事此前之所以看起来是一件，
 * 只是因为 `.topos` 恰好在工作区外，而那是一个**巧合形态的保护**，边界一放开就没了。
 * 判定用的是既有的那一份，不新写一套；范围与例外见 {@link runtimeCriticalOutside}。
 *
 * ## `read-only` 在这里也是自洽的
 *
 * 那一档的可写根是空表（加上策略显式列名的额外根），因此任何路径都落不进去。
 * 写入类工具仍应先过 {@link guardWriteMode}——它给的是一句说得出「换路径没用」的话，
 * 而本函数给的是「不在可写范围内」。**两者不是互为备份，是先后**。
 */
export function guardWritePath(context: ToolContext, requested: unknown): PathGuardOutcome {
  const resolved = resolvePath(context, requested);
  if (resolved.kind === 'rejected') {
    return resolved;
  }
  const critical = runtimeCriticalOutside(context, resolved.path);
  if (critical !== undefined) {
    return {
      kind: 'rejected',
      result: toolFailure(
        'invalid-input',
        /*
         * **这句话此前的结尾是「别再换个写法重试」，那是一句会帮倒忙的话。**
         *
         * 实测原文（用户 Windows 真机）：模型读完这条拒绝，当场说「让我用 PowerShell
         * 来写入——它的沙箱可能有不同的访问策略」。一句"别换写法"反而告诉了它"换写法"
         * 是一个存在的类别；而在不受限那一档里，命令那条路确实不过这道闸
         * （`tools/bash.ts` 的 `planLaunch`），所以它猜的方向还是对的。
         *
         * 现在只说两件事实：**这个落点不归你改**，以及**要改它得由人来做**。不作
         * "换个写法没用"这种承诺——那句承诺今天在不受限档下是假的，而一条被模型验伪
         * 过的规则，比没有规则更糟。
         */
        `${critical}沙箱模式放开的是工作区之外的读写，不是运行时自己那几个必需的落点。` +
          '这里的改动只能由用户本人在运行时之外去做，不是这次任务的一部分；' +
          '你要放的东西如果是任务产出，请落在工作区里。',
      ),
    };
  }
  /*
   * **不受限那条显式分支**（`topos-sandbox` D2），与 `tools/bash.ts` 的 `planLaunch`
   * 同一个判据、同一个位置：先答「这一档设不设边界」，再谈根。
   */
  if (!isConfinedPolicy(context.policy)) {
    return resolved;
  }
  const roots = writableRootsFor(context.policy, { tempDirs: context.tempDirs ?? [] });
  if (roots.some((root) => containsPath(root, resolved.path))) {
    return resolved;
  }
  const approved = context.callApproval;
  if (
    approved?.kind === 'path' &&
    approved.access === 'write' &&
    containsPath(approved.root, resolved.path)
  ) {
    return resolved;
  }
  /*
   * 拒绝理由里**不带**解析后的真实路径：越界路径的真实归宿本身就是可写范围之外的
   * 信息，回给模型等于用错误消息做了一次目录探测。可写根本身照报——那不是秘密，
   * 而模型不知道自己能写哪儿的话，只会挨个路径试过去。
   */
  const where =
    roots.length === 0 ? '这次运行没有任何可写位置。' : `写得进去的是这几个：${roots.join('、')}。`;
  return {
    kind: 'rejected',
    result: toolFailure(
      'path-outside-workspace',
      `路径 ${requested} 解析后不在本次运行的可写范围内（沙箱模式 ${context.policy.mode}），已拒绝。` +
        `${where}要写别处，得由用户把沙箱模式放到完全访问——换个写法绕不过去。`,
    ),
  };
}

/**
 * 校验一份**只读根**清单，不合法当场抛（构造期错误，不是一次调用的失败）。
 *
 * 唯一一条结构性限制，取自 `topos-sandbox` D2 对额外可写根的同一条：
 * **文件系统根不许当只读根**。放行根目录等于把整盘开放，而调用方仍会以为自己
 * 「只开了一个目录」——那是最难察觉的一种边界失效。相对路径同样拒绝：它相对谁
 * 取决于进程 cwd，而边界不该依赖那个。
 */
export function assertReadableRoots(roots: readonly string[]): readonly string[] {
  for (const root of roots) {
    if (!path.isAbsolute(root)) {
      throw new ToolConfigError(
        `只读根必须是绝对路径，收到：${root}。相对路径相对谁取决于进程 cwd，边界不该依赖它。`,
      );
    }
    if (normalizeLexically(root) === path.parse(root).root) {
      throw new ToolConfigError(
        `只读根不得是文件系统根，收到：${root}。那等于把整盘开放，而调用方仍以为只开了一个目录。`,
      );
    }
  }
  return Object.freeze([...roots]);
}

/**
 * 这条路径在盘上真的存在吗。**用 `PathResolver` 问，不碰 `node:fs`**——本包禁止
 * `src/` 下 import `node:fs`，而文件系统访问一律走注入进来的那个端口。
 */
function exists(target: string, resolver: PathResolver): boolean {
  try {
    resolver.realpath(target);
    return true;
  } catch {
    return false;
  }
}

/** 在单个只读根内解析；解析不了或落在根外都返回 `null`（由调用方接着试下一个根）。 */
function resolveUnderRoot(root: string, requested: string, resolver: PathResolver): string | null {
  const resolved = attemptResolve(root, requested, resolver);
  return resolved !== null && resolved.inside ? resolved.resolved : null;
}

/**
 * 在**只读根**清单内解析一个路径（用户诉求：模型读得到自己的运行日志）。
 *
 * 与 `guardReadPath` 分成两个函数而不是给它加个开关：两者放行的是不同的目录，
 * 而且这一条**没有配套的写入路径**。合成一个函数，某天有人给写类工具也接上它都不会
 * 有人注意到——而那一刻「模型不能改自己的历史」就没了。
 *
 * 判定一行都不新写：`resolveRealPath` + `containsPath`，与技能子文件那条路同一份
 * （先 realpath 再词法比较，因此指向根外的软链、`..` 逐级上爬同样被拒）。
 *
 * **清单为空即一律拒绝**，不退回工作区边界：静默换一条更宽或更窄的边界都属于
 * 「调用方以为自己在做 A，实际发生了 B」，而这类错误在下游没有任何地方能被发现。
 */
export function guardReadablePath(
  roots: readonly string[],
  requested: unknown,
  resolver: PathResolver,
): PathGuardOutcome {
  if (typeof requested !== 'string' || requested.trim() === '') {
    return { kind: 'rejected', result: toolFailure('invalid-input', 'path 必须是非空字符串。') };
  }
  if (roots.length === 0) {
    return {
      kind: 'rejected',
      result: toolFailure(
        'invalid-input',
        '本部署没有开放任何只读的运行时目录，这条路上读不到东西。工作区内的文件请照常读。',
      ),
    };
  }
  /*
   * **先挑真的存在的那一个。**
   *
   * 开放的根不止一个之后，相对路径会同时"落在"每一个根里——尾段尚不存在时
   * 解析保留词法形式，于是 `containsPath` 对第一个根就成立。按顺序取第一个的话，
   * 一份写在主题目录里的文件会被解析成会话目录下的同名文件，最终报"读取失败"，
   * 而模型完全看不出为什么：它给的路径没错，错的是它落到了另一个根下。
   */
  const candidates = roots
    .map((root) => resolveUnderRoot(root, requested, resolver))
    .filter((resolved): resolved is string => resolved !== null);
  const picked = candidates.find((target) => exists(target, resolver)) ?? candidates[0];
  if (picked !== undefined) {
    return { kind: 'ok', path: picked };
  }
  /*
   * 拒绝理由里带上**开放的根**，不带解析后的真实路径——后者是根之外的信息，
   * 回给模型等于用错误消息做了一次目录探测（同 `guardWritePath`）。
   */
  return {
    kind: 'rejected',
    result: toolFailure(
      'invalid-input',
      `路径 ${requested} 不在开放的只读目录之内，已拒绝。开放的是：${roots.join('、')}。` +
        '这条路只读，且只到这几个目录为止——运行时自身的配置与密钥不在其中。',
    ),
  };
}

/**
 * 模型可写的那几个运行时目录，连同它们所属的数据根。
 *
 * 两项**必须一起给**：只有知道数据根在哪，才判得出一个根圈进了 `<home>/bin` 还是
 * `<home>/desktop/themes`——而那正是「开放 `.topos` 给模型写」与「把应用删了」之间
 * 的全部区别。
 */
export interface RuntimeWriteAccess {
  /** AGENT_HOME（数据根）。保护判定只在它之内生效，用户项目里的 `bin/` 不受影响。 */
  readonly agentHome: string;
  /** 开放出来的可写根，逐个列举。**空表即那条路一律拒绝**。 */
  readonly roots: readonly string[];
}

/**
 * 校验一份可写根清单，不合法当场抛（构造期错误，不是一次调用的失败）。
 *
 * 前两条与 `assertReadableRoots` 一字不差（不许相对路径、不许文件系统根）。
 * 后两条是可写这条路独有的：**根必须落在数据根之内**，且**不得是、也不得圈住
 * 运行时必需的落点**。少了前一条，后一条判不到——它的判定只在数据根之内生效。
 *
 * 为什么放在构造期而不是每次调用时：一个把 `<home>` 整个开放出去的配置是**配置
 * 失误**，不是模型的一次越界。等到运行期逐次拒绝的话，症状是"模型莫名其妙什么
 * 都写不进去"，而根因在另一个文件的另一行——这里当场炸，报的就是那一行。
 */
export function assertRuntimeWriteAccess(access: RuntimeWriteAccess): RuntimeWriteAccess {
  const critical = runtimeCriticalPaths(access.agentHome);
  for (const root of access.roots) {
    if (!path.isAbsolute(root)) {
      throw new ToolConfigError(
        `可写根必须是绝对路径，收到：${root}。相对路径相对谁取决于进程 cwd，边界不该依赖它。`,
      );
    }
    if (normalizeLexically(root) === path.parse(root).root) {
      throw new ToolConfigError(
        `可写根不得是文件系统根，收到：${root}。那等于把整盘开放，而调用方仍以为只开了一个目录。`,
      );
    }
    /*
     * **可写根必须落在数据根之内。**
     *
     * 下面两条（不得是、不得圈住运行时必需的落点）判的都是「往 `.topos` 内部放宽」
     * 这一个方向，而 `runtimeCriticalReason` 的判定**只在 `agentHome` 之内生效**
     * ——那是刻意的，用户项目里也有 `bin/`，一并判成"运行时必需"是货真价实的误伤。
     * 代价是：一个压根不在数据根里的根**每一条检查都过**。实测形态是
     * `{ agentHome: <home>, roots: [<homedir>/.ssh] }` 被原样接受。
     *
     * 而 `scope: 'runtime'` 这条路**不经工作区边界**（`fs-write.ts` 里 runtime 与
     * workspace 是互斥的两条分支），也不看沙箱模式。少这一条，它就是一条可以指向
     * 盘上任何位置的写入通道，而本模块整段说法是「模型能碰 `.topos` 的哪一部分」。
     *
     * 眼下不可达（宿主硬编码 `[themesRoot(home)]`），但这一层守的本来就是
     * 「第 1 层被人放宽的那一天」——那一天到来时，前三条一条都不会响。
     */
    if (!containsPath(access.agentHome, root)) {
      throw new ToolConfigError(
        `可写根 ${root} 不在数据根 ${access.agentHome} 之内，已拒绝。` +
          'scope=runtime 开放的是运行时自己那片目录里点名的几个，不是磁盘上的任意位置；' +
          '工作区里的文件走 scope=workspace，那条路有工作区边界管着。',
      );
    }
    const reason = runtimeCriticalReason(access.agentHome, root);
    if (reason !== undefined) {
      throw new ToolConfigError(`不能把运行时必需的目录当可写根：${reason}`);
    }
    const swallowed = critical.find((target) => containsPath(root, target));
    if (swallowed !== undefined) {
      throw new ToolConfigError(
        `可写根 ${root} 把运行时必需的 ${swallowed} 圈了进去，已拒绝。` +
          '开放的粒度要落到具体目录（如主题目录），不能整个数据根一开了之。',
      );
    }
  }
  return Object.freeze({ agentHome: access.agentHome, roots: Object.freeze([...access.roots]) });
}

/** 在可写根内解析：返回解析后的真实路径与「它落在某个根之内吗」。都解析不了返回 `null`。 */
function resolveForRoots(
  roots: readonly string[],
  requested: string,
  resolver: PathResolver,
): { readonly resolved: string; readonly inside: boolean } | null {
  let fallback: string | null = null;
  for (const root of roots) {
    const resolved = attemptResolve(root, requested, resolver);
    if (resolved === null) {
      continue;
    }
    if (resolved.inside) {
      return resolved;
    }
    fallback = resolved.resolved;
  }
  return fallback === null ? null : { resolved: fallback, inside: false };
}

function attemptResolve(
  root: string,
  requested: string,
  resolver: PathResolver,
): { readonly resolved: string; readonly inside: boolean } | null {
  try {
    const real = resolveRealPath(root, resolver);
    // **刻意不用 `path.join`**：它当场折叠 `..`，而那正是必须留到 realpath 之后再做的事。
    const absolute = path.isAbsolute(requested) ? requested : `${real}${path.sep}${requested}`;
    const target = resolveRealPath(absolute, resolver);
    return { resolved: target, inside: containsPath(real, target) };
  } catch {
    return null;
  }
}

/**
 * 在**可写根**清单内解析一个路径（用户诉求：模型写得进新主题）。
 *
 * 与 `guardWritePath` / `guardReadablePath` 并列成第三个函数而不是给谁加个开关：
 * 三者放行的是不同的目录，而这一条是**唯一带写入的**。合成一个函数，某天有人把
 * 会话日志接上它都不会有人注意到——而那一刻「模型不能改自己的历史」就没了。
 *
 * 拒绝理由要**说得出为什么**：模型读到一句泛化的 permission denied 只会换个写法
 * 再试一遍；读到「这是运行时捆绑的 Node，删了下次起不来」才会停手。
 */
export function guardRuntimeWritePath(
  access: RuntimeWriteAccess,
  requested: unknown,
  resolver: PathResolver,
): PathGuardOutcome {
  if (typeof requested !== 'string' || requested.trim() === '') {
    return { kind: 'rejected', result: toolFailure('invalid-input', 'path 必须是非空字符串。') };
  }
  if (access.roots.length === 0) {
    return {
      kind: 'rejected',
      result: toolFailure(
        'invalid-input',
        '本部署没有开放任何可写的运行时目录，这条路上写不了东西。工作区内的文件请照常写。',
      ),
    };
  }
  const found = resolveForRoots(access.roots, requested, resolver);
  const reason =
    found === null ? undefined : runtimeCriticalReason(access.agentHome, found.resolved);
  if (found !== null && found.inside && reason === undefined) {
    return { kind: 'ok', path: found.resolved };
  }
  /*
   * 带上**开放的根**与（判得出时）**它为什么必需**，但不带解析后的真实路径——
   * 后者是根之外的信息，回给模型等于用错误消息做了一次目录探测（同 `guardWritePath`）。
   */
  return {
    kind: 'rejected',
    result: toolFailure(
      'invalid-input',
      `${reason ?? `路径 ${requested} 不在开放的可写目录之内，已拒绝。`}` +
        `这条路只写得进这几个目录：${access.roots.join('、')}。` +
        '运行时自身的可执行文件、插件、会话日志与配置都不在其中，别再换个写法重试。',
    ),
  };
}

/**
 * 校验调用方声明的执行完整性要求（tasks 5.10）。
 *
 * **刻意没有缺省值**。缺省成 `partial` 等于替部署方选了「接受降级」；缺省成 `full`
 * 会让 Windows 上任何一条命令都跑不了（该后端恒为 `partial`）。两个缺省都是库替
 * 部署方做的安全决定，而这种决定必须是显式的。
 */
export function assertEnforcementRequirement(value: unknown): SandboxEnforcement {
  if (typeof value !== 'string' || !SANDBOX_ENFORCEMENTS.includes(value as SandboxEnforcement)) {
    throw new ToolConfigError(
      `requiredEnforcement 必须是 ${SANDBOX_ENFORCEMENTS.join(' / ')} 之一，收到：${String(value)}。` +
        '它没有缺省值：接受降级还是要求绝对边界，是部署方的安全决定，不该由库替它选。',
    );
  }
  return value as SandboxEnforcement;
}

/**
 * **消费者对沙箱执行完整性的核对**（`topos-sandbox` D3、tasks 5.10）。
 *
 * 接缝只能**报告**事实，没有任何机制阻止调用方无视 `partial` 照跑不误——
 * 这一层就是那个「阻止」。返回非 `undefined` 即表示本次执行必须被拒绝，
 * 且**调用方必须在启动进程之前调用它**：核对发生在启动之后就什么都没挡住。
 */
export function checkEnforcement(
  confined: ConfinedArgv,
  required: SandboxEnforcement,
): ToolResult | undefined {
  if (required === 'partial' || confined.enforcement === 'full') {
    return undefined;
  }
  return toolFailure(
    'enforcement-insufficient',
    `后端 ${confined.backend} 报告的执行完整性为 ${confined.enforcement}，` +
      `而本次调用要求 ${required}：该执行已被拒绝，进程未启动。` +
      'partial 表示当前后端或内核 ABI 只能管住所承诺效果的一个子集，' +
      '把它当作 full 使用，边界就只是「多数情况成立」。',
  );
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
