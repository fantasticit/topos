/**
 * `Bash`：经沙箱接缝包装后启动一条命令（design D5、tasks 5.4 / 5.5 / 5.10）。
 *
 * 四条不可退让的性质：
 *
 *  1. **返回必须带退出码。** 把标准输出、标准错误拼起来返回，模型无法可靠判断
 *     命令是否失败——它会把一条报错的编译当成编译通过。退出码还必须出现在正文的
 *     **第一行**：写在尾部的话，正是超大输出这种最需要它的场合会被截断吃掉。
 *  2. **不加载登录 profile。** `-c` 而不是 `-lc`，并剔除 `BASH_ENV` / `ENV`
 *     （非交互 shell 仅剩的启动脚本入口）。部署方的 profile 会把 agent 的环境
 *     悄悄换成另一副样子，而故障现场毫无线索。
 *  3. **沙箱不可用即失败，绝不降级为不受限执行**（`topos-sandbox` D7）。
 *  4. **执行完整性必须在启动之前核对**（tasks 5.10）：接缝只能报告 `partial`，
 *     真正把它挡下来的是这里。
 *
 * 第 3 条与「用户显式选了不受限」是两件事，别读混：fail-closed 禁止的是**一个需要
 * 限制的策略被静默地按不受限方式执行**。策略本身就是 `danger-full-access` 时，
 * 不受限执行正是它字面要求的东西，而这条路由 {@link planLaunch} 的显式分支走
 * （`topos-sandbox` D2）。
 *
 * 本文件**没有**任何理解命令意图的代码：安全边界由沙箱强制，命令文本的风险分类
 * 必然被绕过（`topos-sandbox` D1），将来也不该有。
 */
import type { ClassifierRules } from '../exec/classify.js';
import { classifyExecution } from '../exec/classify.js';
import { isUnrestricted, revalidateWorkspaceConstrainedWritableRoots } from '../exec/policy.js';
import type { ConfinedArgv, SandboxEnforcement, SandboxSeam } from '../exec/sandbox.js';
import { assertConfinedPolicy, isSandboxError } from '../exec/sandbox.js';
import { isScopeError } from '../scope/errors.js';
import { resolveWithinWorkspace } from '../scope/paths.js';
import type { PathResolver } from '../scope/paths.js';

import type { BackgroundProcesses } from './background.js';
import {
  allowsWrite,
  assertEnforcementRequirement,
  checkEnforcement,
  messageOf,
  readOnlyDenialMessage,
} from './guard.js';
import type { ProcessRunResult, ProcessRunner } from './ports.js';
import {
  ToolConfigError,
  fieldOf,
  stringField,
  toolFailure,
  type Tool,
  type ToolContext,
  type ToolErrorCode,
  type ToolInputSchema,
  type ToolResult,
} from './types.js';
import { commandSecurity } from './security.js';

/**
 * 非登录、非交互：这条 argv 的形态本身就是「不读 profile」的一半。
 *
 * **`--norc` 不是多余的。** 非交互 shell 本不该读 `.bashrc`，除非 bash 认为自己是
 * 被 rshd / sshd 启动的；它的判据是 `isnetconn(0)`——标准输入是不是 socket。
 * 而 Node 在 macOS 上给子进程的 stdio 管道**正是 socketpair**，于是这条判据恒真：
 * agent 起的每一条命令都会去执行部署方的 `.bashrc`。实测形态是一次普通的
 * `echo hi` 在 stderr 里带回 `/Users/…/.bashrc: line 8: /.cargo/env: No such file`
 * ——开发者自己的 rc 文件在 agent 的进程里跑，而环境表是空的。
 * 剔除 `BASH_ENV` / `ENV` 挡不住它，只有这个标志能。
 */
const DEFAULT_SHELL = ['/bin/bash', '--norc', '-c'] as const;

/** 登录 shell 的写法。`-lc` 这类组合标志同样要认出来。 */
const LOGIN_FLAGS = /^-(?:-login|[a-z]*l[a-z]*)$/;

/** 非交互 shell 仅剩的两个启动脚本入口，一并剔除。 */
const PROFILE_ENV_VARS = ['BASH_ENV', 'ENV'] as const;

const DEFAULT_TIMEOUT_MS = 120_000;

/** 单路输出的字节上限：没有它，一条 `yes` 就能在超时到来之前吃光内存。 */
const DEFAULT_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;

/**
 * 两种方言的门面：**名字、描述、入参说明**。
 *
 * 机制完全共用（沙箱包装、完整性核对、退出码抬头、输出上限），差的只有模型
 * 看得见的那一层。名字必须跟着实际跑的东西走——叫 `Bash` 而底下跑 PowerShell
 * 是一个会让模型一直写错语法、且从工具表上看不出来的谎言
 * （`topos-windows-runnable` D-W1）。
 */
interface Dialect {
  readonly name: 'Bash' | 'PowerShell';
  readonly description: string;
  readonly commandHint: string;
  /** 缺省 argv 前缀。PowerShell 没有——落点是部署事实，本包不猜。 */
  readonly defaultShell: readonly string[] | undefined;
  /**
   * 拼在模型那条命令**前面**的一段，与命令同处一个 argv 元素。
   *
   * 空串表示这门方言不需要（Unix 侧一个字都不许多）。
   */
  readonly commandPrelude: string;
}

