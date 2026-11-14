---
name: sumi-bugfix
description: 修复缺陷时先取证和复现，再用测试验证修复
---
<!-- generated-by: sumi update; content-hash: 6aac7cc66fa92daf -->

# 缺陷修复

修复前 MUST 先与用户确认边界：套用项目常设边界，按支持、不处理、可接受的异常、兼容范围、人工兜底起草，每条给建议默认答案和需拍板标记。运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary propose <草稿文件>`，附确认页路径，用宿主提问工具一次问完；按用户回答 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm` 后再实现。完整模板：`node ./node_modules/@fantasticit/sumi/dist/bin.js instructions boundary`。非交互按保守默认 `confirm --unconfirmed` 后继续，不等待审批。

1. **先做成**：保留症状、输入、预期与实际结果的证据；不能复现时说明不确定性。定位受影响范围，运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js context <路径...>` 并读完约束。能写可靠自动化测试时，先从真实入口增加能因该缺陷失败的复现测试，确认它按预期失败；不适合自动化时保留可重复的现场验证步骤。
2. **再做好**：追到根因与受影响的调用方，先检查能否删去错误路径，再用最小改动修复。每个可验证单元完成后运行对应测试或现场步骤；测试断言用户可观察结果。若两次修法因同一前提失败，先写明前提及状态归属，再调整方案。只在行为保护下整理本次涉及的结构，不顺手重构无关代码。
3. **遵循项目实践**：核对旧路径、边界和失败语义，运行相关测试与 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`，按简报中的 next 处理。记录关键操作的原因和验证回执，完成时报告未验证项；提交与推送按开发流程及项目门禁执行。

在声明的支持范围内找出同类情形一并处理；范围外的情形记为后续，不在本次改动中处理。评审意见只修阻断项；评审建议的新抽象、额外防御、配置项与范围外边界记为后续，不在修复轮中实现。修复轮只改失败结论涉及的文件。不为假设的场景增加抽象、配置开关、重试、锁或缓存；需要时由真实反例或用户要求驱动。
