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
  '@topos/plugin-genui/ui': path.resolve(here, '../topos-plugin-genui/src/ui/index.tsx'),
  '@topos/plugin-work/ui': path.resolve(here, '../topos-plugin-work/src/ui/index.tsx'),
  '@topos/plugin-subagent/ui': path.resolve(here, '../topos-plugin-subagent/src/ui/index.tsx'),
  '@topos/plugin-team/ui': path.resolve(here, '../topos-plugin-team/src/ui/index.tsx'),
  '@topos/plugin-workflow/ui': path.resolve(here, '../topos-plugin-workflow/src/ui/index.ts'),
  '@topos/plugin-memory/ui': path.resolve(here, '../topos-plugin-memory/src/ui/index.tsx'),
  '@topos/plugin-mcp/ui': path.resolve(here, '../topos-plugin-mcp/src/ui/index.tsx'),
  '@topos/plugin-app-theme/ui': path.resolve(here, '../topos-plugin-app-theme/src/ui/index.tsx'),
  '@topos/plugin-skill/ui': path.resolve(here, '../topos-plugin-skill/src/ui/index.tsx'),
  '@topos/plugin-artifact/ui': path.resolve(here, '../topos-plugin-artifact/src/ui/index.tsx'),
  '@topos/plugin-context/ui': path.resolve(here, '../topos-plugin-context/src/ui/index.ts'),
  '@topos/plugin-wiki/ui': path.resolve(here, '../topos-plugin-wiki/src/ui/index.ts'),
  '@topos/plugin-image-understanding/ui': path.resolve(
    here,
    '../topos-plugin-image-understanding/src/ui/index.ts',
  ),
  '@topos/plugin-image-generation/ui': path.resolve(
    here,
    '../topos-plugin-image-generation/src/ui/index.ts',
  ),
  '@topos/builtin-plugins/ui': path.resolve(here, '../topos-builtin-plugins/src/ui.ts'),
  '@topos/plugin-automation/ui': path.resolve(here, '../topos-plugin-automation/src/ui/index.tsx'),
  '@topos/ui-extension/antd': path.resolve(here, '../topos-ui-extension/src/antd.ts'),
  '@topos/ui-extension/shared-runtime': path.resolve(
    here,
    '../topos-ui-extension/src/shared-runtime.ts',
  ),
  '@topos/ui-extension/react': path.resolve(here, '../topos-ui-extension/src/react.ts'),
  '@topos/ui-extension': path.resolve(here, '../topos-ui-extension/src/index.ts'),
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
   * 它在这里，是为了让内核插件授信卡片那张标签表能**真的对着 core 的
   * `KERNEL_REGISTER_KEYS` 数**。抄一份常量过来会把"两处必然漂移"重犯一遍——桌面端
   * 那张卡漏掉 `prompts` / `commands` 两档、还把 `interceptors` 念成「（无）」，
   * 正是这么坏的，而当时那句"有一条对账用例守着"的注释是假的。
   *
   * **必须排在所有 `@topos/core/*` 子路径之后**：别名按「完全相等或前缀 + `/`」匹配，
   * 排前面会把那三个窄入口一并吃掉，而失败形态是一堆莫名其妙的 undefined。
   */
  '@topos/core': path.resolve(here, '../topos-core/src/index.ts'),
  /*
   * 定时任务那个插件包，**两个入口的待遇不一样，而这一格是本包里写下它的唯一一处**。
   *
   * 这句话从前写的是「它唯一一次被写下来的地方」，**那是假的**：同构的两行在
   * `topos-cli/vitest.config.ts` 与 `topos-host/vitest.config.ts` 里各还有一份，一共三份。
   * 三份不是疏忽——vitest 的别名表按包给，每个包只登记自己依赖得到的那几个（命令行与
   * 宿主那两张表上还有 workflow、memory 等本包根本引不到的条目），而这张表还必须是一个
   * **不 import 任何东西**的独立文件（理由见上），今天没有任何一处放得下"三个包共用的
   * 一张表"。**代价如实记，别再宣布它不存在**：三份里任何一份把 `/node` 排到裸包名后面，
   * 症状都是那一个包里一堆莫名其妙的 undefined，而不是一条报错，且另外两份照样绿。
   * 收成一份要跨三个包动 vitest 配置，不在本轮范围里。
   *
   * `./node` 那一半读盘、起循环、注册工具，界面碰不得；`.` 那一半只有形状与判定
   * （触发形态、任务文档、`resolveLocalDateTime` 的夏令时裁决），它自己的 `.eslintrc`
   * 与 `test/package/browser-safe-entry.test.ts` 两道各挡一遍 `node:` 依赖，因此
   * webview 引得动。界面只许引它，而**那条禁令落在
   * `test/package/dependency-audit.test.ts` 的说明符白名单上**——那张表里只有裸包名。
   *
   * **`/node` 排在裸包名前面**：别名按「完全相等或前缀 + `/`」匹配，排后面会被裸包名
   * 一并吃掉，于是一次误引会静默解析到 `.` 那一半的源码——编译过、跑得动、少一半东西。
   * 它在这里不是"允许界面引"，恰恰相反：它在这里，是为了让那种误引**指到真正的
   * 那一半**，从而在用例里当场炸出来，而不是安静地拿到一个残缺的模块。
   */
  '@': path.resolve(here, 'src'),
};