/**
 * 让 PowerShell 自己讲 UTF-8。
 *
 * ## 为什么必须有这一段
 *
 * `node/process-runner.ts` 把子进程两路输出**按 UTF-8 解**，这在 Unix 上是事实，
 * 在 Windows 上不是：Windows PowerShell 5.1 是 .NET Framework 控制台程序，写字符串
 * 时用 `[Console]::OutputEncoding`，而那个值默认跟随控制台代码页——中文系统上是
 * 936（GBK）。于是 `中文` 走的是四个 GBK 字节，按 UTF-8 解出来是三个 U+FFFD，
 * **不可逆**：模型此后再也看不到那几个字，而它会把这串替换字符当成真的文件名，
 * 原样写进下一条命令的入参——「显示出来的 PowerShell 参数是乱码」由此而来，
 * 且那条命令必然找不到文件。
 *
 * ## 为什么修在这一端，而不是在解码端猜代码页
 *
 * 猜要知道本机 `GetACP()`（Node 不给），且 pwsh 7 与 5.1 的缺省不一样，PowerShell
 * 里再调起来的 native 工具又各说各话。把编码器本身钉死是唯一一处**说了算**的地方：
 * `[Console]::OutputEncoding` 同时决定 PowerShell 怎么**写**自己的字符串、以及怎么
 * **读** native 命令的标准输出，一处赋值把两个方向一起摆正。
 *
 * `$OutputEncoding` 是第三个方向（PowerShell 管道送进 native 命令的 stdin）：
 * 5.1 的缺省是 **ASCII**，不动它的话 `… | native.exe` 这一路的中文被逐字换成 `?`。
 *
 * ## 三处刻意的写法
 *
 *  - **`try`/`catch` 兜住**：没有控制台可依附时 setter 会抛。一次编码修复不许把
 *    模型的命令整条弄挂——修不成就退回原状，那只是回到今天的行为。
 *  - **不换行**：与命令同行，PowerShell 报错里的行号才还指着模型写的那一行。
 *  - **`UTF8Encoding` 的无参构造**（不是 `[Text.Encoding]::UTF8`）：后者带 BOM 标识。
 *
 * ## 第四个方向：**写文件**
 *
 * 上面三个方向管的都是进程间那条管道，而模型在 Windows 上最常做的事之一是写文件，
 * 那条路**不跟着 `[Console]::OutputEncoding` 走**：`Out-File` / `Set-Content` /
 * `Add-Content` / `Export-Csv` 在 Windows PowerShell 5.1 上缺省写 ANSI（中文系统
 * 就是 GBK）。于是模型写出去的中文成了 GBK 字节，下一次 `Read` 按 UTF-8 解出来是
 * 替换字符——与 stdout 那条路一模一样的不可逆损失，只是换了个出口。
 *
 * `$PSDefaultParameterValues['*:Encoding']` 是唯一一处**一次说完**的地方；逐个
 * cmdlet 去交代等于指望模型每次都记得加 `-Encoding`。
 *
 * **代价要说清：5.1 上这个 `utf8` 带 BOM。** 5.1 的 `-Encoding utf8` 写的是
 * BOM + UTF-8（PowerShell 7 才把 `utf8` 定义成无 BOM、另给 `utf8BOM`）。也就是说
 * 这一条把「GBK」换成了「带 BOM 的 UTF-8」——**而后者在本仓已经是无害的**：读文本
 * 那一层统一剥掉开头的 BOM（`store/text.ts`）。两者是一对，单独上任何一条都只解决
 * 一半：只剥不钉，写出去的仍是 GBK（读回来是替换字符）；只钉不剥，写出去的 BOM 会
 * 让下一个 `JSON.parse` 在第一个字符上抛。
 *
 * `>` 与 `>>` 这两个重定向操作符**管不了**：5.1 上它们固定写 UTF-16LE，
 * `$PSDefaultParameterValues` 对它们不起作用。那一条只能靠工具描述里那句话——
 * **而那句话此前不在描述里**（`topos-windows-tool-stability` D2）：注释指着一条
 * 并不存在的兜底，于是这个洞看上去有人守着、实际一个字都没说。已补。
 *
 * **在真 Windows 上没有验证过**（开发机是 macOS，跑不了 PowerShell）：机检只到
 * 「交给运行器的 argv 长这样」为止，「输出真的变成 UTF-8 了」仍是缺口。
 */
const POWERSHELL_UTF8_PRELUDE =
  'try{[Console]::OutputEncoding=[System.Text.UTF8Encoding]::new()}catch{};' +
  '$OutputEncoding=[Console]::OutputEncoding;' +
  "try{$PSDefaultParameterValues['*:Encoding']='utf8'}catch{};";

const BASH: Dialect = {
  name: 'Bash',
  description: '在受限沙箱内执行一条 shell 命令，返回退出码与两路输出。',
  commandHint: '要执行的 shell 命令。',
  defaultShell: DEFAULT_SHELL,
  commandPrelude: '',
};

