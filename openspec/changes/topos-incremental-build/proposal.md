# 打包与开发链路的增量构建

## 问题

整个仓库没有任何增量或缓存构建。每个入口都会无条件把桌面端运行时闭包（35 个包，
`tsc` 加 1–3 次 vite）全量重建一遍，再 `rm -rf` 后整棵重铺约 500 MB 的 sidecar 与插件
目录；而这件事被串联地重复：

- 本机打包一次构建三遍：技能要求的全仓门禁、`pnpm -r test` 里桌面包 `test` 的
  `prepare-bundle`、`tauri build` 的 `beforeBuildCommand`；
- 推送一次构建 1–2 遍，外加浏览器验收 `globalSetup` 里再编一遍轨迹嵌入产物；
- `tauri dev` 每次重启构建一遍；
- 每个新 worktree 的 `cargo test` 冷编整套 Tauri 依赖；
- 发版 CI 四个平台各跑一遍完整门禁；
- 根 `package.json` 只加一条 script（#347）也落进 45 个包的整仓覆盖率。

顺带发现一个正确性缺陷：`ensure-app-dev.mjs` 的 pnpm 过滤器少了 `...`，dev 不重建
`@topos/ui`、`@topos/plugin-ui-api`、`@topos/skills`，与打包侧不一致。

诊断全文（只读、高负载下计时）见本任务的诊断记录；本 change 收录其中的结论与裁决。

## 范围

不碰既有裁决的四项：

1. dev 构建过滤器补 `...`，与打包共用一份参数。
2. `prepare-bundle` / `ensure-app-dev` / 铺包按**输入内容哈希**写戳，输入没变就跳过；
   `--rebuild` 或 `TOPOS_REBUILD=1` 强制全量。
3. 桌面 `cargo test` 的编译目录移到 `git-common-dir` 下跨 worktree 共享。
4. 插件验收浏览器测试的轨迹嵌入产物按内容哈希复用。

用户 2026-10-29 裁决追加的三项：

- A. 本机打包只构建：质量证据改为推送门禁回执，技能正文相应改写；构建去重靠第 2 项。
- B. 根 `package.json` 只改 `scripts` 时不触发全仓，只跑 `@topos/tools` 的用例。
- C. 发版 CI 只跑一次门禁（独立 job），四个平台的打包 job `needs` 它、只做与平台有关的检查与构建。

## 非目标

- 不引入 turbo / nx / `tsc -b`，不做按包粒度的增量（见 design「没做的项」）。
- 不改 `tauri dev` 的 sidecar 进程管理，不提供「只重启 sidecar」入口。
- 不改评审轮次的失效粒度（Sumi 上游问题）。
