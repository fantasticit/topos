/**
 * **裸包名那一半在一个真正取不到 `node:` 的加载器里跑得起来**
 * （`topos-observability` tasks §5.7）。
 *
 * ## 为什么静态审计不够
 *
 * `no-node-dependency.test.ts` 读的是源码文本。它答得了"有没有人写下 `node:fs`
 * 这几个字"，答不了"这份代码在没有 Node 的地方加载得起来吗"——三处它看不见：
 *
 * - **传递依赖**：`@topos/core` 一被值导入，它自己的 `node:fs` 就跟着进来。文本
 *   扫描只看得到 `import ... from '@topos/core'` 这一行，看不到那行后面挂着什么。
 * - **求值期**：import 成功但**一调就炸**，在 webview 里同样是一片空白。
 * - **动态说明符**：拼出来的字符串扫不着。
 *
 * ## 这条用例怎么造那个环境
 *
 * 起一个子进程，用 `module.registerHooks` 挂一个 `resolve` 钩子，**解析到任何
 * Node 内置模块一律抛错**（`test/fixtures/webview/loader.mjs`）；再把 `process` 与
 * `Buffer` 两个全局换成碰一下就炸的 Proxy，然后在那段窗口里 import 裸包名并真调
 * 四个模块的导出（`test/fixtures/webview/probe.mjs`）。
 *
 * **两个对照组是这条用例的命门**：同一个环境里，一个 `import 'node:fs'` 与一个
 * 值导入 `@topos/core` 的模块**必须炸**。它们不炸，就说明墙是假的，主用例的绿
 * 一文不值——而那比没有这条用例更糟，它会让人以为验过了。
 *
 * ## 为什么不走 `@/` 别名
 *
 * 别名是 vitest 的解析规则，而这条用例的全部意义就在于**不用 vitest 的解析器**。
 * 子进程拿到的是 `src/index.ts` 的 `file:` URL，读的是**源码本身**而不是 `dist/`
 * ——读 `dist/` 就意味着改坏 `src/` 而用例照绿（本仓刚在"别名指到 dist"上栽过）。
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { beforeAll, describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const fixtureDir = path.join(packageRoot, 'test/fixtures/webview');

interface ProbeResult {
  readonly builtinBlockedBy: string | null;
  readonly coreValueImportBlockedBy: string | null;
  readonly globalTrapArmedBy: string | null;
  readonly sentinels: { readonly builtin: string; readonly global: string };
  readonly usedError: string | null;
  readonly exportNames?: readonly string[];
  readonly verdictHealthy?: string;
  readonly verdictSandboxDown?: string;
  readonly belowRequirement?: boolean;
  readonly reportLineCount?: number;
  readonly attributionCause?: string;
  readonly attributionFailureClass?: string;
  readonly attributionToolErrorCode?: string;
  readonly remedyKeys?: readonly string[];
  readonly remedyNextCount?: number;
  readonly remedyNeedsPlatformSandbox?: boolean;
  readonly outputBudgetAttribution?: { readonly cause: string; readonly runErrorCode: string };
  readonly outputBudgetNextCount?: number;
}

let probe: ProbeResult;

/**
 * 反向对照那一半**读的是 `@topos/core` 的构建产物**（裸包名要经本包的 `node_modules`
 * 解析，落到 `dist/index.js`），因此它有一个前置：那个包得先构建过（README 的
 * `pnpm -r build`）。
 *
 * 不写这一句时，未构建的结果是「`coreValueImportBlockedBy` 里没有那个哨兵词」——
 * 收到的是一句 `Cannot find module …/dist/index.js`，而断言只说"应该包含
 * WEBVIEW_HAS_NO_NODE_BUILTIN"。那种红指不出该做什么，实际发生过：整仓并行跑测试时
 * `topos-desktop` 那条 `prepare-bundle.mjs` 正在构建 core，这条用例先跑了一步。
 */
