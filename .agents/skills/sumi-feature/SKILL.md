---
name: sumi-feature
description: 新能力先确认规格与影响范围，再实现和验收
---
<!-- generated-by: sumi update; content-hash: ab556ca9d66a9d4b -->

# 新能力

开发前 MUST 先与用户确认边界：套用项目常设边界，按支持、不处理、可接受的异常、兼容范围、人工兜底起草，每条给建议默认答案和需拍板标记。运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary propose <草稿文件>`，附确认页路径，用宿主提问工具一次问完；按用户回答 `node ./node_modules/@fantasticit/sumi/dist/bin.js boundary confirm` 后再实现。完整模板：`node ./node_modules/@fantasticit/sumi/dist/bin.js instructions boundary`。非交互按保守默认 `confirm --unconfirmed` 后继续，不等待审批。

1. 确认需求、边界与验收场景；若项目使用 OpenSpec，先按其 change 流程确定规格与影响。
2. 定位受影响范围，运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js context <路径...>` 并读完约束，再实现对应测试与功能。
3. 运行相关场景与 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`，按简报中的 next 处理。