/**
 * PowerShell 那份描述里的每一句都是**模型会猜错、且实测撞过的事**，不是客套。
 *
 * 前三句是语言与生命周期：
 *
 *  - 路径形态：它默认会写 `/c/Users/...` 或 `~`，那在原生 Win32 路径上不成立；
 *  - 环境变量：`$VAR` 在 PowerShell 里是它自己的变量，读进程环境要 `$env:VAR`；
 *  - **每次调用是全新进程**：模型默认假设 `cd` 能跨调用保留，而这里不能——
 *    不写明的话它会先 `cd` 再在下一次调用里用相对路径，然后困惑于文件找不到。
 *    现在用结构化 `cwd` 指定本次进程目录，不再让模型拼 `cd` 与分隔符；原描述曾让模型
 *    「传 path 参数」，但 schema 里根本没有那个字段，照它写必然先错一次。
 *
 * 后三句是「怎么调」，来自一次真机实测的完整失败链（两个人各自耗尽预算）：
 *
 *  - **不要再套 `cmd /c` / `powershell -Command`**：壳本身就是 PowerShell，多套一层
 *    就多一层引号规则。实测形态是 `cmd /c "C:\…\npm.cmd install"` 被 cmd 的嵌套引号
 *    规则粘成一个 token，报 `'"C:\…\npm.cmd install' is not recognized`。
 *  - **`npm` / `npx` / `node_modules\.bin\` 下的入口是批处理**（`.cmd`），不是 `.exe`。
 *    按 Unix 常识当成可执行文件去调，撞上解析规则就只能一路手动拆
 *    （实测退到了 `node node_modules/jest/bin/jest.js`）。
 *  - **5.1 没有 `&&` / `||`**：管道链操作符是 PowerShell 7 才引入的，而 Windows 自带的
 *    是 5.1。这是模型从 Unix 侧带过来的最强习惯之一，实测里第一条命令就撞上了。
 *    光说"不支持"不够——不给替代写法，它的下一步是退回 `cmd /c`，而那条路上面刚堵掉。
 *  - **别名不认 Unix 参数**：`ls` / `cat` / `cp` / `mv` / `rm` / `ps` 在 PowerShell 里
 *    都是 cmdlet 的别名，于是 `ls -la` / `rm -rf` **解析得到命令、卡在参数上**，
 *    报的是「找不到参数 'la'」而不是「命令不存在」——后者模型一眼就改道，前者它会
 *    反复试同一个形状。而 `grep` / `sed` / `awk` / `head` / `tail` / `which` 压根不存在。
 *    这一句同时把它推回本仓自己那几件工具（`Read` / `Grep` / `Glob`），那才是这台
 *    机器上唯一跨平台一致的读与搜。
 *  - **写文件的编码**：三处实测的坑都发生在模型自己写脚本时，工具层拦不住，只能先说。
 *    `-Encoding ASCII` 把非 ASCII 换成 `?`（用户的 `.npmrc` 里中文路径就这么坏的，
 *    随后 npm 去 `mkdir '…\??\npm-cache'`）；Windows PowerShell 5.1 的
 *    `-Encoding UTF8` **带 BOM**，Python 的 `json` 当场报 `Unexpected UTF-8 BOM`。
 *  - **`>` / `>>` 写 UTF-16LE**：这一条前奏里的 `$PSDefaultParameterValues` **够不着**
 *    （它只作用于 cmdlet 的 `-Encoding` 参数，重定向操作符不走那条路），所以它是这
 *    几句里唯一一条**只能靠说**的。`POWERSHELL_UTF8_PRELUDE` 的注释一直指着它，
 *    而描述里此前没有这句话。
 *  - **自动变量不是临时变量名**：PowerShell 的变量名不区分大小写，`$PID` / `$HOME` /
 *    `$PWD` / `$args` / `$input` / `$Error` / `$Host` 都由运行时维护。把来自 shell、Python
 *    或业务缩写的同名变量照搬过来，会覆盖会话状态或直接撞上只读变量。
 *  - **复杂内容不穿三层引号栈**：本工具已经把正文放进 `-Command`；再内联 JSON 或多行
 *    脚本，就要同时满足 PowerShell、外部程序与载荷自己的引号规则。模型手上已有
 *    `Write` / `Edit`，先落文件、再传普通路径，边界更少且内容可回读。
 *
 * **代价要说清**：这几句每次请求都进上下文。它们只在 PowerShell 工具真被注册时
 * 存在——Unix 侧一个字节都不多，这正是选「按平台分叉的描述」而不是提示词的理由
 * （完整裁决见 `test/tools/powershell-dialect.test.ts` 文件头）。
 */
const POWERSHELL: Dialect = {
  name: 'PowerShell',
  description:
    '在受限沙箱内执行一条 PowerShell 命令，返回退出码与两路输出。' +
    '路径用原生 Windows 形态（C:\\...），读环境变量用 $env:NAME。' +
    '每次调用都是全新进程：变量、函数都不跨调用保留；要换工作目录请传 cwd 字段，不要在命令里拼 cd 与分隔符。' +
    '壳本身就是 PowerShell，不要再套 cmd /c 或 powershell -Command——多一层壳就多一层引号规则，含空格的路径正是从那里断的。' +
    'Windows PowerShell 5.1 没有 && 与 ||（管道链操作符是 PowerShell 7 才引入的）：多条命令用 ; 串接。' +
    'cmdlet 不写 $LASTEXITCODE：它留着的是这条命令里上一个外部程序的退出码，没跑过外部程序时它根本不存在；' +
    'cmdlet 的错误默认也不中断脚本，于是 A; B 里 A 失败而 B 成功时整条命令的退出码仍是 0' +
    '（-Command 的退出码只看最后一条的 $?）——' +
    '要判上一条是否成功用 $?，要让错误真的中断就加 -ErrorAction Stop。' +
    '外部程序自己的退出码（pytest 的 5、linter 的 2 这种）经 -Command 一律被压成 1，' +
    '要把它原样带出来就在命令末尾加 exit $LASTEXITCODE。' +
    'npm / npx 以及 node_modules\\.bin\\ 下的入口都是 .cmd 批处理，直接按名字调即可。' +
    'ls / cat / cp / mv / rm / ps 只是 cmdlet 的别名，不认 Unix 参数——ls -la、rm -rf 都会报「找不到参数」，' +
    '要写成 cmdlet 自己的参数（如 Remove-Item -Recurse -Force）；' +
    'grep / sed / awk / head / tail / which 在这台机器上不存在，读文件与搜内容请用 Read、Grep、Glob 这几件工具。' +
    '写文件注意编码：-Encoding ASCII 会把中文等非 ASCII 字符变成 ?，' +
    'Windows PowerShell 5.1 的 -Encoding UTF8 会写 BOM（Python 的 json 会因此报错）；' +
    '要无 BOM 的 UTF-8 就用 [IO.File]::WriteAllText(路径, 内容)。' +
    '重定向 > 和 >> 在 Windows PowerShell 5.1 上固定写 UTF-16LE（这一条连 $PSDefaultParameterValues 都改不掉），' +
    '别拿它生成要交给别的程序读的文件。' +
    '$PID / $HOME / $PWD / $args / $input / $Error / $Host 是 PowerShell 自动变量，变量名不区分大小写；' +
    '不要拿它们作赋值目标，临时变量请使用含义明确的新名字。' +
    'ConvertTo-Json 缺省只序列化两层，更深的子树会变成 "System.Object[]" 这类类型名字符串' +
    '（产出的仍是合法 JSON、不报错；5.1 上连警告都没有，7.1 起才会发一条 warning），' +
    '要完整结构就显式传 -Depth。' +
    '复杂 JSON 或多行脚本不要内联进 command 的引号栈；先用 Write / Edit 落成文件，' +
    '再把路径作为普通参数传给外部程序。',
  commandHint: '要执行的 PowerShell 命令。每次调用是全新进程，状态不保留。',
  defaultShell: undefined,
  commandPrelude: POWERSHELL_UTF8_PRELUDE,
};

