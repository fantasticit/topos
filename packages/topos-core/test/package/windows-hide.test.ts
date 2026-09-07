/**
 * **Windows 上任何一次子进程创建都不许弹控制台窗口。**
 *
 * 这条门禁的存在理由与 `src-tauri/src/lib.rs` 里那条钉 `CREATE_NO_WINDOW` 魔数的用例
 * 一模一样：**在 macOS 上开发，这个 bug 一辈子不会在本地出现**。少写一个
 * `windowsHide: true`，用例全绿、包打得出来、跑得起来，只有 Windows 用户会看见一个
 * 黑框闪一下——或者一个命令出错之后就留在那儿不关的黑框。
 *
 * ## 判据
 *
 * `packages/ 各包 /src` 下每一处 `node:child_process` 的调用（含经 `promisify` 或注入点
 * 转手的别名），要么实参里带 `windowsHide: true`，要么在**紧邻的注释**里点名
 * `windowsHide` 写明为什么不需要。今天只有一处走后一条：`reveal.ts` 打开的就是
 * 文件管理器，那个窗口正是用户要的东西。
 *
 * ## 为什么只扫 `packages/ 各包 /src`
 *
 * `tools/*.mjs` 是开发机上的钩子脚本：本来就跑在一个已经打开的终端里，也不进发布
 * 产物。算进来只会让判据里混进一批与用户无关的条目。
 *
 * ## 这条守不住什么（如实说，别以为绿了就没事）
 *
 * 它**管不到孙进程**。Windows 上模型的每一条命令都是
 * `[node.exe, runner.js, …, --, powershell.exe, …]` 这个形状，而受限令牌启动器再起
 * PowerShell 时用的是 `CreateProcessAsUserW`，那一层**刻意不带** `CREATE_NO_WINDOW`
 * （带了子进程会在 DLL 初始化就死，见 `exec/backends/windows-acl.ts` 文件头）。
 * 孙进程不弹窗靠的是**继承**：父进程拿到一个无窗口的控制台，孙进程原样继承它。
 * 抽掉那个控制台的是 `detached`，所以那条链由 `node/process-runner.ts` 的
 * `detachedFor` 单独守着，不在本文件的判据里。
 */
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const PACKAGES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/** 一棵源码树里的全部 `.ts`（测试不算：它们不进发布产物，也不在用户机器上跑）。 */
function typeScriptFilesIn(dir: string): readonly string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      found.push(...typeScriptFilesIn(full));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      found.push(full);
    }
  }
  return found;
}

/** 本仓所有包的 `src`。按目录枚举而不是抄一份包名清单——抄下来的那份漏掉下一个包时不报错。 */
function sourceRoots(): readonly string[] {
  return readdirSync(PACKAGES_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('topos-'))
    .map((entry) => path.join(PACKAGES_DIR, entry.name, 'src'))
    .filter((dir) => {
      try {
        return readdirSync(dir).length >= 0;
      } catch {
        return false;
      }
    });
}

/** 从 `node:child_process` 里 import 进来的名字。`import type` 不算——它产生不了调用。 */
function importedNames(text: string): Set<string> {
  const names = new Set<string>();
  const pattern = /import\s+(type\s+)?\{([^}]*)\}\s+from\s+'node:child_process'/gu;
  for (const match of text.matchAll(pattern)) {
    if (match[1] !== undefined) {
      continue;
    }
    for (const part of (match[2] as string).split(',')) {
      const name =
        part
          .trim()
          .split(/\s+as\s+/u)
          .pop()
          ?.trim() ?? '';
      if (name !== '') {
        names.add(name);
      }
    }
  }
  return names;
}

/**
 * 起进程的名字**加上它的别名**。
 *
 * 别名这一步不是洁癖：`install.ts` 里真正被调用的是 `const run = promisify(execFile)`，
 * `transport/stdio.ts` 里是 `const spawnFn = options.spawn ?? spawn`。只认 import 进来的
 * 那几个名字的话，这两处一个都扫不到——而**扫不到就是安静地放行**。
 *
 * 只有「把名字当值传出去」才算别名：右边已经是一次调用（`const child = spawn(…)`）
 * 时，左边拿到的是子进程句柄，不是另一个起进程的函数。
 */
function spawnLikeNames(text: string): Set<string> {
  const names = importedNames(text);
  if (names.size === 0) {
    return names;
  }
  const bindings = [
    ...text.matchAll(/\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;]+)?=([^;\n]+)/gu),
  ];
  // 两轮足够覆盖「别名的别名」，且必然收敛。
  for (let round = 0; round < 2; round += 1) {
    for (const binding of bindings) {
      const alias = binding[1] as string;
      const value = binding[2] as string;
      const carries = [...names].some(
        (name) =>
          new RegExp(`\\b${name}\\b`, 'u').test(value) &&
          !new RegExp(`\\b${name}\\s*\\(`, 'u').test(value),
      );
      if (carries) {
        names.add(alias);
      }
    }
  }
  return names;
}

