---
name: sumi-feature
description: 新能力先确认规格与影响范围，再实现和验收
---
<!-- generated-by: sumi update; content-hash: 11af6427a0b01f83 -->

# 新能力

开发前按 `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions boundary` 在会话内复述需求，只对影响实现的决定逐题提问，再记录边界。

1. 在复述第一行写明轻流程或完整流程：新增模块、包、公共接口或跨两个以上包的改动走完整流程，其余走轻流程。轻流程复述需求、记录边界后直接实现；完整流程确认需求、边界与验收场景，若项目使用 OpenSpec，先按其 change 流程确定规格与影响。
2. 完整流程先搜索仓内能力与判例、外部常规做法与已知问题，将结果及采用理由写入 design 的“方案与取舍”。只有两个方案在状态归属、职责划分或边界位置上确有取舍时才请用户选择，否则直接采用并写明理由。在“支持范围”之后依次写“## 失败模式”与“## 测试计划”：失败模式每条新路径一行，写真实失败方式、测试或错误处理及用户是否可见，无测试、无处理且静默的标为“关键缺口”并在实现中解决；测试计划每个新测试一行，写 `protects`（守住的行为）、`fails_when`（哪种错误实现会失败）、`no_claim`（通过不能证明什么），非核心范围写人工验证步骤。轻流程可在这两节写“不适用：<原因>”。
3. 定位受影响范围，运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js context <路径...>` 并读完约束，再实现：落在核心模块或核心流程（以 `control/rules/testing.md` 为准）的先写测试，其余直接实现并在交付说明写明人工验证方式。
4. 运行相关场景与 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`，按简报中的 next 处理。