/**
 * 「非零退出是预期内的」那个入参的说明。
 *
 * ## 为什么必须由模型声明，而不是由本工具猜
 *
 * 同一句 `python x.py` 可能是脚本崩了，也可能是它在**报告检查结果**——两者的退出码
 * 一模一样，而"哪一种"只有发起调用的那一方知道。没有任何可靠的自动判据，所以这一格
 * 只能是一句声明。
 *
 * ## 它修的是什么
 *
 * 一次实测事故里，压垮运行的最后一次失败是「质量检查脚本报告 footer 溢出」——
 * **脚本成功地完成了它的工作**，以非零退出码报告"我发现了一个问题"。这是 linter、
 * 测试运行器、`grep`（无匹配返回 1）的标准行为，而 agent 因为"发现了问题"被扣一次
 * 失败预算。同类失败攒够十二次，运行终止。
 *
 * ## 描述里必须点名典型场景
 *
 * 这一格**靠模型记得用**，不点名等于没有。三个场景是实测里真正撞过的那三类，
 * 有一条机检钉着它们不会在下次重写描述时被顺手删掉。
 *
 * ## 边界一个字都不放宽
 *
 * 它只作用于「命令真的跑起来了、以非零退出结束，**而且没有任何一处拦过它**」这一格。
 * 启动失败、沙箱运行器故障、超时、只读拒绝、以及可写运行里的沙箱拒绝
 * （`sandbox-denied`）**全部排在它之前返回**——声明这一格换不到任何一条被拦下的路。
 *
 * 最后那一档是独立评审逼出来的：它此前不存在，可写运行里被沙箱拦下的动作直落兜底
 * 的 `command-failed`，于是一条带声明的调用实测回了 `{ok:true}`。这段注释当时写着
 * "换不到任何一条被拦下的路"，而那句话在那个场景下是假的。
 */
const EXPECT_NON_ZERO_HINT =
  '声明这条命令的非零退出属于预期内的报告，而不是故障。' +
  '适用于 linter、测试运行器、以及 grep 这类「没找到就返回 1」的命令：' +
  '它们以非零退出告诉你检查结果，而不是说自己崩了。' +
  '声明之后，非零退出不再被记作工具失败，退出码与两路输出照常如实返回。' +
  '拿不准这条命令失败意味着什么时不要声明它——那会把真故障也读成正常结果。';

/**
 * 后台那个入参的说明。**只在装了注册表时才出现在 schema 里**（`preview.seam` 那条
 * 样板：缺省一个都不接，不接的结果是明确的降级而不是错误）。
 *
 * 三句话各挡一件实测会犯的错：
 *
 *  - **哪些命令该走它**：模型默认把开发服务器当普通命令跑，然后困惑于超时；
 *  - **怎么拿输出**：不写明的话它会以为起完就没有下文了；
 *  - **不吃 `timeoutMs`**：写明"不受它约束"，否则模型会顺手填一个两分钟的上限，
 *    然后它的服务在两分钟后消失，而它不知道是自己填的。
 */
const BACKGROUND_HINT =
  '为真时把这条命令挂到后台：立刻返回一个进程 id，进程**活过本轮**，' +
  '之后用 BackgroundOutput 读它的新增输出、用 BackgroundKill 收走它。' +
  '开发服务器、watch 模式这类不会自己结束的命令必须走它。' +
  '后台进程不受 timeoutMs 约束。';

/** camelCase 与同一张 schema 上的 `timeoutMs` 一致——一张表里两种拼法是自找的坑。 */
const BACKGROUND_FIELD = 'runInBackground';

function schemaOf(dialect: Dialect, background: boolean): ToolInputSchema {
  return {
    properties: {
      command: { description: dialect.commandHint, type: 'string' },
      cwd: {
        description: '本次进程的工作目录。可传工作区内的相对路径或绝对路径；省略时取会话默认目录。',
        type: 'string',
      },
      timeoutMs: { description: '本次执行的墙钟上限，只能比工具配置更短。', type: 'integer' },
      expectNonZero: { description: EXPECT_NON_ZERO_HINT, type: 'boolean' },
      ...(background
        ? { [BACKGROUND_FIELD]: { description: BACKGROUND_HINT, type: 'boolean' } }
        : {}),
    },
    required: ['command'],
    type: 'object',
  };
}

export interface BashToolOptions {
  readonly sandbox: SandboxSeam;
  readonly runner: ProcessRunner;
  /**
   * 本调用方要求的执行完整性。**必填、无缺省**——理由见 `guard.ts`
   * 的 `assertEnforcementRequirement`。
   */
  readonly requiredEnforcement: unknown;
  /** shell 的 argv 前缀，缺省 `['/bin/bash', '-c']`。含登录标志时构造期即拒绝。 */
  readonly shell?: readonly string[] | undefined;
  /** 子进程的完整环境变量表，缺省空表。**不隐式继承宿主进程。** */
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly timeoutMs?: number | undefined;
  readonly maxOutputBytes?: number | undefined;
  /**
   * 长驻进程的会话级注册表。**不给即整条后台的路不装**——入参里不出现那个字段，
   * 模型也就不会去要一个这个部署给不了的东西（`preview.seam` 那条样板）。
   *
   * 它**不是一个新接缝**：注册表自己不起进程，进程仍由本工具那一份 `runner` 起
   * （`BackgroundStartSpec.runner` 逐次给）。于是"后台跑的和前台跑的是同一个运行器"
   * 在结构上成立，而不是靠装配点两处填对同一个实例。
   */
  readonly background?: BackgroundProcesses | undefined;
}

