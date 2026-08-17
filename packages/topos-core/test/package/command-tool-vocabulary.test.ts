/**
 * **命令工具改了名，凡是把这个名字当数据用的地方都得跟着改。**
 *
 * 这条不是洁癖，是同一个 bug 咬了三次之后立的机检：
 *
 *  1. `topos-host` 的批量删除守卫与子进程预算与 `'Bash'` 等值比较——Windows 上
 *     静默失效，守卫不拦、预算不计数，没有任何地方报错；
 *  2. 内置专家资产的 `tools` 写死 `"Bash"`——Windows 上 `subagent_start researcher`
 *     直接报「声明了未注册的工具」，连带团队与流程模板一起断（**用户实测撞到**）；
 *  3. `DEFAULT_TOOL_KINDS` 漏了 `PowerShell`——命令调用的类别退化成 `other`，
 *     而这个类别**会随事件进只追加的会话日志**，等于往日志里写一条错的事实。
 *
 * 三次都是「换了名字，忘了某处」，三次都不报错。逐个 grep 靠不住，所以改成
 * **机械枚举**：源码里出现命令工具名字面量的文件，要么同时处理了两个名字，
 * 要么显式声明它只用规范拼法。
 *
 * 判据取「文件级」而不是「行级」：行级要解析上下文才说得清，而文件级的假阳性
 * 有一个便宜的出口（下面那个标记），假阴性却几乎没有——处理了两个名字的文件
 * 必然两个名字都出现。
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/**
 * 显式豁免：本文件里的名字**不是当数据用**（散文、接缝描述），或**只用规范拼法**
 * （可移植数据里的白名单，由 `resolveExpertConfig` 对到本机注册的那一个）。
 *
 * 写进文件里而不是列在这份清单里，是为了让豁免跟着代码走——文件挪了位置，
 * 豁免不会掉队；而清单式的豁免会在重构里悄悄失效。
 */
const OPT_OUT = 'command-tool-name: 非数据用法';

/** 命令工具的两个名字。故意不从 `src/` 引进来：机检不该依赖被检对象。 */
const CANONICAL = 'Bash';
const WINDOWS = 'PowerShell';

/**
 * 用了词汇表常量的文件**按定义就处理了两个名字**，不必再逐个点名。
 * 认这一条同时也是在给出正确写法：与其列两个字面量，不如引这个常量。
 */
const VOCABULARY = 'COMMAND_TOOL_NAMES';

function sourceFiles(dir: string, into: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (entry === 'node_modules' || entry === 'dist' || entry.startsWith('.')) {
      continue;
    }
    if (statSync(full).isDirectory()) {
      sourceFiles(full, into);
    } else if (/\.tsx?$/.test(entry)) {
      into.push(full);
    }
  }
  return into;
}

/** 各包的 `src/`。测试目录不在射程内：那里出现名字字面量是正常的。 */
function allSources(): readonly string[] {
  const found: string[] = [];
  for (const pkg of readdirSync(PACKAGES_DIR)) {
    const src = path.join(PACKAGES_DIR, pkg, 'src');
    try {
      if (statSync(src).isDirectory()) {
        sourceFiles(src, found);
      }
    } catch {
      // 没有 src/ 的包（脚本包一类）跳过。
    }
  }
  return found;
}

/**
 * 剥掉注释。
 *
 * **不剥的话这条机检是装饰品**：注释里顺嘴写一句「Windows 上叫 `PowerShell`」
 * 就能让检查通过，而代码里那张表照样漏着。反过来，用了词汇表常量的文件会因为
 * 注释里引了一句 `'Bash'` 被误报。两个方向的错都来自同一个原因——把注释当代码看。
 */
function codeOf(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/\/\/[^\n]*/g, ' ');
}

/**
 * 按**词元**匹配，不是按字符串字面量。
 *
 * 判据一度是 `'Bash'` 这种带引号的形态，而真实的漏网之鱼
 * （`DEFAULT_TOOL_KINDS` 里的 `Bash: 'exec'`）是**不带引号的对象键**——
 * 那条机检因此扫不到它本该抓的那个文件。变异检验当场把这件事捅出来了。
 */
function mentionsToken(code: string, name: string): boolean {
  return new RegExp(`\\b${name}\\b`).test(code);
}

describe('命令工具名字的词汇表', () => {
  it('扫得到源文件——空集合会让下面那条断言空转', () => {
    expect(allSources().length).toBeGreaterThan(50);
  });

  it('源码里写了命令工具名的文件，两个名字都要处理（或显式声明只用规范拼法）', () => {
    const offenders = allSources().filter((file) => {
      const text = readFileSync(file, 'utf8');
      const code = codeOf(text);
      if (!mentionsToken(code, CANONICAL)) {
        return false;
      }
      // 豁免标记查的是**原文**：它本来就写在注释里。
      return !mentionsToken(code, WINDOWS) && !code.includes(VOCABULARY) && !text.includes(OPT_OUT);
    });

    expect(
      offenders.map((file) => path.relative(PACKAGES_DIR, file)),
      `这些文件把 '${CANONICAL}' 当数据用却没处理 '${WINDOWS}'。` +
        `确认只用规范拼法的话，在文件里写一行注释：${OPT_OUT}`,
    ).toEqual([]);
  });
});
