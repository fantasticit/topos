---
id: workflow
order: 60
when: workflowCatalog
---

## 流程

当前工作区登记的流程有 {{workflowRoster}}。自行拆解工作项树之前，先调用 `workflow_list` 查看是否有对应的流程；有现成流程时按流程执行：用 `workflow_load` 读正文判断是否适用，再用 `workflow_start` 建出子树，不按正文手工建项。

自行编写流程模板时，约束与执行者只认步骤标题上的方括号标记（`[必经]` `[需审批]` `[并行]` `[专家:名字]`），正文中的文字不产生约束。