function assertNoLoginShell(shell: readonly string[]): readonly string[] {
  if (shell.length === 0 || shell[0] === undefined || shell[0] === '') {
    throw new ToolConfigError('shell 至少要有一个非空的程序名。');
  }
  const login = shell.slice(1).filter((token) => LOGIN_FLAGS.test(token));
  if (login.length > 0) {
    throw new ToolConfigError(
      `shell 不得包含登录标志（${login.join(', ')}）：login shell 会加载部署方的 profile，` +
        '把 agent 的环境悄悄换成另一副样子，而故障现场毫无线索。',
    );
  }
  return shell;
}

/** 环境变量表由工具显式构造：合并宿主环境等于把凭证默认交给受限进程。 */
function childEnv(base: Readonly<Record<string, string>>): Record<string, string> {
  const env = { ...base };
  for (const name of PROFILE_ENV_VARS) {
    delete env[name];
  }
  return env;
}

function sandboxErrorResult(error: unknown): ToolResult {
  /*
   * `SANDBOX_MODE_NOT_CONFINABLE` 这一档**本工具自己已经到不了了**：不受限策略在
   * {@link planLaunch} 里就分岔走了直接启动，压根不会递给接缝。留着映射不是死代码
   * ——`sandbox` 是注入进来的端口，宿主自造的接缝仍可能抛它，而那时把它读成
   * 「本机没有沙箱后端」会指着一个与症状无关的东西。
   */
  const code: ToolErrorCode = isSandboxError(error, 'SANDBOX_MODE_NOT_CONFINABLE')
    ? 'sandbox-mode-not-confinable'
    : 'sandbox-unavailable';
  return toolFailure(code, messageOf(error));
}

/**
 * 一次执行的**归因材料**：这条命令是谁包的、它的拒绝方言与运行器失败规则是什么。
 *
 * 刻意比 {@link ConfinedArgv} 窄。归因那三个函数（{@link verdictCode}、
 * {@link bodyOf}、{@link deniedByReadOnly}）本来就只用得着这三样，而收窄之后它们
 * **在类型上就读不到 `enforcement`**——那正是不受限那条路上唯一一个无法诚实填写的
 * 字段（既不是 `full` 也不是 `partial`，是「没有后端可报告」）。用 `ConfinedArgv`
 * 兜住两条路，就得给不受限那条编一个假的完整性，而那是 `topos-sandbox` D7 明令禁止
 * 的「静默的不受限透传」换了个更难看出来的形态。
 */
type ExecutionOrigin = ClassifierRules & { readonly backend: string };

/**
 * 不受限那条路的归因材料。
 *
 * **两组规则都空，是事实不是省事**：没有后端，就没有后端的拒绝方言，也没有启动器
 * 的致命签名。于是 `classifyExecution` 在这条路上恒为 `ordinary`——一条完全没经过
 * 限制的命令，它的非零退出只可能是它自己失败了。填上别的后端的方言等于声称一次
 * 根本不存在的拦截。
 *
 * `backend` 因此永远不会被读到（`denied` 分支不可达），留一个说得出口的名字是为了
 * 万一将来有人把它打进日志时，那行字是「没有」而不是某个后端的名字。
 */
const UNCONFINED_ORIGIN: ExecutionOrigin = Object.freeze({
  backend: 'none',
  denialSignatures: Object.freeze([]),
  runnerFailureRules: Object.freeze([]),
});

/**
 * 这一条命令**怎么启动**：受限那条经沙箱包装，不受限那条直接启动原命令行。
 *
 * 与 `guard.ts` 的 `PathGuardOutcome` 同形：`rejected` 就当场返回给模型，
 * 调用方一句 `if` 打发，不必分辨是哪一种拒绝。
 */
type LaunchPlan =
  | {
      readonly kind: 'launch';
      readonly argv: readonly string[];
      readonly origin: ExecutionOrigin;
    }
  | { readonly kind: 'rejected'; readonly result: ToolResult };

