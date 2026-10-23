---
name: sumi-develop
description: 任何代码、测试、配置或文档改动都使用：先用 node ./control/bin/sumi.cjs task 取任务目录，再用 node ./control/bin/sumi.cjs context 查路径约束，最后运行检查
---
<!-- generated-by: sumi update; content-hash: cb3bc504d633f0f0 -->
# 开发流程（sumi）

本项目由 sumi 管控：约束由 control 区中的插件执行，检查与 hook 给出结论和下一步。按下面的步骤工作——先查约束再写代码，不要写完被检查拦下再返工。

## 原则

1. **分层**：项目按配置分为以下区域，业务改动不顺手修改其他区域：
   - business：`packages/**`
   - control：`control/**`
   - openspec：`openspec/**`
2. **先约束后实现**：先运行 `node ./control/bin/sumi.cjs task "<任务意图>"`，从目录选择相关 ID 并执行 `node ./control/bin/sumi.cjs task --select <id,...>`；确定文件后运行 `node ./control/bin/sumi.cjs context`，读完列出的约束原文。不要凭印象或只读入口文档就开始写。
3. **检查是唯一的完成标准**：不绕过 git hook（不用 `--no-verify`、`HUSKY=0` 等），不为了通过而放宽基线、删除或跳过检查与测试。被检查或 hook 拦截时按拦截提示处理；需要人处理的（ask-human）请用户在自己的终端执行，不替用户执行。
4. **按 next 行动**：下一步由简报中的 next 决定，不凭退出码猜测。

## 步骤

1. **识别任务**：运行 `node ./control/bin/sumi.cjs task "<任务意图>"`（缺陷加 `--bug`，新能力加 `--feature`）。阅读目录，自行选择相关 ID，运行 `node ./control/bin/sumi.cjs task --select <id,...>`；不得把目录描述当作约束原文。
2. **明确范围并查约束**：列出要新增或修改的文件路径（可以是尚不存在的文件、目录或 glob），运行 `node ./control/bin/sumi.cjs context <路径...>`。若 hook 已给出会话 ID，改用 `node ./control/bin/sumi.cjs context --session <会话 ID> <路径...>`；选择任务目录条目时同样给 `node ./control/bin/sumi.cjs task --session <会话 ID> --select <id,...>`，才能与编辑前后提示共享去重。范围变化时重查。
   - "针对这些路径"一节：逐条读它列出的每个条目与规则原文；某条规则需要上下文时，打开它给出的文件与行号。
   - "通用"一节适用于所有改动，按需打开。
   - 约束之间冲突、或与任务要求冲突时，停下向用户说明，不自行取舍。
3. **实现**：按约束编写代码与测试。行为变化先写能失败的测试。
4. **校验**：运行 `node ./control/bin/sumi.cjs run check`。档位从低到高为 `delta`、`runtime`、`full`，默认最低；共享接口、跨包或高风险改动用更高的档位（`--tier <档位>`），档位越高运行的检查越多。
5. **处理 next**：
   退出码只表示状态，下一步一律以简报中的 next 为准：
   - run：先按 why 中的说明完成前置工作，再执行命令；effects 为 none / writes-worktree 时直接执行，含 writes-control / network / publish 时先征得用户同意。
   - edit：按 intent 修改。
   - ask-human / stop：停下向用户报告；ask-human 给出的命令由用户在自己的终端亲自执行。
   处理完 next 后重跑。没有 next 且退出码为 0 时继续；退出码 3 表示配置或流程错误，报告后停止。
6. **完成**：只有 `node ./control/bin/sumi.cjs run check` 退出码为 0 才算完成。向用户报告运行过的检查与结论；没有运行的检查如实说明。
7. **推送前**：按下方"其他主题"中与推送相关的主题执行；没有这类主题时，确认 `node ./control/bin/sumi.cjs run check` 通过即可推送。

## 流程

- `node ./control/bin/sumi.cjs run check`：校验项目原则送达、Sumi 接线和治理配置；包级验证沿用 Topos 门禁

## 其他主题

- `node ./control/bin/sumi.cjs instructions check`：运行检查流程并按简报处理到通过
- `node ./control/bin/sumi.cjs instructions doctor`：诊断 sumi 接线并修复
- `node ./control/bin/sumi.cjs instructions adopt`：把已有项目的 control 资产收进 sumi，直到纳管债务清零
- `node ./control/bin/sumi.cjs instructions bugfix`：修复缺陷时先取证和复现，再用测试验证修复
- `node ./control/bin/sumi.cjs instructions feature`：新能力先确认规格与影响范围，再实现和验收
- `node ./control/bin/sumi.cjs instructions push`：推送前使用：按推送门禁的档位在工作区运行检查并完成评审，再 git push
