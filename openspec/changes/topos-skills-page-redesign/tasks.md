# 任务

状态记号：[ ] 未做 / [x] 已做。依赖顺序 A → B → {C, D} → E → F。每片 Red → Green → Refactor → Wire，做变异检验并记录。

- [x] **A 停用集与运行期生效**（无依赖）：`src/state.ts`、`src/enabled-source.ts`；`skill-runtime.materialize` 套快照；`skill-mention` 拒绝已停用；保留名仍含停用名；日志重建用例。
- [x] **B 控制方法**（依赖 A）：`skill.set-enabled`、`skill.state`、`skill.list.enabled`、`skill.remove.remaining` 与停用集清理；清单声明。
- [x] **C 命令行**（依赖 A）：`topos skill list` 停用标记、`disable` / `enable`。
- [ ] **D 页面重排**（依赖 B）：拆分 `standalone.tsx`（≤500 行）；页签、紧凑卡片、头像（自带图标优先，哈希色块）；去掉「+」与垃圾桶。
- [ ] **E 菜单、页脚与删除确认**（依赖 D）：「…」菜单、详情页脚、停用态、删除二次确认、提示条与降级。
- [x] **F 验收**（依赖 A–E）：`@topos/plugin-acceptance` 全量、`@topos/app` / `@topos/plugin-skill` 的 test:browser、覆盖率阈值、Wire grep。

## 已知口子

见 design §9。
