/**
 * **`./member-ref` 那个窄入口必须是浏览器安全的。**
 *
 * 拆 `ref` 的消费者里有一个是**桌面界面**（工作项那一列要按执行者的实例身份去匹配名册），
 * 而界面引不动裸包名：`index.ts` 连着 `runtime.ts`，那里有 `node:path` / `node:url`。
 * 于是这一对纯函数切出自己的入口——与 `./cursor` 同一条路、同一个理由。
 *
 * ## 为什么"编译过"证明不了它安全
 *
 * `@topos/app` 由 Vite 打包，`node:` 内置会被 externalize，一路编译通过，等到运行时
 * 才炸在用户屏幕上。挡它的只能是一条按 import 说明符逐个看的静态扫描。
 *
 * ## 判据是「一条运行时 import 都没有」，不是「没有 `node:`」
 *
 * 这个模块今天**一条 import 都没有**（连 `MemberName` / `TeamName` 那两个类型别名都不取
 * ——它们就是 `string`）。按"没有 `node:`"来判的话，哪天有人从 `./types.js` 取一个值
 * （比如 `TeamError`），闭包就悄悄长出一条边，而那条边的另一头今天没有任何东西拦着。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const memberRefSrc = path.join(packageRoot, 'src', 'member-ref.ts');

const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  exports?: Record<string, { types?: string; import?: string }>;
  sideEffects?: readonly string[];
};

/** `import x from 'y'`、`export … from 'y'`、`import('y')` 三种都要认。 */
const SPECIFIER = /(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g;

/** 这一行是不是纯类型导入（`import type` / `export type`）。类型编译后整条擦除。 */
const TYPE_ONLY = /^\s*(?:import|export)\s+type\s/;

function runtimeSpecifiersOf(file: string): readonly string[] {
  const out: string[] = [];
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    if (TYPE_ONLY.test(line)) {
      continue;
    }
    for (const match of line.matchAll(SPECIFIER)) {
      out.push(match[1] ?? '');
    }
  }
  return out;
}

describe('`./member-ref` 窄入口', () => {
  it('这个模块一条运行时 import 都没有——它的模块图闭包只有它自己', () => {
    const text = readFileSync(memberRefSrc, 'utf8');

    // 先钉住真的读到了东西：一次扫不到任何内容的扫描与不存在没有区别。
    expect(text.includes('memberOfRef')).toBe(true);
    expect(runtimeSpecifiersOf(memberRefSrc)).toEqual([]);
  });

  it('清单里那条子入口指的就是这个模块的产物', () => {
    expect(manifest.exports?.['./member-ref']).toEqual({
      types: './dist/member-ref.d.ts',
      import: './dist/member-ref.js',
    });
  });

  it('它不在 `sideEffects` 名单上——两个纯函数，引进来不该阻止摇树', () => {
    expect(manifest.sideEffects?.includes('./dist/member-ref.js')).toBe(false);
  });
});
