# 设计

## 1. dev 构建过滤器与打包对齐

`ensure-app-dev.mjs` 写的是 `--filter <name>`，`prepare-bundle.mjs` 写的是 `--filter <name>...`。
前者只建清单里的根，被插件依赖却不在清单里的工作区包（`@topos/ui`、`@topos/plugin-ui-api`、
`@topos/skills`）不会重建。修法是 `prepare-bundle.mjs` 导出唯一一份 `runtimeBuildArgs()`，两处共用。

## 2. 按输入内容哈希跳过构建与铺包

### 为什么只认内容

本仓出过这样的事：铺包只看 `dist` 在不在、不看新不新，结果装进包里的是旧 `dist`，
全程不报错（`prepare-bundle.mjs` 文件头有记录）。时间戳也不可信：切分支、checkout、
拷目录都会让它和内容对不上。所以判据只认字节。

### 分三步，各写一份戳

戳在 `packages/topos-desktop/.build-stamps/<key>.json`（已加入 .gitignore）。

| 步  | key                | 做什么                                            | 输入                                                                             | 产物                                                                              |
| --- | ------------------ | ------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 1   | `runtime-packages` | `pnpm --filter <根>...` 递归构建                  | 闭包内每个包的全部非测试文件 + 仓库级输入 + 工具链 + 安装状态                    | 闭包内带 `build` 脚本的包的 `dist/`                                               |
| 2   | `app`              | `@topos/app` 生产构建（只建自己）                 | `@topos/app` 闭包的源码 + **依赖的 `dist/`** + 仓库级输入 + 工具链 + 安装状态    | `packages/topos-app/dist/`                                                        |
| 3   | `sidecar-bundle`   | `buildSidecar`（铺 sidecar、插件目录、Node 本体） | 第 1 步的输入摘要与**产物摘要**、目标三元组、Node 本体（按字节）与版本、安装状态 | `src-tauri/sidecar/`、`src-tauri/plugin-catalog/`、`binaries/topos-host-<triple>` |

- **闭包**按 pnpm `<根>...` 的口径计算，走 `dependencies`、`devDependencies`、
  `optionalDependencies`、`peerDependencies` 四类依赖里所有 `workspace:` 范围。算多了只是多建一次。
- **仓库级输入**（`SHARED_BUILD_PATHSPECS`）：根目录下所有文件（`*.md` 除外），以及
  `patches/`、`vendor/`、`distribution/`、`tools/`（测试除外），再加桌面打包脚本自身和
  `packages/topos-desktop/package.json`。
- 文件用 `git ls-files --cached --others --exclude-standard` 列出，口径与 .gitignore 一致；
  未跟踪但未被忽略的新文件也算输入。已跟踪但在工作树里删掉的文件记为「缺失」，这本身也是一种状态。
- **工具链**：`process.version`、平台、架构、`NODE_ENV`。**安装状态**：
  `node_modules/.modules.yaml` 与 `node_modules/.pnpm/lock.yaml`。
- 第 1 步**不把**闭包里的 `dist/` 算作输入。它们是这一步自己的产物，算进去的话构建前后输入
  必然不同，戳就永远写不下来。第 2 步只建 `@topos/app` 自己、读的是依赖的 `dist/`，所以要算进去。
  因为看的是内容，依赖被重建但产物字节没变时，第 2 步照样跳过。
- 第 3 步把第 1 步的输入摘要和产物摘要拼进自己的输入。第 1 步如果没写下戳（摘要未知），
  第 3 步的输入就算不出来，于是一定重铺。

### 什么情况下戳失效（任一条成立就重建）

1. 戳读不到，或戳的版本对不上 `STAMP_VERSION`。
2. 现在算出的输入摘要和戳里记的不一样。**算不出来（git 失败、文件读不出）也按「变了」处理。**
3. 戳里登记的任何一件产物缺失，或产物的内容摘要变了。产物是逐字节哈希的，所以删掉或手改都会失效。

写戳的规矩：开始构建前先删掉旧戳，构建中途失败就不会留下一份看起来可信的戳；构建前后各算一次
输入摘要，两次不一致就不写戳，下次照常重建；戳通过临时文件加 rename 写入，不会写出半份。

