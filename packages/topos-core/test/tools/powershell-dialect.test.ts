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
   * **原描述在这里是错的**：它让模型「传 path 参数」换目录，而这个工具的入参
   * 只有 `command` 与 `timeoutMs`，压根没有 `path`。照它写必然失败一次。
   */
  it('换目录的说法必须与真实入参一致——描述里不许出现工具没有的参数', () => {
    const { powerShell } = dialectTools();

    const declared = Object.keys(powerShell.inputSchema.properties ?? {});
    expect(declared).toEqual(['command', 'timeoutMs']);
    expect(powerShell.description).not.toContain('path 参数');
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

  it('Unix 那一支一个字都不多——坏的那个平台承担改动', () => {
    const { bash } = dialectTools();

    for (const token of ['BOM', 'ASCII', '.cmd', '$env:']) {
      expect(bash.description).not.toContain(token);
    }
  });
});
