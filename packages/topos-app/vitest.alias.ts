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
   * 专家团那个插件包，**只有 `./cursor` 这一个窄入口进得了界面**。
   *
   * 它转出的是黑板未读游标那一个模块，模块图闭包只有它自己（全部 import 都是纯类型），
   * 由 `topos-plugin-team/test/package/cursor-entry.test.ts` 钉住。界面引它，是为了让
   * 未读的判据（`unreadCountOf`）**只有一份**——从前界面另抄了一份，而那份的注释声称
   * 有宿主用例守着，实际上没有：那条用例数的是运行时那一份。
   *
   * **裸包名故意不在这张表上。** 那一份连着 `runtime.ts`（`node:path` / `node:url`）与
   * `register.js` 的注册副作用，webview 引进去的失败形态是白屏。裸包名不登记别名：
   * 登记它反而等于给危险入口铺一条跑得通的路。挡它的是
   * `test/package/dependency-audit.test.ts` 里
   * 那张按 import 说明符逐个比对的表。
   */
  // 插件页的元数据出口（纯常量），`plugin-surfaces.ts` 同步读它。
  '@topos/plugin-team/browser': path.resolve(here, '../topos-plugin-team/src/browser.ts'),
  '@topos/plugin-team/surface': path.resolve(here, '../topos-plugin-team/src/surface'),
  '@topos/plugin-team/cursor': path.resolve(here, '../topos-plugin-team/src/blackboard-cursor.ts'),
  /*
   * 第二个窄入口，理由与上一格逐字相同：**成员 `ref` 的格式全仓只许有一份**。
   *
   * 它此前没有归属——造在 `types.ts`、解在界面自己拼的字符串里，于是加团队限定那一次
   * 只改了造的那一端，界面仍拿裸成员名去匹配名册：两人团队显示四张卡、真实成员全部
   * 「未分派」、`member:<团队>:<成员>` 直接当人名上屏。指到 `dist` 的话，把
   * `memberOfRef` 在源码里改坏，界面这几十条用例照样全绿。
   */
  '@topos/plugin-team/member-ref': path.resolve(here, '../topos-plugin-team/src/member-ref.ts'),
  /*
   * 子代理那个插件包，**只有 `./session-id` 这一个窄入口在表上，裸包名不在**。
   *
   * 那份文件零依赖（`plugin-subagent/test/session-id.test.ts` 守着它一行 import 都
   * 没有），因此 webview 引得动；而裸包名 `.` 那一半会引入运行时依赖与
   * `register.js` 的副作用——界面一个字都不许引。
   *
   * **不给裸包名登记别名是刻意的**：真有人误引时，它会解析到 `node_modules` 里那份
   * `dist`（也就是完整的运行时），而不是安静地拿到半个模块。挡它的那道在
   * `test/package/dependency-audit.test.ts` 的说明符白名单上——那张表里只有窄入口。
   */
  '@topos/plugin-subagent/session-id': path.resolve(
    here,
    '../topos-plugin-subagent/src/session-id.ts',
  ),
  /*
   * 工作项插件的 `./wire` 线上契约窄入口（零运行时依赖，`plugin-work/test/wire/entry.test.ts`
   * 守着）。**过渡入口，C6 删除**：硬切 C4 之后只剩团队活动面板仍直接折叠工作项树，
   * 待 C6 把团队面板迁成 owner 描述符后，这一格与依赖一起删掉（台账 Work 行未关闭的原因）。
   */
  '@topos/plugin-work/wire': path.resolve(here, '../topos-plugin-work/src/wire/index.ts'),
  '@': path.resolve(here, 'src'),
};
