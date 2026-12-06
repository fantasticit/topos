# @topos/plugin-automation — 自动化

为 agent 与用户提供定时任务：按时间表无人值守地向模型提交一条指令，或在工作区内执行一段本机脚本。模型可以在会话中直接建立、查看、修改与删除定时任务，用户可以在「自动化」页面与命令行管理它们；调度由本插件的后台服务完成，不依赖某个会话保持打开。

## 能力

- **工具**（4 件，归入延迟加载组 `automation`，平时只进一行索引，模型按需展开后才送达）：
  - `automation_create` — 新建定时任务；`workspaceId` 必填，`taskId` 重名即失败，算不出下一次触发时间的任务不落盘
  - `automation_list` — 查看定时任务（每页 20 条）及调度器状态
  - `automation_update` — 修改定时任务
  - `automation_delete` — 删除定时任务
- **提示词节**：`automation`（`prompts/58-automation.md`），要求模型在用户提出定时需求时用 `automation_create` 建成任务，而不是只在回复中答应。
- **控制方法（control）**，共 16 个：
  - 任务：`automation.list`、`automation.read`、`automation.save`、`automation.delete`、`automation.runs`（运行记录）、`automation.run`（手动运行一次）
  - 脚本执行：`automation.execution.read`、`automation.execution.cancel`
  - 本机模板：`automation.template.list`、`automation.template.save`、`automation.template.instantiate`（由模板创建的任务一律为未启用）
  - 事件触发草稿：`automation.webhook-draft.read`、`automation.webhook-draft.save`
  - 诊断：`automation.diagnostics.targets`、`automation.diagnostics.export`、`automation.diagnostics.reveal-export`
- **界面（surface）**：
  - `automation` — slot `route`，整页，主导航（`navPlacement: primary`，`order: 20`）
  - `automation-settings` — slot `settings`，面板，放在「插件」设置（`settingsPlacement: plugin`）
  - `automation-diagnostics` — slot `settings`，面板，放在诊断设置（`settingsPlacement: diagnostics`）
- **命令行命令**：`automation`，子命令只有 `list`、`show <taskId>`、`rm <taskId>`、`enable <taskId>`、`disable <taskId>`。没有 `add` / `new` / `create`：新建任务须在会话中向模型提出（如 `topos run "每天九点把昨天的进展汇总发给我"`）。`list` 同时显示调度器状态。
- **后台服务**：`automation-scheduler`。拥有派发、运行结局订阅、手动运行、调度循环与调度健康记录；调度循环每 30 秒按墙钟重新判定一次是否到点。宿主未提供运行能力、用户身份或 Agent 端口时，该服务不启动并给出原因。
- **数据落点**（均为用户级）：`automation`（定时任务定义，每条任务一份 JSON 文档，文件名即任务标识；运行记录只追加）、`automation-execution`（脚本执行记录）、`automation-configuration`（本机模板与事件草稿）、`automation-bindings`（持续任务绑定）。

### 任务定义要点

- **触发方式**三选一：`calendar`（`daily` / `weekly` / `monthly`）、`interval`（单位只有 `minutes` / `hours`）、`once`；可另设生效区间（两端为本地日 `YYYY-MM-DD`，闭区间）。
- **时区**为必填的 IANA 时区名，与任务一起落盘。
- **宽限窗** `graceSeconds`：缺省 300 秒，上限 86400 秒。窗口过后宽限窗内仍算到点；超出即判为错过，**跳过、不补跑**，并留一条 `skipped` 运行记录。应用停止期间错过的次数在读取时推导，不补写记录。
- **执行权限档位** `approvedMode` 只接受 `read-only` 与 `workspace-write`；`danger-full-access` 在任务文档解析层即被拒绝。缺省取最窄一档，缺 `enabled` 视为未启用。
- **允许读取网页** `networkRead`：缺省 `false`。开启后，无人值守运行中工具自报只读的网络取用可按标准审批模式放行。模型的工具不能开启它；修改指令、工作区、召唤对象、模型档案或执行权限档位时自动关闭。
- 可选 `modelProfileId`（缺省用当前装配的默认模型）与 `summon`（召唤的专家或团队，名称无效时本次运行记为失败）。
- **会话绑定** `binding.kind`：`new`（每次运行新建会话，缺省）、`persistent`（首次运行建会话并在之后复用）、`existing`（指定 `sessionId`）。绑定的会话已归档或不可访问时，任务自动停用；会话正在运行或未打开时，本轮不派发。
- **本机脚本**：`execution`（以脚本代替模型指令）与 `precheck`（先跑脚本，成功后才提交模型指令）。`runtime` 只能是 `node` 或 `sh`；`path` 必须是工作区内的相对路径，不得包含 `.`、`..`、`.git` 段；参数最多 64 个；`timeoutMs` 取 1 至 3600000。

## 启用与依赖

- 能力键 `automation`，`defaultEnabled: true`。
- 发行：出现在 `cli` 与 `desktop` 两个 profile，均为 `removable: false`、`trusted: true`。
- 原生能力：`process`（请求 `local-scripts`），可执行文件 `script-node`（`node`）与 `script-sh`（`sh`），均取自系统且需用户选择。发行策略要点：工作目录只允许工作区；环境变量只继承 `PATH`、`LANG`；不允许网络与图形界面；参数最多 1024 个、65536 字节；只允许 `terminate` 信号；不自动重启。
- `requires`：无。
- `dependencies`：`@topos/plugin-assistant-channels`（`^0.0.1`，可选）。仅用于设置了投递目标 `deliveryTarget` 的任务：运行时经插件间调用登记投递。该插件缺席或不可用时，带投递目标的任务在创建会话之前即取消本次运行并提示启用消息通道或移除投递目标；不带投递目标的任务不受影响。
- `modelSlots`：无。

## 配置

本插件不读取用户级 `config.json` 的扩展命名空间。任务定义可在「自动化」页面编辑，也可直接编辑用户数据目录 `automation` 下对应的 JSON 文档；「插件」设置中的 `automation-settings` 面板提供本插件的偏好项。

## 限制与注意事项

- 事件触发尚未连接：`automation.webhook-draft.read` 恒返回 `state: 'unconnected'`，`automation.webhook-draft.save` 只接受未启用的本机筛选草稿（事件最多 50 个）。
- 命令行不能新建任务，只能列出、查看、启用、停用与删除。
- 允许读取网页没有按域名的允许清单；未开启该项的任务调用网页工具被拒时，用户看到的是通用的审批提示，不会指向该开关（见 `openspec/changes/topos-automation-network-read/tasks.md`「已知口子」）。
- `automation_*` 工具没有安全声明，标准审批模式下调用时不询问（同上）。

## 开发

- 构建：`pnpm -F @topos/plugin-automation build`（含 TypeScript 编译与四个界面入口的 Vite 构建）
- 测试：`pnpm -F @topos/plugin-automation test`
- 相关设计裁决：
  - `openspec/changes/topos-automation/`
  - `openspec/changes/topos-plugin-automation/`
  - `openspec/changes/topos-automation-network-read/`
  - `openspec/changes/topos-automation-manual-run/`
  - `openspec/changes/topos-automation-editor-page/`
  - `openspec/changes/topos-automation-dark-tabs/`