/**
 * **不受限模式的那条显式分支**（`topos-sandbox` D2）。
 *
 * D2 的原话是「`danger-full-access` 的消费者根本不调用本接缝，直接启动原命令行；
 * 绕过是一条显式分支，不是 provider 内部的条件判断」。命令工具是这条接缝**唯一**
 * 的消费者，也就是那句话里的调用方——这个函数就是那条分支。
 *
 * 它从前不存在，只有半句：`assertConfinedPolicy` 把不受限策略挡下来，而挡下来之后
 * 该走的路谁都没写。桌面端接通那一档之后，用户拿到的是一段自相矛盾的输出——宿主先
 * 发一条 `RUN_UNCONFINED`（「这一轮命令不经沙箱」），紧接着每一次调用都以
 * `sandbox-mode-not-confinable` 收场，而那个码归 `never-ran`，第一次撞上就终止整轮。
 *
 * ## 这个函数**只决定两件事**：argv 包不包、归因材料是什么
 *
 * 它刻意不启动进程、不碰环境表、不碰超时与输出上限——那些由调用方在本函数之外
 * **一处**施加，两条分支到那里合流。这不是随手选的形状，是唯一挡得住漂移的形状：
 * 两条路各写一份启动代码，超时与输出上限会各自漂移，而**那种漂移没有任何测试会红**。
 *
 * 上游（`@deepseek-ai/dsh-sandbox-windows-acl` 所在的那个仓）用继承拿到同一件事：
 * 不受限那条走 `super.run(spec)`，受限那条走 `this.runArgv(spec, confined.argv)`，
 * 底下是同一个 spec、同一套限额。机制不同，性质一样。
 *
 * ## 三条不许跟着一起放开的东西
 *
 *  - **超时与输出上限照旧**：它们与沙箱无关，是「别让一条 `yes` 吃光内存 / 别让一条
 *    命令挂死整轮」。合流之后统一施加，因此这里根本没有放开它们的口子。
 *  - **环境表不随模式变**：不受限那条拿到的就是装配点给的那一张，一个键都不多。
 *    这一条最容易被想反——「都完全访问了还挡什么」。挡的是**凭证**
 *    （`TOPOS_MODEL_API_KEY` 一类真的躺在宿主环境里），而模型能把它发到哪儿，在不受限
 *    这一档只会更宽不会更窄：三个后端本来就都不限制出网，不受限连文件边界都没有。
 *    至于那张表**该怎么造**（`buildAgentProcessEnv` 已经改成擦除式：整份宿主环境
 *    减去像凭证的键名与自家 `TOPOS_*` 前缀），是另一件事、另一刀——它对三档一视同仁，
 *    不归本分支管。这里要守的只有「同一次装配给出的表，不因模式而不同」。
 *  - **`checkEnforcement` 不适用，不是被跳过**：要核对的是「后端报告的完整性」，
 *    而这条路上没有后端、没有报告。要求 `full` 的部署不该因此在用户显式选择的完全
 *    访问下一条命令都跑不了——那正是本轮修的这个 bug 的另一种形态。
 *
 * ## 这里**没有**新增第二层告警
 *
 * 「这一轮不受限」由宿主逐次留痕（`run-driver.ts` 的 `RUN_UNCONFINED`），每次运行
 * 一条 warn 帧。工具再补一条只会让同一件事在转录里出现两遍，而重复的告警会被读者
 * 学会忽略——那比只说一遍更糟。
 *
 * 上游在**结果**上盖一个 `sandbox: { mode, denied: false }` 的结构化留痕（注意它那条
 * 路上同样**没有** `enforcement` 字段——没有后端就报不出完整性，与 {@link ExecutionOrigin}
 * 收窄的理由一字不差）。我们没有照抄：`ToolResult` 上没有这个字段，加一个是协议改动
 * （得抬次版本），而它要表达的事实这条链上已经有了——`policy.mode` 与那条逐次的帧。
 */
function planLaunch(
  argv: readonly string[],
  policy: ToolContext['policy'],
  resolver: PathResolver,
  sandbox: SandboxSeam,
  required: SandboxEnforcement,
): LaunchPlan {
  /*
   * 判据用 `isUnrestricted`，不在这里再写一次 `mode === 'danger-full-access'`。
   *
   * 那个函数的文档里写的就是这条分支（「调用方据此走显式分支直接启动原命令行」），
   * 可它在本次改动之前**全仓零个产线调用者**——为一条从来没写出来的分支准备的谓词，
   * 正是这个 bug 留下的痕迹。
   */
  if (isUnrestricted(policy)) {
    return { kind: 'launch', argv, origin: UNCONFINED_ORIGIN };
  }
  let confined: ConfinedArgv;
  try {
    /*
     * owner 落点在**离后端最近的同步点**重验：必须仍是创建时冻结的工作区身份与落点身份。
     * 这能封住策略装配到工具调用之间的替换，但不能虚称原子消除 TOCTOU：`confine` 只拼
     * argv，bwrap / Landlock / Seatbelt 启动器稍后才由内核再次解析路径；Node 没有跨平台
     * 目录句柄相对授权原语。该末段窗口的安全根除需要后端持有目录句柄或等价的内核对象，
     * 不属于这份纯路径接缝能承诺的能力。
     */
    const currentPolicy = revalidateWorkspaceConstrainedWritableRoots(policy, resolver);
    confined = sandbox.confine(argv, assertConfinedPolicy(currentPolicy));
  } catch (error) {
    return { kind: 'rejected', result: sandboxErrorResult(error) };
  }
  // **核对必须发生在启动之前**（tasks 5.10）：核对发生在启动之后就什么都没挡住。
  const insufficient = checkEnforcement(confined, required);
  if (insufficient !== undefined) {
    return { kind: 'rejected', result: insufficient };
  }
  return { kind: 'launch', argv: confined.argv, origin: confined };
}

/** 退出码在**第一行**，且信号、超时、输出上限三种「不是普通退出」的情形都写明。 */
function headerOf(observed: ProcessRunResult): string {
  const parts = [`退出码 ${observed.exitCode ?? 'null'}`];
  if (observed.signal !== undefined && observed.signal !== null) {
    parts.push(`被信号 ${observed.signal} 终止`);
  }
  if (observed.timedOut) {
    parts.push('执行超时，进程已被收走');
  }
  if (observed.outputTruncated) {
    parts.push('输出撞上字节上限，进程已被提前收走，以下只是前缀');
  }
  return parts.join('；');
}

