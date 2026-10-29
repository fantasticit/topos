# 任务

- [x] 1. dev 构建过滤器补 `...`：先写「dev 与打包同为每个根带 `...`」的失败用例，再让两处共用
      `runtimeBuildArgs()`。变异（去掉 `...`）红 2 条。
- [x] 2. 内容哈希戳：`tools/build-fingerprint.mjs`（判据）+ `scripts/incremental-build.mjs`
      （三步的输入与产物）接进 `prepare-bundle` 与 `ensure-app-dev`；`.build-stamps/` 入 .gitignore。
      用例覆盖未变跳过、改源码 / 新增未跟踪文件 / 改锁文件 / 产物被删 / 产物被改 / 强制 /
      输入算不出 / 构建失败八种；变异见 design。真实命令实测见 design「实测」。
- [x] 3. `cargo test` 走 `scripts/cargo-test.mjs`，编译目录在 `<git-common-dir>/topos-cache/cargo-target/desktop-test`。
      `tauri dev` / `tauri build` 不共享，理由见 design。
- [x] 4. 浏览器验收的轨迹嵌入产物按内容哈希复用，缓存在验收包 `node_modules/.cache/` 下。
- [x] A. 技能「打包只构建」：回执核对三步写进 `.agents/skills/desktop-packaging/SKILL.md`，
      `tools/project-skills.test.ts` 的旧断言按新裁决改写（原文红 2 条），重新生成 `.claude` 入口。
- [x] B. 根清单只改 `scripts` 时只跑 `@topos/tools` 的用例；解析失败、缺基线保守全仓。
- [x] C. 发版 CI 独立门禁 job（ubuntu-22.04），打包 job `needs` 它；各平台保留桌面用例与「没有戳」断言。
- [ ] 推送、PR、Sumi 评审（本任务按指示不推送）。

## 已知口子

- 发版 CI 的改动没有在 GitHub Actions 上真跑过（本地只校验了 YAML 结构与用例）；第一次
  打 tag 时要盯 `gate` job 在 Linux 上的 `pnpm -r run test` 是否全绿——此前它在四个平台上
  各跑一遍，从没单独在 Linux 上跑过完整一遍（Linux job 里跑过，但与其它平台一起）。
- 仅在 Windows 上才走得到的路径用例，CI 不再在 windows-latest 上跑全仓一遍。
- `tauri dev` 的 Cargo 编译目录仍是每个 worktree 一份（冷编问题对 dev 没解决）。
- 输入集合是**白名单式的宁多勿少**：新增一种构建期读取仓库外层文件的方式（例如某个包的
  vite 配置去读 `openspec/` 下的文件）时，必须把那个目录加进 `SHARED_BUILD_PATHSPECS`，
  否则改那个文件不会触发重建。现状下所有包的构建产物都落在各自 `dist/`、构建只读包内文件、
  根配置与 `tools/`（已逐一核对 `build` 脚本与 vite 配置）。