### 强制全量

传 `--rebuild` 或设 `TOPOS_REBUILD=1`。`tauri dev` 没法透传参数，用环境变量。

### 发版包必须是全量

CI 每次都是干净检出，`.build-stamps/` 不可能存在。`desktop-release.yml` 在打包前加了一句
`test ! -e packages/topos-desktop/.build-stamps`，把这个前提从假设变成断言。每个平台 job 里
真正构建的只有「本平台的桌面用例」那一次 `prepare-bundle`（全量）。之后 `tauri build` 的
`beforeBuildCommand` 复用的是几分钟前、同一份检出上全量构建出来、并且逐字节核对过的产物。

本机打包按技能核对回执。要排除缓存因素就用 `TOPOS_REBUILD=1`。

### 风险与对策

风险在于输入漏算一项：那一项变了，构建却安静地复用旧产物。对策有三条：

- 输入按「宁多勿少」取。整个包目录都算（只排除顶层 `test/`，这与 `portable-package.mjs`
  的 `sourceFingerprint` 先例一致），根配置、`tools/` 全部算进去。
- 逐一核对过：全部 `build` 脚本只有 `tsc -p tsconfig.build.json`、`tools/copy-ui-styles.mjs`
  （`src` 拷到 `dist`）、`vite build` 这几种组合；所有 vite 配置和 `tsconfig.build.json` 的输出
  都落在各自的 `dist/` 下；`tsconfig.build.json` 都排除了 `test`。
- 用例逐项钉住覆盖面：闭包里不在清单上的依赖、锁文件、发行清单、`tools/`、打包脚本自身、
  依赖的产物、三元组、上游产物摘要。哪一项被删掉，对应的用例就会红（见下文的变异记录）。

已知口子记在 tasks.md。

## 3. `cargo test` 的编译目录跨 worktree 共享

桌面包的 `test` 和 `test:coverage` 改为走 `scripts/cargo-test.mjs`。`CARGO_TARGET_DIR` 缺省指向
`<git-common-dir>/topos-cache/cargo-target/desktop-test`，与免安装版的
`topos-cache/portable/.../cargo-target` 同在一个根下。另外两条规则：调用方已经显式设了
`CARGO_TARGET_DIR` 就用调用方的（CI 的 rust-cache 依赖这一点）；求不出 git common dir 时，
退回 cargo 的缺省目录。

**`tauri dev` 和 `tauri build` 刻意不共享**，这一点偏离了任务原话里「dev 与 test 都要生效」，原因如下：

- `tauri-build` 的构建脚本会把 `resources`（`sidecar/`、`plugin-catalog/`）和 `externalBin`
  拷到 `<target>/<profile>/` 下（见 `tauri-build-2.6.3/src/lib.rs:537` 起，由 `OUT_DIR` 上溯三级）。
- 开发版的壳按资源目录（也就是 `target/debug/`）去找 `sidecar/bin/topos-host.mjs`
  （见 `src-tauri/src/lib.rs` 的 `bundled_host_entry`）。
- 如果共享，A 树的 `tauri dev` 会安静地跑起 B 树铺进去的 sidecar。增量拷贝还会把两棵树的文件
  混在一起。这正是本仓反复禁止的「安静地跑旧代码 / 别人的代码」。
- 发版构建同理：`target/<triple>/release/bundle/` 是公共出口，两棵树并发打包会互相覆盖。
- 单元测试不读这些资源，所以只有 `cargo test` 能安全共享。

要让 dev 也共享，前提是壳在 debug 构建下优先使用 `CARGO_MANIFEST_DIR/sidecar`（插件目录已经这样做了，
见 `plugin_catalog_from_paths`），并处理上溯出来的主二进制在并发下互相覆盖的问题。这改的是壳的
运行时行为，不在本任务范围内。

cargo 自己会给编译目录加锁，多棵树并发跑 `cargo test` 只会排队，不会互相写坏。`topos-desktop` 这个
crate 自身的产物带路径哈希，每棵树各自一份；依赖 crate 是共用的。

## 4. 浏览器验收复用轨迹嵌入产物

