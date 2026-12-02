# 外部 Agent

> R30 产品裁决：以下 @ 派发、默认隔离工作树与完全放行描述是当前实现，后续由执行引擎 P1–P3 取代。目标为会话宿主、模型下拉「执行引擎」分组、默认直接在工作区改、工作区可写且越界询问，并移除 @ 派发；本轮没有实现这些变化。详见 [产品定义](../../openspec/changes/meyli-product-definition/design.md#8-执行引擎裁决路线r30-不实现)。

桌面端在当前对话输入 `@`，选择 Codex 或 Claude Code，再直接提交指令；一条消息一个执行者，可在同一对话切换。主动 @ 并发送即授权本次任务，不再弹二次审批；回复留在当前对话，重新选择同一档案与目录会继续其独立外部会话。选择返回象外即可继续原生对话。CLI 使用下文的 `topos external-agent run`，首期没有终端 @ 补全菜单。

通过 Topos 调度本机 Codex 或 Claude Code。插件使用外部 CLI 自己的登录态和配置；直接外部会话不需要 Topos 主模型。模型委派仍由 Topos 主 Agent 发起。

## 桌面使用

1. 在「插件 → 外部 Agent」启用档案，填写程序路径及可选模型，运行状态检查。未安装或未登录时按页面指引在本机完成安装、登录。若每个已启用档案的检查结果都是未找到程序，「插件」页本插件卡片也会提示。
2. 在对话输入 `@` 选择执行者，核对输入区显示的执行目录；首次使用也可从模型配置页进入「使用外部 Agent」。
3. 发送即授权所选 Agent 执行本次任务，授权来源、参数和指纹写入日志；主模型自主委派仍需单独授权。
4. 运行中可追加指令，指令按序执行；停止会取消当前轮次和未执行队列。之后提交新指令会继续原外部会话。
5. 在任务详情查看日志和结果，或打开受委派的独立会话继续调度。完成通知不会自动唤醒空闲的 Topos 主模型。
6. Git 任务停止后查看差异，核对文件和目标分支，确认已审阅后合入。预览或目标变化时必须重新审阅。

## CLI 使用

下列命令使用当前 Topos 用户、工作区和数据目录。恢复时使用与创建时相同的作用域。

```powershell
topos external-agent list
topos external-agent upsert codex --provider codex --name Codex --command codex --enabled true --model gpt-5.4-mini
topos external-agent upsert claude --provider claude --name "Claude Code" --command claude --enabled true
topos external-agent check codex
topos external-agent run --agent codex --project D:/Projects/project
```

交互模式中核对并回答任务授权。运行中回车提交追加指令；停止后可继续原会话。创建新会话会使用新的任务和 Provider 会话。

非交互调用必须显式授权本次任务；普通确认参数不授予外部执行权限：

```powershell
topos external-agent run "完善参数检查并补充测试" --agent codex --project D:/Projects/project --session external-review --authorize-task
topos external-agent run "继续检查边界条件" --session external-review --authorize-task
topos external-agent tasks
topos external-agent inspect TASK_ID --session external-review
topos external-agent logs TASK_ID --session external-review
topos external-agent diff TASK_ID --session external-review
topos external-agent merge TASK_ID --session external-review --fingerprint REVIEW_FINGERPRINT
```

续用已绑定的会话只需 `--session`，执行引擎与项目目录不可更换。顶层 `topos run` 不再接受 `--agent`、`--project` 与 `--authorize-external-task`（随协议 v2 删除，不做兼容提示）。

`TASK_ID` 取自任务列表，`REVIEW_FINGERPRINT` 取自刚刚审阅的差异。源目录为 detached HEAD 时，在 `diff` 和 `merge` 中同时指定 `--target-branch`。另一个仍存活的宿主正在管理任务时，必须回到原宿主追加或停止；查询仍然可用。配置命令还支持 `remove`，任务命令还支持 `cancel`。

## 执行与数据边界

- 授权只在当前宿主生命周期内对该任务有效。Codex 使用 `approvalPolicy: never` 和 `danger-full-access`，Claude 使用 `bypassPermissions`；外部 CLI 的内部工具不经过 Topos 逐项审批。工作目录和 worktree 不是强制沙箱。
- Git 任务从所选目录当前 HEAD 创建 `codex/external-agent/<任务标识>`，保留项目相对路径，不复制源目录未提交修改。Topos 数据目录必须位于源仓库之外。后续轮次复用同一工作树。
- 非 Git 任务直接使用原目录；首期在同一数据目录内将所有非 Git 外部任务串行，覆盖重叠路径。
- 合入前要求目标干净，并校验文件内容、目标分支和预览指纹。合入先提交已审阅的任务修改，正常运行 Git hooks，再合并；冲突保留现场，由用户处理，不自动推送。
- 完成和取消均保留工作树、分支及日志。清理是独立操作：核对不再需要后，使用 Git 的工作树与分支管理命令手动清理。插件不会自动删除开发成果。
- 任务、平台会话、工作项、结果收件箱和日志按用户及工作区隔离。重启后无法确认受管状态的执行记为中断，丢弃未执行队列，不重放可能已产生副作用的输入。
- 完整交付文本、输出、工具观察和结果进入事件日志，大输出进入 BlobStore。外部 CLI 未公开的内部提示词和上下文不属于可重建日志。
- 不迁移用户既有 CLI 会话，不切换已开始会话的引擎，不向外部 CLI 注入 Topos 模型凭证，也不自动暴露 Topos 的 MCP 工具。

## 平台与兼容性

Windows 使用隐藏监督进程和 Job Object 清理所属进程树；Unix 使用独立进程组。程序可使用 PATH 命令或绝对路径，带目录的相对程序路径不接受。

Windows 支持常见 `.cmd` 入口。为避免批处理二次解析改变参数，程序路径或参数含双引号、百分号、感叹号、脱字符、换行、NUL，或参数以反斜线结束时，在任何进程启动前拒绝。可改用原生 `.exe`；任务正文通过 stdin 传递，不受这项参数限制。

本次真实验收环境为 Windows、Codex `0.139.0`、模型 `gpt-5.4-mini`。未指定模型会使用本机 CLI 默认配置，其可用性取决于版本和账户；检查就绪不保证每个模型均可执行。Claude Code 未出现在本机 PATH，其协议已有模拟契约验证，真实运行兼容性尚未验收。

架构、UX 事前设计和逐项验证见 [设计 change](../../openspec/changes/topos-external-agent/design.md) 与 [验收记录](../../openspec/changes/topos-external-agent/verification.md)。

## 品牌资源与许可

界面里的 Claude、OpenAI（Codex）、Gemini 与 Antigravity 标志随本插件包分发，来源与许可见 [`licenses/agent-product-icons.txt`](licenses/agent-product-icons.txt)：前三者取自 CC Switch / Lobe Icons（MIT），Antigravity 为 Google 官方 Press Assets，Google 保留其品牌与商标权。
