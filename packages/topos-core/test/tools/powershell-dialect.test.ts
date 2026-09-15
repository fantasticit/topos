/**
 * PowerShell 那一支的**工具描述**：「怎么调」这层知识该说的话。
 *
 * ## 为什么这层知识住在工具描述里，而不是提示词或环境表
 *
 * 用户真机实测里，模型为了拿一个 `node -v` 试了五种写法，烧掉整轮预算。补上
 * `TOPOS_RUNTIMES` 解决的是「在哪」，没解决「怎么调」。三条候选各自被否掉的理由：
 *
 *  - **工具层把它封装掉**（模型写 `node -v`，工具自己包成 `ProcessStartInfo`）：
 *    `topos-windows-runnable` D-W1 已经裁过——**不做命令文本翻译层**，那是
 *    `topos-sandbox` D1 禁止的「理解命令意图」的近亲，且永远跟不上。不重开。
 *  - **写进提示词**：`prompts/` 那七节是**跨平台共享且全部恒启用**的
 *    （`PROMPT_FLAG_NAMES` 今天是空集，那是收缩做完的样子）。为一条平台方言
 *    把它重新撑开，代价是两个宿主都要跟着传一个平台标志，而 Unix 侧还要为
 *    一段与自己无关的文字付上下文。
 *  - **`TOPOS_RUNTIMES` 多一列**：它是**机器可解析**的键值串（`name=path;…`），
 *    价值恰恰在逐条精确。掺进散文就不是那个东西了。
 *
 * 留下的是工具描述：命令工具本来就是**按平台分叉的两个门面**（`Dialect`），
 * 描述字段就是为这个存在的；PowerShell 工具没被注册时，这些字节一个都不进请求。
 *
 * **已知缺口**：工具表（名字与描述）今天**不进会话日志**——「模型可见即已记录」
 * 在工具描述这一层本来就没有落实，这条既有缺口对每一个工具的描述都成立，不是本次
 * 引入的。记在 `openspec/changes/topos-windows-runnable/tasks.md` 的「已知口子」里。
 */
import { describe, expect, it } from 'vitest';

import { createBashTool, createPowerShellTool } from '@/tools';

import { recordingSandbox, scriptedRunner } from './support';

function dialectTools() {
  const common = {
    requiredEnforcement: 'full' as const,
    runner: scriptedRunner().runner,
    sandbox: recordingSandbox(),
  };
  return {
    bash: createBashTool(common),
    powerShell: createPowerShellTool({
      ...common,
      shell: ['C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-Command'],
    }),
  };
}

