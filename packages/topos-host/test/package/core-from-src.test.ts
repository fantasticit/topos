/**
 * **本包的用例必须读 `@topos/core` 的 `src`，不是 `dist`。**
 *
 * 不指别名的话，`@topos/core` 经 `node_modules` 的软链解析到包的 `exports`——也就是
 * 编译产物。后果是实测出来的：在 core 的 `src` 里把 `teamAdminTools` 的判定改坏，
 * 本包 315 条用例**全绿**。也就是说整个测试面可以建立在一个过期的 core 构建上，
 * 而本仓没有 CI，本地钩子是唯一门禁。
 *
 * 这与桌面端「重编了 core 与 host、重启了应用，还是选不到团队」是同一个病根的两个面：
 * 那边是应用起了一份旧的铺包，这边是用例读了一份旧的 `dist`。**两处都不报错。**
 *
 * 判据落在**别名真的指向存在的源文件**上，不是"配置里有这个键"：指到一个不存在的
 * 路径时后者照样绿，而那种配置的表现与没配一模一样（vite 解析不到就回落到 node_modules）。
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import config from '../../vitest.config.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const coreSrc = path.resolve(packageRoot, '../topos-core/src');
const doctorSrc = path.resolve(packageRoot, '../topos-doctor/src');
const skillSrc = path.resolve(packageRoot, '../topos-plugin-skill/src');

function aliasOf(): Record<string, string> {
  const alias = (config as { resolve?: { alias?: unknown } }).resolve?.alias;
  return typeof alias === 'object' && alias !== null ? (alias as Record<string, string>) : {};
}

/** 工作区内的包 → 它的 `src/`。别名必须落在这几棵源码树里，不许落在 `dist` 上。 */
const SRC_OF: Readonly<Record<string, string>> = {
  '@topos/core': coreSrc,
  '@topos/core/protocol': coreSrc,
  '@topos/core/thinking': coreSrc,
  // `@topos/core/skills` 那一条没了：技能整块搬去了 `@topos/plugin-skill`。
  '@topos/plugin-skill': skillSrc,
  '@topos/core/deploy': coreSrc,
  '@topos/core/observability': coreSrc,
  '@topos/doctor': doctorSrc,
  '@topos/doctor/node': doctorSrc,
};

/** 裸包名 → 它的子路径。子路径排后面就会被裸包名一并吃掉。 */
const SUBPATHS_OF: Readonly<Record<string, readonly string[]>> = {
  '@topos/core': [
    '@topos/core/protocol',
    '@topos/core/thinking',
    '@topos/core/deploy',
    /*
     * **折叠器走窄入口，不从根入口 `.` 转出**：`src/index.ts` 已经顶到 `max-lines`
     * 的 500 行上限（`./skills` / `./deploy` 当初就是这个理由）。
     *
     * 别名漏了这一条的后果不是报错：`@topos/core/observability` 会落回
     * `node_modules` 里那份 `dist`，于是 core 的 `src` 改坏了本包照样全绿——
     * 与本文件开头那段说的是同一件事。
     */
    '@topos/core/observability',
  ],
  '@topos/doctor': ['@topos/doctor/node'],
};

describe('工作区内的包从 src 读，不从 dist 读', () => {
  it('每个入口都指到对应包的源码，且那些文件真的在', () => {
    const alias = aliasOf();

    for (const [key, src] of Object.entries(SRC_OF)) {
      const target = alias[key];
      expect(target, `${key} 应当有别名`).toBeTypeOf('string');
      expect(target?.startsWith(src), `${key} 应当指到 ${src}`).toBe(true);
      // 指到不存在的路径时 vite 会静默回落到 node_modules——与没配一模一样。
      expect(existsSync(target ?? ''), `${key} 指向的文件不存在：${target ?? ''}`).toBe(true);
    }
  });

  /**
   * **子路径必须排在裸包名前面。** 别名按「完全相等或前缀 + `/`」匹配，
   * `@topos/core` 会把 `@topos/core/protocol` 一并吃掉，于是那几个子入口会解析到
   * `src/index.ts`——那不是它们导出的东西，而失败形态是一堆莫名其妙的 undefined。
   *
   * `@topos/doctor` 更凶：裸包名那一半**刻意零 Node 依赖**，`/node` 被它吃掉之后
   * 三项探测整个解析不到，而报错停在一个与探测无关的地方。
   */
  it('子路径排在裸包名前面', () => {
    const keys = Object.keys(aliasOf());

    for (const [bare, subs] of Object.entries(SUBPATHS_OF)) {
      for (const sub of subs) {
        expect(keys.indexOf(sub), `${sub} 必须排在 ${bare} 前面`).toBeLessThan(keys.indexOf(bare));
      }
    }
  });
});
