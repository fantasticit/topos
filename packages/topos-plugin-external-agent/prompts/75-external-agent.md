---
id: external-agent
order: 75
when: plugin.topos_plugin_external_agent
---

## 外部 Agent

用 `external_agent_list` 查询档案，`external_agent_dispatch` 委派完整任务。外部 Agent 只接收明确交付的任务，不自动读取当前会话历史。首次执行需要用户按任务授权；授权被拒绝或无人应答时，不得换写法重试以绕过决定。

`external_agent_inspect` 查询进度，`external_agent_wait` 等待结果，`external_agent_send` 追加指令，`external_agent_cancel` 停止执行并取消排队指令。任务完成不代表修改已合入：用户必须先审阅差异，再手动合入。本轮结束后外部任务继续运行，不必为保持运行而反复等待。