/**
 * 这次失败是不是「只读运行里的一次写入尝试」。
 *
 * **判据是两个已有的结构化事实的合取，一个字的命令文本分析都没有**（`topos-sandbox` D1
 * 与本文件顶部第四条）：
 *
 *  > 沙箱**自己**报的 `denied` 判决（后端声明的拒绝方言，`exec/classify.ts`）
 *  > **且** 这次运行的模式不允许写（`guard.ts` 的 `allowsWrite`，与 `Write`/`Edit`
 *  > 那道闸同一个判据）。
 *
 * ## 为什么必须是合取
 *
 * 只看模式：只读运行里一次红测试、一次编译报错同样是非零退出，把它们也说成"只读"，
 * 模型会去要一个它根本不需要的权限，而它真正该做的是读那条报错。更糟的是死路刹车
 * （`loop/failure.ts`）按码计数——三次红测试就会把运行掐掉。
 *
 * 只看 `denied`：可写运行里被拦下的动作（出网、某个受限的系统调用）与只读无关，
 * 那时说"这次运行是只读的"是一句假话。
 *
 * ## 它**不保证拦得住**，只保证拦住之后说得清
 *
 * 沙箱缺席、拒绝方言不匹配、或者边界被放宽时，这里一个字都不会说——那一半靠系统
 * 提示词里那句「本次运行是只读的」（`prompts/41-mode.md`）。两层是互补的，
 * 不是同一层的两份实现。
 */
function deniedByReadOnly(
  observed: ProcessRunResult,
  origin: ExecutionOrigin,
  policy: ToolContext['policy'],
): boolean {
  return !allowsWrite(policy.mode) && classifyExecution(observed, origin).verdict === 'denied';
}

function verdictCode(
  observed: ProcessRunResult,
  origin: ExecutionOrigin,
  policy: ToolContext['policy'],
  expectNonZero: boolean,
): ToolErrorCode | undefined {
  if (observed.spawnError !== undefined) {
    return 'launch-failed';
  }
  // 运行器失败优先于一切：命令根本没执行，与「命令失败了」正交（`exec/classify.ts`）。
  if (classifyExecution(observed, origin).verdict === 'runner-failure') {
    return 'sandbox-runner-failure';
  }
  if (observed.timedOut) {
    return 'timeout';
  }
  if (observed.exitCode === 0) {
    return undefined;
  }
  /*
   * **排在 `command-failed` 之前，排在超时之后。**
   *
   * 超时说的是"进程被我们收走了"，那是关于执行本身的事实，比"为什么被拦"更靠前；
   * 而 `command-failed` 是兜底档——下面这两档都比它具体，具体的必须先说话。
   *
   * 两档的先后也不能换：`deniedByReadOnly` 是**合取**（沙箱报了 `denied` **且**
   * 这次运行不许写），它比"沙箱报了 denied"更具体，而更具体的先说话。
   */
  if (deniedByReadOnly(observed, origin, policy)) {
    return 'read-only-mode';
  }
  /*
   * **可写运行里的沙箱拒绝**（出网被拦、受限系统调用、越界写入……）。
   *
   * 这一档曾经不存在，被拦的动作直落下面那个兜底档——独立评审实测出两个后果：
   * 一次带 `expectNonZero` 的调用把它洗成了 `{ok:true}`，而退出码恰好是 `126` 时
   * `classifyToolFailure` 把它判成完全不计费的 `invalid-call`。两者的根都是
   * "兜底档下面藏着一件有确定归因的事"（详见 `types.ts` 那个码的说明）。
   */
  if (classifyExecution(observed, origin).verdict === 'denied') {
    return 'sandbox-denied';
  }
  /*
   * **声明只在这最后一格生效**（见 `EXPECT_NON_ZERO_HINT`）。
   *
   * 位置就是它的全部安全性：上面每一档——启动失败、运行器故障、超时、只读拒绝、
   * 可写运行里的沙箱拒绝——都已经 return 掉了。把这一句提到它们中任何一个前面，
   * 模型就能靠一个布尔把一次被拦下的动作洗成"正常结果"。
   */
  return expectNonZero ? undefined : 'command-failed';
}

function bodyOf(
  observed: ProcessRunResult,
  origin: ExecutionOrigin,
  policy: ToolContext['policy'],
): string {
  const sections = [headerOf(observed)];
  if (observed.spawnError !== undefined) {
    sections.push(`进程未能启动：${observed.spawnError}`);
  }
  if (classifyExecution(observed, origin).verdict === 'denied') {
    /*
     * 只读那一档换一段**说得出「别再试了」**的话。从前这里只有一句
     * 「沙箱拦下了这条命令的某个动作」——它读起来完全可以是路径不对或权限没配好，
     * 而那正是实测事故里模型换了十几种写法的原因。措辞与 `Write` / `Edit`
     * 同一份出处（`guard.ts`），两条路不许各说各的。
     */
    sections.push(
      deniedByReadOnly(observed, origin, policy)
        ? readOnlyDenialMessage(policy.mode, origin.backend)
        : `沙箱拦下了这条命令的某个动作（后端 ${origin.backend}）。`,
    );
  }
  if (observed.stdout !== '') {
    sections.push(`--- 标准输出 ---\n${observed.stdout}`);
  }
  if (observed.stderr !== '') {
    sections.push(`--- 标准错误 ---\n${observed.stderr}`);
  }
  return sections.join('\n');
}

/**
 * 后台起完之后回给模型的那段话。
 *
 * **必须带上下一步怎么做**：只回一个 id，模型会以为这条命令的输出就此没有下文，
 * 于是要么再跑一次前台版（然后超时），要么当场宣布做完了。
 */
function backgroundBodyOf(id: string, dialect: Dialect): string {
  return (
    `已在后台启动，进程 id 是 ${id}。它**活过本轮**，不随这一轮结束被收走。\n` +
    `读它自上次以来的新增输出：BackgroundOutput（id 传 ${id}）。\n` +
    `不用了就收走它：BackgroundKill（id 传 ${id}）。\n` +
    `注意 ${dialect.name} 每次调用都是全新进程，后台这条也一样——它的 cwd 与变量不影响别的调用。`
  );
}

