/**
 * **本包那两个窄入口必须是浏览器安全的**：`./cursor` 与 `./member-ref`。
 *
 * 两者是同一个故事的两幕，所以守在同一份用例里——判据、扫描器、失败的样子全一样。
 *
 * 未读的判据（`unreadCountOf`）此前在两个地方各有一份：本包一份、`@topos/app` 的
 * `team-board-data.ts` 一份，而那边的注释写着「两份的一致性由宿主那条端到端用例守着」
 * ——**那是假话**：宿主那条用的是本包这一份去数控制面回的帧，与界面那份实现毫无关系；
 * 把界面那份的判据从 `>` 改成 `>=`，宿主用例照样全绿。
 *
 * 修法不是补一条对账用例（两份实现仍然是两份），是让界面**真的引这一份**。
 * 而界面引不动裸包名：`index.ts` 连着 `runtime.ts`，那里有 `node:path` / `node:url`。
 * 于是切出这个只含游标模块的窄入口。
 *
 * ## 为什么"编译过"证明不了它安全
 *
 * `@topos/app` 由 Vite 打包，`node:` 内置会被 externalize，一路编译通过，
 * 等到运行时才炸在用户屏幕上（`topos-plugin-automation` 的
 * `test/package/browser-safe-entry.test.ts` 与 core 的 `browser-safe-entries.test.ts`
 * 都为这一条存在）。挡它的只能是一条按 import 说明符逐个看的静态扫描。
 *
 * ## 判据是「一条运行时 import 都没有」，不是「没有 `node:`」
 *
 * 这个模块今天的全部 import 都是纯类型（`DocStore`、`TeamActor`、`TeamName`），
 * 编译后整条擦除——它的模块图闭包**只有它自己**。按"没有 `node:`"来判的话，
 * 哪天有人从 `./types.js` 取一个值（比如 `TeamError`），闭包就悄悄长出一条边，
 * 而那条边的另一头今天没有任何东西拦着。**红在这里，比红在用户的白屏上便宜。**
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const cursorSrc = path.join(packageRoot, 'src', 'blackboard-cursor.ts');
const memberRefSrc = path.join(packageRoot, 'src', 'member-ref.ts');

const manifest = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf8')) as {
  exports?: Record<string, { types?: string; import?: string }>;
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

describe('`./cursor` 窄入口', () => {
  it('游标模块一条运行时 import 都没有——它的模块图闭包只有它自己', () => {
    const text = readFileSync(cursorSrc, 'utf8');

    // 先钉住真的读到了东西：一次扫不到任何内容的扫描与不存在没有区别。
    expect(text.includes('unreadCountOf')).toBe(true);
    expect(runtimeSpecifiersOf(cursorSrc)).toEqual([]);
  });

  it('清单里那条子入口指的就是这个模块的产物', () => {
    expect(manifest.exports?.['./cursor']).toEqual({
      types: './dist/blackboard-cursor.d.ts',
      import: './dist/blackboard-cursor.js',
    });
  });
});

/**
 * **`./member-ref` 是同一条理由的第二例，而它的代价更贵一点。**
 *
 * `ref` 的格式此前只有构造（住在 `types.ts` 里，连着 `@topos/plugin-work` 的信封类型）
 * 没有解析。界面引不动那条运行时，于是按裸成员名去匹配名册——`ref` 一改形式，
 * 两人团队显示四张卡、真实成员全被标成「未分派」、内部键被当人名印在屏幕上。
 *
 * 所以这个模块的闭包也必须只有它自己：**它一旦从 `./types.js` 取一个值，
 * 界面就又引不动了**，而那时唯一的出路还是「自己拆一遍字符串」——事故原样复现。
 * 连 `TeamName` / `MemberName` 这两个 `string` 别名都不引，签名直接写 `string`，
 * 就是为了这条闭包。
 */
describe('`./member-ref` 窄入口', () => {
  it('格式模块一条运行时 import 都没有——它的模块图闭包只有它自己', () => {
    const text = readFileSync(memberRefSrc, 'utf8');

    // 同上：先钉住真的读到了东西，一次扫不到任何内容的扫描与不存在没有区别。
    expect(text.includes('memberOfRef')).toBe(true);
    expect(runtimeSpecifiersOf(memberRefSrc)).toEqual([]);
  });

  it('清单里那条子入口指的就是这个模块的产物', () => {
    expect(manifest.exports?.['./member-ref']).toEqual({
      types: './dist/member-ref.d.ts',
      import: './dist/member-ref.js',
    });
  });
});