诊断原话是「复用推送计划里的 `@topos/app build`」，这一点不准确。验收的 `globalSetup` 编译的是
**轨迹插件的嵌入产物**（`vite.surface.config.ts --mode embedded`），不是 `@topos/app`，两者没有
可以互相复用的产物。实际做法是让它复用自己上一次的产物：

- 产物缓存在 `packages/topos-plugin-acceptance/node_modules/.cache/trajectory-embedded/bundle`，
  戳在同目录的 `stamp.json`。这个目录被忽略，只属于当前这一棵源码树。
- 输入：轨迹包及其工作区闭包的源码、闭包里依赖的 `dist/`（vite 通过 `node_modules` 读的就是它们）、
  仓库级输入、验收包的 `package.json` 和准备文件自身、工具链、安装状态。判据与第 2 项相同，
  共用 `tools/build-fingerprint.mjs` 的 `cachedStep`。
- `topos-portable-startup` 定下的那些规则保持不变：编译进程五分钟上限；失败即拒绝验收；浏览器钩子
  60 秒预算；全部滚动断言照常执行。**变了的只有一点**：原来「每次新建临时目录、测试结束删除」，
  现在改为「按内容摘要复用、不删除」。测试只读产物。`TOPOS_REBUILD=1` 强制重编。

## A. 打包只构建（用户 2026-10-29 裁决）

技能原先要求打包前跑全仓 `build && lint && typecheck && test`，理由是「并行 agent 的中间态」。
新规矩是打包前核对三步，任何一步不过就不打：

1. 工作树洁净；
2. `node tools/affected-tests-receipt.mjs verify` 通过，即当前 tree 有受影响测试回执；
3. 要交给别人的包，`HEAD` 必须已经在远端。

原理由由独占 worktree 加第 1 步来挡；而全仓测试本来也挡不住中间态。回执能证明什么，技能里写明了：
它证明的是相对 `origin/main` 的受影响测试通过；在 `main` 本身上打包时回执为 0 个计划，正式发版走 CI。

构建去重靠第 2 项：桌面包 `test` 里的 `prepare-bundle` 和 `beforeBuildCommand` 里的那一次，
只要输入没变就跳过。脚本本身没有删任何一步，因为两处都是各自入口的唯一构建保证。

## B. 根清单只改 `scripts` 时不跑全仓（用户 2026-10-29 裁决）

`tools/affected-root-manifest.mjs` 接在锁文件收窄之后，规则如下：

- 必须同时满足三条，才把 `package.json` 换成虚拟路径 `package.json#scripts`：
  每个待推更新的「基线 → 本地」两份根清单都能读到；都能解析成对象；去掉 `scripts` 之后逐字相等。
- 虚拟路径由 `affected-test-scope.mjs` 映射到 `tools/` 下的全部用例。
- 其余情况一律保留 `package.json`、照旧跑全仓：读不到、JSON 坏了、不是对象、缺基线、
  或任一更新改了其它字段（`dependencies`、`devDependencies`、`pnpm`、`packageManager` 等）。

为什么跑 tools 全部用例而不细分到「哪条脚本影响哪份用例」：根脚本几乎都指向 `tools/` 下的门禁脚本，
逐条去猜容易漏，整个 tools 包也就十几份用例。

`git-workflow.md` 第 207 行已同步改写。

## C. 发版 CI 只跑一次门禁（用户 2026-10-29 裁决）

新增 `gate` job（ubuntu-22.04），依次执行 `pnpm -r run build`、lint、typecheck、test。
`bundle` 改为 `needs: [plan, gate]`。理由写在 yml 注释里：

- lint、typecheck 和绝大多数用例与平台无关，跑四遍得到的是同一个结论；
- macOS runner 的计费是 Linux 的十倍；
- 日常推送门禁跑在 macOS 开发机上，CI 放在 Linux 上等于多了一个平台的信号。

各平台的 `bundle` job 保留「本平台的桌面用例」，内容包括 sidecar 铺包（原生包按目标平台裁决）、
`buildSidecar` 末尾的二进制格式核对、Rust 单测；另外保留「没有戳」的断言。

`CARGO_TARGET_DIR` 显式钉回 `src-tauri/target`，这样 rust-cache 的缓存范围不变，收产物的路径也不变。

