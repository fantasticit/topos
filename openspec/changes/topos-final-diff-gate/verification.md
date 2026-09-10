# 验证记录（2026-09-10）

- 基线 c29fe349 的真实 ESLint 报 run-wiring.ts 有效代码 517 行。抽取外部运行装配后为 496 行，external-agent-wiring.ts 为 83 行；上限保持 500。
- 新增门禁 6 条与原测试计划 111 条，共 117 条通过。真实 rebase 的两分支分别 497 行，自动合并后 517 行被 pre-push 最早阶段拦截；格式失败和只推文档两条路径均有覆盖。
- host 类型检查通过；真实主 Agent 委派、故障清理与能力装配 3 文件 12 条通过。
- tools 类型检查、全部修改源文件 ESLint、Prettier --check、git diff --check 通过。
- 变异删除 pre-push 的 runBasicChecksForPush 调用，两条真实入口测试变红；finally 恢复原始字节，SHA-256 一致。恢复后完整 117 条通过。
- 独立 review 发现 CSS parser 范围与删除路径链接边界，均已修正；补格式失败及 CSS 分流回归，增量复核无 must-fix。
- 本 change 不新增 UI、不更改测试范围推导，不宣称本地 hooks 能防止人手工绕过。推送门禁的执行结果以实际推送日志为准。
- 实际正常推送通过：基础检查先覆盖最终差异 13 个文件，再执行 6 包类型检查和定向行为回归；PR #110 已创建。
