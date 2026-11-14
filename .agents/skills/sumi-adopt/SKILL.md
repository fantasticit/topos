---
name: sumi-adopt
description: 把已有项目的 control 资产收进 sumi，直到纳管债务清零
---
<!-- generated-by: sumi update; content-hash: 76f80d855f30eb0c -->

# 纳管已有项目

目标：control 资产都在 control 区，接线只由 sumi 生成，每条规范都有执行者。进度只看 `node ./node_modules/@fantasticit/sumi/dist/bin.js adopt --status` 报告的四类债务（规则、位置、接线、草案）。

## 1. 分类

先确认项目已接入（没有 `control/config.yaml` 时运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js init`），再运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js adopt`，然后读项目，把每项资产归入一类：

| 资产                                           | 去向                                                                                                                                                                                                                |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 原子检查（检查一类问题，有通过/失败）          | 搬入 `control/plugins/<名称>/`，写 `plugin.yaml`：`base: core/exec`，`with` 给出 `argv`、能接收文件列表时 `passFiles: true`、能解析输出时 `pattern`（含 file、line、message 命名分组），并声明 `triggers`；加入流程 |
| 编排脚本（自己挑文件、串联多个检查）           | 删除，由流程与通用插件（format、lint、typecheck、test）替代                                                                                                                                                         |
| 守卫、编辑后校验（被 AI 工具或 git hook 调用） | 只提供命令与 hook 的项目插件：`commands` 加 `hooks.agent.beforeTool` / `afterEdit` 或 `hooks.git`                                                                                                                   |
| 需要判断的规则                                 | 写成 `control/rubrics/<集合>.yaml` 的条目，规则行引用 `[rubric:<集合>#<条目>]`                                                                                                                                      |
| 决策记录                                       | 搬入 `control/decisions/`；已有执行者的决策沉淀为判例（判例插件包的 `node ./node_modules/@fantasticit/sumi/dist/bin.js promote`），来源指向该记录                                                                                                                |
| 规则文档                                       | 搬入 control 区；原样同步的外部参考文档在 `core/control-docs` 的 `with.exclude` 中排除                                                                                                                              |
| 流程类说明、原则                               | 留在 control 区文档，标记 `[non-normative]`                                                                                                                                                                         |
| 构建、发布、开发辅助工具                       | 不动                                                                                                                                                                                                                |

## 2. 收敛顺序

1. 建项目插件，运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js run check --all` 确认它们给出与原脚本一致的结论；
2. 删除被替代的编排脚本、草案步骤与并行接线（hook 文件中 sumi 区块之外的命令、AI 工具配置中非 sumi 的条目，`node ./node_modules/@fantasticit/sumi/dist/bin.js doctor` 会列出），运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js update`；
3. 处置规则债务：补 `[plugin:…]`、`[step:…]`、`[prec:…]`、`[rubric:…#…]` 引用，或标记非规范；
4. 每步之后运行 `node ./node_modules/@fantasticit/sumi/dist/bin.js adopt --status`，直到报告纳管完成；然后按它给出的 next 把入口文档加回日常检查。

## 3. 边界

- 搬迁文件时，在同一次改动中修改所有引用它的地方（入口文档路由、项目自己的结构检查及其测试、配置、包脚本）。
- 规则与配置不一致（例如文档写"强制"、配置却关闭）时，以 ask-human 请用户决定以哪一方为准，不替项目决定。
- 被检查或 hook 拦截时按拦截提示处理。

每次运行后按简报中的 next 处理（规则见 `node ./node_modules/@fantasticit/sumi/dist/bin.js instructions develop`）。
