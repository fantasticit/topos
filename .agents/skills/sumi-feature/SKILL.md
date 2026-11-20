---
name: sumi-feature
description: 新能力先确认规格与影响范围，再实现和验收
---
<!-- generated-by: sumi update; content-hash: 4df87b48d9c43fc3 -->

# 新能力

开发前按 `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions boundary` 在会话内复述需求，只对影响实现的决定逐题提问，再记录边界。

1. 确认需求、边界与验收场景；若项目使用 OpenSpec，先按其 change 流程确定规格与影响。
2. 定位受影响范围，运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js context <路径...>` 并读完约束，再实现：落在核心模块或核心流程（以 `control/rules/testing.md` 为准）的先写测试，其余直接实现并在交付说明写明人工验证方式。
3. 运行相关场景与 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`，按简报中的 next 处理。
