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

/** 一条受保护目录的理由要用到的、由组合根汇总的运行期事实。 */
export interface CriticalReasonOptions {
  /** 已启用插件声明的数据用途（名词短语）。缺省或空即退回中性文案。 */
  readonly storagePurposes?: readonly string[] | undefined;
}

/** 回执里最多点名几项用途，超出写「等」，免得回执随插件数量膨胀。 */
const STORAGE_PURPOSE_DISPLAY_LIMIT = 6;

/**
 * 数据根下 `users/` 这棵树的理由。**「与插件数据」恒保留**：声明是自报的，某个插件漏报
 * 不能让这句话变成「只有会话日志」，从而误导模型以为树里其余东西可写。
 */
function storageReason(options: CriticalReasonOptions): string {
  const purposes = options.storagePurposes ?? [];
  if (purposes.length === 0) {
    return '这里是会话日志与插件数据的存放处，不可写。';
  }
  const shown = purposes.slice(0, STORAGE_PURPOSE_DISPLAY_LIMIT).join('、');
  const more = purposes.length > STORAGE_PURPOSE_DISPLAY_LIMIT ? '等' : '';
  return `这里是会话日志、${shown}${more}与插件数据的存放处，不可写。`;
}

/**
 * 数据根下**整棵目录都改不得**的那几个，配一句说得清「为什么」的话。
 *
 * 这几条各有各的后果，所以理由是逐条写的而不是一句通用的「没权限」：模型读到
 * 泛化的拒绝只会换个写法再试一遍，读到「删了它下次就起不来」才会停手。
 */
/**
 * **本表是「先列先胜」的**：{@link runtimeCriticalReason} 用 `find` 取**第一条**
 * 前缀命中的条目，不取最长匹配。
 *
 * 这条性质有一个直接后果，写在这里免得下一个人白写一条规则：**任何嵌在
 * `users/` 之下的条目都永远轮不到**——`['users']` 排在前面且它是所有
 * `users/<uid>/…` 的前缀，于是嵌套条目是一条不会执行的死规则，连同它那句
 * 精心写的理由一起读不到。要保护 `users/` 之下的某样东西，靠的是**继承**，
 * 而不是再加一条。
 */
const CRITICAL_DIRS: ReadonlyArray<
  readonly [readonly string[], string | ((options: CriticalReasonOptions) => string)]
> = [
  [['bin'], '这里是运行时捆绑的 Node 入口，删了它一条命令都跑不起来。'],
  [['plugins'], '这里是已安装插件的包树与可执行文件，删了它装过的插件全部失效。'],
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
  [['desktop', 'prompts'], '这是运行时的提示词目录，不可写。'],
  /*
   * **这一条同时是「模型改不到自己那份预先批准」的落脚点**。
   *
   * 扩展把自己的定义文档写在 `users/` 这棵树之下，其中一类写着两样东西：跑什么，以及
   * **无人值守时可以自行放行哪些边界**（core 这一侧的形状是 `UnattendedPreapproval`，
   * 见 `security/types.ts`）。它可写 = 一次提示注入就能把自己被授予的权限改宽，而改动
   * 要到下一次无人值守的运行才生效，中间没有任何人会看到。
   *
   * **具体落到哪几段，core 一个字都不写在这里。** 那是扩展自己的布局；这里从前抄着
   * 一份完整的落点，而抄一份的代价是它在对方改布局的那天安静变假——**本条保护一个
   * 字节都不依赖那份落点**（它靠的是整棵 `users/` 的继承），所以那串路径除了会过期
   * 以外不起任何作用。core 是地基，不该知道自己长在哪个功能上。
   *
   * **靠继承，不加新条目**——这不是省事，是本表「先列先胜」（见上）逼出来的唯一解：
   * 任何一条更深的条目都永远被本条目抢先命中，是死规则；而用户那一段是运行期才知道
   * 的，也没法靠调整顺序绕开。因此这条理由**必须把那些定义也说进去**，否则读到拒绝的
   * 人会以为只是碰了会话日志。
   */
  [['users'], storageReason],
];

/**
 * 数据根下**单个文件**改不得的那几个。
 *
 * **本表只认一段路径**（{@link runtimeCriticalReason} 里 `segments.length === 1` 那道闸）。
 * 想保护更深的落点，得走 {@link CRITICAL_DIRS}，而那张表是「先列先胜」的——嵌在
 * `users/` 之下的条目永远轮不到。因此**新落点该落在数据根的根上**，不是随手挑个子目录：
 * 挑深了，两份保护里只剩下一份表达得出来。
 */
