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
  '@topos/ui': path.resolve(here, '../topos-ui/src'),
  '@topos/plugin-contract': path.resolve(here, '../topos-plugin-contract/src/index.ts'),
  '@topos/plugin-ui-api': path.resolve(here, '../topos-plugin-ui-api/src/index.ts'),
  '@topos/core/thinking': path.resolve(here, '../topos-core/src/model/thinking.ts'),
  '@topos/core/protocol': path.resolve(here, '../topos-core/src/protocol/index.ts'),
  /*
   * 折叠器**刻意不从根入口 `.` 转出**（core 的 `src/index.ts` 已经顶到 `max-lines`
   * 的 500 行上限），所以这一条必须单独登记。漏了不会报错，它会静默落回
   * `node_modules` 里那份 `dist`。
   */
  '@topos/core/observability': path.resolve(here, '../topos-core/src/observability/index.ts'),
  /*
   * 斜杠命令的声明、`{args}` 展开与重名裁决。**它指的是单个文件而不是一个目录**：
   * `plugin/` 里的 `loader.ts` / `trust.ts` 是读盘的路，界面碰不得；这一格能开，
   * 全靠 `commands.ts` 的模块图闭包只有它自己与 `plugin/types.ts`
   * （守在 core 的 `test/package/browser-safe-entries.test.ts`）。
   */
  '@topos/core/plugin-commands': path.resolve(here, '../topos-core/src/plugin/commands.ts'),
  // 裸包名那一半**零 Node 依赖**，界面只许引它；`/node` 那一半探测真机，界面碰不得。
  '@topos/doctor': path.resolve(here, '../topos-doctor/src/index.ts'),
  /*
   * **core 的根入口只给用例，`src/` 一律引不到它**（ESLint 的 `no-restricted-imports`
   * 与 `test/package/dependency-audit.test.ts` 的白名单两道各挡一遍）。
   *
   * 它在这里，是为了让几份投影与转录用例能**真的拿 core 的实现去造事件**（会话日志
   * 投影、工作区命令、子代理历史），而不是在界面这一侧抄一份会漂移的副本。
   *
   * **必须排在所有 `@topos/core/*` 子路径之后**：别名按「完全相等或前缀 + `/`」匹配，
   * 排前面会把那三个窄入口一并吃掉，而失败形态是一堆莫名其妙的 undefined。
   */
  '@topos/core': path.resolve(here, '../topos-core/src/index.ts'),
  /*
   * 工作项插件的 `./wire` 线上契约窄入口（零运行时依赖，`plugin-work/test/wire/entry.test.ts`
   * 守着）。**过渡入口，C8 删除**：硬切 C6 之后只剩外部 Agent 那一侧的工作项增量判别
   * 仍引它，随 C8 一起删掉（台账 Work 行未关闭的原因）。
   */
  '@topos/plugin-work/wire': path.resolve(here, '../topos-plugin-work/src/wire/index.ts'),
  '@': path.resolve(here, 'src'),
};