代价：只在 Windows 上才走得到的路径用例，不再在 windows-latest 上随全仓跑一遍；这部分现在靠 Windows
原生推送门禁覆盖。

## 没做的项

- 诊断里的 P2 结构性改动：按包粒度的增量（只建变化的包及其下游）、`tsc -b`、turbo；
  dev 模式「只重启 sidecar」；评审失效粒度（要等 Sumi 上游支持）。
- `tauri dev` 和 `tauri build` 的 Cargo 编译目录共享（理由见第 3 节）。

## 实测

本机 18 核，同时有其它 agent 在跑，负载 16–60。下列数字只能看量级。

| 场景                                                         | 墙钟       | 负载  |
| ------------------------------------------------------------ | ---------- | ----- |
| 旧脚本，冷 worktree 首次 `prepare-bundle`（全量）            | 318.9 s    | 33→60 |
| 新脚本首次（无戳，全量，含写戳的哈希）                       | 251.8 s    | 53→47 |
| 新脚本第二次（输入未变，三步全部跳过）                       | **2.69 s** | 47    |
| 改了 `tools/` 之后（全量）                                   | 205.7 s    | 33→28 |
| 再跑一次（跳过）                                             | **2.81 s** | 32    |
| 在 `packages/topos-core/src/index.ts` 末尾加一行注释（全量） | 234.9 s    | 32→49 |
| 浏览器验收 `test:browser` 首次（含嵌入构建）                 | 29.5 s     | 25    |
| 浏览器验收第二次（复用）                                     | **3.5 s**  | 37    |
| 桌面包完整 `pnpm test`（需重建；162 条 vitest + 92 条 Rust） | 143.9 s    | 19–21 |
| 同上再跑一次（三步跳过、cargo 热）                           | **18.2 s** | 19    |
| `cargo test` 共享目录首次冷编                                | 37.9 s     | 16→36 |
| 另一棵 worktree 随后跑 `cargo test`（只重编根 crate）        | 21.7 s     | 21    |

跳过时的 2.7 s 几乎都花在哈希上：输入文件约一万个，产物约 500 MB / 2.3 万个文件，逐字节算一遍。
`cargo test` 的冷热差只有约 16 s，比诊断估计的「数分钟」小得多。另外每棵 worktree 能省下一份
3 GB 以上的 target 目录。

## 变异记录

每条都是：先备份，改坏一处，跑用例记录红了几条，再逐字节还原（shasum 核对一致）。

| 项  | 变异                             | 红                  |
| --- | -------------------------------- | ------------------- |
| 1   | 去掉 `runtimeBuildArgs` 的 `...` | 2                   |
| 2   | 复用判定不比对产物摘要           | 1                   |
| 2   | 构建前不删旧戳                   | 1                   |
| 2   | 枚举输入时不含未跟踪文件         | 1                   |
| 2   | 仓库级输入删掉 `distribution`    | 1                   |
| 2   | 不走依赖闭包，只看根             | 2                   |
| 2   | 铺包输入不记三元组               | 1                   |
| 2   | 界面输入不记依赖产物             | 1                   |
| 3   | 不尊重显式 `CARGO_TARGET_DIR`    | 1                   |
| 3   | 共享目录路径改掉一段             | 1                   |
| 4   | 验收缓存不登记产物               | 1                   |
| 4   | 忽略强制重编                     | 1                   |
| A   | 用例对改动前的技能原文           | 1（流水线那条随 C） |
| B   | 不剔除 `scripts`                 | 2                   |
| B   | 解析失败当成「只改 scripts」     | 1                   |
| B   | 任一更新满足即放行               | 1                   |
| B   | 不映射 tools 用例                | 1                   |
| B   | 去掉推送接线                     | 1                   |
| C   | 用例对改动前的 yml               | 1                   |
| C   | 去掉 `needs: gate`               | 1                   |

杀不死的：没有。没覆盖到的：`tools/build-fingerprint.mjs` 一开始是先写实现、后补用例的，
违反了「先红」的顺序。补救办法是用上表第 2 项的那几条变异证明这些用例有区分力。
