# 任务

## A1：统一查找、死路修复、Codex 私有配置（不改界面）

- [x] 平台 `locateUserCommand` / `launcherEnvironment`（`@topos/plugin-node-api/node`），用例与变异检验
- [x] 平台 `PluginProcessLaunch.literalEnv`：键经清单、部署上限、授权三层判定，用例与变异检验
- [x] 宿主授权预览改用统一查找，并等用户 shell `PATH` 回填收场后再查
- [x] 插件程序查找改用平台函数，只追加 Codex 专有目录；本机监督器前置入口目录到 `PATH`
- [x] `executable-resolution-failed` 重新查找后判未安装或需要重新授权；`grant-missing-or-stale` 归缺授权
- [x] Codex 私有 `CODEX_HOME`：符号链接登录与写锁、最小配置；运行时监督口与检查请求两处接线；清单与部署上限声明 `CODEX_HOME`
- [ ] 真机验证（见下）

### A1 变异记录

A1 子代理报告记录：新增与改动核心逻辑共做 12 处变异，全部被用例杀死并逐字节还原（见 PR #467
描述）。逐项的改坏位置与红的条数没有留存，这里无法补出明细，不编造。

### A1 评审后续（随 A2 修）

- [x] 重新查找与授权预览同一组输入（宿主完整环境、统一落点、申请授权的退路）；用例：`check.test.ts`「重新查找与授权预览同一组输入」，变异「重新查找改用检查进程的过滤环境」红 1 条
- [x] 系统级固定目录可注入，「找不到 claude」用例不碰真实 `/opt/homebrew`；变异「忽略注入的目录」红 1 条（`user-command-locations.test.ts`）
- [x] Codex 判别收敛到 `codex-program.ts`（`codex-program.test.ts`）；申请授权退路共用 `grantCommandsOf`（`test/surface/data/port.test.ts`，实现后补写）
- [x] design.md 补裁决编号 D1/D3/D4/D6 定义
- [x] `userCommandDirectories` 不再导出

### A1 真机验证（由用户启动桌面端开发版）

- [ ] 从 Finder 启动后立即打开本机编程助手设置，「重新检测」→「授权运行」：弹窗能找到 nvm 下的 Codex，不报未找到
- [ ] 死路回归：账本里 Claude 授权路径指向的旧版本目录被清理后，设置页显示「需要程序授权」，「授权运行」可恢复
- [ ] 跑一轮 Codex 后 `ls -la ~/.topos/users/local/local-engines/codex-home/`：`auth.json`、`auth.lock` 为指向 `~/.codex` 的符号链接，`sessions/` 有新记录
- [ ] 在会话里问 Codex 当前可用的 MCP 与技能：用户全局 `config.toml` 里的 MCP 不再出现；`~/.agents/skills` 里的技能仍会出现（裁决 D4）
- [ ] 令牌刷新后私有目录的 `auth.json` 仍是符号链接、终端 `codex login status` 仍已登录（观察类）
- [ ] 继续一个旧的 Codex 任务：走 continuity-fallback 并能回复
- [ ] 首次检查时模型列表能出来（私有目录初次无模型缓存）

## A2：按启动入口授权（平台中性机制另建 `topos-process-entry-binding`）

- [x] 契约：system 程序可选 `binding: "entry"`，协议 1.18（1.16/1.17 已被并行分支占用，后合者顺延）
- [x] resolver / broker / ledger / policy / grant RPC / 部署上限按 binding 分支；撤销覆盖同一三元组的全部摘要
- [x] 授权弹窗按 binding 展示：引导句「请核对程序路径。」、底部说明「授权按程序路径记录，程序或应用更新后仍然有效。」、去掉 SHA-256 行
- [x] 经平台授权启动的检查进程同样前置入口目录
- [x] 本插件清单与发行上限声明入口绑定；验收层真实宿主装配用例「上一版插件包下签发的检查授权在升级后照样放行」（变异「去掉清单 Codex 的 binding」红 2 条）
- [x] 浏览器夹具亮 / 暗 / 窄对照图（不算真机证据）
- [ ] 原生亮 / 暗 / 窄截图（由用户补，放 `topos-process-entry-binding/assets/`）

用例、变异表与残余风险见 `openspec/changes/topos-process-entry-binding/tasks.md`。

### A2 真机验证（由用户启动桌面端开发版）

- [ ] 「重新检测」→「授权运行」：弹窗路径为入口（如 `~/.local/bin/claude`、`~/.nvm/versions/node/<版本>/bin/codex`），不是版本目录；无 SHA-256 行，引导句与底部说明为新文字
- [ ] 从 A1 升上来：旧授权继续可用；等那个版本文件被 Claude 自动更新删掉后，要求重新授权一次（弹窗路径为入口），之后不再提示
- [ ] Claude 自动更新（或手动挪走旧版本目录）后：版本号更新、仍可用、不弹授权
- [ ] 改动插件包任意文件重新打包：授权仍有效；给清单里检查请求多加一个 args 前缀：出现「需要程序授权」

## B：界面（先出 UX 初稿，新文字逐条批准）

- [x] UX 初稿 v1（13 屏 × 亮/暗/窄/减少动态效果）与批准文字表写入 design.md「切片 B 设计」；用户 2026-12-04 批准（D-B4 改为做）
- [x] 实现前待查清单逐项核实（design.md「实现前待查清单核实」）
- [x] 初稿全套 52 张与源文件入库 `assets/ux-b/`。会话临时目录在实现后被清掉，图按会话记录里初稿代理当时写下的源文件与三处修改原样重放后重出（`tokens.css`、品牌图标自 2026-12-01 起未变）；与会话记录中当时呈给用户的 B-S1b 原图（记录里是缩小版，无法逐字节比）目视一致。渲染本身有动效帧差异：原样源文件两次出图有 7 张不同。批准时间早于实现提交 `080bb9c9c` 之后的各提交。
- [x] 设置入口挪进「模型」分组（清单 `settingsPlacement: "pane"`、`settingsGroup: "model"`；深链落到单页）
- [x] 应用代跑登录（Codex 写入 `~/.codex` 并强制文件保存；去掉钥匙串用户的不隔离回退）
- [x] 撤销授权 RPC 与按钮（确认弹窗；撤销后列模型不给行）
- [x] 失败原因与指引链接展示；替换「Agent 运行时设置」等不合规措辞（T18/T19/T22/T33）
- [x] 「使用本机账号」一次授权检查与登录两份请求；两款都待授权时「全部使用本机账号」
- [x] 首次引导中性提及与「退出引导并前往设置」
- [x] 实现对照截图（会话临时目录 `le/ux-b-impl/`，31 张）与 design.md「初稿与实现逐项对照」
- [ ] 验收门禁 `bundled-config-surfaces` 仍要求本插件设置界面是 `settingsPlacement: "plugin"`，与 D-B1 冲突；守卫不由实现方改，待主会话裁定
- [ ] 真机：两款各走一遍 使用本机账号 → 登录（浏览器）→ 可用 → 撤销 → 需要程序授权；Codex 钥匙串用户登录后是否落到文件

## C：其他体验（逐项另批）

- [ ] 模型与权限按引擎记住上次
- [ ] 输入预热
- [ ] 额度显示加强
- [ ] 用量上限自动续跑