describe('PowerShell 工具的描述要说清「怎么调」，不只是「在哪」', () => {
  /**
   * 用户实测里最贵的一条：模型把 `npm.cmd` 套进 `cmd.exe /c "…"`，cmd 的嵌套引号
   * 规则把路径和参数粘成一个 token，报 `'"C:\…\npm.cmd install' is not recognized`。
   * 壳本身就是 PowerShell，再套一层只是多一层引号规则。
   */
  it('说明不要再套一层 cmd / powershell——多一层壳就多一层引号规则', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toContain('cmd');
    expect(powerShell.description).toMatch(/不要再套|不必再套/);
  });

  /**
   * Windows 上 `npm` / `npx` / `node_modules\.bin\` 下的入口**全是批处理**，
   * 不是 `.exe`。模型默认按 Unix 常识以为它们是可执行文件，撞上 `.cmd` 的
   * 解析规则就一路退回手动拆（实测退到了 `node node_modules/jest/bin/jest.js`）。
   */
  it('说明 npm / npx / .bin 下的入口是批处理', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toContain('.cmd');
  });

  /**
   * **别名不认 Unix 参数**，这是从 Unix 侧带过来的反射里最难自愈的一类：
   * `ls` / `rm` / `cp` 在 PowerShell 里都**存在**（cmdlet 的别名），于是 `ls -la`
   * 报的是「找不到参数 'la'」而不是「命令不存在」。前者读起来像是自己写错了一个
   * 标志，模型会换着标志再试；后者它一眼就改道。
   *
   * 断的是"这句话在"，不是措辞：命中 `ls -la` 与 `rm -rf` 这两个**模型真会写出来的
   * 形状**，比断某个动词稳得多。
   */
  it('说明 ls / rm 这些别名不认 Unix 参数', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toContain('ls -la');
    expect(powerShell.description).toContain('rm -rf');
  });

  /**
   * **`grep` / `sed` 这一类是真的不存在**，而模型手上有本仓自己的 `Grep` / `Glob`。
   * 只说"没有"不够——不给替代，它的下一步是去装一个或者写一段 PowerShell 正则，
   * 两条都比直接用工具贵。
   */
  it('说明 grep / sed 不存在，并指回本仓自己那几件工具', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toContain('grep');
    expect(powerShell.description).toContain('Grep');
  });

  /**
   * **`>` / `>>` 写 UTF-16LE**，而前奏里的 `$PSDefaultParameterValues` 够不着它
   * （那一格只作用于 cmdlet 的 `-Encoding` 参数）。也就是说这是几条编码坑里唯一
   * 一条**只能靠说**的——`POWERSHELL_UTF8_PRELUDE` 的注释一直写着"靠工具描述里那句
   * 话"，而那句话此前不在描述里。这条用例就是那句话的锚。
   */
  it('说明重定向 > 写的是 UTF-16LE——前奏改不掉它', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toContain('UTF-16LE');
    expect(powerShell.description).toContain('>');
  });

  /**
   * 三处实测的编码坑，都发生在**模型自己写脚本**的时候，工具层拦不住，只能先说：
   *  - `-Encoding ASCII` 把中文写成 `?`（用户的 `.npmrc` 就这么坏的）；
   *  - 5.1 的 `-Encoding UTF8` **带 BOM**，Python 的 `json` 当场报
   *    `Unexpected UTF-8 BOM`；
   *  - 要精确控制就绕开 cmdlet 的编码参数。
   */
  it('说明写文件时的编码坑：ASCII 吃掉非 ASCII，UTF8 带 BOM', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toContain('BOM');
    expect(powerShell.description).toContain('ASCII');
  });

  /**
   * **原描述在这里是错的**：它让模型「传 path 参数」换目录，而 schema 里压根没有
   * `path`。现在把这项高频状态下沉为真实的 `cwd` 字段，不再让模型拼 shell 语法。
   */
  it('换目录用结构化 cwd，不再让模型拼 cd 与分隔符', () => {
    const { powerShell } = dialectTools();

    const declared = Object.keys(powerShell.inputSchema.properties ?? {});
    /*
     * **穷举，不是"包含"**：这条断言真正钉的是那个不存在的 `path` 字段没有回来。
     * 加一格入参就红是它该有的反应——新入参是不是有意加的，要有人看一眼才算数。
     * `expectNonZero` 是有意加的（`test/tools/expect-non-zero.test.ts`）。
     */
    expect(declared).toEqual(['command', 'cwd', 'timeoutMs', 'expectNonZero']);
    expect(JSON.stringify(powerShell.inputSchema.properties?.cwd)).toContain('工作区');
    expect(powerShell.description).toContain('cwd');
  });

  /**
   * **同一份描述已经细到写了 5.1 的 BOM 编码坑，却漏了同一版本的语法差异。**
   * 作者显然知道 5.1 与 7 不是一回事，只是没覆盖到这一条。
   *
   * 实测里模型第一条命令就用了 `||`：管道链操作符（`&&` / `||`）是 PowerShell 7
   * 才引入的，Windows 自带的 5.1 直接语法报错。而这是模型从 Unix 侧带过来的最强
   * 习惯之一——不点名，它每次都会再犯。
   *
   * 只说"不支持"不够：模型得知道**改用什么**，否则它会退回 `cmd /c`，
   * 而那条路上面那条用例刚刚堵掉。
   */
  it('说明 Windows PowerShell 5.1 没有 && 与 ||，并给出替代写法', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toContain('&&');
    expect(powerShell.description).toContain('||');
    expect(powerShell.description).toContain('5.1');
    expect(powerShell.description).toContain('$LASTEXITCODE');
  });

  /**
   * PowerShell 的自动变量由运行时维护，而且变量名不区分大小写。模型从 shell / Python
   * 带过来的 `$PID = ...`、`$HOME = ...` 看起来只是普通赋值，实际会覆盖语义或当场报
   * 「变量为只读或常量」。这类错误与业务命令无关，应该在方言门面一次讲清。
   */
  it('说明不要拿自动变量当普通变量赋值', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toContain('自动变量');
    expect(powerShell.description).toContain('$PID');
    expect(powerShell.description).toContain('$HOME');
  });

  /**
   * `-Command` 已经是一层字符串边界；再把多行脚本或 JSON 内联进去，会叠加
   * PowerShell、外部程序与 JSON 三套引号规则。工具本来就同时提供 Write / Edit，
   * 复杂载荷应先落文件，再把路径作为普通参数传给外部程序。
   */
  it('说明复杂 JSON 与多行脚本不要塞进命令行引号栈', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toContain('JSON');
    expect(powerShell.description).toContain('多行脚本');
    expect(powerShell.description).toContain('Write');
  });

  /**
   * **cmdlet 失败不改退出码，这是几条里唯一一条会让模型以为自己成功了的。**
   *
   * 描述此前只说「要『前一条成功才继续』就判 $LASTEXITCODE」——那句话对 native
   * 命令成立，对 cmdlet 是错的：`$LASTEXITCODE` 只被外部程序写，`Remove-Item`
   * 失败时它纹丝不动，留着的是**上一条外部命令**的旧值（常常正好是 0）。
   *
   * 更贵的一层在工具边界上：PowerShell 的 cmdlet 错误默认是 non-terminating，
   * 脚本照着往下跑，`-Command` 整条的退出码**仍然是 0**。于是工具报 exit 0、
   * 模型读到 exit 0，而那件事根本没做成——失败在这里不是报错，是**静默成功**，
   * 它比任何一条语法错误都贵，因为没有任何一处会红。
   *
   * 判据是 `$?`（上一条语句成功与否，cmdlet 与外部程序都写它）；要让错误真的中断，
   * 是 `-ErrorAction Stop`。
   *
   * **为什么不在 `POWERSHELL_UTF8_PRELUDE` 里设 `$ErrorActionPreference='Stop'`**：
   * 那会把一批今天能跑完的命令变成跑不完。受限沙箱下大量目录不可读，
   * `Get-ChildItem -Recurse` 撞上第一个拒绝访问就会整条终止，而它今天是报错并继续
   * 列举完的。前奏只许摆正编码这种**无歧义**的事，不许改模型命令的控制流。
   */
  it('说明 $LASTEXITCODE 管不了 cmdlet，判成功要用 $?', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toContain('$?');
    expect(powerShell.description).toContain('-ErrorAction Stop');
  });

  /**
   * **「静默成功」那句必须是条件式的。**
   *
   * 本条用例是人审拦下一句假话之后补的。这份描述的第一版写的是「cmdlet 的错误默认
   * 不中断脚本，整条命令的退出码仍然是 0」——**后半句与官方文档直接冲突**：
   * `about_Pwsh` 与 `about_PowerShell_exe` 的 `-Command` 一节都写着「The process exit
   * code is determined by status of the last (executed) command within the input.
   * The exit code is `0` when `$?` is `$true` or `1` when `$?` is `$false`」。
   * 也就是说单条 `Remove-Item missing` 的退出码是 **1**，而单条正是绝大多数调用的形状。
   *
   * 真正存在「静默成功」的窗口只有一个：`A; B` 里 A 失败而 B 成功——退出码只看最后
   * 那条。把它写成无条件的，等于每次请求都带着一句假话，而模型下次真收到 exit 1 时
   * 会去别处找原因。
   *
   * **断的是条件本身那段结构，不是某个 token。** 本条的第一版断
   * `toContain('只看最后一条')`——那钉的是括号里的补充说明，而它与「整条命令的退出码
   * 仍然是 0」这句假话**完全可以共存**：把条件式退回无条件、括号留着，14 条用例全绿
   * （复核实测）。反过来，只删掉那个括号、条件式完整保留是一次**正确**的改写，那一版
   * 却报红。该红的绿、该绿的红，极性是反的。
   *
   * 换成正则钉「A; B …… B 成功时 …… 退出码仍是 0」这段连在一起的结构：它与任何无条件
   * 表述都共存不了。四个变体验过极性（退回无条件 → 红；删括号的正确改写 → 绿）。
   */
  it('退出码那句是条件式的——只有「最后一条成功」时才是 0', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toMatch(/A; B[^。]*B 成功时[^。]*退出码仍是 0/u);
  });

  /**
   * **非零里「哪一种非零」在 Windows 上会丢**，而本工具有一格入参
   * （`expectNonZeroExit`）服务的正是拿退出码报告结果的那些程序。
   *
   * `about_PowerShell_exe` 与 `about_Pwsh` 的 `-Command` 一节：
   *
   * > If the last command is an external program or a PowerShell script that
   * > explicitly sets an exit code other than `0` or `1`, that exit code is converted
   * > to `1` for process exit code. … To preserve the specific exit code, add
   * > `exit $LASTEXITCODE` to your command string or scriptblock.
   *
   * 也就是说经 `-Command` 跑 `pytest`（退出 5）、某个 linter（退出 2），模型看到的一律
   * 是 1。非零仍是非零，但分不出是哪一种——而那正是这类程序**报告结果**的方式。
   * 这是既有缺口，不是本次引入的；补进描述只要一句。
   */
  it('说明外部程序的退出码经 -Command 会被压成 1，要保留得 exit $LASTEXITCODE', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toMatch(/压成 1[^。]*exit \$LASTEXITCODE/u);
  });

  /**
   * **`ConvertTo-Json` 缺省只序列化两层**，更深的整棵子树被替换成
   * `"System.Object[]"` / `"System.Collections.Hashtable"` 这样的字符串。
   *
   * 这条之所以要单说，是因为产出的**仍然是一份合法 JSON**：`JSON.parse` 不报错、
   * 下游程序照收，只是那几个字段的值成了类型名。5.1 上连一条 warning 都没有
   * （7.x 才开始警告）。模型于是拿着一份"解析成功"的残缺数据往下走，
   * 而错的地方离现场已经很远了。
   *
   * 断 `-Depth` 而不是断某句措辞：模型要写出去的就是这个标志。
   */
  it('说明 ConvertTo-Json 缺省只到两层，深层结构会被换成类型名', () => {
    const { powerShell } = dialectTools();

    expect(powerShell.description).toContain('ConvertTo-Json');
    expect(powerShell.description).toContain('-Depth');
    /*
     * **版本差异不许省**。第一版写的是「不报错也不警告」，而文档写着「As of
     * PowerShell 7.1, `ConvertTo-Json` emits a warning if the depth of the input
     * object exceeds the depth specified」——偏偏 `node/agent-shell.ts` 的解析顺序
     * 把 pwsh 7 排在 5.1 前面，也就是说那句无条件的话恰恰在**最可能命中的那个壳**上
     * 不成立，而 warning 走 stderr、模型本来看得见。
     */
    /*
     * 断 `toContain('7.1')` 是「换个 token 继续断字符串在不在」：把版本差异**写反**成
     * 「5.1 与 7.1 都不会发警告」，那三个字符照样在场、用例照样绿（复核实测）。
     * 钉「7.1 起（才）会」这段结构才排除得掉写反的那一版。
     */
    expect(powerShell.description).toMatch(/7\.1 起才?会/u);
  });

  it('Unix 那一支一个字都不多——坏的那个平台承担改动', () => {
    const { bash } = dialectTools();

    for (const token of ['BOM', 'ASCII', '.cmd', '$env:']) {
      expect(bash.description).not.toContain(token);
    }
  });
});
