/**
 * 子代理会话标识：**格式本身**，以及 `./session-id` 这个窄入口凭什么是窄的。
 *
 * 后半条是这份用例存在的主要理由。`@topos/app` 跑在 webview 里，它引这个入口是为了
 * 算出"这个子代理的日志叫什么"；一旦有人在 `src/session-id.ts` 里 import 了别的东西，
 * 那条模块图就会顺着 `child.ts` 原来的老路把整个运行时（`@topos/core` 根入口、
 * `@topos/plugin-work`）拖进浏览器包。**失败形态不是编译错误**——Vite 会把 `node:` 那些
 * externalize，一路打包通过，等到用户打开应用才白屏。所以判据落在"这份文件有没有
 * import"上，而不是"它编不编得过"。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { childSessionIdOf, isChildSessionId } from '@/session-id';

describe('子代理会话标识的格式', () => {
  it('从父会话与子代理标识派生，且反过来认得出来', () => {
    const derived = childSessionIdOf('sess-7', 'sa-3');

    expect(derived).toBe('sess-7--sub-sa-3');
    expect(isChildSessionId(derived)).toBe(true);
  });

  it('长得像但两侧不全的普通会话不算派生会话', () => {
    // 判的是格式而不是"含不含某个词"：缺了任一侧就不是一条子代理会话。
    expect([
      isChildSessionId('my-subway-notes'),
      isChildSessionId('--sub-sa-3'),
      isChildSessionId('sess-7--sub-'),
    ]).toEqual([false, false, false]);
  });

  it('派生一层之后还能再派一层，标识不互相吞掉', () => {
    const grandchild = childSessionIdOf(childSessionIdOf('sess-7', 'sa-3'), 'sa-9');

    expect(grandchild).toBe('sess-7--sub-sa-3--sub-sa-9');
  });
});

describe('窄入口必须零依赖', () => {
  it('session-id.ts 一行 import / export from 都没有', () => {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const source = readFileSync(path.join(here, '../src/session-id.ts'), 'utf8');
    const specifiers = [...source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g)].map(
      (match) => match[1] ?? '',
    );

    expect(specifiers).toEqual([]);
  });
});
