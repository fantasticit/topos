# Desktop Pet 下一批 2：原生依赖发行 Wire 去 owner 化诊断

> 诊断基线：`2026-10-05` 的 `unified-plugin-boundary` 共享工作树。实施期间的真实 Red 证伪了
> 初稿中“全 catalog 已与 sidecar 互斥”的假设；本文已按当前生产事实收窄。本切片不修改
> 生产代码、迁移台账或任务清单，也不把 Desktop Pet 整包判为关闭。

## 1. 结论

本轮已完成 Green → Wire → 变异闭环的切片只有 `runtime-dependencies.test.ts`：测试不再写死桌宠包
目录、包名和素材路径，而是从 desktop 发行策略选出的 catalog 包及其
`topos.runtimeDependencies` 元数据中发现唯一声明 `sharp` 的运行包。随后测试调用真实
`stagePluginCatalog(target)`，穿过 `stageWorkspaceBundledPluginCatalog()`，从最终
`plugin-catalog.json` 入口解析 consumer 布局，并解码该入口所带公开资产中的真实 WebP。

`sidecar-bundle.test.ts` 的 owner 专用断言本轮保留。实施时把它改成全 catalog 互斥后，真实 Red 先在
`@topos/plugin-work` 上失败；当时 `DESKTOP_CATALOG_PACKAGES ∩ SIDECAR_PACKAGES` 仍有 6 个成员：
Work、Subagent、Team、Memory、Artifact 与 External Agent。这与 `platform-runtime.md` 已记录的平台直接依赖生产债
完全一致。在这 6 个包退出 Host 运行依赖闭包前，强行提升断言只会制造一条无法 Green 的门禁；
用补集、白名单或跳过既有重叠来伪绿，则根本没有守住“全 catalog 互斥”。

这不是 Desktop Pet 的 App/companion 主迁移。完成后复扫的 Desktop Pet 静态包名计数只从
`0/0/36/0/2` 降到 `0/0/36/0/1`；`7.10` 仍必须保持未完成。

## 2. 为什么此时选这一刀

九个待迁 owner 的当前并行占用如下：

| owner                  | 当前状态                                                                         | 本轮裁决 |
| ---------------------- | -------------------------------------------------------------------------------- | -------- |
| Work / Subagent / Team | CLI/Host run wiring、运行贡献和所有权用例正在修改                                | 不碰     |
| Workflow               | CLI P4、运行装配和 Acceptance 所有权正在修改                                     | 不碰     |
| Memory / Context       | 已出现新的 `memory-owner-next.md` / `context-owner-next.md` 诊断，属于当前批占用 | 不碰     |
| Artifact               | 派生根、Core writable roots、Host run wiring 正在修改                            | 不碰     |
| External Agent         | plugin、CLI 普通 run、Acceptance 正在修改                                        | 不碰     |
| Desktop Pet            | owner 包、App 与 Desktop 文件当前均无 diff                                       | 可选     |

Desktop Pet 的大切片目前也不能直接开工。既有 `app-native.md` 已证实：App 仍拥有动画、偏好、
BroadcastChannel/localStorage 与独立窗口同步；Desktop 仍拥有 pet window/pointer/Tauri command；而签名
companion、通用原生能力裁决、三源迁移 saga 和 Desktop Pet 专用 UX 事前图尚未闭合。现在直接搬
`DesktopPet.tsx` 或 Rust 窗口代码，会违反既有设计依赖和 UX 前置门禁。

原生依赖 Wire 没有这些前置依赖，也不接触本批热点。它是当前可做集合中价值最高的独立切片：
删除 1 行静态包名及固定目录/资产路径，同时保留真实原生链的发行证据。全 catalog 互斥是另一条生产迁移的
后续门禁，不是本次纯测试切片能先行声明的已有事实。

## 3. 根因与静态命中

### 3.1 根因与被证伪的假设

根因不是 Desktop 打包器仍静态选择桌宠。生产代码已经做对：

- `packages/topos-desktop/scripts/build-sidecar.mjs` 从唯一发行策略
  `distribution/topos-plugin-bundles.json` 计算 `DESKTOP_CATALOG_PACKAGES`；
- `stagePluginCatalog()` 由同一策略生成独立 catalog；
- `SIDECAR_PACKAGES` 只来自 Host 的工作区运行依赖闭包。

对原生依赖 Wire，真正残留的是**测试把策略结果重新抄成了 owner 专线**：测试手写桌宠包去验证
`sharp` 链。生产选择已经数据驱动，测试却仍把“当前恰好是哪一个插件”当成平台事实，因此 owner 改名、
替换或新增原生依赖插件时，平台测试需要再次修改。

