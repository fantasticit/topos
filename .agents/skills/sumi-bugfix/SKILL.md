---
name: sumi-bugfix
description: 修复缺陷时先取证和复现，再用测试验证修复
---
<!-- generated-by: sumi update; content-hash: 4bc198292132e5d1 -->

# 缺陷修复

1. 保留症状、输入、预期与实际结果的证据；不能复现时说明不确定性。
2. 定位受影响范围，运行 `node ./control/bin/sumi.cjs context <路径...>` 并读完约束；先增加能失败的复现测试。
3. 只修根因，不顺手重构无关代码；运行相关测试与 `node ./control/bin/sumi.cjs run check`，按简报中的 next 处理。
