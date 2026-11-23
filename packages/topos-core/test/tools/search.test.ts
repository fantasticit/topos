/**
 * tasks 5.6：`Glob` / `Grep` 走**独立的子进程接缝**，其正常非零退出不得被判为沙箱故障。
 *
 * 这不是假想的风险：P2 记录过一起真实事故——某启动器在旧 ABI 上每次执行前都打印
 * 一行良性提示，把该前缀与任意非零退出码合取判为启动失败后，搜索工具「无匹配」的
 * 退出码 1 就被误报成了沙箱不可用。**根治办法是搜索根本不穿过沙箱化的 shell。**
 */
import fs from 'node:fs';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { SandboxMode } from '@/exec/sandbox';
import { createNodeProcessRunner } from '@/node/process-runner';
import { createNodeWorkspaceFs } from '@/node/workspace-fs';
import {
  createBashTool,
  createGlobTool,
  createGrepTool,
  createWorkspaceSearchEngine,
  type ToolContext,
} from '@/tools';

import { makeFixture, recordingSandbox, scriptedRunner, type Fixture } from './support';

let fixture: Fixture;

beforeEach(() => {
  fixture = makeFixture('search');
});

afterEach(() => {
  fixture.cleanup();
});

it('Grep 按文件名筛选，并对不存在的通配查找根提供可重试的错误', async () => {
  fixture.file('one/root.py', 'find_this\n');
  fixture.file('one/two/nested.py', 'find_this\n');
  fixture.file('one/two/no-match.txt', 'find_this\n');
  fixture.file('two/outside.py', 'find_this\n');
  fixture.file('literal[abc].py', 'literal_only\n');
  const runner = createNodeProcessRunner();
  const tools = [
    createGrepTool({ runner }),
    createGrepTool({ runner, engine: createWorkspaceSearchEngine(createNodeWorkspaceFs()) }),
  ];
  for (const grep of tools) {
    const corrected = await grep.execute(
      { pattern: 'find_this', path: 'one', glob: '**/*.py' },
      fixture.ctx,
    );
    expect(corrected.ok).toBe(true);
    expect(corrected.output).toContain('one/root.py:1:find_this');
    expect(corrected.output).toContain('one/two/nested.py:1:find_this');
    expect(corrected.output).not.toContain('no-match.txt');
    expect(corrected.output).not.toContain('outside.py');
    const single = await grep.execute(
      { pattern: 'find_this', path: 'one/root.py', glob: '*.py' },
      fixture.ctx,
    );
    expect(single.ok).toBe(true);
    expect(single.output).toContain('1:find_this');
    const mismatch = await grep.execute(
      { pattern: 'find_this', path: 'one/root.py', glob: '*.txt' },
      fixture.ctx,
    );
    expect(mismatch.ok).toBe(true);
    expect(mismatch.output).not.toContain('1:find_this');
    const wrongField = await grep.execute({ pattern: 'find_this', path: '*.py' }, fixture.ctx);
    expect(wrongField.code).toBe('invalid-input');
    const unsupported = await grep.execute(
      { pattern: 'find_this', glob: '[[:digit:]]*.py' },
      fixture.ctx,
    );
    expect(unsupported.code).toBe('invalid-input');
  }
  const literal = await tools[0]?.execute(
    { pattern: 'literal_only', path: 'literal[abc].py' },
    fixture.ctx,
  );
  expect(literal?.ok).toBe(true);
  expect(literal?.output).toContain('literal_only');
});

