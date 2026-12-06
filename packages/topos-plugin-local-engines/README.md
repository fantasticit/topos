# @topos/plugin-local-engines — 本机编程助手

让用户在桌面端的模型列表中直接选用本机已安装的 Codex 与 Claude Code 作为会话引擎。插件负责检查两款命令行程序是否安装、是否已登录，代用户发起登录，列出各自的可用模型与额度，并在用户选中引擎的会话里认领输入、驱动本机程序执行、把权限申请转成宿主的审批卡，以及把执行记录、产出文件与用量上限反馈回宿主。

## 能力

- **会话引擎（`sessionEngines`）**，定义见 `src/engine/engines.ts`：
  - `codex`「Codex」：模型目录 `local-engines.engines.codex.models`，额度 `local-engines.engines.codex.quota`，权限档位 `read-only`、`ask-outside`、`native-auto`、`full`
  - `claude-cli`「Claude Code」：模型目录 `local-engines.engines.claude.models`，额度 `local-engines.engines.claude.quota`，权限档位 `ask-outside`、`native-auto`、`full`
  - 档位映射：`read-only` → 只读；`ask-outside` → 可写工作区；`native-auto` → 可写工作区并启用引擎自身的审核；`full` → 完全放行。模型行引用的格式为 `<引擎 id>:<模型标识>`。
- **控制方法（control）**，共 11 个：
  - `local-engines.check` — 检查某款引擎（参数 `id` 为引擎检查档案标识）的安装、兼容与登录状态，并把结论落盘
  - `local-engines.login.start` / `local-engines.login.status` / `local-engines.login.cancel` — 代用户运行 `codex login` / `claude auth login` 并跟踪进度（阶段 `idle`、`starting`、`waiting`、`succeeded`、`failed`、`timed-out`、`cancelled`）
  - `local-engines.engines.codex.models` / `local-engines.engines.claude.models` — 列出引擎的可用模型；Codex 优先读取该用户常驻进程上的目录，没有时再起一次性检查进程
  - `local-engines.engines.codex.quota` / `local-engines.engines.claude.quota` — 读取引擎来源的额度快照（用户作用域）
  - `local-engines.usage-limit` — 读取某款引擎上一轮是否触达账号用量上限（返回 `{ limit }`，无记录为 `null`）
  - `local-engines.readiness` — 就绪自报，只读落盘的检查结论、不起进程；两款引擎最近一次检查都是「未找到程序」时返回 `ready: false`，只缺一款或尚未检查不算未就绪
  - `local-engines.list` — 返回两款引擎的检查档案与已落盘的检查结论，供设置页与恢复行使用
- **就绪状态（`readiness`）**：`status: "local-engines.readiness"`。
- **主题（`topics`）**：`local-engines.tasks.changed`，本插件的任务发生变化时发出失效通知，界面据此重读。
- **界面（surface）**：
  - `local-engines-settings`「本机编程助手」，slot `settings`，`layout: page`，`settingsPlacement: pane`，归入 `model` 分组。
  - `grant-row`「授权范围」，slot `composer-addon`，`layout: inline`，`composerPlacement: bottom`，`composerVisibility: addressed`；输入框下方的恢复行，按引擎状态提供登录、重新授权、打开设置等恢复动作。
- **会话输入（`sessionInputs`）**：`local-engines-session-input`。选中引擎的会话在主模型之前由本插件认领输入，并经平台签发的会话控制端口汇报阶段、提问、停止与队列。
- **会话投影（`sessionProjections`）**：`local-engines-session`，使用清单中的品牌图标展示引擎会话。
- **会话工具访问（`sessionToolAccess: true`）**：只对本插件认领的会话，向本机程序桥接平台工具，审批走平台的同一套审批卡。取访问时声明收图（`imageInput`），工具交给模型看的图（如截图）以 MCP 图像内容随结果交给本机程序；超过平台单张上限（5 MiB）的图不交，只留工具自己的正文。
- **输入变换（`inputTransforms`）**：`local-engines-mention`，在交给本机程序前把 `@expert{…}` / `@agent{…}` 成员引用记号替换为 `@<标签>`。
- **生命周期（`lifecycles`）**：`local-engines-runtime`，按用户作用域创建与关闭本插件的运行时（任务管理、会话输入、额度与用量上限登记都挂在它上面）。
- **后台服务（`backgroundServices`）**：`local-engines.profile-check`，持有引擎检查、列模型与登录所用的受监管进程。
- **品牌图标（`brandIcons`）**：`claude`、`codex`（`codex` 另有深色版本）。

