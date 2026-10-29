# Windows 发行目录实测

日期：2026-10-28。源包为用户提供的 `小搭-0.0.1-windows-x64-portable`，包含 28 个插件。计时使用包内 Node v22.17.0，优化前后的摘要都由同一份原包加载器计算，避免把主干其他变化混进结果。

## 方法

1. 将原 `plugin-catalog` 完整复制到独立目录，仅在副本运行本次 `pruneSourceMaps`：公共和嵌套生产依赖、插件 `dist`。保留原目录不变。
2. 以原包的 `pluginPackageDigest` 重算精简后的公共依赖和各插件摘要，将插件目录改名为新摘要，再写入副本 catalog。
3. 用原包 `loadBundledPluginCandidates` 交替校验原目录与精简目录，每份六轮；每轮确认拒绝列表为空、候选数为 28。
4. 对精简目录的 28 个候选逐一 `await candidate.load()`，全部成功。
5. 用包内 `topos-host.exe` 启动独立 Node 进程，导入原包的 `startDaemon`，分别传入两份 catalog 和专用临时空数据目录，计时至服务就绪后 `await daemon.stop()`。未使用用户数据目录，未替换用户应用。

通用暂存入口的接线另由 `workspace-catalog-source-maps.test.ts` 验证：真实复制、裁剪、生成最终摘要、子进程导入插件并取得生产依赖的实际值，随后篡改代码被严格加载器拒绝。

另从本任务 worktree 执行 `pnpm -r run build`，再执行 `node tools/generate-plugin-catalog.mjs --profile desktop --output .sumi/staged-catalog`。使用本次构建的严格加载器校验新生成的完整 desktop 目录，并逐一执行候选 `load()`：28 个插件全部加载、0 个拒绝。

## 文件负担

计数包含 catalog JSON 本身；初始诊断只统计 packages 与 node_modules，因此比此处少一个文件。

| 指标   |      原目录 |    精简目录 |                      减少 |
| ------ | ----------: | ----------: | ------------------------: |
| 文件数 |      20,972 |      15,960 |            5,012（23.9%） |
| 字节数 | 343,377,595 | 320,139,410 | 23,238,185（约 22.2 MiB） |

## 校验耗时

单位毫秒，逐轮交替先后顺序。第 0 轮原目录 117,776、精简目录 1,688，缓存状态明显不一致，**两者都不计入收益统计**。没有清空操作系统缓存，不声称冷启动改善比例。

| 轮次   | 原目录 | 精简目录 |
| ------ | -----: | -------: |
| 1      |  1,820 |    1,477 |
| 2      |  1,800 |    1,386 |
| 3      |  1,806 |    1,365 |
| 4      |  1,892 |    1,370 |
| 5      |  1,774 |    1,407 |
| 中位数 |  1,806 |    1,386 |

中位数下降 420 ms，约 23.3%。这是完整性校验阶段的结果，不能等同于整个桌面应用提速 23.3%。

后台进程从导入入口至就绪的四次结果，按执行顺序为：原目录 8,783 ms、精简目录 3,412 ms、精简目录 4,754 ms、原目录 4,271 ms。四次都加载 28 个插件并正常停止；样本数量少且波动明显，**不足以断言端到端启动稳定提速**。没有重新编译 Rust 壳或验证 WebView 首屏时间。

## 行为与变异证据

- Red：新增暂存用例在旧实现上失败，实物目录多出 `.js.map` 和 `.d.ts.map`。
- Green：新裁剪及暂存用例通过；覆盖运行文件、类型声明、许可证、插件资产、普通 `.map` 和孤立映射保留，源目录不变，真实子进程加载依赖及篡改拒绝。
- 手工变异：将 `await visit(root)` 替换为 `void root`，两条新增用例均失败；随后按 SHA-256 确认源码逐字节还原。暂存用例后来移至独立测试文件并补充真实依赖加载断言。
- 旧 `workspace-catalog.test.ts` 在当前 Windows 环境有四条符号链接 `EPERM`、一条 `mkfifo ENOENT`。保留这些既有用例；新回归使用无符号链接的夹具。
- 追加普通文件 `dist` 的发行兼容用例：去掉目录判定时以 ENOTDIR 失败，恢复判定后通过，避免将 `files` 中合法的文件条目误当目录。

实际执行的质量检查：`pnpm -r run build`；`pnpm --filter @topos/plugin-runtime lint`；`pnpm --filter @topos/plugin-runtime typecheck`；`pnpm --filter @topos/plugin-runtime exec vitest run test/prune-source-maps.test.ts test/workspace-catalog-source-maps.test.ts test/bundled-loader.test.ts test/bundled-catalog.test.ts`；`node ./node_modules/@fantasticit/sumi/dist/bin.js run check`。行为回归最终为 4 文件、16 测试。

## 剩余开销

本次保留完整字节校验，因此剩余约 1.6 万个文件仍会被读取。源码映射精简后的发行物不再支持对应编译文件的 TypeScript 堆栈映射；工作区编译产物仍保留映射。进一步减少启动等待需要评估模块打包或完整性校验机制，本 PR 不改变这些契约。

## WSL 推送门禁及浏览器准备修复

Windows 推送时插件边界有 11 条符号链接用例因 EPERM 失败。用户选择 WSL，并授权
重启失去响应的 Ubuntu-24.04。恢复后全工作区生产构建通过；第一次完整推送门禁中，
插件运行时 392 条、桌面 150 条、CLI 1,041 条、Host 1,220 条通过，Rust 92 条通过、
2 条忽略。插件验收 930 条通过，但轨迹浏览器用例的构建准备超过 60 秒，推送被拒。

单独复跑仍超时；用原命令单独编译测得 74.54 秒、峰值 RSS 3,582,052 KiB。
增加 Node 内存预算与改用 Node 24 均未解决。用户随后将准备流程修复纳入本任务。

修复后 WSL 执行 `pnpm --filter @topos/plugin-acceptance run test:browser`，真实浏览器
用例 1/1 通过，原有断言全部保留，浏览器部分 7.93 秒，包含预构建的总时长 66.82 秒。
`tools/affected-tests.test.ts` 的浏览器门禁组 6/6 通过；新增入口接线用例在实现前失败。

变异验证：临时移除 `test:browser` 声明，新增计划用例失败；临时将构建配置改为不存在
的路径，浏览器命令非零退出，新增临时产物目录全部清理。两处均以 SHA-256 核对逐字节
还原。完整运行日志保留在 WSL 临时检出的 `.sumi/` 下。

补充修改的 ESLint 与插件验收包 typecheck 通过。独立审查另行运行
`tools/affected-tests.test.ts`：146 条通过、7 条跳过；裁剪与暂存回归 3/3 通过。