/**
 * 一次调用的全部实参文本（从 `(` 到配对的 `)`）。
 *
 * 不解析字符串与注释：括号出现在字符串里时这里会**提前截断**，于是那一处被判成
 * 「没带 `windowsHide`」而变红。**失败方向是对的**——宁可要一次看得见的误报，
 * 也不要一次安静的放行。
 */
function callArguments(text: string, openIndex: number): string {
  let depth = 0;
  for (let index = openIndex; index < text.length; index += 1) {
    const char = text[index];
    if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(openIndex + 1, index);
      }
    }
  }
  return text.slice(openIndex + 1);
}

/** 紧贴在这一行上面的那段注释。空行即断——「紧邻」两个字是判据的一部分。 */
function precedingComment(lines: readonly string[], lineIndex: number): string {
  const collected: string[] = [];
  for (let index = lineIndex - 1; index >= 0; index -= 1) {
    const trimmed = (lines[index] ?? '').trim();
    const isComment =
      trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*');
    if (!isComment) {
      break;
    }
    collected.push(trimmed);
  }
  return collected.join('\n');
}

type Verdict = 'windowsHide' | 'documented' | 'missing';

interface CallSite {
  /** `topos-host/src/reveal.ts` 这种相对 `packages/` 的位置。 */
  readonly at: string;
  readonly line: number;
  readonly verdict: Verdict;
}

function callSitesIn(file: string): readonly CallSite[] {
  const text = readFileSync(file, 'utf8');
  const names = spawnLikeNames(text);
  if (names.size === 0) {
    return [];
  }
  const lines = text.split('\n');
  const at = path.relative(PACKAGES_DIR, file).split(path.sep).join('/');
  const found: CallSite[] = [];
  for (const name of names) {
    // 前面不许是 `.` 或标识符字符：`regexp.exec(` 与 `child.spawn(` 都不是这里说的调用。
    const pattern = new RegExp(`(?<![.\\w$])${name}\\s*\\(`, 'gu');
    for (const match of text.matchAll(pattern)) {
      const openIndex = match.index + match[0].length - 1;
      const line = text.slice(0, match.index).split('\n').length;
      const args = callArguments(text, openIndex);
      const comment = precedingComment(lines, line - 1);
      found.push({ at, line, verdict: verdictOf(args, comment) });
    }
  }
  return found;
}

function verdictOf(args: string, comment: string): Verdict {
  if (/windowsHide:\s*true/u.test(args)) {
    return 'windowsHide';
  }
  return comment.includes('windowsHide') ? 'documented' : 'missing';
}

const CALL_SITES: readonly CallSite[] = sourceRoots()
  .flatMap((root) => typeScriptFilesIn(root))
  .flatMap((file) => callSitesIn(file))
  .sort((left, right) => `${left.at}:${left.line}`.localeCompare(`${right.at}:${right.line}`));

describe('Windows 上不弹控制台窗口', () => {
  it('每一处起子进程的调用要么带 windowsHide: true，要么在紧邻注释里写明为什么不需要', () => {
    const missing = CALL_SITES.filter((site) => site.verdict === 'missing').map(
      (site) => `${site.at}:${String(site.line)}`,
    );

    expect(missing).toEqual([]);
  });

  /**
   * **判据不是「没有漏网的」，是「每一处都真的被看见了」。**
   *
   * 上一条断言在扫描器扫空时**恒真**——正则写错一个字、别名那一步失灵、包目录前缀
   * 改了名，`missing` 都会是空数组，而屏幕上是一片绿。所以这里把**全部**调用点连同
   * 各自的结论逐条钉死：新增一处起进程的地方必然让这条红，那正是要的——它逼着加的人
   * 当场回答「Windows 上这一处弹不弹窗」。
   *
   * `reveal.ts` 是唯一走「注释豁免」的一处，也一并钉住：豁免多出第二处时要有人看见。
   */
  it('扫描器真的扫到了每一处，且注释豁免只有说得出理由的那一处', () => {
    const byFile: Record<string, Verdict[]> = {};
    for (const site of CALL_SITES) {
      (byFile[site.at] ??= []).push(site.verdict);
    }

    expect(byFile).toEqual({
      // `topos daemon start` 拉起的是后台服务本身，而它可能由 Windows 的计划任务
      // （开机自启）执行——那条路上父进程可能没有控制台，系统会给它分配一个。
      'topos-cli/src/commands/daemon.ts': ['windowsHide'],
      'topos-cli/src/transport/stdio.ts': ['windowsHide'],
      'topos-core/src/node/process-runner.ts': ['windowsHide'],
      'topos-core/src/node/sandbox-probe.ts': ['windowsHide'],
      'topos-connector-feishu/src/process.ts': ['windowsHide'],
      'topos-connector-tencent-meeting/src/process.ts': ['windowsHide'],
      'topos-host/src/reveal.ts': ['documented'],
      'topos-plugin-external-agent/src/node/supervisor.ts': ['windowsHide'],
      'topos-plugin-skill/src/install.ts': ['windowsHide'],
    });
  });
});
