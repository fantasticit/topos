/**
 * **浏览器安全的窄入口：按模块图判，不按目录判。**
 *
 * `./protocol` 与 `./observability` 各自有一条目录扫描（`test/protocol/no-node-dependency.test.ts`、
 * `test/observability/no-runtime-dependency.test.ts`）。那种扫法对它们成立，是因为整个目录
 * 恰好都是纯的。**`./plugin-commands` 不是这种情形**：它指的是 `src/plugin/commands.ts` 这
 * 一个文件，而它的邻居 `loader.ts` / `trust.ts` 正是读盘的那两条路。目录扫描在这里要么全绿
 * （只扫这一个文件，等于什么都没守：它明天多引一条边就穿了），要么全红（扫整个 `plugin/`，
 * 而那本来就该是脏的）。
 *
 * 因此这里扫的是**从入口出发的传递闭包**，且只跟**值**边走：`import type` / `export type`
 * 在编译后整条擦除，运行时没有那条边，跟着它走会把一个根本不会被加载的文件算进来。
 * 反过来，只要有人往闭包里的任何一个文件加一条真的 `import`，这里就红——这正是
 * 「别把读盘路带进 webview」要买的东西。
 *
 * 判据落在**真的把文件读出来并走通**上：闭包为空、或入口文件不存在时这条用例必须红，
 * 否则它与不存在没有区别。
 */
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  exports: Record<string, { types: string; import: string } | string>;
};

/**
 * **界面引得动的入口是一张点名表。**
 *
 * 不从 `exports` 里全量推：那样新加一个 Node 侧入口（`./deploy` 那种）会被这条用例
 * 当成"应当浏览器安全"而误红，而误红的门禁最后一定被人放宽。要新增一个界面入口，
 * 就在这里点名——那一下正是应当被人看见的动作。
 */
const BROWSER_SAFE = ['./protocol', './observability', './plugin-commands', './thinking'];

/** dist 产物路径回推到源码路径：./dist/plugin/commands.js → src/plugin/commands.ts */
function sourceOf(distPath: string): string {
  return path.join(packageRoot, distPath.replace(/^\.\/dist\//, 'src/').replace(/\.js$/, '.ts'));
}

/** 剥掉注释，避免"注释里提到 node:fs"被误判成一条边。 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/**
 * 一个文件上**运行时真的存在的**模块边。
 *
 * 语句级的 `import type` / `export type` 不算：TS 把它们整条擦掉。其余一律算，
 * 包括只用到类型、会被 TS 自行省略的那种——**这个方向的过估是安全的**，
 * 它只会让闭包变大、让守得更严。
 */
function edgesOf(source: string): readonly string[] {
  const code = stripComments(source);
  const statics = [
    ...code.matchAll(/\b(?:import|export)\s+(type\s+)?([^;]*?)from\s*['"]([^'"]+)['"]/g),
  ]
    .filter((match) => match[1] === undefined)
    .map((match) => match[3] ?? '');
  const bare = [...code.matchAll(/\bimport\s+['"]([^'"]+)['"]/g)].map((match) => match[1] ?? '');
  const dynamic = [...code.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map(
    (match) => match[1] ?? '',
  );
  return [...statics, ...bare, ...dynamic];
}

interface Reached {
  readonly file: string;
  readonly source: string;
  readonly specifiers: readonly string[];
}

/** 从一个入口出发，沿相对边走到不动点。**遇到走不到的相对边就抛**——静默跳过等于漏扫。 */
function closureOf(entry: string): readonly Reached[] {
  const seen = new Map<string, Reached>();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift() as string;
    if (seen.has(file)) {
      continue;
    }
    if (!existsSync(file)) {
      throw new Error(`模块图里的文件不存在：${path.relative(packageRoot, file)}`);
    }
    const source = readFileSync(file, 'utf8');
    const specifiers = edgesOf(source);
    seen.set(file, { file: path.relative(packageRoot, file), source, specifiers });
    for (const spec of specifiers) {
      if (spec.startsWith('.')) {
        queue.push(path.resolve(path.dirname(file), spec.replace(/\.js$/, '.ts')));
      }
    }
  }
  return [...seen.values()];
}

const entries = BROWSER_SAFE.map((entry) => {
  const target = manifest.exports[entry];
  if (typeof target !== 'object') {
    throw new Error(`入口 ${entry} 未在 exports 里声明成 { types, import }`);
  }
  return [entry, sourceOf(target.import)] as const;
});

describe('浏览器安全入口的模块图里没有 Node', () => {
  it.each(entries)('%s 的入口源文件真的在', (_entry, source) => {
    expect(existsSync(source)).toBe(true);
  });

  it.each(entries)('%s 的传递闭包非空，且每个文件都读得出来', (_entry, source) => {
    expect(closureOf(source).length).toBeGreaterThanOrEqual(1);
  });

  it.each(entries)('%s 的传递闭包里没有任何 node: 内置、裸名内置或 require', (_entry, source) => {
    const bareBuiltins = /^(fs|path|url|os|crypto|buffer|child_process|stream|util)(\/.*)?$/;
    const offenders = closureOf(source).flatMap((reached) =>
      reached.specifiers
        .filter((spec) => spec.startsWith('node:') || bareBuiltins.test(spec))
        .map((spec) => `${reached.file}: ${spec}`),
    );

    expect(offenders).toEqual([]);
    expect(
      closureOf(source)
        .filter((reached) => /\brequire\s*\(/.test(stripComments(reached.source)))
        .map((reached) => reached.file),
    ).toEqual([]);
  });

  it.each(entries)('%s 的传递闭包里没有包外的第三方模块', (_entry, source) => {
    const offenders = closureOf(source).flatMap((reached) =>
      reached.specifiers
        .filter((spec) => !spec.startsWith('.'))
        .map((spec) => `${reached.file}: ${spec}`),
    );

    expect(offenders).toEqual([]);
  });

  it.each(entries)('%s 的传递闭包里不碰 Buffer / process 等 Node 全局', (_entry, source) => {
    const offenders = closureOf(source)
      .filter((reached) => {
        const code = stripComments(reached.source);
        return /\bBuffer\b/.test(code) || /\bprocess\s*\./.test(code);
      })
      .map((reached) => reached.file);

    expect(offenders).toEqual([]);
  });

  /**
   * **闭包真的越过了第一跳。**
   *
   * 上面那几条对一个只有入口自己、一条边都没走出去的闭包同样全绿，而
   * `./plugin-commands` 的全部风险恰恰在第二跳上：`commands.ts` 引着 `types.js`
   * （`PluginError` 是个运行时的类，不是类型），而 `types.ts` 与 `loader.ts` /
   * `trust.ts` 是邻居。这一条钉住"那一跳确实被走到了"。
   */
  it('plugin-commands 的闭包包含 plugin/types.ts，且到此为止', () => {
    const target = manifest.exports['./plugin-commands'];
    const files = closureOf(sourceOf(typeof target === 'object' ? target.import : ''))
      .map((reached) => reached.file)
      .sort();

    expect(files).toEqual([
      path.join('src', 'plugin', 'commands.ts'),
      path.join('src', 'plugin', 'types.ts'),
    ]);
  });
});