function assertCoreBuilt(distEntry: string): void {
  if (!existsSync(distEntry)) {
    throw new Error(
      `这条用例要读 @topos/core 的构建产物，但 ${distEntry} 不存在。` +
        '先执行 `pnpm -r build`（README「快速开始」那一节），再跑本用例。',
    );
  }
}

beforeAll(() => {
  const run = spawnSync(
    process.execPath,
    [
      // Node 22 上类型剥离还要显式打开；22.18 起是默认，这个开关仍然收。
      '--experimental-strip-types',
      '--disable-warning=ExperimentalWarning',
      '--import',
      pathToFileURL(path.join(fixtureDir, 'loader.mjs')).href,
      path.join(fixtureDir, 'probe.mjs'),
      pathToFileURL(path.join(packageRoot, 'src/index.ts')).href,
      pathToFileURL(path.join(fixtureDir, 'canary-core-value-import.ts')).href,
    ],
    { cwd: packageRoot, encoding: 'utf8', timeout: 25_000 },
  );

  // 子进程一崩，下面每一条断言都会以"读不到字段"的形式失败，那种红看不出为什么。
  expect({ status: run.status, stderr: run.stderr }).toEqual({ status: 0, stderr: '' });
  probe = JSON.parse(run.stdout) as ProbeResult;
});

describe('裸包名在取不到 node: 内置模块的环境里', () => {
  it('那道墙是真的：同一个环境里 import node:fs 当场炸', () => {
    expect(probe.builtinBlockedBy).toContain(probe.sentinels.builtin);
  });

  it('那道墙拦得住传递依赖：值导入 @topos/core 会被它自己的 node:fs 拖炸', () => {
    assertCoreBuilt(path.join(packageRoot, 'node_modules/@topos/core/dist/index.js'));
    expect(probe.coreValueImportBlockedBy).toContain(probe.sentinels.builtin);
  });

  it('process / Buffer 两个全局确实被夺走了', () => {
    expect(probe.globalTrapArmedBy).toContain(probe.sentinels.global);
  });

  it('裸包名 import 得进来，八个导出一个不少', () => {
    expect(probe.usedError).toBeNull();
    expect(probe.exportNames).toEqual([
      'FAILURE_CAUSES',
      'VERDICT_LABELS',
      'attributeRunFailure',
      'doctorReportLines',
      'doctorVerdict',
      'failureRemedyOf',
      'sandboxBelowRequirement',
      'settingSourceLabel',
    ]);
  });

  it('判断真调得动，给的是码不是异常', () => {
    expect({
      healthy: probe.verdictHealthy,
      sandboxDown: probe.verdictSandboxDown,
      below: probe.belowRequirement,
    }).toEqual({
      healthy: 'ok',
      sandboxDown: 'sandbox-unavailable',
      below: true,
    });
  });

  it('归因与措辞真调得动，措辞那一步不是空壳', () => {
    expect({
      cause: probe.attributionCause,
      failureClass: probe.attributionFailureClass,
      toolErrorCode: probe.attributionToolErrorCode,
      keys: probe.remedyKeys,
      needsPlatformSandbox: probe.remedyNeedsPlatformSandbox,
    }).toEqual({
      cause: 'tool-launch-failed',
      failureClass: 'never-ran',
      toolErrorCode: 'launch-failed',
      keys: ['needsPlatformSandboxRemedy', 'next', 'what'],
      needsPlatformSandbox: false,
    });
    expect(probe.remedyNextCount).toBeGreaterThanOrEqual(2);
    expect(probe.outputBudgetAttribution).toEqual({
      cause: 'tool-output-budget-exceeded',
      runErrorCode: 'TOOL_OUTPUT_BUDGET_EXCEEDED',
    });
    expect(probe.outputBudgetNextCount).toBeGreaterThan(0);
  });

  it('自检报告渲染得出来，不是一份空清单', () => {
    expect(probe.reportLineCount).toBeGreaterThanOrEqual(3);
  });
});