## 启用与依赖

- 能力键 `local-engines`；`activation` 未声明，按清单契约取缺省值 `next-run`；`defaultEnabled: true`。
- 部署方环境变量 `TOPOS_LOCAL_ENGINES`（`capability.environmentKey`）：显式设置后锁定启用开关，取值 `0`、`false`、`off` 或空串为停用，其余为启用。
- 发行：仅出现在 `desktop` profile，`removable: false`。不在 `cli` profile 中。
- 本机原生能力 `process`，发行清单为两个请求给出授权策略：
  - `local-engines-check`（检查与列模型）：可执行项 `codex`、`claude`（`source: system`）；只允许固定参数前缀（如 `--version`、`auth status --json`、`app-server`，Claude 另有 `--output-format stream-json --verbose --input-format stream-json`），不允许追加参数；工作目录只允许 `user-home`；`network: false`、`gui: false`；继承 `PATH`、`HOME`、`USER`、`XDG_CONFIG_HOME`、`XDG_CACHE_HOME`、`XDG_DATA_HOME`，Codex 另可设字面量 `CODEX_HOME`；就绪时限 30000 ms；不自动重启。
  - `local-engines-login`（代跑登录）：Codex 固定参数 `login -c cli_auth_credentials_store=file`，Claude 固定参数 `auth login --claudeai`；`network: true`、`gui: true`；工作目录 `user-home`；就绪时限 300000 ms。
- `requires`：`@topos/plugin-work`。
- `dependencies`：
  - `@topos/plugin-work`（`required: true`）：使用其公开导出（`WorkStore` 等）记录与派发引擎任务。
  - `@topos/plugin-artifact`（`required: false`）：引擎产出的文件经 `peers` 交给资料库入库。资料库未安装、停用或不可达时，调用以 `ExternalFileLibraryUnavailableError` 失败，任务照常进行，只是文件不入库。
- 不声明 `modelSlots`。

## 配置

- 本插件不提供用户可编辑的配置项，引擎集合固定为上述两款。
- 落盘的只有各引擎最近一次检查的结论，存于系统配置 `extensions` 的 `topos.local-engines` 命名空间，结构为 `{ version: 1, checks: [...] }`；检查状态取值 `not-installed`、`permission-required`、`check-failed`、`incompatible`、`not-authenticated`、`auth-unknown`、`ready`。读取时损坏或重复的条目被丢弃，按「未检查」处理。

## 限制与注意事项

- 代跑登录 5 分钟未结束即判超时并结束进程。Codex 登录写入程序的全局目录并强制使用文件保存凭据。
- Claude Code 用户或项目配置中的预授权规则会让工具不经宿主审批卡直接执行，宿主审批卡因此不是总闸；经会话工具访问桥接的平台工具不受此影响（`src/providers/claude-permission.ts`，并记于 `openspec/changes/topos-browser-automation/tasks.md`「已知口子」）。
- Claude 侧的提问与计划类工具（`AskUserQuestion`、`ExitPlanMode`、`EnterPlanMode`）不作为权限请求处理，直接拒绝、不出审批卡。
- Claude Code 会话中拒绝或取消一次审批只拒绝该步，模型继续当前轮次；中断整轮需使用停止操作。

## 开发

- 构建：`pnpm -F @topos/plugin-local-engines build`
- 测试：`pnpm -F @topos/plugin-local-engines test`
- 相关设计裁决：`openspec/changes/topos-local-engines-ease/`、`openspec/changes/meyli-session-engines/`、`openspec/changes/topos-browser-automation/`
