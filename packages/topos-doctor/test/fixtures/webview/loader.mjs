/**
 * **一个真正取不到 `node:` 内置模块的加载器。**
 *
 * `test/package/no-node-dependency.test.ts` 是静态审计——它读源码文本，答的是
 * "有没有人写下 `node:fs` 这几个字"。它答不了的是"这份代码在没有 Node 的地方
 * 加载得起来吗"：动态拼出来的说明符、传递依赖（`@topos/core` 一被值导入就把它
 * 自己的 `node:fs` 一起拖进来）、以及编译产物与源码漂移，静态扫描都看不见。
 *
 * 这个文件把那个环境造出来：用 `module.registerHooks` 挂一个同步 `resolve` 钩子，
 * **凡是解析到 Node 内置模块一律抛错**。钩子作用于整张模块图，所以传递依赖也躲不过。
 *
 * 额外做一件事：把 `./x.js` 重定向到同目录的 `./x.ts`。源码按 TypeScript 的约定
 * 写 `.js` 后缀，而 Node 的类型剥离不做这个改写。有了它，这条用例读的是 **`src/`
 * 本身**而不是 `dist/`——读 `dist/` 就意味着改坏 `src/` 而用例照绿，本仓刚在
 * "别名指到 dist" 上栽过一次。
 */
import { existsSync } from 'node:fs';
import { builtinModules, registerHooks } from 'node:module';
import { fileURLToPath } from 'node:url';

/** 抛出来的话里带这个词，调用方据此认出"是被这道墙拦下的"，而不是别的错。 */
export const NO_BUILTIN_SENTINEL = 'WEBVIEW_HAS_NO_NODE_BUILTIN';

const bareBuiltins = new Set(builtinModules);

function isNodeBuiltin(specifier) {
  if (specifier.startsWith('node:')) {
    return true;
  }
  // `fs/promises` 这种子路径也要拦；`builtinModules` 里有整名，取第一段兜住其余。
  return bareBuiltins.has(specifier) || bareBuiltins.has(specifier.split('/')[0]);
}

function typeScriptSourceOf(specifier, parentURL) {
  if (!specifier.startsWith('.') || !specifier.endsWith('.js') || parentURL === undefined) {
    return undefined;
  }
  const candidate = new URL(specifier.replace(/\.js$/, '.ts'), parentURL);
  return existsSync(fileURLToPath(candidate)) ? candidate.href : undefined;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (isNodeBuiltin(specifier)) {
      throw new Error(`${NO_BUILTIN_SENTINEL}: ${specifier}`);
    }
    const source = typeScriptSourceOf(specifier, context.parentURL);
    if (source !== undefined) {
      return { url: source, format: 'module-typescript', shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
