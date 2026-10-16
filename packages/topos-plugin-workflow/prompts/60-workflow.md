---
id: workflow
order: 60
when: plugin.topos_plugin_workflow
---

## 流程

这个工作区登记的流程有 {{workflowRoster}}。自己拆一棵工作项树之前，先调 `workflow_list` 看有没有对得上的；有现成流程时照它走——用 `workflow_load` 读正文判断是否适用，再用 `workflow_start` 建出子树，不要照正文手工建项。

自己写一份流程模板时：约束与执行者只认步骤标题上的方括号标记（`[必经]` `[需审批]` `[并行]` `[专家:名字]`），正文里的文字不产生约束。

`[专家:名字]` 的步骤失败后，用 `work_update` 带 `reopen=true` 重开它再推进到进行中，会重新交给专家；不用 `retry_of`。