对 catalog/sidecar 隔离，初稿把“发行选择来自唯一策略”错推成了“所有被选包已物理移出 sidecar”。
实际 `runtimeWorkspacePackages()` 仍会从 Host 的工作区运行依赖闭包铺包；实施期间的集合 Red 枚举出 6 个真实重叠，
证明生产迁移尚未完成。这不是测试能通过换写法修复的问题。

### 3.2 当前精确命中

按 ledger 的包名扫描口径：

```text
core/host/app/cli/desktop = 0/0/36/0/2
```

Desktop 两处命中恰好是：

- `packages/topos-desktop/test/runtime-dependencies.test.ts`：构造参数写死
  `topos-plugin-desktop-pet` / `@topos/plugin-desktop-pet`；同一测试还写死 owner 资产路径。
- `packages/topos-desktop/test/sidecar-bundle.test.ts`：局部变量写死
  `@topos/plugin-desktop-pet`，只对该 owner 检查 catalog/sidecar 互斥。这 1 处必须保留，直到全 catalog 的生产物理隔离
  真正成立。

`distribution/topos-plugin-bundles.json` 中的具体包名是设计允许的唯一发行选择入口，不属于待删除命中。

## 4. 目标文件

实施只修改以下测试文件：

1. `packages/topos-desktop/test/runtime-dependencies.test.ts`

实现时从 `build-sidecar.mjs` 复用现有导出的 `DESKTOP_CATALOG_PACKAGES`，并读取仓库内 package manifest；
不应为测试新增生产导出或 owner helper。

已实施的最小形态：

- `runtime-dependencies.test.ts` 从 `DESKTOP_CATALOG_PACKAGES` 遍历对应 package manifest，以
  `topos.runtimeDependencies` 选择声明 `sharp` 的 catalog 包；要求命中唯一且非空，防止测试静默跳过；
  调用 `stagePluginCatalog(target)` 生成最终 catalog，从 catalog entry 的 `packageRoot` 与
  `manifest.runtime.entry` 建立真实 consumer，再从该 staged package 的公开 `assets/` 中确定性选择
  `.webp`；摘除测试器注入的 `NODE_PATH` / `NODE_OPTIONS` 后加载 `sharp` 并解码。
- `sidecar-bundle.test.ts` 不改。全 catalog 互斥必须等 Host 直接插件依赖的生产迁移完成后再落门禁。

## 5. 非目标

本切片明确不做：

- 不修改 `migration-ledger.md`、`tasks.md` 或任何完成状态；
- 不修改 `distribution/topos-plugin-bundles.json`，它是允许保留具体包名的唯一发行策略；
- 不修改 `build-sidecar.mjs`、`stage-runtime-dependencies.mjs` 或其它生产代码；若 Red 暴露生产缺陷，停止并
  另立实现切片，不能把它夹进测试去 owner 化；
- 不修改 `sidecar-bundle.test.ts`，不用补集、白名单或跳过尚未迁移的重叠包把全 catalog 互斥伪造成已成立；
- 不搬 App 的 `DesktopPet.tsx`、`pet-*`、preferences、localStorage、BroadcastChannel 或 composer
  clearance；
- 不修改 Tauri 的 pet window、pointer、invoke allowlist、配置或 Rust command；
- 不创建 companion，不设计通用 native/process 协议，不补 UX 图；
- 不删除 `@topos/plugin-desktop-pet/browser`，不声称 App 的 36 处静态引用已关闭；
- 不把真实 `sharp` 解码降级成合成 JS 包测试。后者只能证明递归复制算法，不能证明发布环境里的可选原生
  链可加载。

## 6. Red → Green → Wire

### Red 复核

全 catalog 隔离用例枚举 `DESKTOP_CATALOG_PACKAGES` 后，在任何合成注入生效之前就先被真实
`@topos/plugin-work` 重叠杀红；集合复扫确认共有 6 个真实重叠。这条 Red 证明初始诊断的生产前提错误，
因而撤回 `sidecar-bundle.test.ts` 改动，不进入该分支的 Green。

原生依赖 Wire 已做成 fail-closed：从发行策略和 package metadata 找到的 `sharp` catalog 包为空或多于
一个、最终 catalog 中没有唯一对应入口、公开 assets 中没有 WebP，或该入口的 consumer 无法加载 staged
`sharp` 时都会失败，没有 `return`/`skip` 降级路径。

### Green

- 删除 `runtime-dependencies.test.ts` 里的 `@topos/plugin-desktop-pet` 字面量；
- 删除 `topos-plugin-desktop-pet` 与固定宠物资产相对路径；
- 用策略选择 + manifest 元数据确定 package dir/name；
- 通过最终 `plugin-catalog.json` 中的唯一入口确定 consumer 与 staged package root；
- 用稳定排序从 staged package 的公开 assets 中确定一份真实 WebP fixture；
- 保留 `sidecar-bundle.test.ts` 的 owner 专用分支，不在生产前提未成立时提升为全 catalog 不变量。

