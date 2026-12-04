# 任务

## A1：统一查找、死路修复、Codex 私有配置（不改界面）

- [x] 平台 `locateUserCommand` / `launcherEnvironment`（`@topos/plugin-node-api/node`），用例与变异检验
- [x] 平台 `PluginProcessLaunch.literalEnv`：键经清单、部署上限、授权三层判定，用例与变异检验
- [x] 宿主授权预览改用统一查找，并等用户 shell `PATH` 回填收场后再查
- [x] 插件程序查找改用平台函数，只追加 Codex 专有目录；本机监督器前置入口目录到 `PATH`
- [x] `executable-resolution-failed` 重新查找后判未安装或需要重新授权；`grant-missing-or-stale` 归缺授权
- [x] Codex 私有 `CODEX_HOME`：符号链接登录与写锁、最小配置；运行时监督口与检查请求两处接线；清单与部署上限声明 `CODEX_HOME`
- [ ] 真机验证（见下）

### A1 真机验证（由用户启动桌面端开发版）

- [ ] 从 Finder 启动后立即打开本机编程助手设置，「重新检测」→「授权运行」：弹窗能找到 nvm 下的 Codex，不报未找到
- [ ] 死路回归：账本里 Claude 授权路径指向的旧版本目录被清理后，设置页显示「需要程序授权」，「授权运行」可恢复
- [ ] 跑一轮 Codex 后 `ls -la ~/.topos/users/local/local-engines/codex-home/`：`auth.json`、`auth.lock` 为指向 `~/.codex` 的符号链接，`sessions/` 有新记录
- [ ] 在会话里问 Codex 当前可用的 MCP 与技能：用户全局 `config.toml` 里的 MCP 不再出现；`~/.agents/skills` 里的技能仍会出现（裁决 D4）
- [ ] 令牌刷新后私有目录的 `auth.json` 仍是符号链接、终端 `codex login status` 仍已登录（观察类）
- [ ] 继续一个旧的 Codex 任务：走 continuity-fallback 并能回复
- [ ] 首次检查时模型列表能出来（私有目录初次无模型缓存）

## A2：按启动入口授权（平台中性机制另建 `topos-process-entry-binding`）

- [ ] 契约：system 程序可选 `binding: "entry"`，新协议次版本（与远端已占用的 1.16/1.17 协调）
- [ ] resolver / broker / ledger / policy / grant RPC / 部署上限按 binding 分支；撤销覆盖同一三元组的全部摘要
- [ ] 授权弹窗按 binding 展示：引导句「请核对程序路径。」、底部说明「授权按程序路径记录，程序或应用更新后仍然有效。」、去掉 SHA-256 行
- [ ] 经平台授权启动的检查进程同样前置入口目录
- [ ] 原生亮 / 暗 / 窄截图

## B：界面（先出 UX 初稿，新文字逐条批准）

- [ ] 设置入口挪进「模型」分组
- [ ] 应用代跑登录（Codex 写入 `~/.codex` 并强制文件保存；上线后去掉钥匙串用户的不隔离回退）
- [ ] 撤销授权 RPC 与按钮
- [ ] 失败原因与指引链接展示；替换「Agent 运行时设置」等不合规措辞

## C：其他体验（逐项另批）

- [ ] 模型与权限按引擎记住上次
- [ ] 输入预热
- [ ] 额度显示加强
- [ ] 用量上限自动续跑
