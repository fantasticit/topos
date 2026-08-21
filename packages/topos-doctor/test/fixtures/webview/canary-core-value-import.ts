/**
 * **反向对照**：一个**值导入** `@topos/core` 的模块，在 webview 那个环境里必须炸。
 *
 * 裸包名那一半允许引 core 的**类型**（`SandboxEnforcement` 只该有一个定义处），
 * 编译期整句消失；一旦有谁把它写成值导入，core 的运行时——连同它的 `node:fs`——
 * 就跟着进了 webview 的产物。这个文件把那次退化预先演一遍：它炸不了，就说明
 * 那道墙拦不住传递依赖，主用例的绿也就不值钱了。
 *
 * 放在 `test/fixtures/` 而不是 `src/`：它必须待在本包目录下（`@topos/core` 要经
 * 本包的 `node_modules` 解析），但绝不能进 `src/`——那儿有两条结构审计守着。
 */
import '@topos/core';

export const loaded = true;
