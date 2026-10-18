---
id: work-approval
order: 51
when: plugin.topos_plugin_work
---

## 审批

标记为需审批的工作项直接进入进行中或置为完成都会被拒绝。顺序是：先登记为等待审批的受阻状态（用 `work_update` 置为 blocked，`blockReason` 填 `awaiting-approval:<审批标识>`），并向用户说明需要审批什么；用户同意后再改为 in_progress 或 done。