const CRITICAL_FILES: ReadonlyArray<readonly [string, string]> = [
  ['secrets.json', '这是已授权服务的凭据文件，不可写。'],
  ['home.json', '这是写着数据根位置的引导文件，不可写。'],
  ['config.json', '这是含明文密钥的系统配置，不可写。'],
  /*
   * **这一条挡的是「模型把壳骗到别人的进程上」**。
   *
   * 后台服务不再由壳 spawn 之后，端口与令牌只能落盘，客户端靠读这份文件才知道
   * 连哪儿。它可写 = 一句重定向就能把 `address` / `port` 改到攻击者的进程上，而壳
   * 连过去做的第一件事就是把令牌发过去——此后用户以为在和自己的运行时说话。
   *
   * **它同时在 {@link CREDENTIAL_FILES} 里，那不是重复**：那一份管读（读到令牌 = 拿到
   * 整个控制面），本条管写（改掉地址 = 把令牌送出去）。两件事，两个后果，缺一边都有洞。
   */
  ['daemon.json', '这是后台服务的连接凭据，不可写。'],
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
  [['secrets.json'], '这是已授权服务的访问令牌，不可读。'],
  [['config.json'], '这是含渠道级明文密钥的系统配置，不可读。'],
  [['config.damaged.json'], '这是上一份系统配置的存档，内含同一批明文密钥，不可读。'],
  [['cli', 'config.json'], '这是含明文密钥的命令行配置，不可读。'],
  /*
   * **这一条与上面三条不是一类东西：它泄漏的不是密钥，是整个控制面。**
   *
   * 后台服务把端口与令牌落在这里（`@topos/host` 的 `daemon-endpoint.ts`），因为壳
   * 不再 spawn 它、stdout 那条通道没了。而这把令牌是控制面**全部方法**的权限：
   * 提交任意提示词（→ 任意工具）、改模型端点（→ 把密钥外发到别处）、给内核级插件
   * 授信（**那道闸防的正是"模型给自己装插件"**）、接管会话、关停进程。
   *
   * 换句话说：上面三条被读走的后果是"密钥泄漏"，这一条被读走的后果是**模型拿到了
   * 它自己那道授信闸的钥匙**。所以它必须在表上，且必须比那三条更早被想到。
   *
   * **它同样在 `CRITICAL_FILES` 里**——那一份管的是"改掉地址把壳骗走"，与本条无关。
   *
   * 拦不住的那条照旧要说清：`Bash` 那条路 `cat <home>/daemon.json` 读得到，工具面
   * 拦不住它（与 `config.json` 同一个已知口子）。真正的解法是这份文件里那串东西
   * 不该是一把长期有效的凭证，记在已知口子里，不假装它不存在。
   */
  [['daemon.json'], '这是后台服务的连接凭据，不可读。'],
];

/**
 * 原子写的中间文件名（`<目标>.<uuid>.tmp`）。
 *
 * **按完整的 uuid 形态精确匹配，不是笼统的 `.tmp` 后缀。** 判据与 `store/local/doc-store.ts`
 * 里那一条同形（那边用它挑出"不是文档"的条目），理由在这里更重：放宽成"任意 `.tmp`"
 * 会把用户自己放在数据根上的 `notes.tmp` 一并判成读不得、改不得，而模型完全看不出
 * 为什么——那是另一种坏，且是静默的。
 */
const TEMPORARY_FILE = /\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.tmp$/i;

/**
 * 把末段还原成**它的正主**：`config.json.<uuid>.tmp` → `config.json`；不是中间文件
 * 就原样交回来（连同 `segments` 本身，好让调用方用 `!==` 判"动过没有"）。
 *
 * ## 为什么两份清单都要过这一道
 *
 * `writeFileAtomic`（`store/local/atomic-write.ts`，全仓唯一那一份原子写）的形态是
 * 「建 `<目标>.<uuid>.tmp` → 写 → fsync → rename」。而两份清单判的是**路径段逐字
 * 相等**，于是那零点几秒里盘上躺着一个**内容与正主逐字相同、却不在册**的文件：
 * 实测形态是 `Read <home>/daemon.json` 被拒、`Read <home>/daemon.json.<uuid>.tmp`
 * 原样返回完整的一次性引导凭据；同一个形状对 `config.json` 成立，那一份里是明文
 * 模型密钥。**内容一样，判定就必须一样**，否则这两份清单守的是文件名不是内容。
 *
 * **只还原末段**：中间文件是就地建在正主旁边的，目录那几段一个字都不会变。
 */
function landingSegments(segments: readonly string[]): readonly string[] {
  const tail = segments.at(-1);
  if (tail === undefined || !TEMPORARY_FILE.test(tail)) {
    return segments;
  }
  return [...segments.slice(0, -1), tail.replace(TEMPORARY_FILE, '')];
}

