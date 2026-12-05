---
name: sumi-develop
description: 任何代码、测试、配置或文档改动都使用：先用 node ./node_modules/@fantasticit/sumi/dist/bin.js task 取任务目录，再用 node ./node_modules/@fantasticit/sumi/dist/bin.js context 查路径约束，最后运行检查
---
<!-- generated-by: sumi update; content-hash: 4b46261151f5cfa7 -->
# 开发流程（sumi）

本项目由 sumi 管控：约束由 control 区中的插件执行，检查与 hook 给出结论和下一步。按下面的步骤工作——先查约束再写代码，不要写完被检查拦下再返工。

## 原则

1. **分层**：项目按配置分为以下区域，业务改动不顺手修改其他区域：
   - business：`packages/**`、`distribution/**`、`eslint.restricted-paths.cjs`、`eslint.style-rules.cjs`、`eval/**`、`e2e/**`、`tools/**`
   - control：`control/**`
   - openspec：`openspec/**`
2. **先约束后实现**：先运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js task "<任务意图>"`，从目录选择相关 ID 并执行 `node ./node_modules/@fantasticit/sumi/dist/bin.js task --select <id,...>`；确定文件后运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js context`，阅读摘要并按需用 `--full` 取得完整原文。不要凭印象或只读入口文档就开始写。
3. **检查是唯一的完成标准**：不绕过 git hook（不用 `--no-verify`、`HUSKY=0` 等），不为了通过而放宽基线、删除或跳过检查与测试。被检查或 hook 拦截时按拦截提示处理。
4. **范围纪律**：在声明的支持范围内找出同类情形一并处理；范围外的情形记为后续，不在本次改动中处理。评审意见只修阻断项；评审建议的新抽象、额外防御、配置项与范围外边界记为后续，不在修复轮中实现。修复轮只改失败结论涉及的文件。不为假设的场景增加抽象、配置开关、重试、锁或缓存；需要时由真实反例或用户要求驱动。
5. **按 next 行动**：下一步由简报中的 next 决定，不凭退出码猜测。

## 步骤

1. **识别任务**：运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js task "<任务意图>"`（缺陷加 `--bug`，新能力加 `--feature`）。阅读目录，自行选择相关 ID，运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js task --select <id,...>`；不得把目录描述当作约束原文。
   需求开发、缺陷修复前按 `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions boundary` 在会话内复述需求，只对影响实现的决定逐题提问，再记录边界。需求开发按 `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions feature` 分流，在复述第一行写明轻流程或完整流程；新增模块、包、公共接口或跨两个以上包的改动走完整流程，其余走轻流程。
2. **明确范围并查约束**：列出要新增或修改的文件路径（可以是尚不存在的文件、目录或 glob），运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js context <路径...>`。命令自动按宿主环境绑定会话；调用方缺少独立身份环境时，在首次查询前显式传入 `--session <会话 ID>`。范围变化时重查。
   - 默认摘要列出条目 ID 和规则位置；需要完整约束时用 `--full` 或 `task --full --select <ID>`，也可打开给出的文件与行号。
   - 通用条目适用于所有改动，按需读取原文。
   - 约束之间冲突、或与任务要求冲突时，停下向用户说明，不自行取舍。
3. **先做成**：明确可观察结果，先确定数据形状、状态归属与边界。完整流程先搜索已有做法写入 design 的“方案与取舍”，只有两个方案确有取舍时才请用户选择；在“支持范围”之后写“失败模式”与“测试计划”，每个新测试写 `protects`、`fails_when`、`no_claim`，轻流程可写“不适用：<原因>”。先判断改动是否落在核心模块或核心流程（以 `control/rules/testing.md` 为准）：是则先写能因目标问题失败的测试并确认失败原因，再用最小改动打通真实入口；否则直接实现、不新增测试，交付说明写明可重复的人工验证步骤。缺陷修复按 `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions bugfix` 取证与定位根因。
4. **再做好**：每完成一个可验证单元就检查结果；在行为保护下删除失效路径、整理本次结构，核对旧调用方和失败路径。同一检查连续两次因同一前提失败时，先重新检查前提与状态归属。
5. **遵循项目实践**：保留关键操作的原因和验证回执；仅在项目实际提供相应工具且风险值得时做复杂度、重复与变异检查，不虚构命令或阈值。按以下检查和 next 完成工作。
6. **校验**：运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`。检查会按改动范围选择并运行测试；开发中只需运行与改动直接相关的测试文件，不要在检查之外另行手动运行全量测试。档位从低到高为 `delta`、`runtime`、`full`，默认最低；共享接口、跨包或高风险改动用更高的档位（`--tier <档位>`），档位越高运行的检查越多。
7. **处理 next**：
   退出码只表示状态，下一步一律以简报中的 next 为准：
   - run：先按 why 中的说明完成前置工作，再执行命令；effects 为 none / writes-worktree 时直接执行，含 network / publish 时先征得用户同意。
   - edit：按 intent 修改。
   - ask-human / stop：停下向用户报告。
   处理完 next 后重跑。没有 next 且退出码为 0 时继续；退出码 3 表示配置或流程错误，报告后停止。
8. **完成**：只有 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check` 退出码为 0 才算完成。向用户报告关键操作与原因、运行过的检查及结论；没有运行的检查如实说明。
9. **提交与推送**：提交按可独立验证的单元组织并说明原因、改动与证据；任务明确要求推送时，按下方"其他主题"中与推送相关的主题执行，检查通过后再推送，不擅自推送主线。

## 流程

- `node ./node_modules/@fantasticit/sumi/dist/bin.js run adopt`：纳管进度：规则与入口文档中没有执行者的规范性语句（治理债务）
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run check`：校验项目规则与接线；受影响测试回执通过后按改动派发独立评审
- `node ./node_modules/@fantasticit/sumi/dist/bin.js run checkpoint`：长任务可选预审，提前处理发现并复用适用结论

## 其他主题

- `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions check`：运行检查流程并按简报处理到通过
- `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions doctor`：诊断 sumi 接线并修复
- `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions adopt`：把已有项目的 control 资产收进 sumi，直到纳管债务清零
- `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions bugfix`：修复缺陷时先取证和复现；核心范围内先补复现测试
- `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions feature`：新能力先确认规格与影响范围，再实现和验收
- `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions boundary`：开发前与用户对齐需求和边界，非交互按保守默认记录
- `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions push`：推送前使用：按推送门禁的档位在工作区运行检查并完成评审，再 git push
