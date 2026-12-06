# @topos/plugin-workflow — 流程

把工作区中登记的可复用流程模板实例化为一棵工作项子树。模型在自行拆解任务前先查询已登记的流程，适用时按模板一次性建出步骤，约束（必经、需审批、并行）与执行者（专家、小队成员）由步骤标题上的方括号标记决定，而不是由正文文字决定。

## 能力

- **工具**（3 个）
  - `workflow_list` — 列出已登记的流程：名字与各自的适用时机；`name` 须逐字照抄清单。
  - `workflow_load` — 读取一份流程的正文（含适用判断与注意事项）。入参 `name`。
  - `workflow_start` — 按一份流程建出工作项子树。入参 `name`，可选 `parentId`（挂载点，缺省落在根层）、`brief`（传给成员步骤的本次任务范围、材料位置与用户要求）。步骤标记：`[必经]`、`[需审批]`、`[并行]`、`[专家:x]`（推进到进行中时交给专家 x 执行）、`[成员:x]`（交给当前小队成员执行）、`[标识:x]` 与 `[前置:x,y]`（用于成员步骤间交接结果）。
- **提示词节**
  - `workflow`（`prompts/60-workflow.md`）— 由动态标志 `workflowCatalog` 控制：本轮登记了至少一份流程时才出现，并插值登记数量（`{{workflowRoster}}`）。
  - `workflow-authoring`（`prompts/61-workflow-authoring.md`）— 插件在场即出现，说明模板约束只认步骤标题上的方括号标记。
- **命令行命令**：`workflow`（「流程」）— 子命令 `list`（列出流程名，并对解析失败的模板输出诊断）与 `show <名字>`（输出流程正文；名字不存在时列出可选名字）。
- **运行接线**：`workflow-runtime` — 每轮从工作区物化只读模板来源，给出流程数量与 `workflowCatalog` 标志。

## 启用与依赖

- 能力键 `workflow`，`defaultEnabled: true`；部署方环境变量 `TOPOS_WORKFLOW`（显式设置即锁定界面开关）。
- 发行：出现在 `cli` 与 `desktop` 两个 profile，`trusted: true`、`removable: false`，`nativeCapabilities` 为空。
- `requires`：`@topos/plugin-work`。
- `dependencies`：
  - `@topos/plugin-work`（`^0.0.1`，`required: true`）— 未启用时本插件不启用；本次运行没有工作项存储时三个工具都不装。
  - `@topos/plugin-subagent`（`^0.0.1`，`required: false`）— `[专家:x]` 步骤推进到进行中时由它的工作项执行体接手。
- `[成员:x]` 步骤需要本次运行的工作项装配配置中存在名为 `member` 的执行者支与操作闸；否则 `workflow_start` 拒绝并提示在已选定小队的会话中启动。
- 无 `modelSlots`。

## 配置

- 流程模板：`<工作区目录>/workflows/<名字>/WORKFLOW.md`。目录不存在视为没有流程，不报错。
- 运行配置 `extensions['topos.workflow']`（`WORKFLOW_CONFIG_KEY`）由本插件的运行贡献自行写入模板来源，不是用户配置项。

## 限制与注意事项

- 一份模板解析失败时只有该份不可用，其余流程照常加载；`workflow list` 会在标准错误输出该模板的诊断。
- 同一步骤不能同时指定成员和专家；成员步骤不能包含子步骤。

## 开发

- 构建：`pnpm -F @topos/plugin-workflow build`；测试：`pnpm -F @topos/plugin-workflow test`
- 相关设计裁决：`openspec/changes/topos-workflow-team/`、`openspec/changes/topos-honeycomb-workflows/`、`openspec/changes/topos-unified-plugin-boundary/`
