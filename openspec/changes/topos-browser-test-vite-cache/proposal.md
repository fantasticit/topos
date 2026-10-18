# 浏览器用例独占 Vite 依赖缓存

## Why

`@topos/app` 的浏览器用例 `conversation-content-alignment.browser.test.ts` 在推送门禁里连续两次失败（2026-10-17，`feat/deferred-capability-loading` 推送）。报错分别是 `page.$eval: Execution context was destroyed, most likely because of a navigation` 和 `Protocol error (DOM.describeNode): Cannot find context with specified id`。该分支没有改动 app 的任何文件；单独跑这份用例，冷缓存加满 CPU 负载都无法复现。此前 `9a2dbeb1e` 只调整了 `goto` 的等待方式，没有处理根因。

### 根因（门禁日志现场）

失败那一格运行期间，Vite 打印了：

```
✨ new dependencies optimized: dayjs
✨ optimized dependencies changed. reloading
```

页面在 `waitFor` 之后、`page.$eval` 之前被整页重载。

为什么会在运行中才发现依赖：29 份浏览器用例各自 `createServer({ configFile: false, … })`，并且共用同一个 `node_modules/.vite` 缓存目录。

- **配置不同的用例**互相覆盖缓存，表现为每份开头的「Re-optimizing dependencies because vite config has changed」。
- **配置相同的用例**会把上一份按**别的页面**爬出来的缓存判为有效，直接沿用，不再爬入口。本页懒加载的依赖不在缓存里，只能在运行中发现，于是整页重载。

门禁里的链条是：`modal-titlebar` 重建缓存 → `file-shelf` 沿用它，运行中发现 streamdown、mermaid 等依赖并重载（同一页里出现两种 `?v=` 版本的依赖块，报 `useId` 为 null）→ `conversation-content-alignment` 沿用这份残缺缓存，运行中发现 tiptap、dayjs，重载落在断言那一刻。

负载只决定重载落在用例的哪一刻，不是原因。

### 确定性复现

先把缓存暖好，再从 `_metadata.json` 里删掉 `dayjs` 与 `@tiptap/*` 这几项，然后跑这份用例：三次都打印了「optimized dependencies changed. reloading」。

## What

- 新增 `packages/topos-app/vitest.browser-cache.ts` 的 `browserTestCacheDir(import.meta.url)`：按用例文件相对 `test/` 的路径，派生 `node_modules/.vite-browser/<名字>`。
- 28 份自起服务器的浏览器用例都传入 `cacheDir: browserTestCacheDir(import.meta.url)`。`chrome-alignment` 本来就有独立目录（`.vite-chrome-alignment`，理由是它按开发态预构建），保持不动；这也是本修法的先例。
- 机检 `test/package/browser-cache-dir.test.ts`：
  - 每份含 `createServer(` 的浏览器用例都必须显式写 `cacheDir:`；
  - 派生出的目录两两不同，并且都落在本包 `node_modules` 下。

## 验证

同一台机器上，清空缓存后冷跑完整的 app 浏览器套件（30 份文件，138 条）：

|                 |                                                   运行中整页重载 | 结果                     |
| --------------- | ---------------------------------------------------------------: | ------------------------ |
| 修复前（main）  | 3 次（`file-shelf` 1 次，`conversation-content-alignment` 2 次） | 1 条失败，即门禁里那一格 |
| 修复后，第 1 轮 |                                                             0 次 | 137 条通过，1 条跳过     |
| 修复后，第 2 轮 |                                                             0 次 | 137 条通过，1 条跳过     |

机检做了两处变异，都会变红：删掉某一份用例的 `cacheDir`；让派生函数对所有用例返回同一个目录。

## 代价

每份用例第一次冷跑时各自预构建一遍依赖，冷启动更慢；之后每份沿用自己的缓存。`node_modules/.vite-browser/` 下多出 28 个缓存目录。

## 已知口子

本修法消除的是用例之间的缓存串扰，没有改变 Vite「缓存有效就不再爬入口」这条机制：

- Vite 6 的配置哈希（`getConfigHash`）只计 `define`、`mode`、`root`、`resolve`、`assetsInclude`、插件名，以及 `optimizeDeps.include`、`optimizeDeps.exclude`、`optimizeDeps.esbuildOptions`，不计 `optimizeDeps.entries`。这次的污染源正是 `modal-titlebar` 只按一个 html 爬出的窄缓存。
- 每份用例自己的缓存在锁文件与配置哈希不变时一直判为有效。之后如果某页源码新引用了一个锁文件里已有的依赖，这份用例下一次运行仍会在运行中发现它、整页重载一次；元数据随之改写，之后恢复正常。

出路（未实施）：在门禁里对这组用例设 `optimizeDeps.force`，代价是每次都冷构建；或者把源码树的指纹并入派生目录名。

## 非目标

- 不改 `vitest.browser.config.ts` 的执行方式（`fileParallelism: false` 保持不变）。
- 不在用例里用 `optimizeDeps.include` 罗列懒加载依赖：这份名单会随界面演进过期，过期后又回到运行中重载。