describe('查找工具不经沙箱化 shell', () => {
  it('无匹配（退出码 1）是正常结果，不是沙箱故障', async () => {
    const runner = scriptedRunner({ exitCode: 1, stdout: '' });
    const grep = createGrepTool({ runner: runner.runner });

    const result = await grep.execute({ pattern: 'nothing' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.code).toBeUndefined();
    expect(result.output).toContain('无匹配');
  });

  it('同一次运行里 Bash 用了沙箱、Grep 一次都没碰它', async () => {
    const sandbox = recordingSandbox();
    const bash = createBashTool({
      requiredEnforcement: 'full',
      runner: scriptedRunner().runner,
      sandbox,
    });
    const grep = createGrepTool({ runner: scriptedRunner({ exitCode: 1 }).runner });
    const glob = createGlobTool({ runner: scriptedRunner().runner });

    await grep.execute({ pattern: 'x' }, fixture.ctx);
    await glob.execute({ pattern: '*.ts' }, fixture.ctx);
    expect(sandbox.calls).toEqual([]);

    await bash.execute({ command: 'true' }, fixture.ctx);
    expect(sandbox.calls).toHaveLength(1);
  });

  it('真正的查找失败（退出码 ≥ 2）才判为失败', async () => {
    const runner = scriptedRunner({ exitCode: 2, stderr: 'grep: bad pattern\n' });
    const grep = createGrepTool({ runner: runner.runner });

    const result = await grep.execute({ pattern: '[' }, fixture.ctx);

    expect(result.ok).toBe(false);
    expect(result.code).toBe('search-failed');
  });

  it('查找进程起不来时如实报告，不冒充「无匹配」', async () => {
    const runner = scriptedRunner({ exitCode: null, spawnError: 'ENOENT' });
    const grep = createGrepTool({ runner: runner.runner });

    const result = await grep.execute({ pattern: 'x' }, fixture.ctx);

    expect(result.code).toBe('search-failed');
  });

  it('缺 pattern 判为非法入参', async () => {
    const glob = createGlobTool({ runner: scriptedRunner().runner });

    const result = await glob.execute({}, fixture.ctx);

    expect(result.code).toBe('invalid-input');
  });
});

/**
 * **查找根的边界跟着沙箱模式走。**
 *
 * 这条路与 `Read` 不同，理由不是"读不读得到"，是**这条路没有第二道闸**：
 * `exec.searchRunner` 按 `composition/seams.ts` 刻意不穿沙箱，宿主的
 * `createDesktopBoundary` 也不看 `Grep`（它只管 `Write` / `Edit` 与命令工具）。
 * 「三个后端一个都不限制读」那条论据讲的是**穿沙箱的那条路**，对这条路一个字
 * 都不成立——它压根没进沙箱。
 *
 * 而 `Glob` / `Grep` 在 `tools/registry.ts` 里是**无条件装**的，只有 `Bash` 受
 * `bashTool` 开关管。也就是说 `bashTool: false` 的部署里，这两个工具是模型读到
 * 全盘的**唯一**通道——而那类部署正是凭证清单存在的理由。
 *
 * 判据取模式，不取"装没装 `Bash`"：让边界跟着另一个开关走，同一台机器上两次
 * 部署会给出不同的答案而界面上没有任何一处说得出为什么。完全访问档下不设边界
 * ——那一档的语义就是"读写这台机器"，工具面不该有第二套。
 */
describe('查找根的边界跟着沙箱模式走', () => {
  function withMode(mode: SandboxMode): ToolContext {
    return { ...fixture.ctx, policy: { ...fixture.ctx.policy, mode } };
  }

  it('完全访问档：工作区之外照样搜，且搜的确实是那个根', async () => {
    const runner = scriptedRunner();
    const grep = createGrepTool({ runner: runner.runner });

    const result = await grep.execute({ pattern: 'x', path: '..' }, withMode('danger-full-access'));

    expect(result.ok).toBe(true);
    expect(runner.requests).toHaveLength(1);
    expect(runner.requests[0]?.argv).toContain(fixture.base);
  });

  /*
   * **进程压根没起**是这条断言的要害：拒绝必须发生在 spawn 之前。判定排在结果那一层
   * 的话，字节已经被读出来了，只是没回给模型——而超时、输出上限与 spill 都是按
   * "已经读出来"计费的。
   */
  it.each(['read-only', 'workspace-write'] as const)(
    '%s 档：工作区之外的根一律拒，查找进程压根没起',
    async (mode) => {
      const runner = scriptedRunner();
      const grep = createGrepTool({ runner: runner.runner });

      const result = await grep.execute({ pattern: 'x', path: '..' }, withMode(mode));

      expect(result.ok).toBe(false);
      expect(result.code).toBe('path-outside-workspace');
      expect(runner.requests).toEqual([]);
    },
  );

  it('Glob 与 Grep 同一条边界——两个工具不许各有各的答案', async () => {
    const runner = scriptedRunner();
    const glob = createGlobTool({ runner: runner.runner });

    const result = await glob.execute({ pattern: '*.ts', path: '..' }, withMode('read-only'));

    expect(result.code).toBe('path-outside-workspace');
    expect(runner.requests).toEqual([]);
  });

  /*
   * 真进程那条路（`exec.searchRunner` 的产线形态）上同样成立。替身 runner 只能
   * 证明"我们没把 argv 交给它"，证明不了真跑起来时的形态。
   */
  it('真进程上同样拒——这条路没穿沙箱，工具面是它唯一的闸', async () => {
    fs.writeFileSync(path.join(fixture.base, 'outside.txt'), 'marker\n');
    const grep = createGrepTool({ runner: createNodeProcessRunner() });

    const denied = await grep.execute(
      { pattern: 'marker', path: fixture.base },
      withMode('read-only'),
    );
    const allowed = await grep.execute(
      { pattern: 'marker', path: fixture.base },
      withMode('danger-full-access'),
    );

    expect(denied.ok).toBe(false);
    expect(denied.output).not.toContain('marker');
    expect(allowed.output).toContain('outside.txt');
  });
});

describe('查找工具跑在真进程上', () => {
  const runner = createNodeProcessRunner();

  it('Grep 找得到匹配行', async () => {
    fixture.file('src/a.ts', 'const marker = 1;\n');
    fixture.file('src/b.ts', 'const other = 2;\n');
    const grep = createGrepTool({ runner });

    const result = await grep.execute({ pattern: 'marker' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('marker');
    expect(result.output).toContain('a.ts');
    expect(result.output).not.toContain('other');
  });

  it('真实的「无匹配」以非零退出结束，工具仍返回正常结果', async () => {
    fixture.file('src/a.ts', 'const marker = 1;\n');
    const grep = createGrepTool({ runner });

    const result = await grep.execute({ pattern: 'zzz-absent-token' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('无匹配');
  });

  it('Glob 按模式列出文件', async () => {
    fixture.file('src/a.ts', '');
    fixture.file('src/b.md', '');
    fs.mkdirSync(path.join(fixture.root, 'empty'), { recursive: true });
    const glob = createGlobTool({ runner });

    const result = await glob.execute({ pattern: '*.ts' }, fixture.ctx);

    expect(result.output).toContain('a.ts');
    expect(result.output).not.toContain('b.md');
  });

  it('Glob 无命中时返回「无匹配」而不是空字符串', async () => {
    fixture.file('src/a.ts', '');
    const glob = createGlobTool({ runner });

    const result = await glob.execute({ pattern: '*.rs' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('无匹配');
  });

  it('查找范围可收窄到工作区内的子目录', async () => {
    fixture.file('src/a.ts', 'marker\n');
    fixture.file('docs/a.ts', 'marker\n');
    const grep = createGrepTool({ runner });

    const result = await grep.execute({ pattern: 'marker', path: 'docs' }, fixture.ctx);

    expect(result.output).toContain('docs');
    expect(result.output).not.toContain('src');
  });
});

/**
 * 用户实测：「grep 具体的中文文件跑不起来，说 unicode escape 有问题」。
 *
 * 模型写正则时用的是 JavaScript / PCRE 方言，而 POSIX `grep` 的 BRE / ERE **没有
 * `\uXXXX` 这种东西**：反斜杠与 `u` 只是括号表达式里的两个普通字符。于是「任意汉字」
 * 的那条标准写法 `[一-龥]` 在 POSIX 上退化成一个 ASCII 字节类——
 * 它匹配纯英文行、匹配不到中文，**而且不报错**；换成 `\x{...}` 写法则直接
 * 以退出码 2 失败。两种表现都是同一个根因：模式没被翻译成执行它的那个引擎的方言。
 *
 * 这里全部用**真的中文**：把 `一` 写成转义能过的用例，恰好绕开了出事的那条路。
 */
describe('Unicode 转义在两条查找路径上是同一件事', () => {
  const runner = createNodeProcessRunner();
  const engine = createWorkspaceSearchEngine(createNodeWorkspaceFs());

  /** 一个英文文件、一个中文文件：ASCII 字节类退化的表现是**前者**被命中。 */
  function bilingual(): void {
    fixture.file('docs/plain.md', 'plain ascii line 42\n');
    fixture.file('docs/中文.md', '第一行中文内容\n');
  }

  it('POSIX：`[\\u4e00-\\u9fa5]` 命中中文而不是英文', async () => {
    bilingual();
    const grep = createGrepTool({ runner });

    const result = await grep.execute({ pattern: '[\\u4e00-\\u9fa5]' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('第一行中文内容');
    expect(result.output).not.toContain('plain ascii');
  });

  it('POSIX：`\\x{...}` 写法不再以查找失败告终', async () => {
    bilingual();
    const grep = createGrepTool({ runner });

    const result = await grep.execute({ pattern: '[\\x{4e00}-\\x{9fa5}]' }, fixture.ctx);

    expect(result.ok).toBe(true);
    expect(result.output).toContain('第一行中文内容');
  });

  it('POSIX：`\\u4e2d\\u6587` 与直接写「中文」找到同一批行', async () => {
    fixture.file('docs/a.md', '第一行中文内容\nplain ascii\n');
    const grep = createGrepTool({ runner });

    const escaped = await grep.execute({ pattern: '\\u4e2d\\u6587' }, fixture.ctx);
    const literal = await grep.execute({ pattern: '中文' }, fixture.ctx);

    expect(escaped.output).toBe(literal.output);
    expect(escaped.output).toContain('第一行中文内容');
  });

  it('两条路径对同一个模式给出同一个结果', async () => {
    bilingual();
    const posix = createGrepTool({ runner });
    const workspace = createGrepTool({ runner, engine });

    for (const pattern of ['[\\u4e00-\\u9fa5]+', '第一行|设计', '中文(内容)', '\\u4e2d\\u6587']) {
      const left = await posix.execute({ pattern }, fixture.ctx);
      const right = await workspace.execute({ pattern }, fixture.ctx);
      expect({ pattern, ...left }).toEqual({ pattern, ...right });
    }
  });

  /**
   * ASCII 码点**不解码**，这条界限是解码器成立的前提：`.` 指的是字面的点，
   * 解出来却是元字符 `.`——「任意字符」。两条路径都不许出现这个升格。
   *
   * （代价如实记在 `search.ts` 的注释里：`.` 这类全 ASCII 的转义在 POSIX 上
   * 仍然找不到东西，而在 JavaScript 那条路上能找到。修它要区分「在不在字符类里」，
   * 因为 POSIX 的括号表达式根本不认反斜杠转义——那是独立的一项。）
   */
  it('ASCII 码点的转义不解码：`\\u002E` 不会升格成「任意字符」', async () => {
    fixture.file('docs/dot.md', 'a.b\n');
    fixture.file('docs/any.md', 'axb\n');
    const posix = createGrepTool({ runner });
    const workspace = createGrepTool({ runner, engine });

    for (const grep of [posix, workspace]) {
      const result = await grep.execute({ pattern: 'a\\u002Eb' }, fixture.ctx);
      expect(result.output).not.toContain('any.md');
    }
    // JavaScript 那条路上它本来就该命中字面的点。
    const found = await workspace.execute({ pattern: 'a\\u002Eb' }, fixture.ctx);
    expect(found.output).toContain('dot.md');
  });

  it('转义过的反斜杠不是 Unicode 转义，仍按字面量查', async () => {
    // 文件里存的是六个 ASCII 字符 `中`，不是那个汉字。
    fixture.file('docs/literal.md', 'token \\u4e2d here\n');
    fixture.file('docs/han.md', '中\n');
    const grep = createGrepTool({ runner });

    const result = await grep.execute({ pattern: '\\\\u4e2d' }, fixture.ctx);

    expect(result.output).toContain('literal.md');
    expect(result.output).not.toContain('han.md');
  });

  it('Glob 的模式走同一套转义归一', async () => {
    fixture.file('docs/中文.md', '');
    fixture.file('docs/plain.md', '');
    const glob = createGlobTool({ runner });

    const result = await glob.execute({ pattern: '*\\u4e2d\\u6587*' }, fixture.ctx);

    expect(result.output).toContain('中文.md');
    expect(result.output).not.toContain('plain.md');
  });
});