/**
 * `target` 落在数据根之内吗；是就交出**规范化后的数据根**与**相对路径的各段**。
 *
 * 三条判定（运行时必需、明文凭证、以及将来任何一条）共用这一份解析，理由不是
 * 少写几行：它们必须对「`<开放目录>/../../config.json` 算不算落在数据根里」给出同一个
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
  const landing = landingSegments(inside.segments);
  const found = CREDENTIAL_FILES.find(([name]) => sameSegments(name, landing));
  if (found === undefined) {
    return undefined;
  }
  const file = path.join(inside.root, ...found[0]);
  const reason = `${file} 存着明文凭证，读不得：${found[1]}`;
  return landing === inside.segments
    ? reason
    : `${path.join(inside.root, ...inside.segments)} 是 ${file} 正在写入时的中间文件，` +
        `里面是同一批内容，因此同样读不得：${found[1]}`;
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
 *
 * ## 原子写的中间文件**不在这份枚举里，而它仍然被咬住**
 *
 * 中间文件名是 `<落点>.<uuid>.tmp`，uuid 每次都不一样——枚举不出来，也不该假装
 * 枚举得出来（往表里塞一条通配符，`assertRuntimeWriteAccess` 与沙箱禁区那两个
 * 按**绝对路径**消费清单的地方会当场拿到一条不存在的路径）。
 *
 * 它被咬住靠的是一条结构性事实：中间文件名是**在落点后面接后缀**，因此消费这份
 * 枚举的那一层（`tools/search.ts` 的 `siftCredentialHits`，判据是「这一行提到了那个
 * 落点吗」）对它同样成立——`<home>/config.json.<uuid>.tmp:3:sk-…` 这一行里含着
 * `<home>/config.json`。**代价如实记**：剔除说明里报的是**落点**的名字，不是那份
 * 中间文件的名字。
 *
 * 路径级的那两个问法（{@link credentialReason} / {@link runtimeCriticalReason}）不靠
 * 这条巧合，它们自己认得那个形状（{@link landingSegments}）。哪天中间文件改成落点
 * **旁边**另起一个名字，这条巧合就没了——`test/tools/temporary-landing.test.ts` 的
 * 「枚举那一侧」把这个前提钉在那里。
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
export function runtimeCriticalReason(
  home: string,
  target: string,
  options: CriticalReasonOptions = {},
): string | undefined {
  const inside = relativeToHome(home, target);
  if (inside === undefined) {
    return undefined;
  }
  const { root, segments } = inside;
  /*
   * **按路径段前缀匹配，不是只比第一段。**
   *
   * `desktop/prompts` 要挡而开放给模型写的子目录要放行——只比第一段的话这两件事
   * 表达不出来，而把整个 `desktop` 挡掉会顺手打死模型向开放目录存条目的那条路。
   */
  const dir = CRITICAL_DIRS.find(([name]) => startsWithSegments(name, segments));
  if (dir !== undefined) {
    const why = typeof dir[1] === 'function' ? dir[1](options) : dir[1];
    return `${path.join(root, ...dir[0])} 是运行时必需的目录，改不得：${why}`;
  }
  /*
   * **中间文件与正主同罪**（{@link landingSegments}）：`daemon.json.<uuid>.tmp` 里躺着
   * 与 `daemon.json` 逐字相同的内容，改得动它就等于改得动那份记录——正主被拒而它放行，
   * 这份清单守的就成了文件名而不是内容。
   */
  const landing = landingSegments(segments);
  const file =
    landing.length === 1 ? CRITICAL_FILES.find(([name]) => name === landing[0]) : undefined;
  if (file === undefined) {
    return undefined;
  }
  const landingPath = path.join(root, file[0]);
  return landing === segments
    ? `${landingPath} 是运行时必需的文件，改不得：${file[1]}`
    : `${path.join(root, ...segments)} 是 ${landingPath} 正在写入时的中间文件，改它等于改那一份，` +
        `因此同样改不得：${file[1]}`;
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
 * 写得进去却读不出来是没法用的：覆盖一份既有条目之前必须先读它（`Write` 的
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
 * **刻意不含**：`root`（可写根，本来就读得到）、插件的只追加索引（发布即不可变
 * 靠它在可写范围外成立）、插件数据目录（有各自的结构化工具，走文件系统读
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
 * shell 启动文件这一类的答案不只是「开一个终端」：桌面宿主每次就绪后也会跑一次用户 shell
 * 取 `PATH`（`topos-host` 的 `user-shell-path.ts`），在沙箱外，不带宿主凭证。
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
