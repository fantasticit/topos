---
description: 诊断 sumi 接线并修复
---
<!-- generated-by: sumi update; content-hash: a68467f25f67aa06 -->
# 诊断

1. 运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js doctor`。
2. 对每个失败项执行其 next（通常是 `node ./node_modules/@fantasticit/sumi/dist/bin.js update`），然后重跑 `node ./node_modules/@fantasticit/sumi/dist/bin.js doctor`。
3. warning 项说明当前工具缺失的保证，向用户报告即可，不需要处理。
