# 任务

- [x] core：`DerivedRunProjector` / `projectDerivedRunConfig` / `AgentConfig.derivedRunProjectors`，只许收窄（`test/composition/derived-run.test.ts`）
- [x] 子代理：`childAgentConfig` 调投影；按深度与白名单留或删子代理面，标志与键同一个判断（`test/child-prompt-flags.test.ts`）
- [x] 子代理：解析专家时本包三件工具算已注册；账本 `baseDepth`，记录深度同口径（`test/registry.test.ts`）
- [x] 团队：`teamDerivedRunProjector` 在运行附件里挂上；成员派生同样经过投影（`test/derived-run.test.ts`）
- [x] 团队：`team_create` 重名拒绝；64 节「同名的专家与团队都不许覆盖」（`test/team-admin-tools.test.ts`）
- [x] 验收：装配矩阵的子代理角色按父运行（单人 / 团长）× 能否再派一层建模

## 已知口子

- 子运行的子代理面没有事件出口（`childAgentConfig` 把 `events` 掐掉），孙辈的卡片不上线，
  只落在各自的派生会话日志里。
- 子运行再派时的确认闸沿用父运行的应答通道，用户会被问到一次孙辈的派发。
