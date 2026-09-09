/**
 * **本包的用例必须读工作区内其它包的 `src`，不是 `dist`。**
 *
 * 不指别名的话，`@topos/core/protocol` 经 `node_modules` 的软链解析到包的 `exports`
 * ——也就是编译产物。后果是实测出来的（`topos-host` 那一侧的同名文件记着现场）：
 * 在 core 的 `src` 里把一处判定改坏，消费方三百多条用例**全绿**。整个测试面可以
 * 建立在一份过期构建上，而本仓没有 CI，本地钩子是唯一门禁。
 *
 * 判据落在**别名真的指向存在的源文件**上，不是"配置里有这个键"：指到一个不存在的
 * 路径时后者照样绿，而那种配置的表现与没配一模一样（vite 解析不到就回落到
 * `node_modules`）。
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { TEST_ALIAS } from '../../vitest.alias.js';

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const coreSrc = path.resolve(packageRoot, '../topos-core/src');
const doctorSrc = path.resolve(packageRoot, '../topos-doctor/src');
const subagentSrc = path.resolve(packageRoot, '../topos-plugin-subagent/src');
const teamSrc = path.resolve(packageRoot, '../topos-plugin-team/src');

/**
 * 界面引得动的入口 → 它所在包的 `src/`。界面只许引这几个（见 `.eslintrc.cjs`）。
 *
 * **`@topos/core` 裸包名是个例外，它只给用例**：`src/` 那一侧由 ESLint 的
 * `no-restricted-imports` 与 `dependency-audit.test.ts` 的白名单两道各挡一遍。它在这里
 * 是为了让内核插件授信卡片那张标签表能真的对着 core 的 `KERNEL_REGISTER_KEYS` 数
 * ——抄一份常量过来的话，两处漂开时没有任何一处会红，而那正是上一轮的缺陷形状。
 * 它同样要指到 `src`：对着一份过期构建对账，与不对账没有区别。
 *
 * `@topos/plugin-team/cursor` 是黑板未读游标那一个模块——**未读的判据全仓只有这一份**，
 * 界面与运行时引的是同一个文件。它必须指到 `src`：指到 `dist` 的话，把判据在源码里
 * 改坏，界面这几十条用例照样全绿，而"只有一份"这句话立刻退化成"只有一份过期的"。
 */
const SRC_OF: Readonly<Record<string, string>> = {
  '@topos/core/protocol': coreSrc,
  '@topos/core/thinking': coreSrc,
  '@topos/core/observability': coreSrc,
  '@topos/core/plugin-commands': coreSrc,
  '@topos/core': coreSrc,
  '@topos/doctor': doctorSrc,
  '@topos/plugin-team/surface': teamSrc,
  '@topos/plugin-team/cursor': teamSrc,
  /*
   * `@topos/plugin-team/member-ref` 是成员 `ref` 的格式那一个模块——**造与解全仓只有
   * 这一份**，界面与运行时用的是同一个文件。它必须指到 `src`，理由与上一格逐字相同：
   * 指到 `dist` 的话，把 `memberOfRef` 在源码里改坏，界面这几十条用例照样全绿。
   */
  '@topos/plugin-team/member-ref': teamSrc,
  /*
   * 子代理会话标识那个窄入口。指到 `src` 尤其要紧：界面按它算出"这个子代理的日志
   * 叫什么"，而对着一份过期构建对账，等于让格式改动在这一侧悄悄失效——现象是点开
   * 一张卡片读到的是别人的日志，或者一片"没有记录"。
   */
  '@topos/plugin-subagent/session-id': subagentSrc,
};

/**
 * 裸包名 → 它的子路径。**子路径排后面就会被裸包名一并吃掉。**
 *
 * `@topos/doctor` 这条更凶：裸包名那一半刻意零 Node 依赖，界面正是靠它；
 * 哪天有人补了 `/node` 的别名却排在前面没登记，界面会解析到一堆 `spawn`。
 */
const SUBPATHS_OF: Readonly<Record<string, readonly string[]>> = {
  '@topos/core': [
    '@topos/core/protocol',
    '@topos/core/thinking',
    '@topos/core/observability',
    '@topos/core/plugin-commands',
  ],
};

describe('工作区内的包从 src 读，不从 dist 读', () => {
  it('每个入口都指到对应包的源码，且那些文件真的在', () => {
    for (const [key, src] of Object.entries(SRC_OF)) {
      const target = TEST_ALIAS[key];
      expect(target, `${key} 应当有别名`).toBeTypeOf('string');
      expect(target?.startsWith(src), `${key} 应当指到 ${src}`).toBe(true);
      // 指到不存在的路径时 vite 会静默回落到 node_modules——与没配一模一样。
      expect(existsSync(target ?? ''), `${key} 指向的文件不存在：${target ?? ''}`).toBe(true);
    }
  });

  it('子路径排在裸包名前面', () => {
    const keys = Object.keys(TEST_ALIAS);

    for (const [bare, subs] of Object.entries(SUBPATHS_OF)) {
      const bareAt = keys.indexOf(bare);
      if (bareAt < 0) {
        continue;
      }
      for (const sub of subs) {
        expect(keys.indexOf(sub), `${sub} 必须排在 ${bare} 前面`).toBeLessThan(bareAt);
      }
    }
  });
});