function createCommandTool(dialect: Dialect, options: BashToolOptions): Tool {
  const required = assertEnforcementRequirement(options.requiredEnforcement);
  const configured = options.shell ?? dialect.defaultShell;
  if (configured === undefined) {
    // 装配点没给壳。**不猜**：`powershell.exe` 的落点是部署事实，本包去 `PATH`
    // 里找它等于把「模型的命令由谁解释」交给任何能改 `PATH` 的人。
    throw new ToolConfigError(
      `${dialect.name} 工具必须由装配点给出 shell——本包不猜可执行文件的位置。`,
    );
  }
  const shell = assertNoLoginShell(configured);
  const env = childEnv(options.env ?? {});
  const ceiling = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxOutputBytes = options.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES;

  const background = options.background;

  return {
    description: dialect.description,
    inputSchema: schemaOf(dialect, background !== undefined),
    name: dialect.name,
    security: commandSecurity(dialect.name === 'Bash' ? 'bash' : 'powershell'),
    async execute(input: unknown, context: ToolContext): Promise<ToolResult> {
      const command = stringField(input, 'command');
      if (command === undefined || command === '') {
        return toolFailure('invalid-input', 'command 必须是非空字符串。');
      }
      const askedCwd = fieldOf(input, 'cwd');
      if (askedCwd !== undefined && (typeof askedCwd !== 'string' || askedCwd.trim() === '')) {
        return toolFailure('invalid-input', 'cwd 必须是非空字符串。');
      }
      let cwd: string;
      const requestedCwd = typeof askedCwd === 'string' ? askedCwd : context.cwd;
      try {
        cwd =
          requestedCwd === undefined
            ? context.policy.workspaceRoot
            : resolveWithinWorkspace(context.policy.workspaceRoot, requestedCwd, context.resolver);
      } catch (error) {
        if (!isScopeError(error)) {
          throw error;
        }
        return toolFailure(
          error.code === 'WORKSPACE_BOUNDARY_VIOLATION'
            ? 'path-outside-workspace'
            : 'invalid-input',
          `cwd ${String(requestedCwd)} 无法作为工作目录：${error.message}进程一次都没起。`,
        );
      }
      const asked = fieldOf(input, 'timeoutMs');
      // 只能收紧不能放宽：本次调用的上限是模型给的，而模型不该能超过部署方的配置。
      const timeoutMs =
        typeof asked === 'number' && Number.isInteger(asked) && asked > 0
          ? Math.min(asked, ceiling)
          : ceiling;

      /*
       * 受限与不受限在这里分岔（见 {@link planLaunch}）。前奏与命令**同处一个 argv
       * 元素**：`-Command` 之后的多个 token 由 PowerShell 自己按空格拼回去，拼法与
       * 引号处理都不在我们手上。
       */
      const plan = planLaunch(
        [...shell, dialect.commandPrelude + command],
        context.policy,
        context.resolver,
        options.sandbox,
        required,
      );
      if (plan.kind === 'rejected') {
        return plan.result;
      }

      /*
       * **后台在这里分岔，而且是在 {@link planLaunch} 之后。**
       *
       * 位置不是随手选的：包不包 argv、完整性够不够，两条路必须由**同一段**代码回答。
       * 分岔提前到计划之前的话，「后台起的服务绕过了沙箱」这种事不会有任何一条用例
       * 变红——它看起来只是少了一次 `confine` 调用。
       *
       * 分岔之后**刻意不合流**：长驻进程的超时与输出上限与前台是两套语义（前台撞上限
       * 杀进程是对的，对一个服务却是一次停机），那两个数因此归注册表管，本工具一个都
       * 不往下传。
       */
      if (background !== undefined && fieldOf(input, BACKGROUND_FIELD) === true) {
        const started = background.start({
          command,
          runner: options.runner,
          request: { argv: plan.argv, cwd, env },
        });
        /*
         * **这段回执也要上屏。**
         *
         * 后台是个早退分支，它走不到下面那条接 `context.progress` 的路，而
         * `tool.finished` 按定义不带输出——于是在此之前，用户在界面上看到的是一张
         * 「执行命令」卡片，展开只有入参，「它起在了后台、进程还活着」这件事一个字
         * 都没说。发的是**同一个局部变量**，不是界面另拼的一份（「模型可见即已记录，
         * 投影不得凭空拼接」）。
         */
        const body = backgroundBodyOf(started.id, dialect);
        context.progress?.(body);
        return { ok: true, output: body };
      }

      /*
       * **两条分支到这里合流**：cwd、环境表、超时、输出上限、进度回调一个都不分叉。
       * 「不进沙箱」放开的只有沙箱那一层，与它无关的约束照旧。
       *
       * 有上报通道才要回调：宿主不看进度时，端口那边连一次多余的解码都不做。
       */
      const observed = await options.runner.run({
        argv: plan.argv,
        cwd,
        env,
        maxOutputBytes,
        timeoutMs,
        ...(context.progress === undefined ? {} : { onOutput: context.progress }),
      });
      const code = verdictCode(
        observed,
        plan.origin,
        context.policy,
        fieldOf(input, 'expectNonZero') === true,
      );
      // 输出原样返回：截断是 `tools.post-execute` 上那条策略的事，工具不参与
      // （`context/spill-policy.ts`）。工具自己截一道，卸载策略就卸不干净。
      return {
        ...(code === undefined ? {} : { code }),
        exitCode: observed.exitCode,
        ok: code === undefined,
        output: bodyOf(observed, plan.origin, context.policy),
      };
    },
  };
}

/** POSIX 那一支。缺省 `['/bin/bash','--norc','-c']`。 */
export function createBashTool(options: BashToolOptions): Tool {
  return createCommandTool(BASH, options);
}

/**
 * Windows 那一支。**没有缺省壳**：可执行文件的落点是部署事实，装配点必须给。
 *
 * 与 `createBashTool` 是同一份实现的两个门面，不是两条独立代码路径——沙箱包装、
 * 完整性核对、退出码抬头、输出上限一个都不许分叉。
 */
export function createPowerShellTool(options: BashToolOptions): Tool {
  return createCommandTool(POWERSHELL, options);
}
