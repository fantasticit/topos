---
name: sumi-feature
description: 新能力先确认规格与影响范围，再实现和验收
---
<!-- generated-by: sumi update; content-hash: 7d8bee05fbf002d7 -->

# 新能力

1. 确认需求、边界与验收场景；若项目使用 OpenSpec，先按其 change 流程确定规格与影响。
2. 定位受影响范围，运行 `node ./control/bin/sumi.cjs context <路径...>` 并读完约束，再实现对应测试与功能。
3. 运行相关场景与 `node ./control/bin/sumi.cjs run check`，按简报中的 next 处理。