### Wire

真实 Wire 必须保留以下证据：

- **原生依赖 Wire**：调用真实 `stagePluginCatalog(target)`；该入口继续调用
  `stageWorkspaceBundledPluginCatalog()` 并完成 runtime dependency staging。测试读取最终
  `plugin-catalog.json`，由 entry 的 `packageRoot` 与 `manifest.runtime.entry` 建立
  `createRequire` consumer；摘除测试器注入的 `NODE_PATH` / `NODE_OPTIONS` 后加载该 consumer 可见的
  `sharp`，解码 staged package 中的真实 WebP，并核对非零宽高。没有 mock `createRequire`，也没有绕过
  catalog 直接读取低层 output 根。

发行隔离 Wire 的不丢失半边继续由既有 catalog 入口用例守住；全 catalog 物理互斥半边等生产迁移后另立门禁。

## 7. 变异结果

已对真实 catalog staging 数据流执行单点变异，而不是改错期望值：

1. 备份 `packages/topos-plugin-runtime/dist/workspace-catalog.js`；原文件与备份的 SHA-256 均为
   `c981a74a066daf85e3fe0f214d18b7989ce82458158a343615e4968bf5d4c736`。
2. 只在该真实 `stagePluginCatalog()` 调用链最终执行的 `stageRuntimeDependencies({...})` 参数中临时加入
   `exclude: ['sharp']`，切断 catalog owner 的 runtime dependency staging。
3. 执行
   `pnpm --filter topos-desktop exec vitest run test/runtime-dependencies.test.ts -t '把 sharp 的平台可选原生链铺进 desktop catalog'`；
   结果精确为 1 条失败、12 条跳过。失败发生在最终 catalog entry 建立的 `createRequire` consumer，错误为
   `Cannot find module 'sharp'`，证明用例实际穿过了 catalog 入口及其依赖可见性。
4. 从备份逐字节还原后，工作文件与备份的 SHA-256 再次同时为上述值；
   `workspace-catalog.js` 与 `sidecar-bundle.test.ts` 的 `git diff` 均为空。

## 8. 验证结果

最终验证执行：

```sh
pnpm --filter topos-desktop exec vitest run test/runtime-dependencies.test.ts
pnpm --filter topos-desktop typecheck
pnpm --filter topos-desktop lint
pnpm exec prettier --check packages/topos-desktop/test/runtime-dependencies.test.ts \
  openspec/changes/topos-unified-plugin-boundary/diagnostics/desktop-pet-next-2.md
rg -n '@topos/plugin-desktop-pet(?![a-z0-9-])' packages/topos-desktop \
  --glob '!**/dist/**' --glob '!**/node_modules/**' --pcre2
git diff --check
```

结果为：运行依赖整文件 13/13 通过，其中真实 catalog Wire 用时约 26 秒；typecheck、lint、Prettier 与
`git diff --check` 均通过。最后一条 `rg` 精确保留 `sidecar-bundle.test.ts` 的 1 处命中；没有通过删掉
真实 Wire 或改成 mock 来规避。

## 9. 删除计数复扫

以当前共享树为基线：

- Desktop Pet 平台静态包名命中：`0/0/36/0/2 → 0/0/36/0/1`；
- `topos-desktop` 中具体 owner 包名字面量：删除 1 行；
- `runtime-dependencies.test.ts` 中具体 owner 目录/资产路径：再删除 2 处 owner 路径知识；
- owner 专用测试分支：删除 1 个（改造成 metadata 驱动原生依赖 Wire）；隔离分支保留；
- 生产代码、生产文件：删除 0；
- App 剩余包名命中：仍为 36，必须如实保留。

因此这是一条“清除 Desktop 原生依赖 Wire 所有权”的切片，不是“清零 Desktop 发行测试所有权”，
更不是“关闭 Desktop Pet”的切片。

## 10. 与当前改动冲突检查

诊断时 `git diff --name-only` 显示当前修改集中在：

- CLI P4 的 plain/replay/render/view、runtime wiring 与相应用例；
- External Agent owner/CLI/Acceptance；
- Artifact 派生根、Core writable roots、Host run wiring；
- Work/Subagent/Team/Workflow 的运行贡献与所有权用例；
- `migration-ledger.md`、`tasks.md` 及 Context/Memory 等新诊断。

本切片实施目标文件当前不在 diff 中：

```text
packages/topos-desktop/test/runtime-dependencies.test.ts
```

它也不需要触碰已知共享热点 `topos-desktop/src-tauri/src/lib.rs`、invoke allowlist、App bootstrap/
preferences、plugin acceptance 所有权总门禁、发行策略或任务账本。与当前改动的文件交集为 **0**。

若实施开始前上述目标文件已进入 diff，必须停止并重新检查占用；不要在共享工作树中覆盖别人的未提交
修改。
