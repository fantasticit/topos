import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/**
 * **工作区内的包一律从 `src` 读，不从 `dist` 读。**
 *
 * 不指别名的话它们经 `node_modules` 的软链解析到各自的 `exports`——也就是编译产物。
 * 后果是实测出来的（`topos-host` 那一侧记着现场）：在 core 的 `src` 里把一处判定
 * 改坏，消费方三百多条用例**全绿**。整个测试面于是建立在一份过期构建上，而本仓
 * 没有 CI，本地钩子是唯一门禁。
 *
 * **子路径必须排在裸包名前面**：别名按「完全相等或前缀 + `/`」匹配，`@topos/core`
 * 会把 `@topos/core/protocol` 一并吃掉，而失败形态是一堆莫名其妙的 undefined。
 *
 * 单独成文件，是为了让机检（`test/package/core-from-src.test.ts`）**读得到这张表
 * 而不必 import 整份 vitest 配置**——后者的依赖链上有 esbuild，它在本包默认的
 * jsdom 环境里会因为 `TextEncoder` 不同源而当场自爆。
 */
export const TEST_ALIAS: Readonly<Record<string, string>> = {
  '@topos/core/protocol': path.resolve(here, '../topos-core/src/protocol/index.ts'),
  /*
   * 折叠器**刻意不从根入口 `.` 转出**（core 的 `src/index.ts` 已经顶到 `max-lines`
   * 的 500 行上限），所以这一条必须单独登记。漏了不会报错，它会静默落回
   * `node_modules` 里那份 `dist`。
   */
  '@topos/core/observability': path.resolve(here, '../topos-core/src/observability/index.ts'),
  // 裸包名那一半**零 Node 依赖**，界面只许引它；`/node` 那一半探测真机，界面碰不得。
  '@topos/doctor': path.resolve(here, '../topos-doctor/src/index.ts'),
  '@': path.resolve(here, 'src'),
};
