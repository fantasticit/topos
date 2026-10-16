# 任务

- [x] core：`DerivedRunProjector` / `projectDerivedRunConfig` / `AgentConfig.derivedRunProjectors`，只许收窄（`test/composition/derived-run.test.ts`）
- [x] 子代理：`childAgentConfig` 调投影；按深度与白名单留或删子代理面，标志与键同一个判断（`test/child-prompt-flags.test.ts`）
- [x] 子代理：解析专家时本包三件工具算已注册；账本 `baseDepth`，记录深度同口径（`test/registry.test.ts`）
- [x] 团队：`teamDerivedRunProjector` 在运行附件里挂上；成员派生同样经过投影（`test/derived-run.test.ts`）
- [x] 团队：`team_create` 重名拒绝；64 节「同名的专家与团队都不许覆盖」（`test/team-admin-tools.test.ts`）
- [x] 验收：装配矩阵的子代理角色按父运行（单人 / 团长）× 能否再派一层建模

- [x] 嵌套派发本轮不放开：`DEFAULT_MAX_SUBAGENT_DEPTH = 1`，宿主 / 命令行不传 `maxDepth`（已核对）
- [x] 白名单含 `subagent_*` 的专家经 `subagent_start` 派得出去、子运行不带那三件（`test/subagent-nested-whitelist.test.ts`）
- [x] `team_create` 查重大小写不敏感

## 放开嵌套的前提

放开前五件都要先做完（论证见 design §五）：

- [ ] 孙辈派发的确认落到正确的对象：题面、67 节与拒绝回执不再让够不着用户的子运行与用户对话
- [ ] 无人值守时不许静默扇出（没有应答通道就不放开再派），孙辈要有可见的卡片
- [ ] 孙辈的沙箱模式取 `min(父运行模式, expert.mode)`，只读专家不能经孙辈拿写权限
- [ ] 每一层有同层在飞数量的上限
- [ ] 孙辈账本有人回收（子运行的子代理账本接上孤儿回收）

## 已知口子

- 见上一节；放开嵌套之前它们都不会在产线上出现。
