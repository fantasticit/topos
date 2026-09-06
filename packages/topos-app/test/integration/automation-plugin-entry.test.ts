/**
 * 界面引的那个插件包，**别名真的指到它的 `src`**。
 *
 * 与 `test/package/core-from-src.test.ts` 是同一条判据、同一个理由：不指别名的话
 * `@topos/plugin-automation` 经 `node_modules` 的软链解析到 `exports`——也就是编译产物。
 * 后果是实测出来的（`topos-host` 那一侧的同名文件记着现场）：在别人的 `src` 里把一处
 * 判定改坏，消费方三百多条用例**全绿**。这一轮把夏令时那两条裁决合并进了插件包，
 * 而那正是"改坏了得全绿"最贵的一处。
 *
 * **判据落在别名指向的文件真的在**，不是"配置里有这个键"：指到一个不存在的路径时
 * 后者照样绿，而那种配置的表现与没配一模一样（vite 解析不到就回落到 `node_modules`）。
 *
 * > **这两条本该住在 `core-from-src.test.ts` 里**（它的 `SRC_OF` / `SUBPATHS_OF` 就是
 * > 干这个的，`SUBPATHS_OF` 的注释甚至点名警告过 `/node` 排在后面会被吃掉）。它没在
 * > 这一轮被改，是因为本轮的改动范围里没有它——**这是一条说得出口的欠账**：等这两张
 * > 表下一次动的时候，把下面两格并进去，这个文件随之删掉。
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '../../vitest.alias.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const pluginSrc = path.resolve(packageRoot, '../topos-plugin-automation/src');

describe('定时任务插件包从 src 读，不从 dist 读', () => {
  it('两个入口都指到源码，且那些文件真的在', () => {
    for (const key of ['@topos/plugin-automation', '@topos/plugin-automation/node']) {
      const target = TEST_ALIAS[key];
      expect(target?.startsWith(pluginSrc), `${key} 应当指到 ${pluginSrc}`).toBe(true);
      expect(existsSync(target ?? ''), `${key} 指向的文件不存在：${target ?? ''}`).toBe(true);
    }
  });

  /**
   * **`/node` 排在裸包名后面就会被它一并吃掉**（别名按「完全相等或前缀 + `/`」匹配）。
   * 失败形态不是报错：一次误引会静默解析到 `.` 那一半的源码，拿到一个少了 store、
   * 少了调度循环的模块，而屏幕上什么都不会说。
   */
  it('/node 排在裸包名前面', () => {
    const keys = Object.keys(TEST_ALIAS);

    expect(keys.indexOf('@topos/plugin-automation/node')).toBeLessThan(
      keys.indexOf('@topos/plugin-automation'),
    );
  });
});
