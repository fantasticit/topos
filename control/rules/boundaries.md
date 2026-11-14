# Topos 项目常设边界

### 支持

- Topos 提供领域无关的 agent 运行时；命令行和桌面宿主按各自的组合根装配能力。[rubric:architecture#R1]
- 插件通过发行清单、公开契约和声明的依赖装配；详见 `control/rules/plugin-boundary.md`。[rubric:plugin-boundary#runtime-dependencies]

### 不处理

- 本次任务以用户要求为范围；不夹带无关重构、产品能力或依赖变更。[rubric:behavior#scope-and-accounting]
- 平台层不承载宿主业务或具体插件知识。[rubric:plugin-boundary#platform-neutrality]

### 可接受的异常

- 缺少可选依赖时，显式说明受影响的能力并保留可用路径。[rubric:plugin-boundary#runtime-dependencies]

### 兼容范围

- 协议主版本按既有断代规则拒收，次版本允许增量扩展；细节见 `control/rules/project-architecture.md`。[rubric:behavior#end-to-end-wire]

### 人工兜底

- 合并例外遵循 `control/rules/git-workflow.md` 的人工留痕要求；界面评审已判失败时先修复。[rubric:ux#design-evidence]
